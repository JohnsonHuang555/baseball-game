// Presentation Adapter：把播放的拍（Beat）轉成「場景」——角色站位、球的路徑、跑者移動、橫幅、何時更新記分板。
// 純函式、只讀事件資料；不改變任何比賽結果，也不讓動畫決定結果。
// 比分、出局、壘包一律來自正式事件：揭曉（reveal）之前顯示事件前的狀態，揭曉時換成事件後的狀態。
import { SYNERGIES, type SynergyId } from '../../domain/data'
import type { Beat } from '../../domain/playback'
import type { Bases, MatchEvent } from '../../domain/sim'

export type AnimationKind =
  | 'strikeout' | 'walk' | 'hit' | 'home-run' | 'catch' | 'double-play' | 'out' | 'sacfly'
  | 'steal' | 'caught-stealing' | 'ignite' | 'summary' | 'final' | 'generic'
export type ActorId = 'P' | 'C' | 'B' | 'IF' | 'OF'
export type Pose = 'idle' | 'ready' | 'windup' | 'throw' | 'swing' | 'miss' | 'take' | 'reach' | 'dive' | 'run' | 'slide' | 'cheer' | 'sad'
export interface Pt { x: number; y: number }
export interface Board { label: string; us: number; them: number; outs: number; bases: Bases }
export interface Runner { id: string; at: Pt; out?: boolean; home?: boolean }
export interface Banner { text: string; tone: 'good' | 'bad' | 'neutral' | 'synergy' | 'big'; sub?: string }
export type Sprite = { kind: 'player'; id: string } | { kind: 'opp' }
export type StepId = 'tension' | 'windup' | 'pitch' | 'contact' | 'flight' | 'field' | 'throw' | 'run' | 'jump' | 'slide' | 'reveal' | 'celebrate' | 'hold' | 'show'

export interface Step {
  id: StepId
  /** ×1 的長度（毫秒） */
  ms: number
  /** 球：位置（百分比座標）；null＝看不到；沒寫＝維持上一步 */
  ball?: { at: Pt; arc?: boolean } | null
  poses?: Partial<Record<ActorId, Pose>>
  /** 守備者移動（撲接） */
  move?: Partial<Record<ActorId, Pt>>
  runners?: Runner[]
  /** 這一步開始時記分板換成事件後的狀態 */
  reveal?: boolean
  banner?: Banner | null
  /** 連攜發動特效（只有 proven 才會設定） */
  synergy?: SynergyId
  /** 強調參與連攜的球員 */
  highlight?: ActorId[]
  /** 強調參與連攜的跑者 */
  highlightRunners?: string[]
  /** 字幕換成完整結果 */
  caption?: boolean
  confetti?: boolean
}

export interface Caption {
  /** 揭曉前的字幕（不先爆雷） */
  pre: string
  title: string
  delta: string
  synergy: SynergyId | null
  counterfactual: string | null
  boosted: SynergyId[]
  why: string | null
}

export interface Scene {
  kind: AnimationKind
  /** 這一拍屬於哪一方的進攻；摘要與終局是 null */
  offense: 'us' | 'them' | null
  /** 逆轉、超前、再見等關鍵時刻 */
  moment: 'walkoff' | 'comeback' | 'go-ahead' | 'lost-lead' | null
  before: Board
  after: Board
  actors: Record<ActorId, { sprite: Sprite; at: Pt } | null>
  steps: Step[]
  caption: Caption
  /** ×1 的總長度 */
  ms: number
}

/** 球場座標（百分比，左上為 0,0） */
export const SPOT = {
  home: { x: 50, y: 86 }, b1: { x: 73, y: 63 }, b2: { x: 50, y: 41 }, b3: { x: 27, y: 63 },
  mound: { x: 50, y: 62 }, batter: { x: 43, y: 83 }, catcher: { x: 50, y: 93 },
  IF: { x: 62, y: 48 }, OF: { x: 50, y: 15 },
  leftGap: { x: 22, y: 30 }, rightGap: { x: 80, y: 26 }, deepLeft: { x: 13, y: 16 }, overFence: { x: 30, y: -8 },
  infield: { x: 60, y: 56 }, mitt: { x: 50, y: 91 }, lowBall: { x: 54, y: 92 },
} as const
const BASES = [SPOT.b1, SPOT.b2, SPOT.b3, SPOT.home]
const BASE_NAME = ['一壘', '二壘', '三壘']

export interface SceneContext {
  /** 我方守備的人（防守時用） */
  defense: Partial<Record<'P' | 'C' | 'IF' | 'OF', string>>
  oppShort: string
  /** 整場最後一個事件的 index（判斷再見） */
  lastIndex: number
}

const near = (p: Pt, dx: number, dy: number): Pt => ({ x: p.x + dx, y: p.y + dy })
const basesText = (b: Bases) => (b.some(Boolean) ? b.map((x, i) => (x ? BASE_NAME[i] : '')).filter(Boolean).join('、') + '有人' : '壘上無人')

function boardsOf(e: MatchEvent): { before: Board; after: Board } {
  return {
    before: { label: e.label, us: e.us - (e.offense === 'us' ? e.runs : 0), them: e.them - (e.offense === 'them' ? e.runs : 0), outs: e.outsBefore, bases: e.basesBefore },
    after: { label: e.label, us: e.us, them: e.them, outs: e.outsAfter, bases: e.basesAfter },
  }
}

const lead = (b: Board) => Math.sign(b.us - b.them)
/** 這一拍是不是改變領先的關鍵時刻（只看正式比分） */
export function momentOf(e: MatchEvent, isLast: boolean, win: boolean): Scene['moment'] {
  if (!e.runs) return null
  const { before, after } = boardsOf(e)
  if (isLast && e.offense === 'us' && win && after.us > after.them && before.us <= before.them) return 'walkoff'
  if (lead(after) === lead(before) || lead(after) === 0) return null
  if (e.offense === 'us') return lead(before) < 0 ? 'comeback' : 'go-ahead'
  return 'lost-lead'
}

/** 依事件決定跑者怎麼動：先照推進數移動，揭曉時再對齊正式的壘包 */
function runnerPlan(e: MatchEvent, advance: number | 'walk' | 'sacfly' | 'dp' | 'none'): { run: Runner[]; final: Runner[] } {
  const before = e.basesBefore
  const tokens = before.map((on, i) => (on ? { id: 'r' + i, base: i } : null)).filter(Boolean) as { id: string; base: number }[]
  const moved: { id: string; base: number; out?: boolean }[] = []
  if (advance === 'walk') {
    let push = true
    for (let i = 0; i < 3; i++) {
      const t = tokens.find((x) => x.base === i)
      if (t && push) moved.push({ id: t.id, base: i + 1 }); else { if (t) moved.push({ id: t.id, base: i }); push = push && !!t }
    }
    moved.push({ id: 'rb', base: 0 })
  } else if (advance === 'sacfly') {
    for (const t of tokens) moved.push({ id: t.id, base: t.base === 2 ? 3 : t.base })
  } else if (advance === 'dp') {
    for (const t of tokens) moved.push({ id: t.id, base: t.base, out: t.base === 0 })
  } else if (advance === 'none') {
    for (const t of tokens) moved.push({ id: t.id, base: t.base })
  } else {
    for (const t of tokens) moved.push({ id: t.id, base: Math.min(3, t.base + advance) })
    moved.push({ id: 'rb', base: Math.min(3, advance - 1) })
  }
  // 得分人數以正式事件為準：多跑回來的人退回三壘，少的話把最前面的跑者送回本壘
  let home = moved.filter((m) => m.base === 3 && !m.out).length
  for (const m of [...moved].sort((a, b) => a.base - b.base)) if (home > e.runs && m.base === 3 && !m.out) { m.base = 2; home-- }
  for (const m of [...moved].sort((a, b) => b.base - a.base)) if (home < e.runs && m.base < 3 && !m.out) { m.base = 3; home++ }
  const run = moved.map((m) => ({ id: m.id, at: BASES[m.base], out: m.out, home: m.base === 3 }))
  // 揭曉：完全照正式壘包（沿用移動後在那個壘上的跑者，沒有的才新增）
  const final: Runner[] = []
  e.basesAfter.forEach((on, i) => {
    if (!on) return
    const m = moved.find((x) => x.base === i && !x.out && !final.some((f) => f.id === x.id))
    final.push({ id: m ? m.id : 'n' + i, at: BASES[i] })
  })
  return { run, final }
}

/** 參與連攜的球員（畫面上要強調的人） */
export function participants(k: SynergyId, e: MatchEvent): ActorId[] {
  switch (k) {
    case 'power': case 'eye': case 'clutch': return ['B']
    case 'speed': return e.kind === 'steal' ? [] : ['B']
    case 'wall': return e.kind === 'dp' ? ['IF'] : ['IF', 'OF']
    case 'battery': return ['P', 'C']
  }
}

const ADVANCE: Partial<Record<MatchEvent['kind'], number>> = { single: 1, infieldhit: 1, error: 1, double: 2, triple: 3, hr: 4 }
const HIT_TARGET: Partial<Record<MatchEvent['kind'], Pt>> = { single: SPOT.leftGap, double: SPOT.rightGap, triple: SPOT.deepLeft, infieldhit: SPOT.infield, error: SPOT.infield }

function eventScene(e: MatchEvent, isLast: boolean, win: boolean, ctx: SceneContext): Scene {
  const { before, after } = boardsOf(e)
  const weBat = e.offense === 'us'
  const oppSprite: Sprite = { kind: 'opp' }
  const def = (slot: 'P' | 'C' | 'IF' | 'OF'): Sprite => (weBat ? oppSprite : ctx.defense[slot] ? { kind: 'player', id: ctx.defense[slot]! } : oppSprite)
  const batterSprite: Sprite = weBat && e.actorId && e.kind !== 'steal' && e.kind !== 'caught' && e.kind !== 'ignite' ? { kind: 'player', id: e.actorId } : weBat ? { kind: 'opp' } : oppSprite
  const actors: Scene['actors'] = {
    P: { sprite: def('P'), at: SPOT.mound }, C: { sprite: def('C'), at: SPOT.catcher }, IF: { sprite: def('IF'), at: SPOT.IF }, OF: { sprite: def('OF'), at: SPOT.OF },
    B: e.kind === 'steal' || e.kind === 'caught' || e.kind === 'ignite' ? null : { sprite: weBat ? batterSprite : oppSprite, at: SPOT.batter },
  }
  const moment = momentOf(e, isLast, win)
  const good = (forOffense: boolean) => (weBat === forOffense ? 'good' : 'bad') as Banner['tone']
  const startRunners: Runner[] = e.basesBefore.map((on, i) => (on ? { id: 'r' + i, at: BASES[i] } : null)).filter(Boolean) as Runner[]
  const steps: Step[] = []
  const caption: Caption = {
    pre: `${e.label}・${weBat ? '我方進攻' : ctx.oppShort + '進攻'}`, title: e.text, delta: e.delta,
    synergy: e.synergy, counterfactual: e.counterfactual, boosted: e.key ? e.boosted : [], why: e.why,
  }
  if (moment && moment !== 'lost-lead') {
    const diff = before.us - before.them
    steps.push({ id: 'tension', ms: 700, runners: startRunners, ball: null, banner: { text: '關鍵時刻', tone: 'big', sub: `${e.label}・${diff < 0 ? '落後 ' + -diff + ' 分' : diff === 0 ? '平手' : '領先 ' + diff + ' 分'}・${before.outs} 出局・${basesText(before.bases)}` } })
  }
  const pitch = (): void => {
    steps.push({ id: 'windup', ms: 300, runners: steps.length ? undefined : startRunners, ball: { at: near(SPOT.mound, 2, -3) }, poses: { P: 'windup', B: 'ready', C: 'ready' }, banner: null })
    steps.push({ id: 'pitch', ms: 320, ball: { at: SPOT.home }, poses: { P: 'throw' } })
  }
  // 連攜演出規則：只有 proven 才有徽章、特效、強調球員，並稍微延長；boosted 只在字幕輕提示；沒有連攜就是一般演出
  const syn = e.synergy ?? undefined
  const reveal = (banner: Banner | null, extra: Partial<Step> = {}): void => {
    steps.push({ id: 'reveal', ms: syn ? 1000 : 620, reveal: true, caption: true, banner, ...(syn ? { synergy: syn, highlight: participants(syn, e) } : {}), ...extra })
  }
  let kind: AnimationKind = 'generic'
  switch (e.kind) {
    case 'k':
      kind = 'strikeout'
      pitch()
      steps.push({ id: 'contact', ms: 260, ball: { at: SPOT.mitt }, poses: { B: (e.index % 3 === 0 ? 'take' : 'miss') as Pose, C: 'reach' } })
      reveal({ text: '三振！', tone: good(false) }, { poses: { B: 'sad', P: weBat ? 'idle' : 'cheer' }, ball: null })
      break
    case 'bb': {
      kind = 'walk'
      pitch()
      const r = runnerPlan(e, 'walk')
      steps.push({ id: 'contact', ms: 240, ball: { at: SPOT.lowBall }, poses: { B: 'take', C: 'reach' } })
      steps.push({ id: 'run', ms: 520, ball: null, runners: r.run, poses: { B: 'run' } })
      reveal({ text: '保送', tone: 'neutral' }, { runners: r.final })
      break
    }
    case 'hr': {
      kind = 'home-run'
      pitch()
      const r = runnerPlan(e, 4)
      steps.push({ id: 'contact', ms: 220, poses: { B: 'swing' }, ball: { at: near(SPOT.home, -4, -8) } })
      steps.push({ id: 'flight', ms: 820, ball: { at: SPOT.overFence, arc: true }, poses: { OF: 'reach' }, move: { OF: near(SPOT.OF, -8, -4) } })
      steps.push({ id: 'run', ms: 700, ball: null, banner: { text: e.runs >= 4 ? '滿貫全壘打！' : '全壘打！', tone: good(true), sub: e.runs > 1 ? e.runs + ' 分打點' : undefined }, runners: r.run, poses: { B: 'run', OF: weBat ? 'sad' : 'idle' } })
      reveal(null, { runners: r.final, confetti: weBat })
      break
    }
    case 'single': case 'double': case 'triple': case 'infieldhit': case 'error': {
      kind = 'hit'
      pitch()
      const r = runnerPlan(e, ADVANCE[e.kind]!)
      const target = HIT_TARGET[e.kind]!
      const fielder: ActorId = e.kind === 'infieldhit' || e.kind === 'error' ? 'IF' : 'OF'
      steps.push({ id: 'contact', ms: 200, poses: { B: 'swing' }, ball: { at: near(SPOT.home, 0, -6) } })
      steps.push({ id: 'flight', ms: 460, ball: { at: target, arc: fielder === 'OF' }, move: { [fielder]: near(target, 4, 4) }, poses: { [fielder]: 'run' } })
      steps.push({ id: 'run', ms: 560, runners: r.run, poses: { B: 'run', [fielder]: e.kind === 'error' ? 'sad' : 'throw' }, ball: { at: SPOT.b2 } })
      const banner: Banner | null = e.kind === 'infieldhit' ? { text: '內野安打！', tone: good(true) } : e.kind === 'error' ? { text: '失誤！', tone: good(true) } : e.kind === 'triple' ? { text: '三壘安打！', tone: good(true) } : e.kind === 'double' ? { text: '二壘安打', tone: good(true) } : e.runs ? { text: '安打得分', tone: good(true) } : null
      reveal(banner, { runners: r.final, ball: null })
      break
    }
    case 'catch': case 'robbed': {
      kind = 'catch'
      pitch()
      const r = runnerPlan(e, 'none')
      // 接球的人：我方守備看是誰；對手守備沒有個別球員，依事件交替內外野
      const fielder: ActorId = !weBat && e.actorId === ctx.defense.IF ? 'IF' : !weBat ? 'OF' : e.index % 2 ? 'IF' : 'OF'
      const spot = fielder === 'IF' ? near(SPOT.IF, -12, 4) : near(SPOT.OF, 16, 4)
      steps.push({ id: 'contact', ms: 200, poses: { B: 'swing' }, ball: { at: near(SPOT.home, 0, -6) } })
      steps.push({ id: 'flight', ms: 480, ball: { at: spot, arc: fielder === 'OF' }, poses: { [fielder]: 'run', B: 'run' }, move: { [fielder]: near(spot, 5, 2) } })
      steps.push({ id: 'field', ms: 360, poses: { [fielder]: 'dive' }, move: { [fielder]: spot } })
      reveal({ text: e.kind === 'catch' ? '美技接殺！' : '被接走…', tone: good(false) }, { runners: r.final, ball: null, poses: { [fielder]: weBat ? 'idle' : 'cheer', B: 'sad' }, ...(syn ? { highlight: [fielder] } : {}) })
      break
    }
    case 'dp': {
      kind = 'double-play'
      pitch()
      const r = runnerPlan(e, 'dp')
      steps.push({ id: 'contact', ms: 200, poses: { B: 'swing' }, ball: { at: SPOT.infield } })
      steps.push({ id: 'field', ms: 320, poses: { IF: 'reach', B: 'run' }, move: { IF: near(SPOT.infield, 2, -2) } })
      steps.push({ id: 'throw', ms: 520, ball: { at: SPOT.b2 }, poses: { IF: 'throw' }, runners: r.run })
      steps.push({ id: 'throw', ms: 400, ball: { at: SPOT.b1 } })
      reveal({ text: '雙殺！', tone: good(false) }, { runners: r.final, ball: null, poses: { B: 'sad' } })
      break
    }
    case 'sacfly': case 'out': {
      const fly = e.kind === 'sacfly' || e.text.includes('飛球')
      kind = e.kind === 'sacfly' ? 'sacfly' : 'out'
      pitch()
      const r = runnerPlan(e, e.kind === 'sacfly' ? 'sacfly' : 'none')
      const spot = fly ? near(SPOT.OF, -6, 6) : near(SPOT.IF, -4, 4)
      const fielder: ActorId = fly ? 'OF' : 'IF'
      steps.push({ id: 'contact', ms: 200, poses: { B: 'swing' }, ball: { at: near(SPOT.home, 0, -6) } })
      steps.push({ id: 'flight', ms: 460, ball: { at: spot, arc: fly }, move: { [fielder]: spot }, poses: { [fielder]: 'reach', B: 'run' } })
      if (e.kind === 'sacfly') steps.push({ id: 'run', ms: 500, runners: r.run, ball: { at: SPOT.home } })
      reveal(e.kind === 'sacfly' ? { text: '高飛犧牲打', tone: good(true) } : null, { runners: r.final, ball: null, poses: { B: 'idle' } })
      break
    }
    case 'steal': case 'caught': {
      kind = e.kind === 'steal' ? 'steal' : 'caught-stealing'
      const ok = e.kind === 'steal'
      const runner: Runner = { id: 'r0', at: SPOT.b1 }
      steps.push({ id: 'windup', ms: 320, runners: [...startRunners.filter((x) => x.id !== 'r0'), runner], ball: { at: near(SPOT.mound, 2, -3) }, poses: { P: 'windup' }, banner: null })
      steps.push({ id: 'jump', ms: 300, runners: [...startRunners.filter((x) => x.id !== 'r0'), { id: 'r0', at: near(SPOT.b1, -8, -8) }], ball: { at: SPOT.mitt }, poses: { P: 'throw', C: 'reach' } })
      steps.push({ id: 'throw', ms: 480, runners: [...startRunners.filter((x) => x.id !== 'r0'), { id: 'r0', at: near(SPOT.b2, 4, 3) }], ball: { at: SPOT.b2 }, poses: { C: 'throw', IF: 'reach' }, move: { IF: near(SPOT.b2, -4, 0) } })
      steps.push({ id: 'slide', ms: 320, runners: [...startRunners.filter((x) => x.id !== 'r0'), { id: 'r0', at: SPOT.b2, out: !ok }] })
      // 揭曉：照正式壘包；成功的話二壘上的就是剛剛起跑的 r0
      const final: Runner[] = e.basesAfter.map((on, i) => (on ? { id: ok && i === 1 ? 'r0' : 'r' + i, at: BASES[i] } : null)).filter(Boolean) as Runner[]
      reveal({ text: ok ? '盜壘成功！' : '阻殺！', tone: ok ? good(true) : good(false) }, { runners: final, ball: null, ...(syn ? { highlightRunners: ['r0'] } : {}) })
      break
    }
    case 'ignite':
      kind = 'ignite'
      steps.push({ id: 'show', ms: 500, runners: startRunners, ball: null, banner: { text: '最後一局・落後', tone: 'big', sub: `${before.us}：${before.them}` } })
      steps.push({ id: 'reveal', ms: 1100, reveal: true, caption: true, synergy: 'clutch', banner: { text: '逆轉之星點燃！', tone: 'synergy', sub: '本局全隊打擊 +3' }, confetti: true })
      break
    default:
      // 不認識的事件：通用演出（顯示文字並揭曉），不讓播放中斷
      steps.push({ id: 'show', ms: 400, runners: startRunners, ball: null })
      reveal(null)
  }
  if (moment) {
    const text = { walkoff: '再見！', comeback: '逆轉！', 'go-ahead': '超前！', 'lost-lead': '被逆轉…' }[moment]
    if (moment === 'lost-lead') steps.push({ id: 'hold', ms: 500, banner: { text, tone: 'bad' } })
    else steps.push({ id: 'celebrate', ms: moment === 'walkoff' ? 1100 : 900, banner: { text, tone: 'big', sub: `${after.us}：${after.them}` }, confetti: true, poses: { B: 'cheer' } })
  } else steps.push({ id: 'hold', ms: 260 })
  return finish({ kind, offense: e.offense, moment, before, after, actors, steps, caption, ms: 0 })
}

function finish(s: Scene): Scene {
  return { ...s, ms: s.steps.reduce((a, x) => a + x.ms, 0) }
}

const EMPTY: Scene['actors'] = { P: null, C: null, B: null, IF: null, OF: null }

/** 一拍 → 場景。prev 是上一拍結束時的記分板（摘要與終局用來顯示「之前」） */
export function sceneOf(b: Beat, prev: Board, ctx: SceneContext, opts: { isLastEvent: boolean; win: boolean }): Scene {
  if (b.type === 'event') return eventScene(b.event, opts.isLastEvent, opts.win, ctx)
  if (b.type === 'summary') {
    const after: Board = { label: b.label.split('～').pop()!, us: b.us, them: b.them, outs: b.outs, bases: b.bases }
    const scored = b.runs.us + b.runs.them > 0
    const syn = b.synergies[0]?.synergy
    return finish({
      kind: 'summary', offense: b.offense === 'both' ? null : b.offense, moment: null, before: { ...prev, label: b.label.split('～')[0] }, after, actors: EMPTY,
      steps: [
        { id: 'show', ms: 700, ball: null, runners: [], banner: { text: b.label, tone: 'neutral', sub: '快轉' } },
        { id: 'reveal', ms: scored ? 1100 : 700, reveal: true, caption: true, banner: scored ? { text: (b.runs.us ? '我方 +' + b.runs.us : '') + (b.runs.us && b.runs.them ? '　' : '') + (b.runs.them ? '對手 +' + b.runs.them : ''), tone: b.runs.us >= b.runs.them ? 'good' : 'bad' } : null, synergy: syn, runners: b.bases.map((on, i) => (on ? { id: 'n' + i, at: BASES[i] } : null)).filter(Boolean) as Runner[] },
      ],
      caption: { pre: b.label + '・摘要', title: b.text, delta: scored ? `比分 ${b.us}：${b.them}` : '', synergy: syn ?? null, counterfactual: syn ? b.synergies.map((x) => SYNERGIES[x.synergy].name + (x.count > 1 ? ' ×' + x.count : '')).join('、') + '在這段改變了結果（詳情見賽後紀錄）' : null, boosted: [], why: null },
      ms: 0,
    })
  }
  const after: Board = { label: '終局', us: b.us, them: b.them, outs: 3, bases: [false, false, false] }
  return finish({
    kind: 'final', offense: null, moment: null, before: prev, after, actors: EMPTY,
    steps: [{ id: 'reveal', ms: 1200, reveal: true, caption: true, ball: null, runners: [], banner: { text: b.win ? '勝利！' : '落敗', tone: b.win ? 'big' : 'bad', sub: `${b.us}：${b.them}${b.tiebreak ? '（延長後平手，比安打數）' : ''}` }, confetti: b.win }],
    caption: { pre: '比賽結束', title: b.win ? '勝利！' : '落敗', delta: `${b.us}：${b.them}`, synergy: null, counterfactual: null, boosted: [], why: null },
    ms: 0,
  })
}

/** 整場的場景（確定性：同樣的拍子永遠得到同樣的場景） */
export function scenesOf(beatsList: Beat[], ctx: SceneContext): Scene[] {
  const final = beatsList[beatsList.length - 1]
  const win = final.type === 'final' ? final.win : false
  let prev: Board = { label: '1局上', us: 0, them: 0, outs: 0, bases: [false, false, false] }
  return beatsList.map((b) => {
    const isLastEvent = b.type === 'event' && b.event.index === ctx.lastIndex
    const s = sceneOf(b, prev, ctx, { isLastEvent, win })
    prev = s.after
    return s
  })
}

