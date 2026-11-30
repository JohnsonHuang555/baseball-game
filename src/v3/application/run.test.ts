import { describe, expect, it } from 'vitest'
import { STAGES, START_LIVES } from '../domain/data'
import { rollDraft, STAGE_OFFERS, cardImpact } from '../domain/draft'
import { verifyEvents } from '../domain/sim'
import { V3_BAD_KEY, V3_SAVE_KEY } from '../infrastructure/save'
import { MemoryStorage, FakeLockManager } from '../testkit'
import { readSnapshot, RunService, tokenOf } from './runService'
import { currentMatch, dispatch, matchSeed, newRun, runIssues, type Command, type RunState } from './run'

const ok = (s: RunState, c: Command) => { const r = dispatch(s, c); if (!r.ok) throw new Error(c.type + '：' + r.error); return r.state }
/** 找一個會贏（或會輸）這一關的種子，讓流程測試是確定的 */
function seedWhere(pred: (s: RunState) => boolean): number {
  for (let seed = 1; seed < 5000; seed++) if (pred(newRun(seed))) return seed
  throw new Error('找不到種子')
}
const playStage = (s: RunState, card = 0) => ok(ok(ok(s, { type: 'pick', cardId: s.draft!.cards[card].id }), { type: 'start' }), { type: 'finish' })

describe('三選一', () => {
  it('同一個 runSeed、同一關、同樣的隊伍：卡片永遠一樣；第 1 關就是設計卡組', () => {
    const a = newRun(123), b = newRun(123)
    expect(a.draft!.cards).toEqual(b.draft!.cards)
    expect(a.draft!.cards.map((c) => c.id)).toEqual(STAGE_OFFERS[0].map((c) => c.id))
  })
  it('設計卡組不能用時，用種子換成同類型的卡（招募的人已經在隊上）', () => {
    const s = newRun(5)
    const team = { ...s.team, slots: { ...s.team.slots, OF: 'ishi' }, order: ['wind', 'ishi', 'tetsu', 'tora'] }
    const cards = rollDraft(5, 1, team)
    expect(cards[0].kind).toBe('recruit')
    expect(cards[0].playerId).not.toBe('ishi')
    expect(rollDraft(5, 1, team)).toEqual(cards)
  })
  it('每張卡都說明：幫助、會得到的連攜、會失去的連攜、持續多久（設計稿五個情境）', () => {
    const s = newRun(1)
    const [ishi, wind2, wallPlan] = s.draft!.cards
    // 情境 1：招募石頭 → 強打 2→3（Lv1 不變）＋換下眼鏡仔，失去選球的人數
    expect(cardImpact(s.team, {}, ishi).replaced).toBe('眼鏡仔')
    // 情境 2：疾風★2 不改連攜，只改能力
    expect(cardImpact(s.team, {}, wind2)).toMatchObject({ gain: [], lose: [] })
    // 情境 3：鐵壁布陣是投資：人數增加但還沒啟動
    expect(cardImpact(s.team, {}, wallPlan).pending.map((p) => p.synergy)).toEqual(['wall'])
    expect(wallPlan.scope).toBe('run')
    // 情境 4：第 2 關的剛田：換掉虎丸會失去逆轉之星；鐵壁在指定打擊不算
    const goda = STAGE_OFFERS[1][0]
    const im = cardImpact(s.team, {}, goda)
    expect(im.lose.map((l) => l.synergy)).toContain('clutch')
    expect(im.wasted.join()).toContain('剛田')
    // 情境 5：第 3 關的冰川：最強投手但會失去投捕搭檔
    expect(cardImpact(s.team, {}, STAGE_OFFERS[2][0]).lose.map((l) => l.synergy)).toContain('battery')
    expect(STAGE_OFFERS[1][2].scope).toBe('match')
  })
})

describe('征途流程', () => {
  it('新征途：第 1 關、3 條命、5 人起始隊、在三選一', () => {
    const s = newRun(9)
    expect(s).toMatchObject({ stage: 1, lives: START_LIVES, phase: 'draft', attempt: 0, version: 1 })
    expect(Object.keys(s.team.slots)).toHaveLength(5)
    expect(runIssues(s)).toEqual([])
  })

  it('選卡只能一次；不在三選一時不能選；重複結算會被拒絕且狀態不變', () => {
    const s = newRun(9)
    const a = ok(s, { type: 'pick', cardId: s.draft!.cards[0].id })
    expect(dispatch(a, { type: 'pick', cardId: s.draft!.cards[1].id })).toMatchObject({ ok: false })
    expect(dispatch(s, { type: 'pick', cardId: 'nope' })).toMatchObject({ ok: false })
    expect(dispatch(a, { type: 'finish' })).toMatchObject({ ok: false })
    const fin = ok(ok(a, { type: 'start' }), { type: 'finish' })
    const again = dispatch(fin, { type: 'finish' })
    expect(again.ok).toBe(false)
    expect(again.state).toBe(fin)
    expect(fin.records).toHaveLength(1)
  })

  it('陣容：交換守位、替補上場、調整棒次；比賽中不能改', () => {
    let s = ok(newRun(9), { type: 'pick', cardId: 'recruit:ishi' })
    expect(s.team.bench).toEqual(['megane'])
    s = ok(s, { type: 'swapSlots', a: 'OF', b: 'IF' })
    expect(s.team.slots).toMatchObject({ OF: 'wind', IF: 'ishi' })
    s = ok(s, { type: 'benchIn', slot: 'IF', playerId: 'megane' })
    expect(s.team.bench).toEqual(['ishi'])
    expect(s.team.order).toContain('megane')
    s = ok(s, { type: 'moveOrder', from: 3, to: 0 })
    expect(s.team.order[0]).toBe('tora')
    s = ok(s, { type: 'swapSlots', a: 'P', b: 'C' })
    expect(s.team.order).toContain('hino')
    expect(s.team.order).not.toContain('tetsu')
    const b = ok(s, { type: 'start' })
    expect(dispatch(b, { type: 'moveOrder', from: 0, to: 1 }).ok).toBe(false)
    expect(dispatch(s, { type: 'benchIn', slot: 'IF', playerId: 'goda' }).ok).toBe(false)
  })

  it('贏：記錄結果、進下一關三選一、保留球員與強化、清掉本場戰術', () => {
    const seed = seedWhere((s) => currentMatch(ok(ok(s, { type: 'pick', cardId: 'recruit:ishi' }), { type: 'start' }))!.win)
    const s = playStage(newRun(seed))
    expect(s).toMatchObject({ phase: 'result', lives: START_LIVES })
    const n = ok(s, { type: 'next' })
    expect(n).toMatchObject({ phase: 'draft', stage: 2, attempt: 0, battle: null, matchTactics: {} })
    expect(n.team.slots.OF).toBe('ishi')
    expect(n.draft!.cards).toHaveLength(3)
  })

  it('輸：扣一條命、同一關重試（新種子、不重新選卡）；命用完征途結束', () => {
    const lose = (s: RunState) => !currentMatch(ok(ok(s, { type: 'pick', cardId: s.draft!.cards[1].id }), { type: 'start' }))!.win
    const seed = seedWhere(lose)
    let s = playStage(newRun(seed), 1)
    expect(s.lives).toBe(START_LIVES - 1)
    s = ok(s, { type: 'next' })
    expect(s).toMatchObject({ phase: 'prep', stage: 1, attempt: 1 })
    expect(dispatch(s, { type: 'pick', cardId: 'recruit:ishi' }).ok).toBe(false)
    // 強迫輸到沒命：直接改紀錄不合法，所以用實際比賽跑完
    let guard = 0
    while (s.phase !== 'failed' && s.phase !== 'draft' && guard++ < 10) {
      s = ok(ok(s, { type: 'start' }), { type: 'finish' })
      s = ok(s, { type: 'next' })
    }
    expect(['failed', 'draft']).toContain(s.phase)
    if (s.phase === 'failed') expect(s.lives).toBe(0)
    expect(runIssues(s)).toEqual([])
  })

  it('三關都贏就破關；破關與失敗後不能再操作', () => {
    // 找一個三關都能用第 1 張卡贏的種子
    const seed = seedWhere((s0) => {
      let s = s0
      for (let i = 0; i < STAGES; i++) {
        s = playStage(s, 0)
        if (!s.records[s.records.length - 1].win) return false
        s = ok(s, { type: 'next' })
      }
      return s.phase === 'cleared'
    })
    let s = newRun(seed)
    for (let i = 0; i < STAGES; i++) s = ok(playStage(s, 0), { type: 'next' })
    expect(s.phase).toBe('cleared')
    expect(s.records.map((r) => r.win)).toEqual([true, true, true])
    for (const c of [{ type: 'start' }, { type: 'finish' }, { type: 'next' }] as Command[]) expect(dispatch(s, c).ok).toBe(false)
    expect(runIssues(s)).toEqual([])
  })
})

describe('存檔（經過 RunService）', () => {
  const svc = () => { const storage = new MemoryStorage(); return { storage, service: new RunService(storage, new FakeLockManager()) } }
  const exec = async (service: RunService, s: RunState, c: Command) => { const o = await service.execute(tokenOf(s), c); if (o.kind !== 'ok') throw new Error(c.type + '：' + o.kind); return o.state }

  it('每一步保存後重新讀取（模擬重新整理），狀態完全一樣；比賽中離開會重建同一場比賽', async () => {
    const { service } = svc()
    const o = await service.startNew('none', 77)
    let s = (o as { state: RunState }).state
    for (const c of [{ type: 'pick', cardId: s.draft!.cards[2].id }, { type: 'moveOrder', from: 0, to: 1 }, { type: 'start' }] as Command[]) {
      s = await exec(service, s, c)
      expect(service.read()).toEqual({ kind: 'ok', token: tokenOf(s), state: s })
    }
    const before = currentMatch(s)!
    const restored = (service.read() as { state: RunState }).state
    expect(currentMatch(restored)).toEqual(before)
    expect(verifyEvents(before)).toEqual([])
    expect(restored.battle!.seed).toBe(matchSeed(77, 1, 0))
  })

  it('重新整理不會換卡：三選一的卡寫在存檔裡', async () => {
    const { service } = svc()
    const s = ((await service.startNew('none', 31)) as { state: RunState }).state
    expect((service.read() as { state: RunState }).state.draft!.cards).toEqual(s.draft!.cards)
  })

  it('只用 V3 自己的 key，不碰 V2 存檔', async () => {
    const { storage, service } = svc()
    storage.setItem('dice-baseball.club.v3', 'V2DATA')
    await service.startNew('none', 1)
    expect([...storage.data.keys()].sort()).toEqual(['dice-baseball.club.v3', V3_SAVE_KEY].sort())
    expect(storage.getItem('dice-baseball.club.v3')).toBe('V2DATA')
  })
})

describe('損壞存檔：任何 JSON 都只回傳問題清單、不拋例外', () => {
  const base = newRun(3)
  const prep = ok(base, { type: 'pick', cardId: base.draft!.cards[0].id })
  const battle = ok(prep, { type: 'start' })
  const cases: [string, unknown][] = [
    ['整份是 null', null],
    ['數字', 42],
    ['陣列', []],
    ['team = null', { ...base, team: null }],
    ['team.stars = null', { ...base, team: { ...base.team, stars: null } }],
    ['team.tactics = null', { ...base, team: { ...base.team, tactics: null } }],
    ['matchTactics = []', { ...base, matchTactics: [] }],
    ['team.slots = []', { ...base, team: { ...base.team, slots: [] } }],
    ['team.slots = null', { ...base, team: { ...base.team, slots: null } }],
    ['team.order = null', { ...base, team: { ...base.team, order: null } }],
    ['team.bench = {}', { ...base, team: { ...base.team, bench: {} } }],
    ['draft = null', { ...base, draft: null }],
    ['draft.cards = [null]', { ...base, draft: { ...base.draft, cards: [null] } }],
    ['draft.cards 有 null', { ...base, draft: { ...base.draft, cards: [null, null, null] } }],
    ['records 缺欄位', { ...base, records: [{ stage: 1 }] }],
    ['records = [null]', { ...base, records: [null] }],
    ['picks = [null]', { ...base, picks: [null] }],
    ['battle.seed 不合法', { ...battle, battle: { ...battle.battle, seed: 'x' } }],
    ['battle.seed 不符', { ...battle, battle: { ...battle.battle, seed: 1 } }],
    ['未知球員', { ...base, team: { ...base.team, slots: { ...base.team.slots, IF: 'ghost' } } }],
    ['球員重複', { ...base, team: { ...base.team, slots: { ...base.team.slots, IF: 'tora' } } }],
    ['未知連攜（戰術）', { ...base, team: { ...base.team, tactics: { magic: 1 } } }],
    ['未知連攜（卡片）', { ...base, draft: { ...base.draft, cards: base.draft!.cards.map((c, i) => (i === 2 ? { ...c, synergy: 'magic' } : c)) } }],
    ['負數戰術', { ...base, team: { ...base.team, tactics: { wall: -99 } } }],
    ['過大戰術', { ...base, matchTactics: { power: 50 } }],
    ['星等 0', { ...base, team: { ...base.team, stars: { wind: 0 } } }],
    ['星等 9', { ...base, team: { ...base.team, stars: { wind: 9 } } }],
    ['phase=battle 沒有 battle', { ...prep, phase: 'battle' }],
    ['phase=prep 卻有 battle', { ...battle, phase: 'prep' }],
    ['phase=result 沒有紀錄', { ...battle, phase: 'result' }],
    ['phase=cleared 沒有三勝', { ...prep, phase: 'cleared' }],
    ['phase=failed 還有命', { ...prep, phase: 'failed' }],
    ['命數與敗場不符', { ...base, lives: 2 }],
    ['選過的卡不在卡組', { ...prep, draft: { ...prep.draft, picked: 'tactic:fake' } }],
    ['版本錯誤', { ...base, version: 2 }],
    ['seq 負數', { ...base, seq: -1 }],
  ]
  for (const [name, value] of cases) it(name, () => {
    let issues: string[] = []
    expect(() => { issues = runIssues(value) }).not.toThrow()
    expect(issues.length, name).toBeGreaterThan(0)
    const storage = new MemoryStorage()
    storage.setItem(V3_SAVE_KEY, JSON.stringify(value))
    expect(readSnapshot(storage).kind).toBe('invalid')
  })

  it('結果階段的紀錄與重算的比賽不符：拒絕', () => {
    const res = ok(battle, { type: 'finish' })
    const rec = res.records[0]
    expect(runIssues({ ...res, records: [{ ...rec, us: rec.us + 1, win: true }] }).length).toBeGreaterThan(0)
  })

  it('壞掉的 JSON 字串：回傳 invalid；不合法存檔可以備份，也不影響建立新征途', async () => {
    const storage = new MemoryStorage()
    storage.setItem(V3_SAVE_KEY, '{oops')
    const snap = readSnapshot(storage)
    expect(snap.kind).toBe('invalid')
    const service = new RunService(storage, new FakeLockManager())
    const o = await service.startNew(snap.token, 5)
    expect(o.kind).toBe('ok')
    expect(storage.getItem(V3_BAD_KEY)).toBe('{oops')
    expect(readSnapshot(storage).kind).toBe('ok')
  })
})
