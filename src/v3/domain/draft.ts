// 三選一：設計稿的三關卡組（五個取捨情境都靠它們），加上確定性的替補規則與影響預覽
import { BENCH_LIMIT, PLAYERS, SLOTS, SYNERGIES, SYNERGY_IDS, type SynergyId } from './data'
import { counts, profile, tierOf, wasted, type Tactics, type Team } from './synergy'
import { rng } from './sim'

export type CardKind = 'recruit' | 'enhance' | 'tactic'
export interface Card {
  id: string
  kind: CardKind
  rarity: 'N' | 'R' | 'E'
  title: string
  /** 對陣容的主要幫助（一句話） */
  help: string
  /** 對本場或之後關卡的效果 */
  next: string
  /** 持續整趟或只有本場 */
  scope: 'run' | 'match'
  playerId?: string
  synergy?: SynergyId
  amount?: number
}

const recruit = (playerId: string, rarity: Card['rarity'], help: string, next: string): Card => ({ id: 'recruit:' + playerId, kind: 'recruit', rarity, title: PLAYERS[playerId].name + '・' + { P: '投手', C: '捕手', IF: '內野手', OF: '外野手', DH: '指定打擊' }[PLAYERS[playerId].pos], help, next, scope: 'run', playerId })
const enhance = (playerId: string, help: string, next: string): Card => ({ id: 'enhance:' + playerId, kind: 'enhance', rarity: 'R', title: PLAYERS[playerId].name + ' ★2「' + (PLAYERS[playerId].star2?.name ?? '') + '」', help, next, scope: 'run', playerId })
const tactic = (id: string, title: string, synergy: SynergyId, scope: Card['scope'], rarity: Card['rarity'], help: string, next: string): Card => ({ id: 'tactic:' + id, kind: 'tactic', rarity, title, help, next, scope, synergy, amount: 1 })

/** 每一關的設計卡組（設計稿 SPEC v0.2「三選一選項設計與五個情境」） */
export const STAGE_OFFERS: readonly (readonly Card[])[] = [
  [
    recruit('ishi', 'R', '補火力：打擊 8，全壘打變多', '下一關鐵壁高中：全壘打是唯一接不到的球'),
    enhance('wind', '盜壘必定成功：1 棒上壘就是得分位置', '對鐵壁高中幫助小（很難上壘）'),
    tactic('wall-plan', '鐵壁布陣', 'wall', 'run', 'E', '鐵壁人數永久 +1：現在還不會啟動', '之後只要再上一名鐵壁球員就啟動'),
  ],
  [
    recruit('goda', 'E', '打擊 9，隊上最強的打者', '他的鐵壁在指定打擊不算；換掉虎丸會失去逆轉之星'),
    recruit('hikari', 'R', '速度 8＋選球：上壘機器', '本關對鐵壁高中不利；第 3 關對閃電商工很強'),
    tactic('power-order', '強攻指令', 'power', 'match', 'R', '本場強打人數 +1', '只有這一場有效'),
  ],
  [
    recruit('hyoga', 'E', '球威 9，全隊最強的投手', '沒有投捕標籤：會失去投捕搭檔'),
    recruit('shiro', 'R', '守備 8＋速度 8：擋住內野安打', '閃電商工的內野安打大減'),
    enhance('tetsu', '對手盜壘成功率 −40%', '閃電商工最愛盜壘'),
  ],
]

/** 設計卡組不能用時的替補（例：招募的人已經在隊上、強化的人已經不在場上） */
const FALLBACK_RECRUITS = ['kuma', 'hikari', 'miya', 'shiro', 'ishi', 'goda', 'hyoga']
const onTeam = (team: Team, id: string) => SLOTS.some((s) => team.slots[s] === id) || team.bench.includes(id)

/**
 * 這一關的三張卡：由 runSeed 與關卡決定，同一個存檔永遠是同一批（進入三選一時就寫進存檔，重新整理不會變）。
 * 設計卡組可用就照用；不能用的那張，用種子從替補清單挑一張同種類的卡
 */
export function rollDraft(runSeed: number, stage: number, team: Team): Card[] {
  const R = rng((runSeed ^ (stage * 0x9e3779b1)) >>> 0)
  const used = new Set<string>()
  return STAGE_OFFERS[stage - 1].map((card) => {
    let c = card
    if (c.kind === 'recruit' && onTeam(team, c.playerId!)) {
      const pool = FALLBACK_RECRUITS.filter((id) => !onTeam(team, id) && !used.has('recruit:' + id) && id !== c.playerId)
      const pick = pool[Math.floor(R() * pool.length)]
      if (pick) c = recruit(pick, PLAYERS[pick].rarity === 'N' ? 'R' : PLAYERS[pick].rarity, '補上新的連攜標籤', '換下同守位的球員')
    }
    if (c.kind === 'enhance' && (!SLOTS.some((s) => team.slots[s] === c.playerId) || (team.stars[c.playerId!] ?? 1) >= 2)) {
      const pool = SLOTS.map((s) => team.slots[s]).filter((id) => PLAYERS[id].star2 && (team.stars[id] ?? 1) < 2 && !used.has('enhance:' + id))
      const pick = pool[Math.floor(R() * pool.length)]
      if (pick) c = enhance(pick, PLAYERS[pick].star2!.text, '持續有效')
    }
    used.add(c.id)
    return c
  })
}

export interface Applied {
  team: Team
  matchTactics: Tactics
}
/** 套用一張卡（不改輸入）：招募＝換上他的本職守位、被換下的進替補；強化＝★+1；戰術＝連攜人數 +1 */
export function applyCard(team: Team, matchTactics: Tactics, card: Card): Applied {
  const t: Team = { slots: { ...team.slots }, order: [...team.order], bench: [...team.bench], stars: { ...team.stars }, tactics: { ...team.tactics } }
  const m: Tactics = { ...matchTactics }
  if (card.kind === 'recruit') {
    const id = card.playerId!, pos = PLAYERS[id].pos, out = t.slots[pos]
    t.slots[pos] = id
    t.bench = [...t.bench.filter((x) => x !== id), out].slice(-BENCH_LIMIT)
    t.order = t.order.map((o) => (o === out ? id : o))
  } else if (card.kind === 'enhance') {
    t.stars[card.playerId!] = Math.min(3, (t.stars[card.playerId!] ?? 1) + 1)
  } else if (card.scope === 'run') t.tactics[card.synergy!] = (t.tactics[card.synergy!] ?? 0) + (card.amount ?? 1)
  else m[card.synergy!] = (m[card.synergy!] ?? 0) + (card.amount ?? 1)
  return { team: t, matchTactics: m }
}

export interface Impact {
  /** 啟動或升級 */
  gain: { synergy: SynergyId; from: number; to: number; tierUp: boolean }[]
  lose: { synergy: SynergyId; from: number; to: number }[]
  /** 人數增加但還沒啟動（投資） */
  pending: { synergy: SynergyId; from: number; to: number; maxed: boolean }[]
  wasted: string[]
  replaced: string | null
  profile: { fire: number; move: number; def: number }
}
export function cardImpact(team: Team, matchTactics: Tactics, card: Card): Impact {
  const after = applyCard(team, matchTactics, card)
  const c0 = counts({ ...team, matchTactics }), c1 = counts({ ...after.team, matchTactics: after.matchTactics })
  const gain: Impact['gain'] = [], lose: Impact['lose'] = [], pending: Impact['pending'] = []
  for (const k of SYNERGY_IDS) {
    const a = tierOf(k, c0[k]), b = tierOf(k, c1[k])
    if (b > a) gain.push({ synergy: k, from: c0[k], to: c1[k], tierUp: a > 0 })
    else if (b < a) lose.push({ synergy: k, from: c0[k], to: c1[k] })
    else if (c1[k] > c0[k]) pending.push({ synergy: k, from: c0[k], to: c1[k], maxed: b === SYNERGIES[k].tiers.length })
  }
  const w0 = new Set(wasted(team).map((w) => w.text))
  const p0 = profile({ ...team, matchTactics }), p1 = profile({ ...after.team, matchTactics: after.matchTactics })
  const r = (x: number) => Math.round(x * 10) / 10
  return {
    gain, lose, pending,
    wasted: wasted(after.team).map((w) => w.text).filter((x) => !w0.has(x)),
    replaced: card.kind === 'recruit' ? PLAYERS[team.slots[PLAYERS[card.playerId!].pos]].name : null,
    profile: { fire: r(p1.fire - p0.fire), move: r(p1.move - p0.move), def: r(p1.def - p0.def) },
  }
}
