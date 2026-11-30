// 播放：模擬已經跑完，這裡只挑「要演出的拍」，不會改變任何結果。
// 依優先級挑事件；沒挑到的事件合併成摘要拍：有得分的片段一定要有摘要（說明誰、怎麼得分），
// 所以畫面上的比分只會在「演出的事件」或「摘要」那一拍改變，而且數字都來自正式事件
import { SYNERGIES, SYNERGY_IDS, type SynergyId } from './data'
import type { Bases, MatchEvent, MatchResult } from './sim'

export const BEAT_MS = 2200
/** 演出的拍數上限（不含終局）：×1 約 26 秒 */
export const MAX_BEATS = 12

export type Priority = 0 | 1 | 2 | 3 | 4
export type Beat =
  | { type: 'event'; event: MatchEvent; priority: Priority }
  | {
    type: 'summary'
    /** 例：2局下、1局上～2局上 */
    label: string
    offense: MatchEvent['offense'] | 'both'
    text: string
    /** 摘要涵蓋的事件 index（含頭尾） */
    from: number
    to: number
    runs: { us: number; them: number }
    /** 這段裡被證明改變結果的連攜與次數 */
    synergies: { synergy: SynergyId; count: number }[]
    /** 摘要結束時的正式狀態（來自最後一個事件） */
    us: number
    them: number
    outs: number
    bases: Bases
  }
  | { type: 'final'; win: boolean; us: number; them: number; tiebreak: boolean }

const HIT = new Set<MatchEvent['kind']>(['single', 'double', 'triple', 'hr', 'infieldhit'])
const lead = (us: number, them: number) => Math.sign(us - them)

/**
 * 事件優先級
 * 4：再見、逆轉（落後→領先）、超前（平手→領先）
 * 3：連攜被證明改變結果
 * 2：全壘打、其他得分、三振、美技接殺、雙殺、被接走、阻殺、點燃
 * 1：其他關鍵事件（上壘、盜壘、我方弱點造成的推進）
 * 0：一般出局等
 */
export function priorityOf(e: MatchEvent, res: MatchResult): Priority {
  const before = lead(e.us - (e.offense === 'us' ? e.runs : 0), e.them - (e.offense === 'them' ? e.runs : 0))
  const after = lead(e.us, e.them)
  const walkoff = e.index === res.events.length - 1 && e.offense === 'us' && e.runs > 0 && res.win && !res.tiebreak
  if (walkoff || (e.runs > 0 && after !== 0 && after !== before)) return 4
  if (e.proven.length) return 3
  if (e.runs > 0 || ['hr', 'k', 'catch', 'dp', 'robbed', 'caught', 'ignite'].includes(e.kind)) return 2
  return e.key ? 1 : 0
}

interface Piece { label: string; offense: MatchEvent['offense']; events: MatchEvent[] }
/** 一段沒演出的事件，按半局切開 */
function pieces(events: MatchEvent[]): Piece[] {
  const out: Piece[] = []
  for (const e of events) {
    const p = out[out.length - 1]
    if (p && p.label === e.label) p.events.push(e)
    else out.push({ label: e.label, offense: e.offense, events: [e] })
  }
  return out
}
const runsOf = (p: Piece) => p.events.reduce((a, e) => a + e.runs, 0)

function summarize(ps: Piece[]): Extract<Beat, { type: 'summary' }> {
  const all = ps.flatMap((p) => p.events)
  const last = all[all.length - 1]
  const runs = { us: 0, them: 0 }
  for (const e of all) runs[e.offense] += e.runs
  const syn = new Map<SynergyId, number>()
  for (const e of all) for (const k of e.proven) syn.set(k, (syn.get(k) ?? 0) + 1)
  const synergies = SYNERGY_IDS.filter((k) => syn.has(k)).map((k) => ({ synergy: k, count: syn.get(k)! }))
  const label = ps.length === 1 ? ps[0].label : ps[0].label + '～' + ps[ps.length - 1].label
  let text: string
  if (ps.length === 1) {
    const p = ps[0]
    const who = p.offense === 'us' ? '我方' : '對手'
    const hits = p.events.filter((e) => HIT.has(e.kind)).length
    const walks = p.events.filter((e) => e.kind === 'bb' || e.kind === 'error').length
    const how = [hits ? hits + ' 支安打' : '', walks ? walks + ' 次保送或失誤上壘' : ''].filter(Boolean).join('、')
    const r = runsOf(p)
    const outs = p.events[p.events.length - 1].outsAfter - p.events[0].outsBefore
    text = r ? `${p.label}：${who}${how ? '靠 ' + how : ''}取得 ${r} 分` : how ? `${p.label}：${who}有 ${how}，沒有得分` : `${p.label}：${who} ${outs} 人出局${p.events[p.events.length - 1].outsAfter >= 3 ? '，攻守交換' : ''}`
  } else {
    text = `${label}：${runs.us || runs.them ? `我方 ${runs.us} 分、對手 ${runs.them} 分` : '雙方都沒有得分'}`
  }
  if (synergies.length) text += `（${synergies.map((s) => SYNERGIES[s.synergy].name + (s.count > 1 ? ' ×' + s.count : '')).join('、')}改變了結果）`
  return {
    type: 'summary', label, offense: ps.length === 1 ? ps[0].offense : 'both', text, from: all[0].index, to: last.index, runs, synergies,
    us: last.us, them: last.them, outs: last.outsAfter, bases: last.basesAfter,
  }
}

/** 由選中的事件組出拍子：有得分的片段各自一拍摘要（必要），沒得分的連續片段合併成一拍（可省略） */
function assemble(res: MatchResult, chosen: Set<number>, optional: boolean): { beats: Beat[]; required: number } {
  const out: Beat[] = []
  let required = 0
  let gap: MatchEvent[] = []
  const flush = () => {
    if (!gap.length) return
    let quiet: Piece[] = []
    const flushQuiet = () => { if (quiet.length && optional) out.push(summarize(quiet)); quiet = [] }
    for (const p of pieces(gap)) {
      if (runsOf(p) > 0) { flushQuiet(); out.push(summarize([p])); required++ } else quiet.push(p)
    }
    flushQuiet()
    gap = []
  }
  for (const e of res.events) {
    if (chosen.has(e.index)) { flush(); out.push({ type: 'event', event: e, priority: priorityOf(e, res) }) } else gap.push(e)
  }
  flush()
  return { beats: out, required }
}

/** 演出用的拍：最多 12 拍＋終局。確定性：同一個結果永遠產生同樣的拍子 */
export function beats(res: MatchResult): Beat[] {
  // 一般出局（優先級 0）不單獨演出：用半局摘要交代
  const order = res.events.map((e) => ({ e, p: priorityOf(e, res) })).filter((x) => x.p > 0).sort((a, b) => b.p - a.p || a.e.index - b.e.index)
  const chosen = new Set<number>()
  for (const { e } of order) {
    chosen.add(e.index)
    const { required } = assemble(res, chosen, false)
    if (chosen.size + required > MAX_BEATS) chosen.delete(e.index)
  }
  // 剩下的拍數給沒得分的片段摘要（讓玩家知道局數在前進），超過上限就從最後面的可省略摘要拿掉
  let { beats: out } = assemble(res, chosen, true)
  while (out.length > MAX_BEATS) {
    let drop = -1
    for (let i = out.length - 1; i >= 0; i--) { const b = out[i]; if (b.type === 'summary' && b.runs.us + b.runs.them === 0) { drop = i; break } }
    if (drop < 0) break
    out = out.filter((_, i) => i !== drop)
  }
  out.push({ type: 'final', win: res.win, us: res.us, them: res.them, tiebreak: res.tiebreak })
  return out
}
