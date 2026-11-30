// V3 快速自動對戰：5 人小隊、3 局、確定性種子。
//
// 可驗證的反事實：每個打席固定抽 7 個亂數（不管結果用不用得到），打席結果是「亂數＋隊伍＋連攜階級」的純函式（resolvePlate）。
// 對每一個生效中的相關連攜，用同一組亂數、把那個連攜拿掉再算一次：
// - 結果不同（種類、出局、得分的跑者、壘包）→ 這個連攜「造成」了這次結果（proven），並附上原本會發生什麼（counterfactual）
// - 結果相同 → 只是「提高了機率」（boosted），畫面不能說成是它造成的
// 得分歸因也用同一個比較：哪些跑者是因為這個連攜才回到本壘（或才站上壘包）。
import { OPPONENTS, PLAYERS, RULES, SYNERGIES, SYNERGY_IDS, SYNERGY_PARAMS, type Opponent, type SynergyId } from './data'
import { effective, hasStar2, slotOf, tiers, type Effective, type Lineup, type SynergyCounts } from './synergy'

export type Side = 'us' | 'them'
export type Cause = 'OF' | 'IF' | 'C'
export type EventKind = 'k' | 'bb' | 'single' | 'double' | 'triple' | 'hr' | 'infieldhit' | 'error' | 'robbed' | 'catch' | 'dp' | 'sacfly' | 'out' | 'steal' | 'caught' | 'ignite'
export type Bases = [boolean, boolean, boolean]

export interface MatchEvent {
  index: number
  inning: number
  half: 'top' | 'bottom'
  /** 1局上、3局下、延長上… */
  label: string
  /** 進攻方（我方後攻） */
  offense: Side
  kind: EventKind
  /** 主要球員：打者；守備事件是接球的人；盜壘是跑者 */
  actor: string
  actorId: string | null
  /** 造成這次結果的連攜（proven 的第一個） */
  synergy: SynergyId | null
  proven: SynergyId[]
  /** 拿掉 synergy 之後原本會怎樣 */
  counterfactual: string | null
  /** 生效中、提高了機率但沒有改變結果的連攜 */
  boosted: SynergyId[]
  /** 我方弱點（外野、內野、捕手）造成對手上壘或推進 */
  cause: Cause | null
  why: string | null
  runs: number
  scored: string[]
  outsBefore: number
  outsAfter: number
  basesBefore: Bases
  basesAfter: Bases
  us: number
  them: number
  text: string
  delta: string
  /** 值得演出的事件 */
  key: boolean
}

export interface RunRecord {
  side: Side
  runner: string
  /** 回到本壘的事件 */
  event: number
  /** 上壘的事件（延長賽的跑者是 -1） */
  reachedAt: number
  /** 我方：這一分途中被證明有作用的連攜 */
  synergies: SynergyId[]
  /** 對手：我方哪個弱點讓這位跑者上壘或推進 */
  cause: Cause | null
}

export interface MatchResult {
  seed: number
  opponent: string
  us: number
  them: number
  win: boolean
  /** 延長後仍平手，比安打數決定 */
  tiebreak: boolean
  events: MatchEvent[]
  runs: RunRecord[]
  tiers: SynergyCounts
  /** 拿掉連攜後結果反而比較好的打席數（不宣稱因果；平衡報告用） */
  adverse: number
}

// ---- 亂數 ----

/** mulberry32：32 位元、確定性 */
export function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x))

// ---- 打席 ----

interface Runner {
  key: number
  name: string
  spd: number
  proven: Set<SynergyId>
  cause: Cause | null
  reachedAt: number
}
type BaseState = [Runner | null, Runner | null, Runner | null]

interface Batter {
  id: string | null
  name: string
  bat: number
  spd: number
  tags: readonly SynergyId[]
}

interface Plan {
  kind: Exclude<EventKind, 'steal' | 'caught' | 'ignite'>
  outs: number
  /** 打者與跑者推進幾個壘；walk＝四壞保送的擠壓推進 */
  advance: 'none' | 'walk' | 1 | 2 | 3 | 4 | 'dp' | 'sacfly'
  ground?: boolean
  fielder?: Effective
  cause?: Cause | null
  /** 速度戰隊 Lv2：一壘安打時二壘跑者直接回本壘 */
  speedScore?: boolean
  /** 逆轉之星 Lv2：點燃時一壘安打的打者直接上二壘 */
  toSecond?: boolean
}

interface PlateCtx {
  offense: Side
  inning: number
  batter: Batter
  bases: BaseState
  outs: number
  ignite: boolean
  hot: boolean
}

interface Env {
  opp: Opponent
  us: { P: Effective; C: Effective; IF: Effective; OF: Effective }
  star2: (id: string) => boolean
  catcherId: string
}

/** 打席結果：只由亂數、情境與連攜階級決定（純函式） */
function resolvePlate(ctx: PlateCtx, d: readonly number[], t: SynergyCounts, env: Env): Plan {
  const isUs = ctx.offense === 'us'
  const { batter } = ctx
  const pit = isUs
    ? env.opp.pitch - (t.eye >= 2 && ctx.inning >= SYNERGY_PARAMS.eye.tier2FromInning ? SYNERGY_PARAMS.eye.tier2PitchDrop : 0)
    : env.us.P.pit - (ctx.inning >= RULES.fatigueInning && t.battery === 0 ? RULES.fatigue : 0)
  const bat = batter.bat + (isUs && ctx.ignite && t.clutch > 0 ? SYNERGY_PARAMS.clutch.batBonus : 0) + (isUs && ctx.hot && t.power >= 2 ? SYNERGY_PARAMS.power.hotBonus : 0)
  const diff = (bat - pit) * RULES.dScale
  let pK = clamp(RULES.strikeout.base + RULES.strikeout.slope * diff, RULES.strikeout.min, RULES.strikeout.max)
  if (!isUs && t.battery > 0) pK *= SYNERGY_PARAMS.battery.strikeoutMult
  if (isUs && t.eye > 0) pK *= SYNERGY_PARAMS.eye.strikeoutMult
  if (isUs && batter.id === 'megane' && env.star2('megane')) pK *= 0.8
  const pBB = isUs && t.eye > 0 ? SYNERGY_PARAMS.eye.walk : RULES.walk
  const pH = clamp(RULES.hit.base + RULES.hit.slope * diff, RULES.hit.min, RULES.hit.max)
  pK = Math.min(pK, 1 - pBB - pH)
  const [r, rType, rHr, rDef, rGround, rOut] = d
  // 區間由壞到好排列並錨定兩端：[三振 | 出局 | 保送 | 安打]。連攜只會移動相鄰的邊界，
  // 所以拿掉一個連攜時，結果只會往一個方向變（例：投捕搭檔只會把「出局」變「三振」，不會把出局變安打）
  if (r < pK) return { kind: 'k', outs: 1, advance: 'none' }
  if (r >= 1 - pH) {
    let pX = clamp(RULES.extraBase.base + RULES.extraBase.slope * (bat - 5), RULES.extraBase.min, RULES.extraBase.max)
    if (isUs && batter.id === 'tora' && env.star2('tora') && ctx.bases.some(Boolean)) pX += 0.15
    if (isUs && t.power >= 1 && batter.tags.includes('power')) pX += SYNERGY_PARAMS.power.taggedExtraBase
    if (isUs && t.power >= 2) pX += SYNERGY_PARAMS.power.tier2ExtraBase
    const hrShare = isUs ? SYNERGY_PARAMS.power.homeRunShare[Math.min(t.power, 2)] : RULES.homeRunShare
    const xbh = rType < pX, hr = xbh && rHr < hrShare
    if (hr) return { kind: 'hr', outs: 0, advance: 4 }
    if (isUs) {
      if (env.opp.gloves && rDef < env.opp.gloves) return { kind: 'robbed', outs: 1, advance: 'none' }
      if (xbh) return { kind: 'double', outs: 0, advance: 2 }
      return { kind: 'single', outs: 0, advance: 1, speedScore: t.speed >= 2, toSecond: ctx.ignite && t.clutch >= 2 }
    }
    const f = xbh ? env.us.OF : env.us.IF
    const wallP = t.wall > 0 ? (f.fit ? SYNERGY_PARAMS.wall.catchFit : SYNERGY_PARAMS.wall.catchMisfit) + (t.wall >= 2 ? SYNERGY_PARAMS.wall.tier2Catch : 0) : 0
    const glove = Math.max(0, (f.def - 5) * RULES.glovePerDef)
    if (rDef < glove + wallP) return { kind: 'catch', outs: 1, advance: 'none', fielder: f }
    if (xbh) {
      const triple = f.def <= RULES.weakOutfield
      return { kind: triple ? 'triple' : 'double', outs: 0, advance: triple ? 3 : 2, cause: f.def <= 5 ? 'OF' : null }
    }
    return { kind: 'single', outs: 0, advance: 1 }
  }
  if (r >= 1 - pH - pBB) return { kind: 'bb', outs: 0, advance: 'walk' }
  const ground = rGround < RULES.groundShare
  if (isUs && ground) {
    const pErr = env.opp.errors ? env.opp.errors + (t.speed > 0 ? SYNERGY_PARAMS.speed.errorBonus : 0) : 0
    if (rOut < pErr) return { kind: 'error', outs: 0, advance: 1, ground }
    const pIH = t.speed > 0 && batter.spd >= SYNERGY_PARAMS.speed.minSpeed ? (env.opp.gloves ? SYNERGY_PARAMS.speed.infieldHitVsGloves : SYNERGY_PARAMS.speed.infieldHit) : 0
    if (rOut < pErr + pIH) return { kind: 'infieldhit', outs: 0, advance: 1, ground }
  }
  if (!isUs && ground && batter.spd >= RULES.oppLegOut.minSpd && env.us.IF.def < RULES.oppLegOut.maxIfDef && rOut < RULES.oppLegOut.chance) {
    return { kind: 'infieldhit', outs: 0, advance: 1, ground, cause: 'IF' }
  }
  if (ground && ctx.bases[0] && ctx.outs < 2) {
    const pDP = !isUs && t.wall >= 2 ? SYNERGY_PARAMS.wall.tier2DoublePlay : RULES.doublePlay
    if (rOut < pDP) return { kind: 'dp', outs: 2, advance: 'dp', ground, fielder: isUs ? undefined : env.us.IF }
  }
  if (!ground && ctx.bases[2] && ctx.outs < 2) return { kind: 'sacfly', outs: 1, advance: 'sacfly', ground }
  return { kind: 'out', outs: 1, advance: 'none', ground }
}

/** 把打席結果套到壘包上：回傳新的壘包與回到本壘的跑者 */
function applyPlan(plan: Plan, bases: BaseState, batter: Runner): { bases: BaseState; scored: Runner[] } {
  const b: BaseState = [...bases] as BaseState
  const scored: Runner[] = []
  const a = plan.advance
  if (a === 'walk') {
    if (b[0]) { if (b[1]) { if (b[2]) scored.push(b[2]); b[2] = b[1] } b[1] = b[0] }
    b[0] = batter
  } else if (a === 'dp') {
    b[0] = null
  } else if (a === 'sacfly') {
    if (b[2]) scored.push(b[2])
    b[2] = null
  } else if (typeof a === 'number') {
    const nb: BaseState = [null, null, null]
    for (let i = 2; i >= 0; i--) {
      const rn = b[i]
      if (!rn) continue
      const n = a === 1 && i === 1 && plan.speedScore ? 2 : a
      const to = i + n
      if (to >= 3) scored.push(rn)
      else nb[to] = rn
    }
    if (a >= 4) scored.push(batter)
    else if (a === 1 && plan.toSecond && !nb[1]) nb[1] = batter
    else nb[a - 1] = batter
    return { bases: nb, scored }
  }
  return { bases: b, scored }
}

const occupancy = (b: BaseState): Bases => [!!b[0], !!b[1], !!b[2]]
/** 進攻方的局面價值：得分最重要，其次是出局數，再來是跑者推進 */
const value = (outs: number, o: { bases: BaseState; scored: Runner[] }) => o.scored.length * 10 - outs * 3 + o.bases.reduce((a, r, i) => a + (r ? i + 1 : 0), 0)
const signature = (plan: Plan, out: { bases: BaseState; scored: Runner[] }) =>
  [plan.kind, plan.outs, out.scored.map((r) => r.key).sort().join(','), out.bases.map((r) => (r ? r.key : '-')).join(',')].join('|')

const OUTCOME: Record<Plan['kind'], string> = {
  k: '被三振', bb: '保送上壘', single: '一壘安打', double: '二壘安打', triple: '三壘安打', hr: '全壘打', infieldhit: '跑成內野安打', error: '對手失誤上壘',
  robbed: '被接走', catch: '被接殺', dp: '打成雙殺', sacfly: '高飛犧牲打', out: '出局',
}
function describeAlt(plan: Plan, runs: number, actualKind: Plan['kind']): string {
  if (plan.kind === actualKind) return runs ? '同樣是' + OUTCOME[plan.kind] + '，但只得 ' + runs + ' 分' : '同樣是' + OUTCOME[plan.kind] + '，但沒有得分'
  const out = plan.kind === 'out' ? (plan.ground ? '滾地出局' : '飛球出局') : OUTCOME[plan.kind]
  return '會是' + out + (runs ? '（' + runs + ' 分）' : '')
}

/** 只檢查跟這個打席有關、而且生效中的連攜 */
const RELEVANT: Record<Side, readonly SynergyId[]> = { us: ['power', 'speed', 'eye', 'clutch'], them: ['wall', 'battery'] }

// ---- 比賽 ----

export function simulate(team: Lineup, opp: Opponent, seed: number): MatchResult {
  const R = rng(seed)
  const t = tiers(team)
  const env: Env = {
    opp,
    us: { P: effective(team, 'P'), C: effective(team, 'C'), IF: effective(team, 'IF'), OF: effective(team, 'OF') },
    star2: (id) => hasStar2(team, id),
    catcherId: team.slots.C,
  }
  const ourBatters: Batter[] = team.order.map((id) => { const e = effective(team, slotOf(team, id)!); return { id, name: e.name, bat: e.bat, spd: e.spd, tags: e.tags } })
  const oppBatters: Batter[] = opp.batters.map((b) => ({ id: null, name: b.name, bat: b.bat, spd: b.spd, tags: [] }))
  const events: MatchEvent[] = []
  const runs: RunRecord[] = []
  const score = { us: 0, them: 0 }
  const next = { us: 0, them: 0 }
  let runnerKey = 0
  let ignited = false
  let adverse = 0

  const push = (e: Omit<MatchEvent, 'index' | 'us' | 'them'>) => {
    const ev = { ...e, index: events.length, us: score.us, them: score.them } as MatchEvent
    events.push(ev)
    return ev
  }
  const lastInning = RULES.innings
  for (let inning = 1; inning <= lastInning + 1; inning++) {
    if (inning > lastInning && score.us !== score.them) break
    for (const half of ['top', 'bottom'] as const) {
      const offense: Side = half === 'top' ? 'them' : 'us'
      if (half === 'bottom' && inning >= lastInning && score.us > score.them) break
      const label = (inning > lastInning ? '延長' : inning + '局') + (half === 'top' ? '上' : '下')
      let outs = 0
      let pas = 0
      let bases: BaseState = [null, null, null]
      let hot = false
      if (inning > lastInning) bases[1] = { key: ++runnerKey, name: '延長跑者', spd: 5, proven: new Set(), cause: null, reachedAt: -1 }
      const ignite = offense === 'us' && inning === lastInning && score.us < score.them && t.clutch > 0 && !ignited
      if (ignite) {
        ignited = true
        const star = ourBatters.find((b) => b.tags.includes('clutch')) ?? ourBatters[0]
        push({ inning, half, label, offense, kind: 'ignite', actor: star.name, actorId: star.id, synergy: 'clutch', proven: ['clutch'], counterfactual: '沒有逆轉之星：不會點燃', boosted: [], cause: null, why: null, runs: 0, scored: [], outsBefore: 0, outsAfter: 0, basesBefore: [false, false, false], basesAfter: [false, false, false], text: '落後進入最後一局——' + star.name + ' 點燃逆轉之星！', delta: '本局全隊打擊 +' + SYNERGY_PARAMS.clutch.batBonus, key: true })
      }
      while (outs < 3 && pas < RULES.maxPlateAppearances) {
        pas++
        const list = offense === 'us' ? ourBatters : oppBatters
        const batter = list[next[offense] % list.length]
        next[offense]++
        const draws = Array.from({ length: 7 }, () => R())
        const ctx: PlateCtx = { offense, inning, batter, bases, outs, ignite, hot }
        const plan = resolvePlate(ctx, draws, t, env)
        const batterRunner: Runner = { key: ++runnerKey, name: batter.name, spd: batter.spd, proven: new Set(), cause: plan.cause ?? null, reachedAt: events.length }
        const out = applyPlan(plan, bases, batterRunner)
        // 反事實：同一組亂數，拿掉一個連攜再算一次
        const proven: SynergyId[] = []
        const boosted: SynergyId[] = []
        let counterfactual: string | null = null
        const credited = new Map<number, Set<SynergyId>>()
        // 這個結果對連攜擁有者是不是好事（我方進攻：沒出局或得分；對手進攻：出局且沒失分）
        const favorable = offense === 'us' ? plan.outs === 0 || out.scored.length > 0 : plan.outs > 0 && out.scored.length === 0
        for (const k of RELEVANT[offense]) {
          if (t[k] === 0) continue
          const alt = resolvePlate(ctx, draws, { ...t, [k]: 0 }, env)
          const altOut = applyPlan(alt, bases, batterRunner)
          if (signature(alt, altOut) === signature(plan, out)) { if (favorable) boosted.push(k); continue }
          // 只有「對擁有這個連攜的一方比較好」才算它造成的；變差的（例：選球讓三振變成雙殺）不宣稱任何因果
          // 局面價值一樣時（例：飛球出局變三振、保送變一壘安打），只有「三振取代其他出局」算防守連攜的成果
          const gain = (offense === 'us' ? 1 : -1) * (value(plan.outs, out) - value(alt.outs, altOut))
          if (gain < 0) { adverse++; continue }
          if (gain === 0 && !(offense === 'them' && plan.kind === 'k')) continue
          proven.push(k)
          if (!counterfactual) counterfactual = '沒有' + SYNERGIES[k].name + '：' + describeAlt(alt, altOut.scored.length, plan.kind)
          // 因為這個連攜才回到本壘、才站上壘包的跑者
          const altScored = new Set(altOut.scored.map((r) => r.key))
          const altOn = new Set(altOut.bases.filter(Boolean).map((r) => r!.key))
          for (const rn of out.scored) if (!altScored.has(rn.key)) (credited.get(rn.key) ?? credited.set(rn.key, new Set()).get(rn.key)!).add(k)
          for (const rn of out.bases) if (rn && !altOn.has(rn.key) && !altScored.has(rn.key)) rn.proven.add(k)
        }
        const basesBefore = occupancy(bases)
        const outsBefore = outs
        outs += plan.outs
        bases = out.bases
        score[offense] += out.scored.length
        for (const rn of out.scored) {
          const syn = new Set([...rn.proven, ...(credited.get(rn.key) ?? [])])
          runs.push({ side: offense, runner: rn.name, event: events.length, reachedAt: rn.reachedAt, synergies: SYNERGY_IDS.filter((k) => syn.has(k)), cause: offense === 'them' ? rn.cause ?? plan.cause ?? null : null })
        }
        const synergy = proven[0] ?? null
        const actor = plan.kind === 'catch' || (plan.kind === 'dp' && offense === 'them') ? plan.fielder! : null
        const pName = env.us.P.name
        const nm = batter.name
        const text = ({
          k: offense === 'them' ? pName + ' 三振 ' + nm + (synergy ? '！' : '') : nm + ' 被三振',
          bb: nm + ' 保送上壘',
          single: nm + ' 一壘安打', double: nm + ' 二壘安打', triple: nm + ' 三壘安打', hr: nm + ' 全壘打！',
          infieldhit: nm + ' 滾地球——跑成內野安打' + (synergy ? '！' : ''), error: nm + ' 滾地球——' + opp.short + '失誤上壘',
          robbed: nm + ' 的強勁擊球被' + opp.short + '接走', catch: (actor?.name ?? '') + ' 美技接殺 ' + nm + '！',
          dp: offense === 'them' ? (actor?.name ?? '') + ' 雙殺！' : nm + ' 打成雙殺', sacfly: nm + ' 高飛犧牲打', out: nm + (plan.ground ? ' 滾地出局' : ' 飛球出局'),
        } as Record<Plan['kind'], string>)[plan.kind] + (!out.scored.length ? '' : plan.kind === 'hr' ? (out.scored.length > 1 ? '（' + out.scored.length + ' 分）' : '') : '，' + out.scored.length + ' 分')
        const delta = out.scored.length ? '+' + out.scored.length + ' 分'
          : plan.kind === 'catch' || plan.kind === 'robbed' ? '安打變出局'
          : plan.outs ? '出局 +' + plan.outs
          : (plan.kind === 'infieldhit' || plan.kind === 'error') && synergy ? '出局變上壘' : '跑者上壘'
        const why = plan.cause === 'OF' ? '我方外野守備弱（' + env.us.OF.name + ' 守備 ' + env.us.OF.def + '），長打擋不住'
          : plan.cause === 'IF' ? '我方內野不夠快（' + env.us.IF.name + ' 守備 ' + env.us.IF.def + '）'
          : plan.kind === 'robbed' ? '對手是防守型' : null
        push({
          inning, half, label, offense, kind: plan.kind, actor: actor ? actor.name : offense === 'them' && plan.kind === 'k' ? pName : nm,
          actorId: actor ? actor.id : offense === 'them' && plan.kind === 'k' ? env.us.P.id : batter.id,
          synergy, proven, counterfactual, boosted, cause: plan.cause ?? null, why,
          runs: out.scored.length, scored: out.scored.map((r) => r.name), outsBefore, outsAfter: Math.min(outs, 3), basesBefore, basesAfter: occupancy(bases), text, delta,
          key: proven.length > 0 || out.scored.length > 0 || ['hr', 'catch', 'dp', 'robbed'].includes(plan.kind) || (offense === 'them' && !!plan.cause),
        })
        hot = offense === 'us' && plan.kind === 'hr'
        // 再見：我方後攻在最後一局（含延長）超前就結束
        if (offense === 'us' && inning >= lastInning && score.us > score.them) break
        // 盜壘：一壘有人、二壘空著
        const rs = R()
        const rn = bases[0]
        if (outs < 3 && rn && !bases[1]) {
          const natural = rn.spd >= RULES.stealNatural
          const viaSpeed = offense === 'us' && !natural && t.speed > 0 && rn.spd >= SYNERGY_PARAMS.speed.minSpeed
          if (natural || viaSpeed) {
            const cDef = offense === 'us' ? opp.def : env.us.C.def
            let p = clamp(RULES.steal.base + RULES.steal.slope * (rn.spd - cDef), RULES.steal.min, RULES.steal.max)
            if (offense === 'them' && env.catcherId === 'tetsu' && env.star2('tetsu')) p -= 0.4
            if (offense === 'us' && rn.name === PLAYERS.wind.name && env.star2('wind')) p = 1
            const ok = rs < p
            const before = occupancy(bases), oBefore = outs
            if (!ok && viaSpeed) adverse++
            if (ok) { bases = [null, rn, bases[2]]; if (viaSpeed) rn.proven.add('speed'); if (offense === 'them' && cDef < 7) rn.cause = rn.cause ?? 'C' }
            else { bases = [null, null, bases[2]]; outs++ }
            push({
              inning, half, label, offense, kind: ok ? 'steal' : 'caught', actor: ok || offense === 'us' ? rn.name : env.us.C.name, actorId: ok || offense === 'us' ? null : env.us.C.id,
              synergy: viaSpeed && ok ? 'speed' : null, proven: viaSpeed && ok ? ['speed'] : [], counterfactual: viaSpeed && ok ? '沒有速度戰隊：不會起跑，留在一壘' : null, boosted: [],
              cause: ok && offense === 'them' && cDef < 7 ? 'C' : null, why: ok && offense === 'them' && cDef < 7 ? '我方捕手 ' + env.us.C.name + ' 守備 ' + cDef + '，擋不住盜壘' : null,
              runs: 0, scored: [], outsBefore: oBefore, outsAfter: Math.min(outs, 3), basesBefore: before, basesAfter: occupancy(bases),
              text: ok ? rn.name + ' 盜上二壘！' : offense === 'us' ? rn.name + ' 盜壘失敗' : env.us.C.name + ' 阻殺 ' + rn.name + '！', delta: ok ? '跑者進到得分位置' : '出局 +1',
              key: viaSpeed || (offense === 'them' && (!ok || cDef < 7)),
              // 速度戰隊讓他起跑但失敗：結果變差，不宣稱是連攜「造成」的
            })
          }
        }
      }
    }
    if (inning >= lastInning && score.us !== score.them) break
  }
  let win = score.us > score.them
  let tiebreak = false
  if (score.us === score.them) {
    const hits = (s: Side) => events.filter((e) => e.offense === s && ['single', 'double', 'triple', 'hr', 'infieldhit'].includes(e.kind)).length
    win = hits('us') >= hits('them')
    tiebreak = true
  }
  return { seed, opponent: opp.id, us: score.us, them: score.them, win, tiebreak, events, runs, tiers: t, adverse }
}

/** 從事件紀錄重算比分與出局，檢查結果與事件一致（測試與存檔恢復時用） */
export function verifyEvents(res: MatchResult): string[] {
  const out: string[] = []
  const s = { us: 0, them: 0 }
  let prev: MatchEvent | null = null
  for (const e of res.events) {
    s[e.offense] += e.runs
    if (e.us !== s.us || e.them !== s.them) out.push(e.index + '：比分跟事件累計不符')
    if (e.scored.length !== e.runs) out.push(e.index + '：得分人數不符')
    if (e.outsAfter < e.outsBefore || e.outsAfter > 3) out.push(e.index + '：出局數不合理')
    if (prev && prev.label === e.label && e.outsBefore !== prev.outsAfter) out.push(e.index + '：出局數不連續')
    if (e.synergy && !e.proven.includes(e.synergy)) out.push(e.index + '：連攜沒有被證明')
    if (e.proven.length && !e.counterfactual) out.push(e.index + '：缺少反事實說明')
    prev = e
  }
  if (s.us !== res.us || s.them !== res.them) out.push('最終比分與事件不符')
  const runCount = { us: res.runs.filter((r) => r.side === 'us').length, them: res.runs.filter((r) => r.side === 'them').length }
  if (runCount.us !== res.us || runCount.them !== res.them) out.push('得分紀錄與比分不符')
  for (const r of res.runs) if (!res.events[r.event] || !res.events[r.event].scored.includes(r.runner)) out.push('得分紀錄找不到對應事件：' + r.runner)
  return out
}

export const opponentOf = (id: string) => OPPONENTS.find((o) => o.id === id)!
