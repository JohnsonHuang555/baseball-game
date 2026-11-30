// 播放：模擬已經跑完，這裡只挑「要演出的拍」，不會改變任何結果
import type { MatchEvent, MatchResult } from './sim'

export const BEAT_MS = 2200
export const MAX_BEATS = 12

export type Beat =
  | { type: 'event'; event: MatchEvent }
  | { type: 'summary'; label: string; offense: MatchEvent['offense']; text: string; us: number; them: number; outs: number }
  | { type: 'final'; win: boolean; us: number; them: number; tiebreak: boolean }

/** 每個半局保留最多 per 個關鍵事件；沒有關鍵事件的半局合併成一句 */
function build(res: MatchResult, per: number): Beat[] {
  const groups: { label: string; events: MatchEvent[] }[] = []
  for (const e of res.events) {
    const g = groups[groups.length - 1]
    if (g && g.label === e.label) g.events.push(e)
    else groups.push({ label: e.label, events: [e] })
  }
  const out: Beat[] = []
  for (const g of groups) {
    const keys = g.events.filter((e) => e.key)
    if (keys.length) { for (const e of keys.slice(-per)) out.push({ type: 'event', event: e }); continue }
    const last = g.events[g.events.length - 1]
    const on = g.events.filter((e) => ['single', 'double', 'triple', 'infieldhit', 'bb', 'error'].includes(e.kind)).length
    out.push({ type: 'summary', label: g.label, offense: last.offense, text: (last.offense === 'us' ? '我方' : '對手') + (on ? '有 ' + on + ' 人上壘，沒有得分' : '三上三下'), us: last.us, them: last.them, outs: last.outsAfter })
  }
  return out
}

/** 演出用的拍：最多 12 拍＋終局（×1 約 20～29 秒） */
export function beats(res: MatchResult): Beat[] {
  let out = build(res, 3)
  if (out.length > MAX_BEATS) out = build(res, 2)
  if (out.length > MAX_BEATS) out = build(res, 1)
  out.push({ type: 'final', win: res.win, us: res.us, them: res.them, tiebreak: res.tiebreak })
  return out
}
