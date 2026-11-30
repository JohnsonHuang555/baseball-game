import { ORDER_ROLE, PLAYERS, SLOT_NAME, SLOTS, type Slot } from '../../domain/data'
import { orderFits, profile, slotOf, wasted } from '../../domain/synergy'
import { lineupOf, opponentFor, type RunState } from '../../application/run'
import { opponentSprite, playerSprite } from '../sprite'
import { esc, playerTags, statLine, synergyList } from '../view'

function bars(s: RunState): string {
  const p = profile(lineupOf(s))
  const bar = (label: string, v: number, color: string) => `<div class="bar"><span>${label}</span><i><b style="width:${Math.min(100, v * 8)}%;background:${color}"></b></i><em>${v}</em></div>`
  return `<div class="bars">${bar('火力', p.fire, '#FF7A59')}${bar('機動', p.move, '#2EC4B6')}${bar('防守', p.def, '#7FB2FF')}</div>`
}

/** A 賽前 */
export function prepScreen(s: RunState): string {
  const opp = opponentFor(s.stage)
  const l = lineupOf(s)
  const w = wasted(s.team)
  return `<section class="screen prep" data-screen="prep">
    <div class="card opp-card">
      <div class="row">${opponentSprite(opp, 3)}<div><div class="tag">第 ${s.stage} 關・${esc(opp.style)}${s.attempt ? `・第 ${s.attempt + 1} 次挑戰` : ''}</div><b class="name">${esc(opp.name)}</b></div></div>
      <div><b>強項</b> ${esc(opp.threat)}</div>
      <div><b>弱點</b> ${esc(opp.weak)}</div>
      <div class="counter"><b>對策</b> ${esc(opp.counter)}</div>
    </div>
    <h3>生效中的連攜</h3>
    ${synergyList(l)}
    ${bars(s)}
    ${w.length ? `<div class="warn">${w.map((x) => '⚠ ' + esc(x.text)).join('<br>')}</div>` : ''}
    <div class="actions"><button class="btn ghost" data-act="lineup">調整陣容</button><button class="btn primary" data-act="start">開始比賽 ▶</button></div>
  </section>`
}


/** C 陣容配置：點兩個位置互換、點位置後從替補換人、調整棒次 */
export function lineupScreen(s: RunState, sel: Slot | null): string {
  const l = lineupOf(s)
  const field = SLOTS.map((slot) => {
    const id = s.team.slots[slot]
    const p = PLAYERS[id]
    const fit = slot === 'DH' || p.pos === slot
    return `<button class="pos ${sel === slot ? 'sel' : ''} ${fit ? '' : 'misfit'}" style="grid-area:${slot}" data-act="slot" data-slot="${slot}" aria-pressed="${sel === slot}" aria-label="${SLOT_NAME[slot]}：${esc(p.name)}">
      <span class="slot-name">${SLOT_NAME[slot]}</span>${playerSprite(id, 2)}<b>${esc(p.name)}</b><span class="tags">${playerTags(l, slot)}</span><small>${statLine(l, slot)}</small></button>`
  }).join('')
  const bench = s.team.bench.map((id) => {
    const p = PLAYERS[id]
    return `<li class="card bench-p">${playerSprite(id, 2)}<div class="grow"><b>${esc(p.name)}</b> <small>${SLOT_NAME[p.pos]}・${p.pit !== undefined ? '球威 ' + p.pit : '打 ' + p.bat + '・速 ' + p.spd + '・守 ' + p.def}</small></div>
      <button class="btn mini" data-act="bench" data-id="${id}" ${sel ? '' : 'disabled'}>${sel ? '換上' + SLOT_NAME[sel] : '先點位置'}</button></li>`
  }).join('')
  const order = s.team.order.map((id, i) => {
    const fits = orderFits(id, i)
    return `<li class="card order-p ${fits ? 'fit' : ''}"><span class="px no">${i + 1}</span><div class="grow"><b>${esc(PLAYERS[id].name)}</b> <small>${SLOT_NAME[slotOf(s.team, id)!]}・${ORDER_ROLE[i]}</small>${fits ? '<span class="fit-tag">適合 打擊+1</span>' : ''}</div>
      <button class="btn mini ghost" data-act="up" data-i="${i}" ${i === 0 ? 'disabled' : ''} aria-label="往前">↑</button><button class="btn mini ghost" data-act="down" data-i="${i}" ${i === 3 ? 'disabled' : ''} aria-label="往後">↓</button></li>`
  }).join('')
  const w = wasted(s.team)
  return `<section class="screen lineup" data-screen="lineup">
    <div class="head"><h2>陣容配置</h2></div>
    <div class="pick-hint ${sel ? 'on' : ''}" role="status">${sel ? `已選 <b>${SLOT_NAME[sel]}・${esc(PLAYERS[s.team.slots[sel]].name)}</b>：點另一個位置互換，或從替補換人；再點一次取消` : '點一個位置選取球員，再點另一個位置互換'}</div>
    <div class="field">${field}</div>
    ${w.length ? `<div class="warn">${w.map((x) => '⚠ ' + esc(x.text)).join('<br>')}</div>` : ''}
    <div class="cols">
      <div><h3>打擊順序</h3><ol class="order">${order}</ol><p class="hint">1～2 棒放速度／選球、3～4 棒放強打／逆轉：打擊 +1</p></div>
      <div><h3>替補</h3><ul class="bench">${bench || '<li class="none">還沒有替補（招募後被換下的人會在這裡）</li>'}</ul>
      <h3>連攜</h3>${synergyList(l)}</div>
    </div>
    <div class="actions"><button class="btn primary" data-act="done">完成，回賽前</button></div>
  </section>`
}
