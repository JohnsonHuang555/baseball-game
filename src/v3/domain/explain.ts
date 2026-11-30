// 戰後原因：得分來源（被證明有作用的連攜）、失分原因（我方弱點）、轉捩點、最有影響的連攜、下一步建議
import { PLAYERS, SYNERGIES, SYNERGY_IDS, type Opponent, type SynergyId } from './data'
import type { Cause, MatchEvent, MatchResult } from './sim'

export const CAUSE_TEXT: Record<Cause | 'none', string> = { OF: '外野守備弱：長打擋不住', IF: '內野不夠快：被跑成內野安打', C: '捕手擋不住盜壘', none: '對手正常得分' }

export interface Explanation {
  /** 一分可以同時記給好幾個連攜 */
  runsBy: { synergy: SynergyId; runs: number }[]
  plainRuns: number
  runsAgainst: { cause: Cause | 'none'; runs: number }[]
  /** 被證明改變結果的事件數（含防守） */
  provenEvents: Record<SynergyId, number>
  /** 生效但沒有改變結果的次數 */
  boostedEvents: Record<SynergyId, number>
  mostImpactful: SynergyId | null
  turningPoint: MatchEvent | null
  mvp: { id: string; name: string; lines: string[] } | null
  advice: string
}

const zero = () => Object.fromEntries(SYNERGY_IDS.map((k) => [k, 0])) as Record<SynergyId, number>

export function explain(res: MatchResult, opp: Opponent): Explanation {
  const by = zero()
  let plain = 0
  const against: Record<string, number> = {}
  for (const r of res.runs) {
    if (r.side === 'us') { if (!r.synergies.length) plain++; for (const k of r.synergies) by[k]++ }
    else { const c = r.cause ?? 'none'; against[c] = (against[c] ?? 0) + 1 }
  }
  const proven = zero(), boosted = zero()
  for (const e of res.events) { for (const k of e.proven) proven[k]++; for (const k of e.boosted) boosted[k]++ }
  // 影響力：被證明帶來的分數 ×2 ＋ 被證明改變結果的事件數
  const impact = SYNERGY_IDS.map((k) => ({ k, v: by[k] * 2 + proven[k] })).filter((x) => x.v > 0).sort((a, b) => b.v - a.v)
  let lead = 0
  let turn: MatchEvent | null = null
  for (const e of res.events) { const l = Math.sign(e.us - e.them); if (l !== 0 && l !== lead) turn = e; if (l !== 0) lead = l }
  // MVP：我方球員在關鍵事件裡的貢獻
  const pts: Record<string, number> = {}
  const W: Partial<Record<MatchEvent['kind'], number>> = { hr: 4, triple: 3, double: 2, single: 1, infieldhit: 1, steal: 1, catch: 2, dp: 2, caught: 2, ignite: 1, k: 1, bb: 0.5 }
  for (const e of res.events) {
    if (!e.actorId || !PLAYERS[e.actorId]) continue
    const ours = e.offense === 'us' || ['catch', 'dp', 'caught', 'k'].includes(e.kind)
    if (!ours) continue
    pts[e.actorId] = (pts[e.actorId] ?? 0) + (W[e.kind] ?? 0) + (e.offense === 'us' ? e.runs : 0)
  }
  const mvpId = Object.keys(pts).sort((a, b) => pts[b] - pts[a])[0]
  const mvp = mvpId ? { id: mvpId, name: PLAYERS[mvpId].name, lines: res.events.filter((e) => e.actorId === mvpId && (e.key || e.kind === 'hr')).slice(-2).map((e) => e.text.replace(/^.*——/, '')) } : null
  const top = Object.entries(against).filter(([c]) => c !== 'none').sort((a, b) => b[1] - a[1])[0]
  const advice = top
    ? ({ OF: '外野守備太弱：考慮熊大、鐵壁類的卡，或把守備好的人放外野', IF: '內野擋不住快腿：考慮白鳥或守備好的內野手', C: '對手一直盜壘：考慮強化捕手（鐵面★2 阻殺）或換守備好的捕手' } as Record<string, string>)[top[0]]
    : res.win ? '繼續加強最常發揮作用的連攜' : '得分不夠：看對手的弱點，換能針對它的連攜（' + opp.counter + '）'
  return {
    runsBy: SYNERGY_IDS.filter((k) => by[k]).map((k) => ({ synergy: k, runs: by[k] })).sort((a, b) => b.runs - a.runs),
    plainRuns: plain,
    runsAgainst: Object.entries(against).map(([cause, runs]) => ({ cause: cause as Cause | 'none', runs })).sort((a, b) => b.runs - a.runs),
    provenEvents: proven,
    boostedEvents: boosted,
    mostImpactful: impact[0]?.k ?? null,
    turningPoint: turn,
    mvp,
    advice,
  }
}

export const synergyName = (k: SynergyId) => SYNERGIES[k].name
