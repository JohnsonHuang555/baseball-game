// V3 三關 Prototype 平衡報告（固定種子，可重現）：npm run balance:v3
// 不把設計稿的勝率當期望值：這裡只量測，結論寫在 docs/v3-pr1-prototype.md
import { writeFileSync, mkdirSync } from 'node:fs'
import { OPPONENTS, PLAYERS, SLOTS, STAGES, START_LIVES, START_TEAM, SYNERGIES, SYNERGY_IDS, type SynergyId } from '../src/v3/domain/data'
import { simulate } from '../src/v3/domain/sim'
import { tiers, type Lineup } from '../src/v3/domain/synergy'
import { dispatch, newRun, type RunState } from '../src/v3/application/run'

const N = Number(process.env.N ?? 2000)
const SEEDS = Array.from({ length: N }, (_, i) => (i + 1) * 7919)
const T = (slots: Partial<Lineup['slots']>, order: string[]): Lineup => ({ slots: { ...START_TEAM.slots, ...slots }, order, bench: [], stars: {}, tactics: {} })
const TEAMS: Record<string, { label: string; team: Lineup }> = {
  power: { label: '強打清壘', team: T({ OF: 'ishi', DH: 'goda' }, ['wind', 'tetsu', 'goda', 'ishi']) },
  speed: { label: '機動小球', team: T({ C: 'miya', DH: 'hikari' }, ['wind', 'hikari', 'megane', 'miya']) },
  wall: { label: '鐵壁投手戰', team: T({ OF: 'kuma', IF: 'shiro' }, ['shiro', 'tetsu', 'tora', 'kuma']) },
  trap: { label: '高數值無連攜', team: T({ P: 'hyoga', DH: 'goda', C: 'miya', OF: 'kuma' }, ['wind', 'kuma', 'miya', 'goda']) },
  mixed: { label: '混合（起始隊）', team: T({}, START_TEAM.order) },
}
const statSum = (t: Lineup) => SLOTS.reduce((a, s) => { const p = PLAYERS[t.slots[s]]; return a + (s === 'P' ? p.pit ?? 3 : p.bat + p.spd + (s === 'DH' ? 0 : p.def)) }, 0)
const pct = (x: number) => Math.round(x * 1000) / 10

interface Cell { win: number; rf: number; ra: number; proven: Record<string, number>; boosted: Record<string, number>; flips: Record<string, number>; adverse: number }
const table: Record<string, { label: string; statSum: number; tiers: Record<string, number>; vs: Record<string, Cell> }> = {}
for (const [key, { label, team }] of Object.entries(TEAMS)) {
  const tr = tiers(team)
  const active = SYNERGY_IDS.filter((k) => tr[k] > 0)
  table[key] = { label, statSum: statSum(team), tiers: Object.fromEntries(active.map((k) => [k, tr[k]])), vs: {} }
  for (const opp of OPPONENTS) {
    const c: Cell = { win: 0, rf: 0, ra: 0, proven: {}, boosted: {}, flips: {}, adverse: 0 }
    const off = Object.fromEntries(active.map((k) => [k, { ...team, tactics: { ...team.tactics, [k]: -99 } }]))
    for (const seed of SEEDS) {
      const r = simulate(team, opp, seed)
      c.win += +r.win; c.rf += r.us; c.ra += r.them; c.adverse += r.adverse
      for (const e of r.events) { for (const k of e.proven) c.proven[k] = (c.proven[k] ?? 0) + 1; for (const k of e.boosted) c.boosted[k] = (c.boosted[k] ?? 0) + 1 }
      // 整場反事實：同一個種子、拿掉這個連攜，勝負會不會翻轉
      for (const k of active) if (simulate(off[k], opp, seed).win !== r.win) c.flips[k] = (c.flips[k] ?? 0) + 1
    }
    table[key].vs[opp.id] = c
  }
}

// 三選一決策：27 種選法 × 固定征途種子，量測破關率與每一關勝率
const RUNS = Number(process.env.RUNS ?? 600)
const policies: { picks: number[]; clear: number; wins: number[]; plays: number[] }[] = []
for (let a = 0; a < 3; a++) for (let b = 0; b < 3; b++) for (let c = 0; c < 3; c++) {
  const pol = { picks: [a, b, c], clear: 0, wins: [0, 0, 0], plays: [0, 0, 0] }
  for (let i = 0; i < RUNS; i++) {
    let s: RunState = newRun((i + 1) * 104729)
    const step = (cmd: Parameters<typeof dispatch>[1]) => { const r = dispatch(s, cmd); if (!r.ok) throw new Error(r.error); s = r.state }
    for (let guard = 0; guard < 20 && s.phase !== 'cleared' && s.phase !== 'failed'; guard++) {
      if (s.phase === 'draft') step({ type: 'pick', cardId: s.draft!.cards[pol.picks[s.stage - 1]].id })
      else if (s.phase === 'prep') step({ type: 'start' })
      else if (s.phase === 'battle') { step({ type: 'finish' }); const rec = s.records[s.records.length - 1]; pol.plays[rec.stage - 1]++; pol.wins[rec.stage - 1] += +rec.win }
      else if (s.phase === 'result') step({ type: 'next' })
    }
    pol.clear += +(s.phase === 'cleared')
  }
  policies.push(pol)
}

const out = { N, RUNS, seeds: 'seed = (i+1)×7919；征途 runSeed = (i+1)×104729', table, policies }
mkdirSync('docs/balance/data', { recursive: true })
writeFileSync('docs/balance/data/v3-pr1.json', JSON.stringify(out, null, 1))

// 給文件用的表格
const lines: string[] = []
lines.push(`## 流派 × 對手（每格 ${N} 場，固定種子）`, '', '| 隊伍 | 能力總和 | 生效連攜 | ' + OPPONENTS.map((o) => o.short + ' 勝率／得／失').join(' | ') + ' |', '|' + '---|'.repeat(3 + OPPONENTS.length))
for (const r of Object.values(table)) lines.push(`| ${r.label} | ${r.statSum} | ${Object.entries(r.tiers).map(([k, t]) => SYNERGIES[k as SynergyId].name + ' Lv' + t).join('、') || '—'} | ` + OPPONENTS.map((o) => { const c = r.vs[o.id]; return `${pct(c.win / N)}%／${(c.rf / N).toFixed(2)}／${(c.ra / N).toFixed(2)}` }).join(' | ') + ' |')
lines.push('', `## 連攜觸發（每場平均）與「拿掉它勝負會翻轉」的場次比例`, '', '| 隊伍 | 對手 | 連攜 | 證明改變打席結果 | 只提高機率 | 證明率 | 翻轉勝負 |', '|---|---|---|---|---|---|---|')
for (const r of Object.values(table)) for (const o of OPPONENTS) for (const k of Object.keys(r.tiers)) {
  const c = r.vs[o.id], p = c.proven[k] ?? 0, b = c.boosted[k] ?? 0
  lines.push(`| ${r.label} | ${o.short} | ${SYNERGIES[k as SynergyId].name} | ${(p / N).toFixed(2)} | ${(b / N).toFixed(2)} | ${pct(p / Math.max(1, p + b))}% | ${pct((c.flips[k] ?? 0) / N)}% |`)
}
lines.push('', `## 三選一決策（${RUNS} 趟征途 × 27 種選法，選完不調整陣容）`, '', '| 選法（第1/2/3關選第幾張） | 破關率 | 第1關勝率 | 第2關勝率 | 第3關勝率 |', '|---|---|---|---|---|')
const name = (st: number, i: number) => ['石頭', '疾風★2', '鐵壁布陣', '剛田', '阿光', '強攻指令', '冰川', '白鳥', '鐵面★2'][st * 3 + i]
for (const p of [...policies].sort((a, b) => b.clear - a.clear)) lines.push(`| ${p.picks.map((x, i) => name(i, x)).join('→')} | ${pct(p.clear / RUNS)}% | ${p.wins.map((w, i) => pct(w / Math.max(1, p.plays[i])) + '%').join(' | ')} |`)
const byFirst = [0, 1, 2].map((a) => policies.filter((p) => p.picks[0] === a).reduce((x, p) => x + p.clear, 0) / (9 * RUNS))
lines.push('', '第 1 關選擇的平均破關率：' + byFirst.map((v, i) => name(0, i) + ' ' + pct(v) + '%').join('、'), `最佳與最差選法差距：${pct((Math.max(...policies.map((p) => p.clear)) - Math.min(...policies.map((p) => p.clear))) / RUNS)} 個百分點；起始命數 ${START_LIVES}、${STAGES} 關`)
writeFileSync('docs/balance/v3-pr1-balance.md', '# V3 PR 1 平衡報告（`npm run balance:v3` 產生）\n\n' + lines.join('\n') + '\n')
console.log(lines.join('\n'))
