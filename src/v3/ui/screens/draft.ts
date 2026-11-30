import { PLAYERS, SYNERGIES } from '../../domain/data'
import { cardImpact, type Card } from '../../domain/draft'
import { lineupOf, opponentFor, type RunState } from '../../application/run'
import { playerSprite } from '../sprite'
import { badge, esc, synergyList } from '../view'

const KIND = { recruit: '招募', enhance: '強化', tactic: '戰術' }
const RAR = { N: '#C9CED8', R: '#7FB2FF', E: '#C59BFF' }

export function cardHtml(s: RunState, c: Card, selected: string | null): string {
  const im = cardImpact(s.team, s.matchTactics, c)
  const chips: string[] = []
  for (const g of im.gain) chips.push(`<span class="chip gain">${badge(g.synergy)}${g.tierUp ? '升級' : '啟動'} ${esc(SYNERGIES[g.synergy].name)}（${g.from}→${g.to}）</span>`)
  for (const l of im.lose) chips.push(`<span class="chip lose">${badge(l.synergy)}失去 ${esc(SYNERGIES[l.synergy].name)}（${l.from}→${l.to}）</span>`)
  for (const p of im.pending) chips.push(`<span class="chip pend">${badge(p.synergy)}${esc(SYNERGIES[p.synergy].name)} ${p.from}→${p.to}${p.maxed ? '' : '（還沒啟動）'}</span>`)
  for (const w of im.wasted) chips.push(`<span class="chip waste">⚠ ${esc(w)}</span>`)
  if (!chips.length) chips.push('<span class="chip pend">連攜不變</span>')
  const on = selected === c.id
  const art = c.kind === 'tactic' ? badge(c.synergy!, 'xl') : playerSprite(c.playerId!, 3)
  const p = c.playerId ? PLAYERS[c.playerId] : null
  const stats = p ? (p.pit !== undefined ? '球威 ' + p.pit : '打 ' + p.bat + '・速 ' + p.spd + '・守 ' + p.def) : ''
  return `<button class="card draft-card ${on ? 'sel' : ''}" data-act="select" data-id="${esc(c.id)}" aria-pressed="${on}">
    <div class="art" style="border-color:${RAR[c.rarity]}">${art}<span class="kind">${KIND[c.kind]}</span></div>
    <div class="grow body">
      <div class="row">${on ? '<span class="picked-tag">✓ 已選</span>' : ''}<b class="ttl">${esc(c.title)}</b><span class="scope ${c.scope}">${c.scope === 'run' ? '整趟有效' : '只有本場'}</span></div>
      ${stats ? `<div class="stats">${esc(stats)}</div>` : ''}
      <div class="help"><b>主要影響</b> ${esc(c.help)}</div>
      <div class="chips">${chips.join('')}</div>
      ${im.replaced ? `<div class="repl">換下 ${esc(im.replaced)}（進替補）</div>` : ''}
      <div class="next">之後：${esc(c.next)}</div>
    </div>
  </button>`
}

export function draftScreen(s: RunState, selected: string | null): string {
  const opp = opponentFor(s.stage)
  return `<section class="screen draft" data-screen="draft">
    <div class="head"><h2>三選一</h2><span class="sub">本關對手：<b class="opp">${esc(opp.name)}</b>（${esc(opp.style)}）・${esc(opp.threat)}</span></div>
    <div class="cards${selected ? " draft-cards-dim" : ""}">${s.draft!.cards.map((c) => cardHtml(s, c, selected)).join('')}</div>
    <details class="more mobile-only"><summary>目前的連攜</summary>${synergyList(lineupOf(s), { compact: true })}</details>
    <div class="legend">綠＝會啟動或升級　紅＝會失去　灰＝人數增加但還沒啟動／放錯位置沒作用</div>
    <div class="actions"><button class="btn primary" data-act="pick" ${selected ? '' : 'disabled'}>${selected ? '確定選擇「' + esc(s.draft!.cards.find((c) => c.id === selected)?.title ?? '') + '」' : '先點一張卡'}</button></div>
  </section>`
}
