// V3 Prototype 存檔：獨立的 localStorage key，不讀寫 V2 球團資料，也沒有 V2→V3 轉換
import { runIssues, type RunState } from '../application/run'

export const V3_SAVE_KEY = 'dice-baseball-v3.run'
/** 讀不了的存檔在開始新征途時先搬到這裡（不默默刪掉） */
export const V3_BAD_KEY = 'dice-baseball-v3.run.bad'

export type LoadResult = { kind: 'none' } | { kind: 'ok'; state: RunState } | { kind: 'invalid'; reason: string }

export interface KV {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}

export function loadRun(store: KV): LoadResult {
  let raw: string | null
  try { raw = store.getItem(V3_SAVE_KEY) } catch { return { kind: 'invalid', reason: '無法讀取瀏覽器儲存空間' } }
  if (raw === null) return { kind: 'none' }
  let parsed: unknown
  try { parsed = JSON.parse(raw) } catch { return { kind: 'invalid', reason: '存檔不是正確的 JSON' } }
  const issues = runIssues(parsed)
  if (issues.length) return { kind: 'invalid', reason: issues.join('、') }
  return { kind: 'ok', state: parsed as RunState }
}

/** 寫入失敗（例如隱私模式、空間滿）回傳 false，遊戲繼續在記憶體裡進行 */
export function saveRun(store: KV, s: RunState): boolean {
  try { store.setItem(V3_SAVE_KEY, JSON.stringify(s)); return true } catch { return false }
}

/** 開始新征途前：舊存檔讀不了就先備份 */
export function backupInvalid(store: KV): void {
  try {
    const raw = store.getItem(V3_SAVE_KEY)
    if (raw !== null && loadRun(store).kind === 'invalid') store.setItem(V3_BAD_KEY, raw)
  } catch { /* 忽略 */ }
}
