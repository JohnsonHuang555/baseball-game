// V3 征途的唯一寫入入口：跨分頁鎖 → 重新讀取最新存檔 → 檢查版本 → dispatch → 驗證 → 寫入 → 讀回確認 → 釋放鎖。
// 只有保存成功的狀態才會回傳給畫面；過期的分頁拿到的是最新狀態，不會覆寫別人的進度。
import { V3_BAD_KEY, V3_SAVE_KEY, type KV } from '../infrastructure/save'
import { dispatch, newRun, runIssues, type Command, type RunState } from './run'

export const V3_LOCK_NAME = 'dice-baseball-v3.run.lock'

/** Web Locks API 的最小子集（navigator.locks） */
export interface LockManagerLike {
  request<T>(name: string, options: { mode: 'exclusive' }, callback: () => Promise<T>): Promise<T>
}

/** 存檔的身分：哪一趟征途的第幾版。沒有存檔是 none，讀不了的存檔用內容雜湊區分 */
export type Token = string
export const tokenOf = (s: RunState): Token => s.runSeed + ':' + s.seq

export type Snapshot =
  | { kind: 'none'; token: Token }
  | { kind: 'ok'; token: Token; state: RunState }
  | { kind: 'invalid'; token: Token; reason: string; raw: string }

export type Outcome =
  /** 保存成功：畫面改成這個狀態 */
  | { kind: 'ok'; state: RunState }
  /** 指令本身不合法（例：已經結算過），存檔沒動 */
  | { kind: 'rejected'; error: string; latest: Snapshot }
  /** 別的分頁已經改過存檔：沒有執行，回傳最新狀態 */
  | { kind: 'stale'; latest: Snapshot }
  /** 寫入失敗：正式進度維持原樣，可以重試 */
  | { kind: 'saveFailed'; error: string; latest: Snapshot }
  /** 這個瀏覽器不支援 Web Locks，無法保證多分頁不互相覆寫：唯讀 */
  | { kind: 'unsupported' }

function hash(s: string): string {
  let h = 5381
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 33) ^ s.charCodeAt(i)) >>> 0
  return h.toString(36)
}

/** 讀取並驗證；不管存檔是什麼內容都不會拋出例外 */
export function readSnapshot(storage: KV): Snapshot {
  let raw: string | null
  try { raw = storage.getItem(V3_SAVE_KEY) } catch { return { kind: 'invalid', token: 'invalid:unreadable', reason: '無法讀取瀏覽器儲存空間', raw: '' } }
  if (raw === null) return { kind: 'none', token: 'none' }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return { kind: 'invalid', token: 'invalid:' + hash(raw), reason: '存檔不是正確的 JSON', raw } }
  const issues = runIssues(parsed)
  if (issues.length) return { kind: 'invalid', token: 'invalid:' + hash(raw), reason: issues.join('、'), raw }
  const state = parsed as RunState
  return { kind: 'ok', token: tokenOf(state), state }
}

export class RunService {
  readonly crossTab: boolean
  constructor(private readonly storage: KV, private readonly locks: LockManagerLike | null) {
    this.crossTab = !!locks
  }

  read(): Snapshot { return readSnapshot(this.storage) }

  /** 在鎖裡執行一次「讀 → 改 → 寫」 */
  private async transact(expected: Token, next: (current: Snapshot) => { ok: true; state: RunState; backup?: string } | { ok: false; error: string }): Promise<Outcome> {
    if (!this.locks) return { kind: 'unsupported' }
    return this.locks.request(V3_LOCK_NAME, { mode: 'exclusive' }, async () => {
      const current = this.read()
      if (current.token !== expected) return { kind: 'stale', latest: current }
      const r = next(current)
      if (!r.ok) return { kind: 'rejected', error: r.error, latest: current }
      const issues = runIssues(r.state)
      if (issues.length) return { kind: 'rejected', error: '新的進度不合法：' + issues.join('、'), latest: current }
      const text = JSON.stringify(r.state)
      try {
        if (r.backup !== undefined) this.storage.setItem(V3_BAD_KEY, r.backup)
        this.storage.setItem(V3_SAVE_KEY, text)
        if (this.storage.getItem(V3_SAVE_KEY) !== text) throw new Error('寫入後讀回的內容不一致')
      } catch (e) {
        // 寫入可能只完成一半：盡量還原成原本的內容，再回報失敗
        try { if (current.kind === 'none') this.storage.removeItem(V3_SAVE_KEY); else this.storage.setItem(V3_SAVE_KEY, current.kind === 'ok' ? JSON.stringify(current.state) : current.raw) } catch { /* 已經無法寫入 */ }
        return { kind: 'saveFailed', error: '無法保存進度（' + (e instanceof Error ? e.message : String(e)) + '）', latest: this.read() }
      }
      return { kind: 'ok', state: JSON.parse(text) as RunState }
    })
  }

  /** 改變正式進度的指令；expected 是畫面目前看到的存檔身分 */
  execute(expected: Token, cmd: Command): Promise<Outcome> {
    return this.transact(expected, (cur) => {
      if (cur.kind !== 'ok') return { ok: false, error: '沒有可以繼續的征途' }
      const r = dispatch(cur.state, cmd)
      return r.ok ? { ok: true, state: r.state } : { ok: false, error: r.error }
    })
  }

  /** 開始新征途：會取代 expected 那份存檔；讀不了的舊存檔先備份 */
  startNew(expected: Token, runSeed: number): Promise<Outcome> {
    return this.transact(expected, (cur) => ({ ok: true, state: newRun(runSeed), backup: cur.kind === 'invalid' && cur.raw ? cur.raw : undefined }))
  }
}

export function createRunService(storage: KV, nav: { locks?: LockManagerLike } | undefined = globalThis.navigator as { locks?: LockManagerLike } | undefined): RunService {
  return new RunService(storage, nav?.locks && typeof nav.locks.request === 'function' ? nav.locks : null)
}
