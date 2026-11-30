import { describe, expect, it } from 'vitest'
import { STAGES, START_LIVES } from '../domain/data'
import { rollDraft, STAGE_OFFERS, cardImpact } from '../domain/draft'
import { verifyEvents } from '../domain/sim'
import { loadRun, saveRun, backupInvalid, V3_BAD_KEY, V3_SAVE_KEY, type KV } from '../infrastructure/save'
import { currentMatch, dispatch, matchSeed, newRun, runIssues, type Command, type RunState } from './run'

const mem = (): KV & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}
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

describe('存檔', () => {
  it('每一步存檔後重新讀取（模擬重新整理），狀態完全一樣；比賽中離開會重建同一場比賽', () => {
    const store = mem()
    let s = newRun(77)
    saveRun(store, s)
    for (const c of [{ type: 'pick', cardId: s.draft!.cards[2].id }, { type: 'moveOrder', from: 0, to: 1 }, { type: 'start' }] as Command[]) {
      s = ok(s, c)
      saveRun(store, s)
      const back = loadRun(store)
      expect(back).toEqual({ kind: 'ok', state: s })
    }
    const before = currentMatch(s)!
    const restored = (loadRun(store) as { state: RunState }).state
    expect(currentMatch(restored)).toEqual(before)
    expect(verifyEvents(before)).toEqual([])
    expect(restored.battle!.seed).toBe(matchSeed(77, 1, 0))
  })

  it('重新整理不會換卡：三選一的卡寫在存檔裡', () => {
    const store = mem()
    const s = newRun(31)
    saveRun(store, s)
    const back = loadRun(store) as { state: RunState }
    expect(back.state.draft!.cards).toEqual(s.draft!.cards)
  })

  it('壞掉或被竄改的存檔：拒絕讀取，不修補；開始新征途前先備份', () => {
    const store = mem()
    expect(loadRun(store)).toEqual({ kind: 'none' })
    store.setItem(V3_SAVE_KEY, '{oops')
    expect(loadRun(store).kind).toBe('invalid')
    const s = newRun(3)
    for (const bad of [
      { ...s, version: 2 },
      { ...s, lives: 9 },
      { ...s, team: { ...s.team, slots: { ...s.team.slots, IF: 'tora' } } },
      { ...s, phase: 'battle' },
      { ...s, phase: 'battle', battle: { stage: 1, attempt: 0, seed: 1 } },
      { ...s, draft: { ...s.draft!, picked: 'tactic:fake' } },
      { ...s, phase: 'cleared' },
    ]) {
      store.setItem(V3_SAVE_KEY, JSON.stringify(bad))
      expect(loadRun(store).kind, JSON.stringify(bad).slice(0, 60)).toBe('invalid')
    }
    backupInvalid(store)
    expect(store.getItem(V3_BAD_KEY)).toBe(store.getItem(V3_SAVE_KEY))
  })

  it('只用 V3 自己的 key，不碰 V2 存檔', () => {
    const store = mem()
    store.setItem('dice-baseball-v2.club', 'V2DATA')
    saveRun(store, newRun(1))
    expect([...store.data.keys()].sort()).toEqual(['dice-baseball-v2.club', V3_SAVE_KEY])
    expect(store.getItem('dice-baseball-v2.club')).toBe('V2DATA')
  })
})
