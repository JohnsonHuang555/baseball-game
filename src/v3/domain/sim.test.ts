import { describe, expect, it } from 'vitest'
import { OPPONENTS, PLAYERS, RULES, START_TEAM, SYNERGIES, SYNERGY_IDS, type SynergyId } from './data'
import { beats, MAX_BEATS } from './playback'
import { explain } from './explain'
import { simulate, verifyEvents, type MatchResult } from './sim'
import { counts, effective, orderFits, tiers, wasted, type Lineup } from './synergy'

const T = (slots: Partial<Lineup['slots']> = {}, order: string[] = START_TEAM.order, extra: Partial<Lineup> = {}): Lineup => ({ slots: { ...START_TEAM.slots, ...slots }, order, bench: [], stars: {}, tactics: {}, ...extra })
const START = T()
const FLOWS = {
  power: T({ OF: 'ishi', DH: 'goda' }, ['wind', 'tetsu', 'goda', 'ishi']),
  speed: T({ C: 'miya', DH: 'hikari' }, ['wind', 'hikari', 'megane', 'miya']),
  wall: T({ OF: 'kuma', IF: 'shiro' }, ['shiro', 'tetsu', 'tora', 'kuma']),
  trap: T({ P: 'hyoga', DH: 'goda' }, ['wind', 'megane', 'tetsu', 'goda']),
}
const many = (team: Lineup, opp: number, n: number, from = 1) => Array.from({ length: n }, (_, i) => simulate(team, OPPONENTS[opp], (from + i) * 7919))
const winRate = (rs: MatchResult[]) => rs.filter((r) => r.win).length / rs.length
const countKind = (rs: MatchResult[], pred: (e: MatchResult['events'][number]) => boolean) => rs.reduce((a, r) => a + r.events.filter(pred).length, 0)

describe('確定性與完整比賽流程', () => {
  it('同樣的隊伍、對手、種子：結果完全一樣；換種子會不同', () => {
    expect(simulate(START, OPPONENTS[1], 42)).toEqual(simulate(START, OPPONENTS[1], 42))
    expect(JSON.stringify(simulate(START, OPPONENTS[1], 43))).not.toBe(JSON.stringify(simulate(START, OPPONENTS[1], 42)))
  })

  it('事件可以重算出比分與出局；每一分都有對應事件（900 場 × 4 種隊伍）', () => {
    for (const team of [START, ...Object.values(FLOWS)]) for (let o = 0; o < 3; o++) for (const r of many(team, o, 300)) expect(verifyEvents(r)).toEqual([])
  })

  it('三局制：上下半局輪流、每半局 3 出局或打席上限；後攻領先不打 3 局下；平手才延長', () => {
    for (const r of many(START, 0, 400)) {
      const labels = [...new Set(r.events.map((e) => e.label))]
      expect(labels[0]).toBe('1局上')
      const halves = new Map<string, number>()
      for (const e of r.events) halves.set(e.label, (halves.get(e.label) ?? 0) + (e.kind === 'ignite' ? 0 : 1))
      for (const [label, n] of halves) {
        const evs = r.events.filter((e) => e.label === label)
        const last = evs[evs.length - 1]
        const pas = evs.filter((e) => !['steal', 'caught', 'ignite'].includes(e.kind)).length
        const walkoff = label.endsWith('下') && last.us > last.them && (label.startsWith('3') || label.startsWith('延長'))
        expect(last.outsAfter === 3 || pas === RULES.maxPlateAppearances || walkoff, label + ' ' + n).toBe(true)
      }
      if (labels.includes('延長上')) expect(r.events.find((e) => e.label === '延長上')!.basesBefore[1]).toBe(true)
      const third = r.events.filter((e) => e.label === '3局上')
      if (third.length && third[third.length - 1].us > third[third.length - 1].them) expect(labels).not.toContain('3局下')
    }
  })

  it('支援三振、保送、一壘／二壘安打、全壘打、出局、得分、盜壘、美技守備', () => {
    const rs = [...many(START, 0, 300), ...many(FLOWS.wall, 2, 300)]
    for (const k of ['k', 'bb', 'single', 'double', 'hr', 'out', 'steal', 'catch', 'dp'] as const) expect(countKind(rs, (e) => e.kind === k), k).toBeGreaterThan(0)
    expect(rs.some((r) => r.us > 0 && r.them > 0)).toBe(true)
  })

  it('播放只挑拍子，不改結果：最多 12 拍＋終局，比分與模擬一致', () => {
    for (const r of many(START, 1, 300)) {
      const b = beats(r)
      expect(b.length).toBeLessThanOrEqual(MAX_BEATS + 1)
      expect(b[b.length - 1]).toEqual({ type: 'final', win: r.win, us: r.us, them: r.them, tiebreak: r.tiebreak })
    }
  })
})

describe('反事實：只有真的改變結果才算「造成」', () => {
  it('沒有生效的連攜不會出現在任何事件；proven 與 boosted 不重疊；proven 一定有反事實文字', () => {
    for (const team of [START, ...Object.values(FLOWS)]) {
      const tr = tiers(team)
      for (const r of many(team, 2, 200)) for (const e of r.events) {
        for (const k of [...e.proven, ...e.boosted]) expect(tr[k], k).toBeGreaterThan(0)
        expect(e.proven.filter((k) => e.boosted.includes(k))).toEqual([])
        if (e.proven.length) expect(e.counterfactual).toMatch(/^沒有/)
      }
    }
  })

  it('被證明的連攜只會讓擁有它的一方變好：防守連攜不會「造成」對手安打，進攻連攜不會「造成」我方被三振或出局', () => {
    let adverse = 0, relevant = 0
    for (const team of [START, ...Object.values(FLOWS)]) for (let o = 0; o < 3; o++) for (const r of many(team, o, 200)) {
      adverse += r.adverse
      for (const e of r.events) {
        if (e.proven.length || e.boosted.length) relevant++
        if (e.offense === 'them' && e.proven.length && e.kind !== 'steal') expect(['single', 'double', 'triple', 'hr', 'infieldhit', 'error'], e.text).not.toContain(e.kind)
        if (e.offense === 'us' && e.proven.some((k) => k !== 'clutch')) expect(['k', 'out', 'dp', 'robbed', 'caught'], e.text).not.toContain(e.kind)
      }
    }
    // 拿掉連攜反而比較好的情況很少（例：選球把三振變成雙殺），這些不宣稱任何因果
    expect(adverse / relevant).toBeLessThan(0.03)
  })

  it('每一分的連攜歸因都來自被證明的事件：歸因的連攜在那位跑者的路上至少被證明一次', () => {
    for (const r of many(FLOWS.speed, 2, 300)) for (const run of r.runs.filter((x) => x.side === 'us')) {
      for (const k of run.synergies) {
        const path = r.events.slice(Math.max(0, run.reachedAt), run.event + 1)
        expect(path.some((e) => e.proven.includes(k)), k).toBe(true)
      }
    }
  })
})

/** 開／關同一個連攜：同一批人、同一批種子，只用人數修正把它固定在 Lv1 或 0（其他連攜不動），比較真實模擬的指標 */
function toggle(k: SynergyId, base: Lineup, opp: number, n = 1500) {
  const have = counts(base)[k]
  const on: Lineup = { ...base, tactics: { ...base.tactics, [k]: SYNERGIES[k].tiers[0] - have } }
  const off: Lineup = { ...base, tactics: { ...base.tactics, [k]: -99 } }
  expect(tiers(on)[k]).toBe(1)
  expect(tiers(off)[k]).toBe(0)
  return { on: many(on, opp, n), off: many(off, opp, n) }
}
/** 沒有任何標籤生效的基準隊伍（用來單獨測一個連攜） */
const BLANK = T({ OF: 'kuma', IF: 'wind', C: 'tetsu', DH: 'ishi', P: 'hyoga' }, ['wind', 'kuma', 'tetsu', 'ishi'])

describe('六種連攜：啟動條件與真的改變比賽', () => {
  it('啟動條件：打擊型只算 4 名打者、鐵壁只算 C／IF／OF、投捕要 P 與 C', () => {
    expect(counts(START)).toMatchObject({ power: 2, speed: 2, eye: 1, battery: 2, clutch: 1, wall: 0 })
    const godaDH = T({ DH: 'goda' })
    expect(counts(godaDH).wall).toBe(0)
    expect(wasted(godaDH).map((w) => w.text)).toContain('剛田在指定打擊不守備：鐵壁不算')
    const godaOF = T({ OF: 'goda' }, ['wind', 'goda', 'tetsu', 'tora'])
    expect(counts(godaOF).wall).toBe(1)
    expect(counts(T({ P: 'hyoga' })).battery).toBe(1)
    expect(tiers(T({ P: 'hyoga' })).battery).toBe(0)
    expect(tiers(START)).toMatchObject({ power: 1, speed: 1, battery: 1, clutch: 1, eye: 0, wall: 0 })
  })

  it('強打連線：全壘打變多，被證明的全壘打「沒有它會是較差的結果」', () => {
    const { on, off } = toggle('power', BLANK, 0)
    expect(countKind(on, (e) => e.offense === 'us' && e.kind === 'hr')).toBeGreaterThan(countKind(off, (e) => e.offense === 'us' && e.kind === 'hr') * 2)
    expect(countKind(on, (e) => e.proven.includes('power') && e.kind === 'hr')).toBeGreaterThan(0)
    expect(countKind(off, (e) => e.proven.includes('power'))).toBe(0)
  })

  it('速度戰隊：內野安打與盜壘出現，對手失誤上壘變多', () => {
    const { on, off } = toggle('speed', START, 2)
    expect(countKind(on, (e) => e.offense === 'us' && e.kind === 'infieldhit')).toBeGreaterThan(0)
    expect(countKind(off, (e) => e.offense === 'us' && e.kind === 'infieldhit')).toBe(0)
    expect(countKind(on, (e) => e.offense === 'us' && e.kind === 'error')).toBeGreaterThan(countKind(off, (e) => e.offense === 'us' && e.kind === 'error'))
    expect(countKind(on, (e) => e.kind === 'steal' && e.proven.includes('speed'))).toBeGreaterThan(0)
  })

  it('鐵壁防線：對手的安打被接殺、對手得分下降', () => {
    const { on, off } = toggle('wall', BLANK, 2)
    expect(countKind(on, (e) => e.kind === 'catch' && e.proven.includes('wall'))).toBeGreaterThan(0)
    expect(on.reduce((a, r) => a + r.them, 0)).toBeLessThan(off.reduce((a, r) => a + r.them, 0))
  })

  it('選球達人：我方被三振變少、保送變多', () => {
    const { on, off } = toggle('eye', BLANK, 2)
    expect(countKind(on, (e) => e.offense === 'us' && e.kind === 'k')).toBeLessThan(countKind(off, (e) => e.offense === 'us' && e.kind === 'k') * 0.75)
    expect(countKind(on, (e) => e.offense === 'us' && e.kind === 'bb')).toBeGreaterThan(countKind(off, (e) => e.offense === 'us' && e.kind === 'bb') * 1.4)
  })

  it('投捕搭檔：對手被三振變多、失分下降', () => {
    const { on, off } = toggle('battery', BLANK, 1)
    expect(countKind(on, (e) => e.offense === 'them' && e.kind === 'k')).toBeGreaterThan(countKind(off, (e) => e.offense === 'them' && e.kind === 'k') * 1.2)
    expect(on.reduce((a, r) => a + r.them, 0)).toBeLessThan(off.reduce((a, r) => a + r.them, 0))
  })

  it('逆轉之星：只在最後一局落後時點燃（每場最多一次），點燃那一局得分變多', () => {
    const { on, off } = toggle('clutch', BLANK, 1)
    for (const r of on) {
      const ig = r.events.filter((e) => e.kind === 'ignite')
      expect(ig.length).toBeLessThanOrEqual(1)
      if (ig.length) { expect(ig[0].label).toBe('3局下'); expect(ig[0].us).toBeLessThan(ig[0].them) }
    }
    expect(countKind(off, (e) => e.kind === 'ignite')).toBe(0)
    const late = (rs: MatchResult[]) => rs.reduce((a, r) => a + r.events.filter((e) => e.label === '3局下').reduce((x, e) => x + e.runs, 0), 0)
    expect(late(on)).toBeGreaterThan(late(off))
  })
})

describe('位置與棒次', () => {
  it('守位不合守備減半、指打守備 0、非投手當投手球威 3、棒次放對打擊 +1', () => {
    const misfit = T({ OF: 'wind', IF: 'megane' }, ['wind', 'megane', 'tetsu', 'tora'])
    expect(effective(misfit, 'OF').def).toBe(Math.floor(PLAYERS.wind.def / 2))
    expect(effective(START, 'DH').def).toBe(0)
    expect(effective(T({ P: 'tetsu', C: 'hino' }, ['wind', 'megane', 'hino', 'tora']), 'P').pit).toBe(RULES.nonPitcherPitch)
    expect(orderFits('wind', 0)).toBe(true)
    expect(orderFits('wind', 3)).toBe(false)
    expect(effective(START, 'IF').bat).toBe(PLAYERS.wind.bat + 1)
  })

  it('同一批人擺錯位置或排錯棒次，勝率真的變差', () => {
    const good = winRate(many(START, 2, 1500))
    const badOrder = winRate(many(T({}, ['tora', 'tetsu', 'megane', 'wind']), 2, 1500))
    const shiroIF = winRate(many(T({ IF: 'shiro' }, ['shiro', 'megane', 'tetsu', 'tora']), 2, 1500))
    const shiroOF = winRate(many(T({ OF: 'shiro' }, ['wind', 'shiro', 'tetsu', 'tora']), 2, 1500))
    expect(badOrder).toBeLessThan(good)
    expect(shiroOF).toBeLessThan(shiroIF - 0.03)
  })
})

describe('流派差異（相對關係，不寫死設計稿的數字）', () => {
  const N = 1500
  const wr = Object.fromEntries(Object.entries({ start: START, ...FLOWS }).map(([k, t]) => [k, [0, 1, 2].map((o) => winRate(many(t, o, N)))]))
  it('強打清壘是對鐵壁高中最好的流派；機動小球是對閃電商工最好的流派', () => {
    expect(wr.power[1]).toBeGreaterThan(Math.max(wr.speed[1], wr.wall[1], wr.trap[1], wr.start[1]))
    expect(wr.speed[2]).toBeGreaterThan(Math.max(wr.power[2], wr.wall[2], wr.trap[2], wr.start[2]))
  })
  it('沒有一種流派在三支對手都是第一；能力總和最高但沒有連攜的隊伍，對每支對手都輸給最適合的流派', () => {
    for (const k of ['power', 'speed', 'wall']) expect([0, 1, 2].every((o) => wr[k][o] >= Math.max(...['power', 'speed', 'wall'].map((x) => wr[x][o])))).toBe(false)
    for (let o = 0; o < 3; o++) expect(Math.max(wr.power[o], wr.speed[o], wr.wall[o])).toBeGreaterThan(wr.trap[o])
  })
  it('結果解釋：得分來源、失分原因與 MVP 都來自事件', () => {
    const r = simulate(FLOWS.power, OPPONENTS[1], 99)
    const x = explain(r, OPPONENTS[1])
    expect(x.runsBy.reduce((a, b) => a + b.runs, 0) + x.plainRuns).toBeGreaterThanOrEqual(r.us)
    expect(x.runsAgainst.reduce((a, b) => a + b.runs, 0)).toBe(r.them)
    for (const k of SYNERGY_IDS) expect(x.provenEvents[k]).toBe(r.events.filter((e) => e.proven.includes(k)).length)
  })
})
