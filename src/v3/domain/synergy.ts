// 隊伍、位置與連攜計算（純函式）
import { BAT_SLOTS, FIELD_SLOTS, ORDER_FIT, PLAYERS, RULES, SLOTS, SYNERGIES, SYNERGY_IDS, type Slot, type SynergyId } from './data'

export type SynergyCounts = Record<SynergyId, number>
export type Tactics = Partial<Record<SynergyId, number>>

/** 征途裡的隊伍：5 個位置、4 人打擊順序、替補、星等、持續戰術 */
export interface Team {
  slots: Record<Slot, string>
  /** 4 名打者（C、IF、OF、DH 的球員），依棒次 */
  order: string[]
  bench: string[]
  stars: Record<string, number>
  /** 持續整趟的戰術（不佔位置的連攜人數） */
  tactics: Tactics
}

/** 這一場用的隊伍：征途隊伍＋只有本場有效的戰術 */
export interface Lineup extends Team {
  matchTactics?: Tactics
}

export const zeroCounts = (): SynergyCounts => ({ power: 0, speed: 0, wall: 0, eye: 0, battery: 0, clutch: 0 })

/** 連攜人數：打擊型看 4 名打者（投手不打擊）；鐵壁看 C、IF、OF（指打不守備）；投捕看投手與捕手 */
export function counts(t: Lineup): SynergyCounts {
  const c = zeroCounts()
  for (const k of SYNERGY_IDS) c[k] += (t.tactics[k] ?? 0) + (t.matchTactics?.[k] ?? 0)
  for (const sl of BAT_SLOTS) for (const k of PLAYERS[t.slots[sl]].tags) if (SYNERGIES[k].scope === 'batters') c[k]++
  for (const sl of FIELD_SLOTS) if (PLAYERS[t.slots[sl]].tags.includes('wall')) c.wall++
  for (const sl of ['P', 'C'] as const) if (PLAYERS[t.slots[sl]].tags.includes('battery')) c.battery++
  return c
}
export const tierOf = (k: SynergyId, n: number) => SYNERGIES[k].tiers.filter((x) => n >= x).length
export function tiers(t: Lineup): SynergyCounts {
  const c = counts(t), out = zeroCounts()
  for (const k of SYNERGY_IDS) out[k] = tierOf(k, c[k])
  return out
}

export interface Wasted {
  slot: Slot
  tag: SynergyId | null
  text: string
}
/** 因為位置而沒有作用的標籤或能力 */
export function wasted(t: Team): Wasted[] {
  const out: Wasted[] = []
  if (PLAYERS[t.slots.DH].tags.includes('wall')) out.push({ slot: 'DH', tag: 'wall', text: PLAYERS[t.slots.DH].name + '在指定打擊不守備：鐵壁不算' })
  for (const k of PLAYERS[t.slots.P].tags) if (SYNERGIES[k].scope === 'batters') out.push({ slot: 'P', tag: k, text: '投手不打擊：' + SYNERGIES[k].name + '不算' })
  if (PLAYERS[t.slots.C].tags.includes('battery') === false && PLAYERS[t.slots.P].tags.includes('battery')) out.push({ slot: 'P', tag: 'battery', text: '投捕搭檔要捕手也有標籤' })
  for (const sl of FIELD_SLOTS) { const p = PLAYERS[t.slots[sl]]; if (p.pos !== sl) out.push({ slot: sl, tag: null, text: p.name + '守位不合：守備減半' }) }
  if (PLAYERS[t.slots.P].pos !== 'P') out.push({ slot: 'P', tag: null, text: PLAYERS[t.slots.P].name + '不是投手：球威只有 ' + RULES.nonPitcherPitch })
  return out
}

export const orderFits = (id: string, index: number) => PLAYERS[id].tags.some((k) => ORDER_FIT[index]?.includes(k))
export const slotOf = (t: Team, id: string) => SLOTS.find((s) => t.slots[s] === id) ?? null
export const starOf = (t: Team, id: string) => t.stars[id] ?? 1
export const hasStar2 = (t: Team, id: string) => starOf(t, id) >= 2 && SLOTS.some((s) => t.slots[s] === id)

/** 球員在這個位置的實際能力 */
export interface Effective {
  id: string
  name: string
  slot: Slot
  bat: number
  spd: number
  def: number
  pit: number
  fit: boolean
  tags: readonly SynergyId[]
}
export function effective(t: Team, slot: Slot): Effective {
  const id = t.slots[slot], p = PLAYERS[id], star = starOf(t, id) - 1, fit = slot === 'DH' || p.pos === slot
  const orderIdx = t.order.indexOf(id)
  return {
    id, name: p.name, slot,
    bat: p.bat + star + (orderIdx >= 0 && orderFits(id, orderIdx) ? RULES.orderFitBonus : 0),
    spd: p.spd,
    def: slot === 'DH' ? 0 : fit ? p.def : Math.floor(p.def / 2),
    pit: slot === 'P' ? (p.pit !== undefined ? p.pit + star : RULES.nonPitcherPitch) : 0,
    fit, tags: p.tags,
  }
}

/** 隊伍輪廓（取代單一戰力數字）：火力、機動、防守 */
export function profile(t: Lineup): { fire: number; move: number; def: number } {
  const tr = tiers(t)
  const bats = t.order.map((id) => effective(t, slotOf(t, id)!))
  const avg = (xs: number[]) => xs.reduce((a, v) => a + v, 0) / xs.length
  const r = (x: number) => Math.round(x * 10) / 10
  return {
    fire: r(avg(bats.map((b) => b.bat)) + tr.power * 1.2 + tr.clutch * 0.4),
    move: r(avg(bats.map((b) => b.spd)) * 0.7 + tr.speed * 1.2 + tr.eye * 1.0),
    def: r(avg(FIELD_SLOTS.map((s) => effective(t, s).def)) * 0.6 + effective(t, 'P').pit * 0.5 + tr.wall + tr.battery),
  }
}

/** 隊伍是否合法：5 個位置都有人且不重複、打擊順序剛好是 4 名打者、替補不在場上 */
export function teamIssues(t: Team): string[] {
  const out: string[] = []
  const ids = SLOTS.map((s) => t.slots[s])
  if (ids.some((id) => !PLAYERS[id])) out.push('有不認識的球員')
  if (new Set(ids).size !== ids.length) out.push('同一名球員不能守兩個位置')
  const batters = BAT_SLOTS.map((s) => t.slots[s])
  if (t.order.length !== 4 || new Set(t.order).size !== 4 || t.order.some((id) => !batters.includes(id))) out.push('打擊順序必須是 4 名打者')
  if (t.bench.some((id) => !PLAYERS[id] || ids.includes(id))) out.push('替補不能在場上')
  if (new Set(t.bench).size !== t.bench.length) out.push('替補重複')
  for (const [id, s] of Object.entries(t.stars)) if (!PLAYERS[id] || !Number.isInteger(s) || s < 1 || s > 3) out.push('星等不合法')
  for (const [k, n] of Object.entries(t.tactics)) if (!SYNERGY_IDS.includes(k as SynergyId) || !Number.isInteger(n) || (n as number) < 0) out.push('戰術不合法')
  return out
}
