// V3 棒球自走棋（三關 Prototype）的資料與規則數值：所有可調的數字都集中在這裡。
// 來源：設計稿《棒球自走棋 V3 Prototype 設計》SPEC v0.2 P0 與參考程式 v3-core.js（見 docs/v3-pr1-prototype.md 的差異與假設清單）。

export type SynergyId = 'power' | 'speed' | 'wall' | 'eye' | 'battery' | 'clutch'
export type Slot = 'P' | 'C' | 'IF' | 'OF' | 'DH'

export const SYNERGY_IDS: readonly SynergyId[] = ['power', 'speed', 'wall', 'eye', 'battery', 'clutch']
export const SLOTS: readonly Slot[] = ['OF', 'IF', 'P', 'C', 'DH']
/** 打擊的 4 個位置（投手不打擊） */
export const BAT_SLOTS: readonly Slot[] = ['C', 'IF', 'OF', 'DH']
/** 守備的 3 個位置（鐵壁只算這裡；投手另計） */
export const FIELD_SLOTS: readonly Slot[] = ['C', 'IF', 'OF']
export const SLOT_NAME: Record<Slot, string> = { P: '投手', C: '捕手', IF: '內野', OF: '外野', DH: '指定打擊' }

/** 比賽的基本規則（沒有任何連攜時） */
export const RULES = {
  innings: 3,
  /** 每半局最多幾個打席（3 出局前也會換場），讓一場維持 20～30 秒 */
  maxPlateAppearances: 6,
  /** d = (打擊 − 球威) × dScale */
  dScale: 0.7,
  strikeout: { base: 0.2, slope: -0.025, min: 0.05, max: 0.45 },
  walk: 0.08,
  hit: { base: 0.27, slope: 0.025, min: 0.1, max: 0.55 },
  /** 安打中長打的比例：base + slope × (打擊 − 5) */
  extraBase: { base: 0.15, slope: 0.04, min: 0.05, max: 0.5 },
  /** 長打中全壘打的比例 */
  homeRunShare: 0.25,
  groundShare: 0.55,
  doublePlay: 0.25,
  /** 第 fatigueInning 局起，我方投手球威 −fatigue（投捕搭檔可免除） */
  fatigueInning: 3,
  fatigue: 2,
  /** 放在適合的棒次：打擊 +1 */
  orderFitBonus: 1,
  /** 速度幾以上會自己盜壘 */
  stealNatural: 8,
  steal: { base: 0.5, slope: 0.06, min: 0.15, max: 0.95 },
  /** 外野守備 ≤ 這個值時，對手長打變三壘安打 */
  weakOutfield: 4,
  /** 守備值高於 5 時，每點把對手安打變出局的機率 */
  glovePerDef: 0.02,
  /** 對手打者速度 ≥ 8、我方內野守備 < 7：滾地 35% 跑成內野安打 */
  oppLegOut: { minSpd: 8, maxIfDef: 7, chance: 0.35 },
  nonPitcherPitch: 3,
} as const

/** 打擊順序：1～2 棒適合速度／選球，3～4 棒適合強打／逆轉 */
export const ORDER_FIT: readonly (readonly SynergyId[])[] = [['speed', 'eye'], ['speed', 'eye'], ['power', 'clutch'], ['power', 'clutch']]
export const ORDER_ROLE = ['1 棒・上壘', '2 棒・推進', '3 棒・打點', '4 棒・清壘'] as const

export interface SynergyRule {
  id: SynergyId
  name: string
  /** 徽章上的一個字（不只靠顏色辨識） */
  badge: string
  color: string
  /** 誰算人數：4 名打者／守備者（C、IF、OF）／投手＋捕手 */
  scope: 'batters' | 'fielders' | 'battery'
  /** 每一階需要的人數 */
  tiers: readonly number[]
  /** 進攻時生效或防守時生效 */
  side: 'offense' | 'defense'
  /** 觸發時機（給畫面與文件） */
  timing: string
  /** 每一階給玩家看的效果（跟 SYNERGY_PARAMS 對應） */
  effects: readonly string[]
}

export const SYNERGIES: Record<SynergyId, SynergyRule> = {
  power: { id: 'power', name: '強打連線', badge: '強', color: '#FF7A59', scope: 'batters', tiers: [2, 3], side: 'offense', timing: '我方安打時', effects: ['長打中全壘打的比例 25% → 70%；強打型打者長打率 +6%', '全部打者長打率再 +15%、全壘打比例 85%；全壘打後下一棒打擊 +2'] },
  speed: { id: 'speed', name: '速度戰隊', badge: '速', color: '#2EC4B6', scope: 'batters', tiers: [2, 3], side: 'offense', timing: '我方滾地球、上壘後', effects: ['速度 6 以上：滾地出局 35% 跑成內野安打；上壘就盜壘', '一壘安打時，二壘跑者直接回本壘'] },
  wall: { id: 'wall', name: '鐵壁防線', badge: '鐵', color: '#7FB2FF', scope: 'fielders', tiers: [2, 3], side: 'defense', timing: '對手打出安打時', effects: ['對手安打 22% 被守備者接殺（守位不合只有 10%）', '接殺再 +10%；一壘有人的滾地球雙殺 60%'] },
  eye: { id: 'eye', name: '選球達人', badge: '選', color: '#C59BFF', scope: 'batters', tiers: [2, 3], side: 'offense', timing: '我方每個打席', effects: ['被三振機率減半、保送 8% → 16%', '第 2 局起對手投手球威 −1'] },
  battery: { id: 'battery', name: '投捕搭檔', badge: '搭', color: '#FFC83D', scope: 'battery', tiers: [2], side: 'defense', timing: '對手每個打席', effects: ['投手和捕手都有標籤：三振率 ×1.4、第 3 局不疲勞'] },
  clutch: { id: 'clutch', name: '逆轉之星', badge: '逆', color: '#FF8FC0', scope: 'batters', tiers: [1, 2], side: 'offense', timing: '最後一局開始時我方落後', effects: ['點燃：本局全隊打擊 +3（每場最多一次）', '點燃時，一壘安打的打者直接上二壘（二壘空著時）'] },
}

/** 連攜實際改變的模擬參數（sim.ts 只從這裡讀） */
export const SYNERGY_PARAMS = {
  power: { homeRunShare: [0.25, 0.7, 0.85], taggedExtraBase: 0.06, tier2ExtraBase: 0.15, hotBonus: 2 },
  speed: { minSpeed: 6, infieldHit: 0.35, infieldHitVsGloves: 0.1, errorBonus: 0.15 },
  wall: { catchFit: 0.22, catchMisfit: 0.1, tier2Catch: 0.1, tier2DoublePlay: 0.6 },
  eye: { strikeoutMult: 0.5, walk: 0.16, tier2PitchDrop: 1, tier2FromInning: 2 },
  battery: { strikeoutMult: 1.4 },
  clutch: { batBonus: 3 },
} as const

export interface PlayerDef {
  id: string
  name: string
  pos: Slot
  rarity: 'N' | 'R' | 'E'
  bat: number
  spd: number
  def: number
  /** 只有投手有 */
  pit?: number
  tags: readonly SynergyId[]
  /** ★2 招牌技（只有幾位有；強化卡會解鎖） */
  star2?: { name: string; text: string }
  /** 像素圖：模板與調色盤 */
  sprite: { tpl: 'bat' | 'pit' | 'cat'; cap: string; skin?: string; shirt?: string }
}

const P = (p: PlayerDef) => p
export const PLAYERS: Record<string, PlayerDef> = {
  wind: P({ id: 'wind', name: '疾風', pos: 'IF', rarity: 'R', bat: 5, spd: 9, def: 6, tags: ['speed'], star2: { name: '神速', text: '盜壘必定成功' }, sprite: { tpl: 'bat', cap: '#2EC4B6' } }),
  megane: P({ id: 'megane', name: '眼鏡仔', pos: 'OF', rarity: 'N', bat: 6, spd: 6, def: 4, tags: ['eye', 'speed'], star2: { name: '纏鬥', text: '被三振機率再 −20%' }, sprite: { tpl: 'bat', cap: '#9B5DE5', skin: '#F2D2B0' } }),
  tora: P({ id: 'tora', name: '虎丸', pos: 'DH', rarity: 'E', bat: 8, spd: 3, def: 2, tags: ['power', 'clutch'], star2: { name: '清壘', text: '有跑者時長打率 +15%' }, sprite: { tpl: 'bat', cap: '#E4572E', skin: '#E9B48A', shirt: '#FFE3A3' } }),
  tetsu: P({ id: 'tetsu', name: '鐵面', pos: 'C', rarity: 'R', bat: 5, spd: 3, def: 7, tags: ['battery', 'power'], star2: { name: '阻殺', text: '對手盜壘成功率 −40%' }, sprite: { tpl: 'cat', cap: '#3B82F6' } }),
  hino: P({ id: 'hino', name: '火球', pos: 'P', rarity: 'E', bat: 2, spd: 4, def: 5, pit: 7, tags: ['battery'], star2: { name: '火球', text: '球威 +1' }, sprite: { tpl: 'pit', cap: '#FFB800', skin: '#F0C097' } }),
  kuma: P({ id: 'kuma', name: '熊大', pos: 'OF', rarity: 'E', bat: 5, spd: 4, def: 9, tags: ['wall'], sprite: { tpl: 'bat', cap: '#8B5A2B', skin: '#D9A066', shirt: '#E8E0CC' } }),
  ishi: P({ id: 'ishi', name: '石頭', pos: 'OF', rarity: 'R', bat: 8, spd: 3, def: 3, tags: ['power'], sprite: { tpl: 'bat', cap: '#6B7280', skin: '#E9B48A' } }),
  goda: P({ id: 'goda', name: '剛田', pos: 'DH', rarity: 'E', bat: 9, spd: 2, def: 3, tags: ['power', 'wall'], sprite: { tpl: 'bat', cap: '#B91C1C', skin: '#D9A066', shirt: '#F3D9D9' } }),
  shiro: P({ id: 'shiro', name: '白鳥', pos: 'IF', rarity: 'R', bat: 5, spd: 8, def: 8, tags: ['speed', 'wall'], sprite: { tpl: 'bat', cap: '#E5E7EB', shirt: '#D8E6FF' } }),
  hikari: P({ id: 'hikari', name: '阿光', pos: 'OF', rarity: 'R', bat: 5, spd: 8, def: 6, tags: ['eye', 'speed'], sprite: { tpl: 'bat', cap: '#22C55E' } }),
  miya: P({ id: 'miya', name: '小宮', pos: 'C', rarity: 'R', bat: 4, spd: 5, def: 8, tags: ['battery', 'eye'], sprite: { tpl: 'cat', cap: '#A855F7' } }),
  hyoga: P({ id: 'hyoga', name: '冰川', pos: 'P', rarity: 'E', bat: 2, spd: 3, def: 5, pit: 9, tags: [], sprite: { tpl: 'pit', cap: '#38BDF8', skin: '#F5D7C0' } }),
}

export interface OpponentBatter {
  name: string
  bat: number
  spd: number
}
/** 對手球隊：一位投手、4 名打者、整隊守備，加上隊伍特色 */
export interface Opponent {
  id: string
  name: string
  short: string
  style: string
  pitch: number
  def: number
  batters: readonly OpponentBatter[]
  /** 防守型：我方非全壘打的安打有這個機率被接走 */
  gloves?: number
  /** 守備差：我方滾地出局有這個機率變成失誤上壘 */
  errors?: number
  threat: string
  weak: string
  counter: string
  color: { cap: string; shirt: string; pants: string }
}

const batters = (short: string, bat: number, spd: number): OpponentBatter[] =>
  ['一棒', '二棒', '三棒', '四棒'].map((n, i) => ({ name: short + n, bat: bat + (i === 3 ? 2 : i === 2 ? 1 : 0), spd: spd - (i === 3 ? 3 : 0) }))

export const OPPONENTS: readonly Opponent[] = [
  { id: 'rookie', name: '新手鎮少棒', short: '新手鎮', style: '均衡型', pitch: 4, def: 5, batters: batters('新手鎮', 4, 5), threat: '沒有明顯的強項', weak: '整體偏弱', counter: '照自己的節奏打，熟悉連攜', color: { cap: '#94A3B8', shirt: '#E2E8F0', pants: '#475569' } },
  { id: 'iron', name: '鐵壁高中', short: '鐵壁', style: '防守型', pitch: 4, def: 8, gloves: 0.5, batters: batters('鐵壁', 6, 4), threat: '很會守：一般安打一半被接走，很難跑成內野安打', weak: '投手球威弱', counter: '強打連線：全壘打接不到', color: { cap: '#1E3A8A', shirt: '#DBEAFE', pants: '#1E293B' } },
  { id: 'flash', name: '閃電商工', short: '閃電', style: '速度型', pitch: 8, def: 3, errors: 0.25, batters: batters('閃電', 5, 9), threat: '王牌三振多；打者很快，內野安打、盜壘多', weak: '守備差，滾地球常失誤', counter: '選球對付三振；內野守備與捕手擋住跑壘', color: { cap: '#FACC15', shirt: '#FEF9C3', pants: '#713F12' } },
]

export const START_TEAM = {
  slots: { OF: 'megane', IF: 'wind', P: 'hino', C: 'tetsu', DH: 'tora' } as Record<Slot, string>,
  order: ['wind', 'megane', 'tetsu', 'tora'],
}
export const START_LIVES = 3
export const STAGES = OPPONENTS.length
export const BENCH_LIMIT = 3
/** 第 1 關第一次挑戰的教學種子：新玩家一定看到連攜（見 docs/v3-pr1-prototype.md） */
export const TUTORIAL_SEED = 383
