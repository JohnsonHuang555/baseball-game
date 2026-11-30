// 畫面共用的小元件（只產生 HTML 字串，不碰狀態）
import { BAT_SLOTS, FIELD_SLOTS, PLAYERS, SLOT_NAME, SYNERGIES, SYNERGY_IDS, type Slot, type SynergyId } from '../domain/data'
import { counts, effective, tierOf, wasted, type Lineup } from '../domain/synergy'

export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

export const badge = (k: SynergyId, cls = '') => `<span class="bd ${cls}" style="background:${SYNERGIES[k].color}" title="${SYNERGIES[k].name}">${SYNERGIES[k].badge}</span>`
export const hearts = (n: number, max = 3) => `<span class="hearts" aria-label="剩餘 ${n} 條命">${'♥'.repeat(n)}<span class="lost">${'♥'.repeat(Math.max(0, max - n))}</span></span>`

export interface SynergyRow {
  id: SynergyId
  name: string
  count: number
  tier: number
  /** 下一階需要的人數（已滿為 null） */
  next: number | null
  effect: string
  /** 計入的人 */
  members: string[]
  /** 有標籤但因為位置不算的人 */
  wastedBy: string[]
  /** 給玩家看的缺少條件 */
  missing: string | null
}

const scopeText = { batters: '4 名打者（投手不算）', fielders: '捕手、內野、外野（指打不算）', battery: '投手與捕手' }

/** 六種連攜的狀態：生效中排前面，再來是差一點的 */
export function synergyRows(l: Lineup): SynergyRow[] {
  const c = counts(l)
  const waste = wasted(l)
  const rows = SYNERGY_IDS.map((k): SynergyRow => {
    const def = SYNERGIES[k]
    const tier = tierOf(k, c[k])
    const slots: readonly Slot[] = def.scope === 'batters' ? BAT_SLOTS : def.scope === 'fielders' ? FIELD_SLOTS : ['P', 'C']
    const members = slots.filter((s) => PLAYERS[l.slots[s]].tags.includes(k)).map((s) => PLAYERS[l.slots[s]].name)
    const extra = (l.tactics[k] ?? 0) + (l.matchTactics?.[k] ?? 0)
    if (extra > 0) members.push('戰術 +' + extra)
    const next = def.tiers[tier] ?? null
    const wastedBy = waste.filter((w) => w.tag === k).map((w) => w.text)
    let missing: string | null = null
    if (next !== null) {
      const need = next - c[k]
      missing = (tier === 0 ? '還差 ' : '升到 Lv' + (tier + 1) + ' 還差 ') + need + ' 人：' + scopeText[def.scope] + '中要有' + def.name + '標籤'
      if (k === 'battery') missing = tier === 0 ? '投手和捕手都要有投捕標籤' : null
    }
    return { id: k, name: def.name, count: c[k], tier, next, effect: def.effects[Math.max(0, tier - 1)], members, wastedBy, missing }
  })
  return rows.sort((a, b) => b.tier - a.tier || (a.next ?? 99) - a.count - ((b.next ?? 99) - b.count))
}

export function synergyList(l: Lineup, opts: { compact?: boolean } = {}): string {
  const rows = synergyRows(l)
  const active = rows.filter((r) => r.tier > 0)
  const rest = rows.filter((r) => r.tier === 0)
  const row = (r: SynergyRow) => `<li class="syn ${r.tier ? 'on' : 'off'}">
    ${badge(r.id)}<div class="grow"><div class="syn-h"><b>${esc(r.name)}</b>${r.tier ? `<span class="lv">Lv${r.tier}</span>` : ''}<span class="px cnt">${r.count}/${r.next ?? SYNERGIES[r.id].tiers[SYNERGIES[r.id].tiers.length - 1]}</span></div>
    <div class="syn-fx">${esc(r.tier ? r.effect : SYNERGIES[r.id].effects[0])}</div>
    ${!opts.compact && r.members.length ? `<div class="syn-m">計入：${esc(r.members.join('、'))}</div>` : ''}
    ${!opts.compact && r.missing ? `<div class="syn-miss">${esc(r.missing)}</div>` : ''}
    ${r.wastedBy.map((w) => `<div class="syn-waste">${esc(w)}</div>`).join('')}</div></li>`
  return `<ul class="syns">${active.map(row).join('') || '<li class="none">還沒有生效的連攜</li>'}</ul>
    ${opts.compact ? '' : `<details class="more"><summary>其他連攜與缺少條件（${rest.length}）</summary><ul class="syns">${rest.map(row).join('')}</ul></details>`}`
}

export function statLine(l: Lineup, slot: Slot): string {
  const e = effective(l, slot)
  if (slot === 'P') return '球威 ' + e.pit
  return '打 ' + e.bat + '・速 ' + e.spd + (slot === 'DH' ? '' : '・守 ' + e.def)
}

export function playerTags(l: Lineup, slot: Slot): string {
  const id = l.slots[slot]
  const w = wasted(l)
  return PLAYERS[id].tags.map((k) => badge(k, w.some((x) => x.slot === slot && x.tag === k) ? 'dim' : '')).join('')
}

export const slotName = (s: Slot) => SLOT_NAME[s]
