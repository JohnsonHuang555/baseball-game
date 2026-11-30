// V3 征途狀態機：三選一 → 賽前（陣容） → 比賽 → 結果 → 下一關／重試／破關／失敗
// 每個指令都是純函式：(狀態, 指令) → 新狀態或錯誤。用目前的 phase 擋住重複或過期的請求（選卡只能一次、結算只能一次）
import { BAT_SLOTS, OPPONENTS, PLAYERS, SLOTS, STAGES, START_LIVES, START_TEAM, SYNERGY_IDS, type Slot } from '../domain/data'
import { applyCard, rollDraft, type Card } from '../domain/draft'
import { simulate, type MatchResult } from '../domain/sim'
import { teamIssues, type Lineup, type Tactics, type Team } from '../domain/synergy'

export const RUN_VERSION = 1
export type Phase = 'draft' | 'prep' | 'battle' | 'result' | 'cleared' | 'failed'

export interface StageRecord {
  stage: number
  attempt: number
  opponent: string
  seed: number
  us: number
  them: number
  win: boolean
}

export interface RunState {
  version: typeof RUN_VERSION
  runSeed: number
  /** 1～3 */
  stage: number
  lives: number
  /** 這一關第幾次挑戰（從 0 開始；輸了 +1） */
  attempt: number
  phase: Phase
  team: Team
  /** 只有這一場有效的戰術；結算後清空 */
  matchTactics: Tactics
  /** 進入三選一時就決定並保存；picked 只能寫一次 */
  draft: { stage: number; cards: Card[]; picked: string | null } | null
  picks: { stage: number; cardId: string }[]
  records: StageRecord[]
  /** 比賽中：用這個種子重算，離開再回來是同一場比賽 */
  battle: { stage: number; attempt: number; seed: number } | null
  /** 每成功一個指令 +1 */
  seq: number
}

export type Command =
  | { type: 'pick'; cardId: string }
  | { type: 'swapSlots'; a: Slot; b: Slot }
  | { type: 'benchIn'; slot: Slot; playerId: string }
  | { type: 'moveOrder'; from: number; to: number }
  | { type: 'start' }
  | { type: 'finish' }
  | { type: 'next' }

export type Outcome = { ok: true; state: RunState } | { ok: false; state: RunState; error: string }

export const matchSeed = (runSeed: number, stage: number, attempt: number) => ((Math.imul(runSeed, 2654435761) ^ (stage * 97531) ^ (attempt * 13579)) >>> 0)
export const opponentFor = (stage: number) => OPPONENTS[stage - 1]
export const lineupOf = (s: RunState): Lineup => ({ ...s.team, matchTactics: s.matchTactics })

const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

export function newRun(runSeed: number): RunState {
  const team: Team = { slots: { ...START_TEAM.slots }, order: [...START_TEAM.order], bench: [], stars: {}, tactics: {} }
  return { version: RUN_VERSION, runSeed: runSeed >>> 0, stage: 1, lives: START_LIVES, attempt: 0, phase: 'draft', team, matchTactics: {}, draft: { stage: 1, cards: rollDraft(runSeed >>> 0, 1, team), picked: null }, picks: [], records: [], battle: null, seq: 0 }
}

/** 目前這場比賽的結果（確定性：任何時候重算都一樣） */
export function currentMatch(s: RunState): MatchResult | null {
  if (!s.battle) return null
  return simulate(lineupOf(s), opponentFor(s.battle.stage), s.battle.seed)
}

const fail = (state: RunState, error: string): Outcome => ({ ok: false, state, error })
const done = (state: RunState): Outcome => ({ ok: true, state: { ...state, seq: state.seq + 1 } })

/** 兩個位置互換。打擊順序跟著換人；投手換進打擊位置時，取代換去投手的那個人的棒次 */
function swapSlots(team: Team, a: Slot, b: Slot): Team {
  const t = clone(team)
  const ia = t.slots[a], ib = t.slots[b]
  t.slots[a] = ib
  t.slots[b] = ia
  const batters = new Set(BAT_SLOTS.map((s) => t.slots[s]))
  t.order = t.order.map((id) => (batters.has(id) ? id : id === ia ? ib : ia))
  return t
}

export function dispatch(s: RunState, cmd: Command): Outcome {
  switch (cmd.type) {
    case 'pick': {
      if (s.phase !== 'draft' || !s.draft) return fail(s, '現在不是三選一')
      if (s.draft.picked) return fail(s, '這一關已經選過卡了')
      const card = s.draft.cards.find((c) => c.id === cmd.cardId)
      if (!card) return fail(s, '沒有這張卡')
      const applied = applyCard(s.team, s.matchTactics, card)
      return done({ ...s, phase: 'prep', team: applied.team, matchTactics: applied.matchTactics, draft: { ...s.draft, picked: card.id }, picks: [...s.picks, { stage: s.stage, cardId: card.id }] })
    }
    case 'swapSlots':
    case 'benchIn':
    case 'moveOrder': {
      if (s.phase !== 'prep') return fail(s, '只有賽前可以調整陣容')
      let team: Team
      if (cmd.type === 'swapSlots') {
        if (!SLOTS.includes(cmd.a) || !SLOTS.includes(cmd.b) || cmd.a === cmd.b) return fail(s, '位置不正確')
        team = swapSlots(s.team, cmd.a, cmd.b)
      } else if (cmd.type === 'benchIn') {
        if (!SLOTS.includes(cmd.slot) || !s.team.bench.includes(cmd.playerId)) return fail(s, '替補沒有這名球員')
        team = clone(s.team)
        const out = team.slots[cmd.slot]
        team.slots[cmd.slot] = cmd.playerId
        team.bench = team.bench.map((id) => (id === cmd.playerId ? out : id))
        if (cmd.slot === 'P') { /* 投手不打擊：打擊順序不變 */ } else team.order = team.order.map((id) => (id === out ? cmd.playerId : id))
      } else {
        const { from, to } = cmd
        if (![from, to].every((i) => Number.isInteger(i) && i >= 0 && i < 4) || from === to) return fail(s, '棒次不正確')
        team = clone(s.team)
        const [id] = team.order.splice(from, 1)
        team.order.splice(to, 0, id)
      }
      const issues = teamIssues(team)
      if (issues.length) return fail(s, issues[0])
      return done({ ...s, team })
    }
    case 'start': {
      if (s.phase !== 'prep') return fail(s, '現在不能開始比賽')
      return done({ ...s, phase: 'battle', battle: { stage: s.stage, attempt: s.attempt, seed: matchSeed(s.runSeed, s.stage, s.attempt) } })
    }
    case 'finish': {
      if (s.phase !== 'battle' || !s.battle) return fail(s, '這場比賽已經結算過了')
      const r = currentMatch(s)!
      const rec: StageRecord = { stage: s.stage, attempt: s.attempt, opponent: r.opponent, seed: r.seed, us: r.us, them: r.them, win: r.win }
      return done({ ...s, phase: 'result', lives: r.win ? s.lives : s.lives - 1, records: [...s.records, rec] })
    }
    case 'next': {
      if (s.phase !== 'result') return fail(s, '現在沒有可以繼續的結果')
      const last = s.records[s.records.length - 1]
      const base = { ...s, battle: null, matchTactics: {} as Tactics }
      if (last.win) {
        if (s.stage >= STAGES) return done({ ...base, phase: 'cleared' })
        const stage = s.stage + 1
        return done({ ...base, stage, attempt: 0, phase: 'draft', draft: { stage, cards: rollDraft(s.runSeed, stage, s.team), picked: null } })
      }
      if (s.lives <= 0) return done({ ...base, phase: 'failed' })
      // 輸了：同一關重試（不重抽卡、陣容與強化保留；本場戰術已用掉）
      return done({ ...base, attempt: s.attempt + 1, phase: 'prep' })
    }
  }
}

/** 存檔內容是否合法（讀檔時用；不合法就拒絕讀取，不嘗試修補） */
export function runIssues(x: unknown): string[] {
  const out: string[] = []
  const s = x as RunState
  if (!s || typeof s !== 'object') return ['不是存檔']
  if (s.version !== RUN_VERSION) return ['存檔版本不支援：' + String(s.version)]
  const int = (v: unknown, lo: number, hi: number) => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
  if (!int(s.runSeed, 0, 0xffffffff)) out.push('runSeed')
  if (!int(s.stage, 1, STAGES)) out.push('stage')
  if (!int(s.lives, 0, START_LIVES)) out.push('lives')
  if (!int(s.attempt, 0, START_LIVES)) out.push('attempt')
  if (!int(s.seq, 0, 1e9)) out.push('seq')
  if (!['draft', 'prep', 'battle', 'result', 'cleared', 'failed'].includes(s.phase)) out.push('phase')
  if (!s.team || !s.team.slots || !Array.isArray(s.team.order) || !Array.isArray(s.team.bench) || typeof s.team.stars !== 'object' || typeof s.team.tactics !== 'object') return [...out, 'team']
  out.push(...teamIssues(s.team))
  if (!s.matchTactics || typeof s.matchTactics !== 'object' || Object.entries(s.matchTactics).some(([k, n]) => !SYNERGY_IDS.includes(k as never) || !Number.isInteger(n))) out.push('matchTactics')
  if (!Array.isArray(s.picks) || !Array.isArray(s.records)) return [...out, 'records']
  if (s.records.some((r) => !int(r?.stage, 1, STAGES) || typeof r.win !== 'boolean' || !int(r.us, 0, 99) || !int(r.them, 0, 99))) out.push('records')
  const losses = s.records.filter((r) => !r.win).length
  if (s.lives !== START_LIVES - losses) out.push('命數與紀錄不符')
  const wins = s.records.filter((r) => r.win).length
  const expectStage = Math.min(STAGES, wins + (s.phase === 'result' && s.records[s.records.length - 1]?.win ? 0 : 1))
  if (s.phase !== 'cleared' && s.stage !== expectStage) out.push('關卡與紀錄不符')
  if (s.phase === 'draft' && (!s.draft || s.draft.stage !== s.stage || s.draft.picked !== null)) out.push('三選一狀態')
  if (s.draft) {
    if (!Array.isArray(s.draft.cards) || s.draft.cards.length !== 3) out.push('三選一卡片')
    else for (const c of s.draft.cards) {
      if (!c || typeof c.id !== 'string' || !['recruit', 'enhance', 'tactic'].includes(c.kind)) out.push('卡片格式')
      else if ((c.kind !== 'tactic' && !PLAYERS[c.playerId ?? '']) || (c.kind === 'tactic' && !SYNERGY_IDS.includes(c.synergy as never))) out.push('卡片內容')
    }
    if (s.draft.picked !== null && !s.draft.cards?.some((c) => c.id === s.draft!.picked)) out.push('選過的卡不在卡組裡')
  }
  if (s.phase === 'battle') {
    if (!s.battle || s.battle.stage !== s.stage || s.battle.attempt !== s.attempt || s.battle.seed !== matchSeed(s.runSeed, s.stage, s.attempt)) out.push('比賽種子不符')
  } else if (s.phase !== 'result' && s.battle) out.push('不該有進行中的比賽')
  if (s.phase === 'result' && !s.records.length) out.push('沒有結果紀錄')
  if (s.phase === 'failed' && s.lives !== 0) out.push('失敗但還有命')
  if (s.phase === 'cleared' && wins !== STAGES) out.push('破關紀錄不符')
  return out
}
