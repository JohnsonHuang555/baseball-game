import { PLAYERS, SYNERGIES } from '../../domain/data'
import type { Beat } from '../../domain/playback'
import type { Bases, MatchEvent, MatchResult } from '../../domain/sim'
import { opponentFor, type RunState } from '../../application/run'
import { opponentSprite, playerSprite } from '../sprite'
import { badge, esc } from '../view'

export interface Playback { beats: Beat[]; idx: number; speed: 1 | 2 | 4; result: MatchResult; seed: number }

const BIG: Partial<Record<MatchEvent['kind'], [string, string]>> = { hr: ['全壘打！', '#FFC83D'], catch: ['美技！', '#7FE0D4'], ignite: ['逆轉之星！', '#FF8FC0'], dp: ['雙殺！', '#7FB2FF'], caught: ['阻殺！', '#7FB2FF'], robbed: ['被接走…', '#FF8A6B'], steal: ['盜壘！', '#2EC4B6'], infieldhit: ['內野安打！', '#2EC4B6'] }

const diamond = (b: Bases) => `<svg class="diamond" viewBox="0 0 40 40" aria-label="壘包：${b.map((x, i) => (x ? i + 1 + '壘有人' : '')).filter(Boolean).join('、') || '沒有跑者'}">
  ${[[30, 20], [20, 10], [10, 20]].map(([x, y], i) => `<rect x="${x - 5}" y="${y - 5}" width="10" height="10" transform="rotate(45 ${x} ${y})" fill="${b[i] ? '#FFC83D' : '#2C3263'}" stroke="#0E1024" stroke-width="2"/>`).join('')}
  <rect x="15" y="25" width="10" height="10" transform="rotate(45 20 30)" fill="#FFF4DC" stroke="#0E1024" stroke-width="2"/></svg>`
const outsDots = (n: number) => `<span class="outs" aria-label="${n} 出局">${[0, 1, 2].map((i) => `<i class="${i < n ? 'on' : ''}"></i>`).join('')}</span>`

/** 拍子的說明：「因為 X」只給被證明改變結果的連攜；其他生效的連攜只說「提高了機率」 */
export function beatWhy(e: MatchEvent): string {
  const out: string[] = []
  if (e.synergy) out.push(`<div class="why proven">${badge(e.synergy)}<span><b>因為${esc(SYNERGIES[e.synergy].name)}</b>　${esc(e.counterfactual ?? '')}</span></div>`)
  else if (e.boosted.length && e.key) out.push(`<div class="why boosted">${e.boosted.map((k) => badge(k)).join('')}<span>${esc(e.boosted.map((k) => SYNERGIES[k].name).join('、'))}提高了這次的機率（沒有它結果也一樣）</span></div>`)
  if (e.why) out.push(`<div class="why weak">⚠ ${esc(e.why)}</div>`)
  return out.join('')
}

function stateOf(p: Playback): { label: string; us: number; them: number; outs: number; bases: Bases } {
  for (let i = Math.min(p.idx, p.beats.length - 1); i >= 0; i--) {
    const b = p.beats[i]
    if (b.type === 'event') return { label: b.event.label, us: b.event.us, them: b.event.them, outs: b.event.outsAfter, bases: b.event.basesAfter }
    if (b.type === 'summary') return { label: b.label.split('～').pop()!, us: b.us, them: b.them, outs: b.outs, bases: b.bases }
    if (b.type === 'final') return { label: '終局', us: b.us, them: b.them, outs: 3, bases: [false, false, false] }
  }
  return { label: '1局上', us: 0, them: 0, outs: 0, bases: [false, false, false] }
}

function beatHtml(b: Beat, s: RunState): string {
  const opp = opponentFor(s.stage)
  if (b.type === 'final') return `<div class="beat final ${b.win ? 'win' : 'lose'}"><div class="big">${b.win ? '勝利！' : '落敗'}</div><div class="px score">${b.us} : ${b.them}</div>${b.tiebreak ? '<div class="sub">延長後平手，比安打數</div>' : ''}</div>`
  if (b.type === 'summary') return `<div class="beat summary ${b.runs.us + b.runs.them ? 'scored' : ''}"><span class="inn">${esc(b.label)}・摘要</span><p>${esc(b.text)}</p>${b.runs.us + b.runs.them ? `<div class="delta">${b.runs.us ? '我方 +' + b.runs.us + ' 分' : ''}${b.runs.us && b.runs.them ? '　' : ''}${b.runs.them ? '對手 +' + b.runs.them + ' 分' : ''}</div>` : ''}${b.synergies.length ? `<div class="why proven">${b.synergies.map((x) => badge(x.synergy)).join('')}<span>${esc(b.synergies.map((x) => SYNERGIES[x.synergy].name).join('、'))}在這段改變了結果（詳情見賽後紀錄）</span></div>` : ''}</div>`
  const e = b.event
  const ours = e.offense === 'us' || ['catch', 'dp', 'caught'].includes(e.kind) || (e.kind === 'k' && e.offense === 'them')
  const sprite = e.actorId && PLAYERS[e.actorId] ? playerSprite(e.actorId, 4) : opponentSprite(opp, 4)
  const big = BIG[e.kind]
  return `<div class="beat ${ours ? 'ours' : 'theirs'} kind-${e.kind}">
    <div class="actor">${sprite}</div>
    ${big ? `<div class="pop" style="color:${big[1]}">${big[0]}</div>` : ''}
    <div class="inn">${esc(e.label)}・${e.offense === 'us' ? '我方進攻' : '對手進攻'}</div>
    <p class="txt">${esc(e.text)}</p>
    <div class="delta">${esc(e.delta)}</div>
    ${beatWhy(e)}
  </div>`
}

const logLine = (b: Beat) => b.type === 'event'
  ? `<li>${b.event.synergy ? badge(b.event.synergy) : '<span class="bd blank"></span>'}<span><b>${esc(b.event.label)}</b> ${esc(b.event.text)} → ${esc(b.event.delta)}${b.event.counterfactual ? `<br><em>${esc(b.event.counterfactual)}</em>` : ''}</span></li>`
  : b.type === 'summary' ? `<li>${b.synergies[0] ? badge(b.synergies[0].synergy) : '<span class="bd blank"></span>'}<span>${esc(b.text)}</span></li>` : ''

/** D 自動對戰（只播放模擬事件；加速與跳過不會改變結果） */
export function battleScreen(s: RunState, p: Playback): string {
  const st = stateOf(p)
  const opp = opponentFor(s.stage)
  const cur = p.beats[Math.min(p.idx, p.beats.length - 1)]
  const atEnd = cur.type === 'final'
  return `<section class="screen battle" data-screen="battle">
    <div class="board">
      <div class="team us"><span>我方</span><b class="px">${st.us}</b></div>
      <div class="mid"><span class="inn">${esc(st.label)}</span>${diamond(st.bases)}${outsDots(st.outs)}</div>
      <div class="team them"><span>${esc(opp.short)}</span><b class="px">${st.them}</b></div>
    </div>
    <div class="progress" aria-label="第 ${Math.min(p.idx + 1, p.beats.length)}／${p.beats.length} 拍"><i style="width:${((Math.min(p.idx, p.beats.length - 1) + 1) / p.beats.length) * 100}%"></i></div>
    <div class="stage-view" aria-live="polite">${beatHtml(cur, s)}</div>
    <ol class="log mobile-only" reversed>${p.beats.slice(0, p.idx).reverse().slice(0, 4).map(logLine).join('')}</ol>
    <div class="actions">${atEnd
      ? '<button class="btn primary" data-act="finish">看比賽結果 ▶</button>'
      : `<button class="btn ghost" data-act="speed" aria-label="播放速度">×${p.speed}</button><button class="btn ghost" data-act="skip">跳過 ▶▶</button>`}</div>
  </section>`
}

export function battleLog(p: Playback): string {
  return `<div class="px side-h">PLAY LOG</div><ol class="log">${p.beats.slice(0, p.idx + 1).map(logLine).join('')}</ol>`
}
