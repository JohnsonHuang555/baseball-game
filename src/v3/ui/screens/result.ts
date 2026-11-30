import { OPPONENTS, PLAYERS, STAGES, START_LIVES, SYNERGIES } from '../../domain/data'
import { CAUSE_TEXT, explain } from '../../domain/explain'
import { currentMatch, opponentFor, type RunState } from '../../application/run'
import { playerSprite } from '../sprite'
import { badge, esc, hearts } from '../view'

/** E 比賽結果：每一分從哪裡來、為什麼失分、下一步 */
export function resultScreen(s: RunState): string {
  const r = currentMatch(s)!
  const opp = opponentFor(s.stage)
  const x = explain(r, opp)
  const next = r.win ? (s.stage >= STAGES ? '看破關結算 ▶' : `前往第 ${s.stage + 1} 關（三選一）▶`) : s.lives > 0 ? `重新挑戰（剩 ${s.lives} 條命）▶` : '征途結束 ▶'
  const runsBy = x.runsBy.map((b) => `<li>${badge(b.synergy)}<span>${esc(SYNERGIES[b.synergy].name)}</span><b>${b.runs} 分</b></li>`).join('')
  const against = x.runsAgainst.map((a) => `<li><span class="bd blank">!</span><span>${esc(CAUSE_TEXT[a.cause])}</span><b>${a.runs} 分</b></li>`).join('')
  const proven = r.events.filter((e) => e.proven.length)
  return `<section class="screen result ${r.win ? 'win' : 'lose'}" data-screen="result">
    <div class="banner"><div class="big">${r.win ? '勝利！' : '落敗'}</div><div class="px score">${r.us} : ${r.them}</div><div class="sub">vs ${esc(opp.name)}${r.tiebreak ? '・延長後平手，比安打數' : ''}・${hearts(s.lives, START_LIVES)}</div></div>
    <div class="card box"><h3>得分來源</h3><ul class="src">${runsBy}${x.plainRuns ? `<li><span class="bd blank">・</span><span>一般進攻（沒有連攜改變結果）</span><b>${x.plainRuns} 分</b></li>` : ''}${!r.us ? '<li class="none">沒有得分</li>' : ''}</ul>
      <p class="hint">一分可以同時記給好幾個連攜；只有「拿掉它結果就會變差」才算</p></div>
    <div class="card box"><h3>失分原因</h3><ul class="src">${against || '<li class="none">沒有失分</li>'}</ul></div>
    ${x.mostImpactful ? `<div class="card box hi">${badge(x.mostImpactful)}<span><b>最有影響的連攜：${esc(SYNERGIES[x.mostImpactful].name)}</b>（改變了 ${x.provenEvents[x.mostImpactful]} 次結果）</span></div>` : ''}
    ${x.turningPoint ? `<div class="card box"><b>轉捩點</b>　${esc(x.turningPoint.label)}：${esc(x.turningPoint.text)}</div>` : ''}
    ${x.mvp ? `<div class="card box mvp">${playerSprite(x.mvp.id, 3)}<div><b>MVP ${esc(x.mvp.name)}</b><br><small>${esc(x.mvp.lines.join('・'))}</small></div></div>` : ''}
    <div class="card box advice"><b>下一步</b>　${esc(x.advice)}</div>
    <details class="more"><summary>連攜改變結果的每一個瞬間（${proven.length}）</summary><ul class="cf">${proven.map((e) => `<li>${badge(e.synergy!)}<span><b>${esc(e.label)}</b> ${esc(e.text)}<br><em>${esc(e.counterfactual ?? '')}</em></span></li>`).join('') || '<li class="none">這場沒有</li>'}</ul></details>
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
