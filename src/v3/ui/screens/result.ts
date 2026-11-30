import { OPPONENTS, PLAYERS, STAGES, START_LIVES, SYNERGIES } from '../../domain/data'
import { CAUSE_TEXT, explain } from '../../domain/explain'
import { currentMatch, opponentFor, type RunState } from '../../application/run'
import { priorityOf } from '../../domain/playback'
import type { MatchEvent, MatchResult } from '../../domain/sim'
import { playerSprite } from '../sprite'
import { badge, esc, hearts } from '../view'

/** 最關鍵的一個瞬間：再見／逆轉／超前優先，其次是轉捩點，再來是得分最多的一擊 */
function keyMoment(r: MatchResult, turn: MatchEvent | null): MatchEvent | null {
  const top = r.events.filter((e) => priorityOf(e, r) === 4)
  if (top.length) return top[top.length - 1]
  if (turn) return turn
  const best = [...r.events].sort((a, b) => b.runs - a.runs || b.proven.length - a.proven.length)[0]
  return best && best.runs > 0 ? best : null
}

/** E 比賽結果：先回答「贏了嗎、誰最好、哪個策略有效、下一步」，細節收在可展開區 */
export function resultScreen(s: RunState): string {
  const r = currentMatch(s)!
  const opp = opponentFor(s.stage)
  const x = explain(r, opp)
  const next = r.win ? (s.stage >= STAGES ? '看破關結算 ▶' : `前往第 ${s.stage + 1} 關（三選一）▶`) : s.lives > 0 ? `重新挑戰（剩 ${s.lives} 條命）▶` : '征途結束 ▶'
  const runsBy = x.runsBy.map((b) => `<li>${badge(b.synergy)}<span>${esc(SYNERGIES[b.synergy].name)}</span><b>${b.runs} 分</b></li>`).join('')
  const against = x.runsAgainst.map((a) => `<li><span class="bd blank">!</span><span>${esc(CAUSE_TEXT[a.cause])}</span><b>${a.runs} 分</b></li>`).join('')
  const proven = r.events.filter((e) => e.proven.length)
  const moment = keyMoment(r, x.turningPoint)
  const syn = x.mostImpactful
  const synRuns = syn ? x.runsBy.find((b) => b.synergy === syn)?.runs ?? 0 : 0
  return `<section class="screen result ${r.win ? 'win' : 'lose'}" data-screen="result">
    <div class="hero ${r.win ? 'win' : 'lose'}">
      ${r.win ? `<div class="confetti-slot hero-confetti">${Array.from({ length: 12 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div>` : ''}
      <div class="big">${r.win ? '勝利！' : '落敗'}</div>
      <div class="px score"><span class="us">${r.us}</span> : <span class="them">${r.them}</span></div>
      <div class="sub">vs ${esc(opp.name)}${r.tiebreak ? '・延長後平手，比安打數' : ''}・${hearts(s.lives, START_LIVES)}</div>
    </div>
    <div class="res-grid">
      ${x.mvp ? `<div class="card res-card mvp"><div class="res-k">MVP</div>${playerSprite(x.mvp.id, 4)}<b>${esc(x.mvp.name)}</b><small>${esc(x.mvp.lines.join('・'))}</small></div>` : ''}
      <div class="card res-card syn" ${syn ? `style="--syn:${SYNERGIES[syn].color}"` : ''}><div class="res-k">最有效的策略</div>${syn ? `${badge(syn, 'xl')}<b>${esc(SYNERGIES[syn].name)}</b><small>改變了 ${x.provenEvents[syn]} 次結果${synRuns ? `，帶來 ${synRuns} 分` : ''}</small>` : '<b>沒有連攜改變結果</b><small>這場靠一般打擊與守備</small>'}</div>
      ${moment ? `<div class="card res-card moment"><div class="res-k">關鍵瞬間</div><b>${esc(moment.label)}</b><small>${esc(moment.text)}</small>${moment.synergy ? `<small class="cf-line">${esc(moment.counterfactual ?? '')}</small>` : ''}</div>` : ''}
    </div>
    <div class="card box advice"><b>下一步</b>　${esc(x.advice)}</div>
    <details class="more"><summary>詳細紀錄：得分來源、失分原因、連攜改變結果的瞬間（${proven.length}）</summary>
      <div class="card box"><h3>得分來源</h3><ul class="src">${runsBy}${x.plainRuns ? `<li><span class="bd blank">・</span><span>一般進攻（沒有連攜改變結果）</span><b>${x.plainRuns} 分</b></li>` : ''}${!r.us ? '<li class="none">沒有得分</li>' : ''}</ul>
        <p class="hint">一分可以同時記給好幾個連攜；只有「拿掉它結果就會變差」才算</p></div>
      <div class="card box"><h3>失分原因</h3><ul class="src">${against || '<li class="none">沒有失分</li>'}</ul></div>
      <ul class="cf">${proven.map((e) => `<li>${badge(e.synergy!)}<span><b>${esc(e.label)}</b> ${esc(e.text)}<br><em>${esc(e.counterfactual ?? '')}</em></span></li>`).join('') || '<li class="none">這場沒有</li>'}</ul>
    </details>
    <div class="actions"><button class="btn primary" data-act="next">${next}</button></div>
  </section>`
}

/** 破關／征途結束 */
export function endScreen(s: RunState): string {
  const cleared = s.phase === 'cleared'
  const rec = s.records.map((r) => `<li><span>第 ${r.stage} 關 ${esc(OPPONENTS.find((o) => o.id === r.opponent)?.short ?? r.opponent)}</span><b class="${r.win ? 'w' : 'l'}">${r.win ? '勝' : '敗'} ${r.us}:${r.them}</b></li>`).join('')
  const team = Object.values(s.team.slots).map((id) => `<span title="${esc(PLAYERS[id].name)}">${playerSprite(id, 3)}</span>`).join('')
  return `<section class="screen end ${cleared ? 'win' : 'lose'}" data-screen="end">
    <div class="banner"><div class="big">${cleared ? '征途完成！' : '征途結束'}</div><div class="sub">${cleared ? `三關全勝・剩 ${s.lives} 條命` : `止步第 ${s.stage} 關`}</div></div>
    <div class="team-row">${team}</div>
    <div class="card box"><h3>戰績</h3><ul class="rec">${rec}</ul></div>
    <div class="actions"><button class="btn primary" data-act="new">開始新的征途</button></div>
  </section>`
}
