import { describe, expect, it } from 'vitest'
import { OPPONENTS, START_TEAM } from './data'
import { BEAT_MS, beats, MAX_BEATS, priorityOf, type Beat } from './playback'
import { simulate, type MatchResult } from './sim'
import type { Lineup } from './synergy'

const T = (slots: Partial<Lineup['slots']>, order: string[]): Lineup => ({ slots: { ...START_TEAM.slots, ...slots }, order, bench: [], stars: {}, tactics: {} })
const TEAMS = [
  T({}, START_TEAM.order),
  T({ OF: 'ishi', DH: 'goda' }, ['wind', 'tetsu', 'goda', 'ishi']),
  T({ C: 'miya', DH: 'hikari' }, ['wind', 'hikari', 'megane', 'miya']),
  T({ OF: 'kuma', IF: 'shiro' }, ['shiro', 'tetsu', 'tora', 'kuma']),
]
const GAMES: MatchResult[] = TEAMS.flatMap((t) => OPPONENTS.flatMap((o) => Array.from({ length: 400 }, (_, i) => simulate(t, o, (i + 1) * 7919))))
const halves = (r: MatchResult) => { const m = new Map<string, MatchResult['events']>(); for (const e of r.events) m.set(e.label, [...(m.get(e.label) ?? []), e]); return m }
const find = (pred: (r: MatchResult) => boolean) => { const r = GAMES.find(pred); if (!r) throw new Error('找不到符合條件的比賽'); return r }

/** 比分只能在「演出的事件」或「摘要」改變，而且改變量等於那一拍說明的得分 */
function checkContinuity(r: MatchResult, b: Beat[]) {
  let us = 0, them = 0
  const covered = new Set<number>()
  for (const x of b) {
    if (x.type === 'event') {
      const e = x.event
      expect(e.us - (e.offense === 'us' ? e.runs : 0)).toBe(us)
      expect(e.them - (e.offense === 'them' ? e.runs : 0)).toBe(them)
      us = e.us; them = e.them
      covered.add(e.index)
    } else if (x.type === 'summary') {
      expect([us + x.runs.us, them + x.runs.them]).toEqual([x.us, x.them])
      // 摘要的數字來自正式事件
      const evs = r.events.slice(x.from, x.to + 1)
      expect(x.runs.us).toBe(evs.filter((e) => e.offense === 'us').reduce((a, e) => a + e.runs, 0))
      expect(x.runs.them).toBe(evs.filter((e) => e.offense === 'them').reduce((a, e) => a + e.runs, 0))
      const last = r.events[x.to]
      expect([x.us, x.them, x.outs, x.bases]).toEqual([last.us, last.them, last.outsAfter, last.basesAfter])
      if (x.runs.us + x.runs.them) expect(x.text).toMatch(/取得 \d+ 分|我方 \d+ 分/)
      for (let i = x.from; i <= x.to; i++) covered.add(i)
      us = x.us; them = x.them
    } else expect([x.us, x.them]).toEqual([us, them])
  }
  expect([us, them]).toEqual([r.us, r.them])
  // 每一個得分事件都被演出或被摘要涵蓋
  for (const e of r.events) if (e.runs) expect(covered.has(e.index), e.label + ' ' + e.text).toBe(true)
}

describe('播放：優先級與摘要', () => {
  it('所有比賽：比分不會無故跳動、最後一拍等於正式結果、拍數不超過上限', () => {
    for (const r of GAMES) {
      const b = beats(r)
      checkContinuity(r, b)
      expect(b.length).toBeLessThanOrEqual(MAX_BEATS + 1)
      expect(b[b.length - 1]).toEqual({ type: 'final', win: r.win, us: r.us, them: r.them, tiebreak: r.tiebreak })
    }
  })

  it('再見、逆轉、超前的事件一定會演出（就算不是該半局最後一個事件）', () => {
    let notLast = 0
    for (const r of GAMES) {
      const shown = new Set(beats(r).flatMap((x) => (x.type === 'event' ? [x.event.index] : [])))
      for (const e of r.events) if (priorityOf(e, r) === 4) {
        expect(shown.has(e.index)).toBe(true)
        const h = halves(r).get(e.label)!
        if (h[h.length - 1].index !== e.index) notLast++
      }
    }
    expect(notLast).toBeGreaterThan(0)
  })

  it('同半局有四次以上得分事件：每一次都有演出或摘要說明', () => {
    const r = find((g) => [...halves(g).values()].some((h) => h.filter((e) => e.runs > 0).length >= 4))
    checkContinuity(r, beats(r))
  })

  it('同半局有多個連攜事件：沒演出的連攜寫在摘要裡', () => {
    const r = find((g) => [...halves(g).values()].some((h) => h.filter((e) => e.proven.length).length >= 3))
    const b = beats(r)
    checkContinuity(r, b)
    const shown = new Set(b.flatMap((x) => (x.type === 'event' ? [x.event.index] : [])))
    for (const e of r.events.filter((x) => x.proven.length && !shown.has(x.index))) {
      const s = b.find((x) => x.type === 'summary' && x.from <= e.index && e.index <= x.to)
      if (s && s.type === 'summary') for (const k of e.proven) expect(s.synergies.map((x) => x.synergy)).toContain(k)
    }
  })

  it('得分發生在半局前段（後面還有好幾個事件）也不會被略過', () => {
    const r = find((g) => [...halves(g).values()].some((h) => h.length >= 5 && h[0].runs + h[1].runs > 0 && h.slice(2).every((e) => !e.runs)))
    checkContinuity(r, beats(r))
  })

  it('跳過：最後一拍直接是正確的最終結果', () => {
    for (const r of GAMES.slice(0, 200)) { const b = beats(r); const f = b[b.length - 1]; expect(f.type === 'final' && f.us === r.us && f.them === r.them && f.win === r.win).toBe(true) }
  })

  it('同一個結果重新產生播放，內容完全一樣；播放不改變模擬結果', () => {
    const r = GAMES[123]
    const copy = JSON.parse(JSON.stringify(r))
    expect(beats(r)).toEqual(beats(r))
    expect(r).toEqual(copy)
    expect(beats(simulate(TEAMS[1], OPPONENTS[1], 999))).toEqual(beats(simulate(TEAMS[1], OPPONENTS[1], 999)))
  })

  it('拍數符合目標時間：×1 大多落在 20～30 秒、最長不超過 30 秒', () => {
    const secs = GAMES.map((r) => (beats(r).length - 1) * BEAT_MS / 1000)
    expect(Math.max(...secs)).toBeLessThanOrEqual(30)
    expect(secs.filter((x) => x >= 20).length / secs.length).toBeGreaterThan(0.95)
  })
})
