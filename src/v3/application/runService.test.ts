import { describe, expect, it } from 'vitest'
import { V3_SAVE_KEY } from '../infrastructure/save'
import { FakeLockManager, MemoryStorage } from '../testkit'
import { currentMatch, type Command, type RunState } from './run'
import { createRunService, readSnapshot, RunService, tokenOf, type Outcome } from './runService'

/** 一個「分頁」：自己的 RunService 與自己記憶體裡的狀態，跟其他分頁共用 localStorage 與 navigator.locks */
class Tab {
  readonly service: RunService
  state: RunState
  constructor(storage: MemoryStorage, locks: FakeLockManager | null) {
    this.service = new RunService(storage, locks)
    const snap = readSnapshot(storage)
    if (snap.kind !== 'ok') throw new Error('沒有存檔')
    this.state = snap.state
  }
  async run(cmd: Command): Promise<Outcome> {
    const o = await this.service.execute(tokenOf(this.state), cmd)
    if (o.kind === 'ok') this.state = o.state
    else if ((o.kind === 'stale' || o.kind === 'rejected' || o.kind === 'saveFailed') && o.latest.kind === 'ok') this.state = o.latest.state
    return o
  }
}

async function setup(seed = 11) {
  const storage = new MemoryStorage()
  const locks = new FakeLockManager()
  const first = await new RunService(storage, locks).startNew('none', seed)
  expect(first.kind).toBe('ok')
  return { storage, locks, a: new Tab(storage, locks), b: new Tab(storage, locks) }
}
const saved = (storage: MemoryStorage) => JSON.parse(storage.getItem(V3_SAVE_KEY)!) as RunState
const cards = (t: Tab) => t.state.draft!.cards.map((c) => c.id)
/** 一路打到某個狀態 */
async function advance(t: Tab, until: (s: RunState) => boolean, pick = 0) {
  for (let i = 0; i < 30 && !until(t.state); i++) {
    const s = t.state
    const cmd: Command = s.phase === 'draft' ? { type: 'pick', cardId: s.draft!.cards[pick].id } : s.phase === 'prep' ? { type: 'start' } : s.phase === 'battle' ? { type: 'finish' } : { type: 'next' }
    const o = await t.run(cmd)
    if (o.kind !== 'ok') throw new Error(o.kind)
  }
}

describe('跨分頁：同一份存檔只會有一個操作成功', () => {
  it('兩分頁同時選不同的卡：只有一張生效，另一分頁拿到最新狀態、不覆寫', async () => {
    const { storage, locks, a, b } = await setup()
    const [oa, ob] = await Promise.all([a.run({ type: 'pick', cardId: cards(a)[0] }), b.run({ type: 'pick', cardId: cards(b)[1] })])
    expect([oa.kind, ob.kind].sort()).toEqual(['ok', 'stale'])
    expect(locks.maxHeld).toBe(1)
    const s = saved(storage)
    expect(s.picks).toEqual([{ stage: 1, cardId: cards(a)[0] }])
    expect(s.seq).toBe(1)
    // 過期的分頁已經更新成最新狀態
    expect(b.state).toEqual(s)
  })

  it('兩分頁同時開始比賽：只開始一次', async () => {
    const { storage, a, b } = await setup()
    await a.run({ type: 'pick', cardId: cards(a)[0] })
    b.state = a.state
    const res = await Promise.all([a.run({ type: 'start' }), b.run({ type: 'start' })])
    expect(res.map((o) => o.kind).sort()).toEqual(['ok', 'stale'])
    expect(saved(storage).phase).toBe('battle')
    expect(saved(storage).seq).toBe(2)
  })

  it('兩分頁同時結算同一場：紀錄只有一筆、命只扣一次', async () => {
    const { storage, a, b } = await setup()
    await advance(a, (s) => s.phase === 'battle')
    b.state = a.state
    const res = await Promise.all([a.run({ type: 'finish' }), b.run({ type: 'finish' })])
    expect(res.map((o) => o.kind).sort()).toEqual(['ok', 'stale'])
    const s = saved(storage)
    expect(s.records).toHaveLength(1)
    expect(s.lives).toBe(s.records[0].win ? 3 : 2)
  })

  it('舊分頁不能覆寫新分頁的陣容', async () => {
    const { storage, a, b } = await setup()
    await a.run({ type: 'pick', cardId: cards(a)[0] })
    b.state = a.state
    expect((await a.run({ type: 'swapSlots', a: 'OF', b: 'IF' })).kind).toBe('ok')
    const after = saved(storage).team
    // b 還以為是交換前：它的調整棒次被拒絕
    const o = await b.run({ type: 'moveOrder', from: 0, to: 1 })
    expect(o.kind).toBe('stale')
    expect(saved(storage).team).toEqual(after)
    expect(b.state.team).toEqual(after)
  })

  it('舊分頁不能覆寫通關結果', async () => {
    // 找一個用第一張卡就能破關的種子
    let env = await setup(1)
    for (let seed = 1; seed < 400; seed++) {
      env = await setup(seed)
      await advance(env.a, (s) => s.phase === 'cleared' || s.phase === 'failed')
      if (env.a.state.phase === 'cleared') break
    }
    const { storage, a, b } = env
    expect(a.state.phase).toBe('cleared')
    // b 停在第 1 關的三選一
    expect(b.state.phase).toBe('draft')
    const oldToken = tokenOf(b.state)
    const o = await b.run({ type: 'pick', cardId: cards(b)[1] })
    expect(o.kind).toBe('stale')
    expect(saved(storage).phase).toBe('cleared')
    expect(saved(storage).records.filter((r) => r.win)).toHaveLength(3)
    // 舊畫面按「開始新征途」也不能蓋掉剛破關的存檔（它看到的是舊版本）
    expect((await b.service.startNew(oldToken, 99)).kind).toBe('stale')
  })

  it('操作失敗（不合法的指令）時 seq 不增加、存檔沒有寫入', async () => {
    const { storage, a } = await setup()
    const writes = storage.writes
    const o = await a.run({ type: 'finish' })
    expect(o.kind).toBe('rejected')
    expect(saved(storage).seq).toBe(0)
    expect(storage.writes).toBe(writes)
  })

  it('存檔失敗：回報 saveFailed、記憶體維持原本狀態、沒有新增比賽紀錄；恢復後重試只結算一次', async () => {
    const { storage, a } = await setup()
    await advance(a, (s) => s.phase === 'battle')
    const before = a.state
    storage.failWrites = true
    const o = await a.run({ type: 'finish' })
    expect(o.kind).toBe('saveFailed')
    expect(a.state).toEqual(before)
    expect(saved(storage)).toEqual(before)
    expect(saved(storage).records).toHaveLength(0)
    // 重新整理（重新讀取）還是比賽中
    expect(readSnapshot(storage)).toMatchObject({ kind: 'ok', state: { phase: 'battle', seq: before.seq } })
    storage.failWrites = false
    expect((await a.run({ type: 'finish' })).kind).toBe('ok')
    expect((await a.run({ type: 'finish' })).kind).toBe('rejected')
    expect(saved(storage).records).toHaveLength(1)
    expect(saved(storage).records[0]).toMatchObject({ us: currentMatch(before)!.us, them: currentMatch(before)!.them })
  })

  it('開始新征途時寫入失敗：舊存檔不變，回報失敗', async () => {
    const { storage, a } = await setup()
    const raw = storage.getItem(V3_SAVE_KEY)
    storage.failWrites = true
    const o = await a.service.startNew(tokenOf(a.state), 999)
    expect(o.kind).toBe('saveFailed')
    expect(storage.getItem(V3_SAVE_KEY)).toBe(raw)
  })

  it('寫入沒有丟錯但內容不對（讀回不一致）也算失敗，並還原', async () => {
    const { storage, a } = await setup()
    const raw = storage.getItem(V3_SAVE_KEY)
    const real = storage.setItem.bind(storage)
    storage.setItem = (k, v) => real(k, k === V3_SAVE_KEY && v !== raw ? v.slice(0, 10) : v)
    expect((await a.run({ type: 'pick', cardId: cards(a)[0] })).kind).toBe('saveFailed')
    storage.setItem = real
    expect(storage.getItem(V3_SAVE_KEY)).toBe(raw)
  })

  it('鎖釋放後另一分頁可以正常繼續（拿到最新狀態後的操作會成功）', async () => {
    const { storage, a, b } = await setup()
    await Promise.all([a.run({ type: 'pick', cardId: cards(a)[0] }), b.run({ type: 'pick', cardId: cards(b)[2] })])
    const loser = a.state.seq === b.state.seq ? b : a
    expect((await loser.run({ type: 'start' })).kind).toBe('ok')
    expect(saved(storage).phase).toBe('battle')
  })

  it('同一個請求重複送出（同一個版本）：只執行一次，不會重複結算或扣命', async () => {
    const { storage, a } = await setup()
    await advance(a, (s) => s.phase === 'battle')
    const token = tokenOf(a.state)
    const results = await Promise.all([1, 2, 3].map(() => a.service.execute(token, { type: 'finish' })))
    expect(results.filter((o) => o.kind === 'ok')).toHaveLength(1)
    expect(saved(storage).records).toHaveLength(1)
    expect(saved(storage).seq).toBe(a.state.seq + 1)
  })

  it('不支援 Web Locks：一律拒絕寫入（唯讀），不會假裝安全', async () => {
    const storage = new MemoryStorage()
    const service = createRunService(storage, {})
    expect(service.crossTab).toBe(false)
    expect(await service.startNew('none', 1)).toEqual({ kind: 'unsupported' })
    expect(storage.getItem(V3_SAVE_KEY)).toBeNull()
    // 已經有存檔時也不能改
    await new RunService(storage, new FakeLockManager()).startNew('none', 1)
    const snap = readSnapshot(storage)
    expect(await service.execute(snap.token, { type: 'pick', cardId: 'recruit:ishi' })).toEqual({ kind: 'unsupported' })
    expect(readSnapshot(storage)).toEqual(snap)
  })
})
