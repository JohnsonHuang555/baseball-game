// V3 征途狀態機：三選一 → 賽前（陣容） → 比賽 → 結果 → 下一關／重試／破關／失敗
// 每個指令都是純函式：(狀態, 指令) → 新狀態或錯誤。用目前的 phase 擋住重複或過期的請求（選卡只能一次、結算只能一次）
import { BAT_SLOTS, BENCH_LIMIT, OPPONENTS, PLAYERS, SLOTS, STAGES, START_LIVES, START_TEAM, SYNERGY_IDS, type Slot } from '../domain/data'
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

const isObj = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === 'object' && !Array.isArray(v)
const isInt = (v: unknown, lo: number, hi: number): v is number => Number.isInteger(v) && (v as number) >= lo && (v as number) <= hi
const isStr = (v: unknown): v is string => typeof v === 'string'
/** 戰術加成：只接受已知連攜、0～3 的整數（測試用的負數隔離不是合法存檔） */
const MAX_TACTIC = 3
function tacticsIssues(v: unknown, label: string): string[] {
  if (!isObj(v)) return [label + ' 格式']
  return Object.entries(v).filter(([k, n]) => !SYNERGY_IDS.includes(k as never) || !isInt(n, 0, MAX_TACTIC)).map(([k]) => label + ' 不合法：' + k)
}
function cardIssues(c: unknown): string[] {
  if (!isObj(c)) return ['卡片格式']
  const out: string[] = []
  if (!isStr(c.id) || !isStr(c.title) || !isStr(c.help) || !isStr(c.next)) out.push('卡片文字')
  if (!['recruit', 'enhance', 'tactic'].includes(c.kind as string)) out.push('卡片種類')
  if (!['N', 'R', 'E'].includes(c.rarity as string)) out.push('卡片稀有度')
  if (c.scope !== 'run' && c.scope !== 'match') out.push('卡片持續時間')
  if (c.kind === 'tactic') { if (!SYNERGY_IDS.includes(c.synergy as never) || !isInt(c.amount, 1, MAX_TACTIC)) out.push('戰術卡內容') }
  else if (!isStr(c.playerId) || !PLAYERS[c.playerId]) out.push('卡片球員')
  return out
}

/**
 * 存檔內容是否合法（讀檔與寫入前都會檢查）。對任何 JSON 值都只回傳問題清單、不會拋出例外；
 * 不合法就拒絕讀取，不嘗試修補
 */
export function runIssues(x: unknown): string[] {
  try { return runIssuesUnsafe(x) } catch (e) { return ['存檔格式錯誤：' + (e instanceof Error ? e.message : String(e))] }
}

function runIssuesUnsafe(x: unknown): string[] {
  if (!isObj(x)) return ['不是存檔']
  if (x.version !== RUN_VERSION) return ['存檔版本不支援：' + String(x.version)]
  const out: string[] = []
  // ---- 欄位格式 ----
  if (!isInt(x.runSeed, 0, 0xffffffff)) out.push('runSeed')
  if (!isInt(x.stage, 1, STAGES)) out.push('stage')
  if (!isInt(x.lives, 0, START_LIVES)) out.push('lives')
  if (!isInt(x.attempt, 0, START_LIVES - 1)) out.push('attempt')
  if (!isInt(x.seq, 0, 1e9)) out.push('seq')
  if (!['draft', 'prep', 'battle', 'result', 'cleared', 'failed'].includes(x.phase as string)) out.push('phase')
  const t = x.team
  if (!isObj(t)) out.push('team')
  else {
    const slots = t.slots
    if (!isObj(slots) || Object.keys(slots).length !== SLOTS.length || SLOTS.some((k) => !isStr(slots[k]) || !PLAYERS[slots[k] as string])) out.push('team.slots')
    if (!Array.isArray(t.order) || t.order.length !== 4 || t.order.some((id) => !isStr(id) || !PLAYERS[id])) out.push('team.order')
    if (!Array.isArray(t.bench) || t.bench.length > BENCH_LIMIT || t.bench.some((id) => !isStr(id) || !PLAYERS[id])) out.push('team.bench')
    if (!isObj(t.stars) || Object.entries(t.stars).some(([id, n]) => !PLAYERS[id] || !isInt(n, 1, 3))) out.push('team.stars')
    out.push(...tacticsIssues(t.tactics, 'team.tactics'))
  }
  out.push(...tacticsIssues(x.matchTactics, 'matchTactics'))
  const d = x.draft
  if (!isObj(d)) out.push('draft')
  else {
    if (!isInt(d.stage, 1, STAGES)) out.push('draft.stage')
    if (!Array.isArray(d.cards) || d.cards.length !== 3) out.push('draft.cards')
    else {
      out.push(...d.cards.flatMap(cardIssues))
      if (new Set(d.cards.map((c) => (isObj(c) ? c.id : null))).size !== 3) out.push('draft.cards 重複')
    }
    if (d.picked !== null && !isStr(d.picked)) out.push('draft.picked')
  }
  if (!Array.isArray(x.picks) || x.picks.some((p) => !isObj(p) || !isInt(p.stage, 1, STAGES) || !isStr(p.cardId))) out.push('picks')
  if (!Array.isArray(x.records) || x.records.some((r) => !isObj(r) || !isInt(r.stage, 1, STAGES) || !isInt(r.attempt, 0, START_LIVES - 1) || !isStr(r.opponent) || !isInt(r.seed, 0, 0xffffffff) || !isInt(r.us, 0, 99) || !isInt(r.them, 0, 99) || typeof r.win !== 'boolean')) out.push('records')
  if (x.battle !== null && (!isObj(x.battle) || !isInt(x.battle.stage, 1, STAGES) || !isInt(x.battle.attempt, 0, START_LIVES - 1) || !isInt(x.battle.seed, 0, 0xffffffff))) out.push('battle')
  if (out.length) return out

  // ---- 欄位之間的一致性（到這裡格式都已確認） ----
  const s = x as unknown as RunState
  out.push(...teamIssues(s.team))
  // 比賽紀錄必須是一條合法的時間線：同一關 attempt 從 0 連續、贏了才換下一關、命用完就停
  let stage = 1, attempt = 0, losses = 0, wins = 0
  for (const r of s.records) {
    if (stage > STAGES || losses >= START_LIVES) { out.push('征途結束後還有比賽紀錄'); break }
    if (r.stage !== stage || r.attempt !== attempt) { out.push('比賽紀錄順序不合法'); break }
    if (r.opponent !== opponentFor(r.stage).id) out.push('比賽紀錄的對手不符')
    if (r.seed !== matchSeed(s.runSeed, r.stage, r.attempt)) out.push('比賽紀錄的種子不符')
    if ((r.us > r.them && !r.win) || (r.us < r.them && r.win)) out.push('比賽紀錄的勝負與比分不符')
    if (r.win) { wins++; stage++; attempt = 0 } else { losses++; attempt++ }
  }
  if (out.length) return out
  if (s.lives !== START_LIVES - losses) out.push('命數與敗場不符')
  const last = s.records[s.records.length - 1]
  const draft = s.draft!
  if (draft.stage !== s.stage) out.push('三選一的關卡不符')
  // 選卡紀錄：第 1～n 關各一次，最後一次必須是目前卡組裡被選的那張
  const picksExpected = s.phase === 'draft' ? s.stage - 1 : s.stage
  if (s.picks.length !== picksExpected || s.picks.some((p, i) => p.stage !== i + 1)) out.push('選卡紀錄與關卡不符')
  if (draft.picked !== null) {
    if (!draft.cards.some((c) => c.id === draft.picked)) out.push('選過的卡不在卡組裡')
    if (s.picks[s.picks.length - 1]?.cardId !== draft.picked) out.push('選卡紀錄與卡組不符')
  }
  const battleOk = (b: RunState['battle']) => !!b && b.stage === s.stage && b.attempt === s.attempt && b.seed === matchSeed(s.runSeed, s.stage, s.attempt)
  switch (s.phase) {
    case 'draft':
      if (s.stage !== stage || attempt !== 0 || s.attempt !== 0) out.push('三選一的關卡與紀錄不符')
      if (draft.picked !== null) out.push('三選一已經選過')
      if (s.battle) out.push('不該有進行中的比賽')
      if (Object.keys(s.matchTactics).length) out.push('三選一前不該有本場戰術')
      break
    case 'prep':
    case 'battle':
      if (s.stage !== stage || s.attempt !== attempt) out.push('關卡與紀錄不符')
      if (draft.picked === null) out.push('還沒選卡')
      if (s.phase === 'prep' && s.battle) out.push('不該有進行中的比賽')
      if (s.phase === 'battle' && !battleOk(s.battle)) out.push('比賽種子不符')
      break
    case 'result': {
      if (!last) { out.push('沒有結果紀錄'); break }
      if (s.stage !== last.stage || s.attempt !== last.attempt) out.push('結果與關卡不符')
      if (!battleOk(s.battle)) out.push('結果的比賽種子不符')
      else {
        // 結果必須是這支隊伍、這個種子真的打出來的那場
        const r = simulate(lineupOf(s), opponentFor(s.stage), s.battle!.seed)
        if (r.us !== last.us || r.them !== last.them || r.win !== last.win) out.push('結果與重算的比賽不符')
      }
      break
    }
    case 'cleared':
      if (wins !== STAGES || !last?.win || s.stage !== STAGES) out.push('破關紀錄不符')
      if (s.battle) out.push('不該有進行中的比賽')
      break
    case 'failed':
      if (s.lives !== 0 || !last || last.win || s.stage !== stage) out.push('失敗紀錄不符')
      if (s.battle) out.push('不該有進行中的比賽')
      break
  }
  return out
}
