// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import { OPPONENTS, START_TEAM } from '../../domain/data'
import { beats } from '../../domain/playback'
import { simulate, type MatchEvent, type MatchResult } from '../../domain/sim'
import type { Lineup } from '../../domain/synergy'
import { PlaybackController, TARGET_MS, type Cursor } from './controller'
import { momentOf, sceneOf, scenesOf, type Scene, type SceneContext } from './present'
import { BattleView, frameAt } from './view'

const T = (slots: Partial<Lineup['slots']>, order: string[]): Lineup => ({ slots: { ...START_TEAM.slots, ...slots }, order, bench: [], stars: {}, tactics: {} })
const TEAMS = [
  T({}, START_TEAM.order),
  T({ OF: 'ishi', DH: 'goda' }, ['wind', 'tetsu', 'goda', 'ishi']),
  T({ C: 'miya', DH: 'hikari' }, ['wind', 'hikari', 'megane', 'miya']),
  T({ OF: 'kuma', IF: 'shiro' }, ['shiro', 'tetsu', 'tora', 'kuma']),
]
const ctxOf = (t: Lineup, r: MatchResult): SceneContext => ({ defense: { P: t.slots.P, C: t.slots.C, IF: t.slots.IF, OF: t.slots.OF }, oppShort: '對手', lastIndex: r.events.length - 1 })
const GAMES = TEAMS.flatMap((t) => OPPONENTS.flatMap((o) => Array.from({ length: 150 }, (_, i) => { const r = simulate(t, o, (i + 1) * 7919); return { t, r, scenes: scenesOf(beats(r), ctxOf(t, r)) } })))

/** 測試用計時器：手動推進 */
class FakeTimers {
  private q: { id: number; at: number; fn: () => void }[] = []
  private id = 0
  now = 0
  set = (fn: () => void, ms: number) => { const id = ++this.id; this.q.push({ id, at: this.now + ms, fn }); return id }
  clear = (h: unknown) => { this.q = this.q.filter((x) => x.id !== h) }
  get pending() { return this.q.length }
  run(ms: number) {
    const end = this.now + ms
    for (;;) {
      this.q.sort((a, b) => a.at - b.at)
      const next = this.q[0]
      if (!next || next.at > end) break
      this.q.shift()
      this.now = next.at
      next.fn()
    }
    this.now = end
  }
}
const make = (scenes: Scene[], autoplay = true) => {
  const timers = new FakeTimers()
  const seen: Cursor[] = []
  const c = new PlaybackController(scenes, timers, (x) => seen.push(x), autoplay)
  return { timers, seen, c }
}
const key = (x: Cursor) => x.beat * 1000 + x.step

describe('播放控制器', () => {
  const { scenes } = GAMES[7]

  it('正常播放：依序走過每一拍的每一步，最後停在終局，不會再排計時器', () => {
    const { timers, seen, c } = make(scenes)
    c.start()
    timers.run(10 * 60 * 1000)
    const total = scenes.reduce((a, s) => a + s.steps.length, 0)
    expect(seen).toHaveLength(total)
    expect(seen.map(key)).toEqual([...seen.map(key)].sort((a, b) => a - b))
    expect(c.atEnd).toBe(true)
    expect(timers.pending).toBe(0)
  })

  it('暫停後停止推進；繼續後從同一步恢復', () => {
    const { timers, c } = make(scenes)
    c.start()
    timers.run(3000)
    c.pause()
    const at = c.position
    timers.run(20000)
    expect(c.position).toEqual(at)
    expect(timers.pending).toBe(0)
    c.resume()
    timers.run(c.stepMs() + 1)
    expect(key(c.position)).toBeGreaterThan(key(at))
  })

  it('×1／×2／×4：切換速度不會重播或漏掉任何一步，而且時間跟著縮短', () => {
    const { timers, seen, c } = make(scenes)
    c.start()
    timers.run(2500)
    const ms1 = c.stepMs()
    c.setSpeed(2)
    expect(c.stepMs()).toBe(Math.round(ms1 / 2))
    timers.run(2500)
    c.setSpeed(4)
    timers.run(60000)
    const keys = seen.map(key)
    // 只去掉「換速度時重送的目前位置」之後必須是連續的每一步
    const uniq = keys.filter((k, i) => i === 0 || k !== keys[i - 1])
    const all = scenes.flatMap((s, b) => s.steps.map((_, i) => b * 1000 + i))
    expect(uniq).toEqual(all)
  })

  it('跳過：直接到終局的最後一步', () => {
    const { c } = make(scenes)
    c.start()
    c.skip()
    expect(c.atEnd).toBe(true)
    expect(scenes[c.position.beat].kind).toBe('final')
  })

  it('destroy 會清掉計時器，之後不會再推進', () => {
    const { timers, seen, c } = make(scenes)
    c.start()
    expect(timers.pending).toBe(1)
    c.destroy()
    expect(timers.pending).toBe(0)
    const n = seen.length
    timers.run(60000)
    expect(seen).toHaveLength(n)
  })

  it('整場 ×1 的演出長度不超過目標上限；大多數比賽在 18 秒以上', () => {
    const totals = GAMES.map(({ scenes: s }) => new PlaybackController(s, new FakeTimers(), () => {}).totalMs)
    expect(Math.max(...totals)).toBeLessThanOrEqual(TARGET_MS)
    expect(totals.filter((x) => x >= 18000).length / totals.length).toBeGreaterThan(0.9)
  })
})

describe('戰鬥一致性：演出只讀正式事件', () => {
  it('產生場景不改變 MatchResult；同樣的結果永遠得到同樣的場景', () => {
    const { t, r } = GAMES[3]
    const copy = JSON.parse(JSON.stringify(r))
    const a = scenesOf(beats(r), ctxOf(t, r))
    expect(r).toEqual(copy)
    expect(scenesOf(beats(r), ctxOf(t, r))).toEqual(a)
  })

  it('每一拍揭曉後的比分、出局、壘包都等於正式事件；比分在拍與拍之間連續；終局等於正式結果', () => {
    for (const { r, scenes } of GAMES) {
      const bs = beats(r)
      let us = 0, them = 0
      scenes.forEach((s, i) => {
        const b = bs[i]
        expect([s.before.us, s.before.them]).toEqual([us, them])
        const last = frameAt(s, s.steps.length - 1)
        expect(last.revealed).toBe(true)
        expect(last.board).toEqual(s.after)
        if (b.type === 'event') {
          expect([s.after.us, s.after.them, s.after.outs, s.after.bases]).toEqual([b.event.us, b.event.them, b.event.outsAfter, b.event.basesAfter])
          // 揭曉前顯示事件前的出局與壘包
          expect(frameAt(s, 0).board.outs).toBe(b.event.outsBefore)
          expect(frameAt(s, 0).board.bases).toEqual(b.event.basesBefore)
          // 跑者最後的位置跟正式壘包一致
          expect(last.runners.filter((x) => !x.out && !x.home)).toHaveLength(b.event.basesAfter.filter(Boolean).length)
        }
        if (b.type === 'summary') expect([s.after.us, s.after.them, s.after.outs]).toEqual([b.us, b.them, b.outs])
        us = s.after.us; them = s.after.them
      })
      expect([us, them]).toEqual([r.us, r.them])
    }
  })

  it('被省略的得分一定有摘要場景，而且揭曉的分數等於摘要涵蓋的正式事件', () => {
    for (const { r, scenes } of GAMES) {
      const bs = beats(r)
      scenes.forEach((s, i) => {
        const b = bs[i]
        if (b.type !== 'summary') return
        const runs = r.events.slice(b.from, b.to + 1).reduce((a, e) => a + e.runs, 0)
        expect(s.after.us + s.after.them - s.before.us - s.before.them).toBe(runs)
      })
    }
  })

  it('連攜特效只在 proven 時出現；只有 boosted 的事件沒有特效、也不寫「因為」', () => {
    let proven = 0, boostedOnly = 0
    for (const { r, scenes } of GAMES) {
      const bs = beats(r)
      scenes.forEach((s, i) => {
        const b = bs[i]
        const fx = s.steps.filter((x) => x.synergy)
        if (b.type === 'event') {
          if (b.event.proven.length) { proven++; expect(fx.map((x) => x.synergy)).toEqual([b.event.synergy]); expect(s.caption.synergy).toBe(b.event.synergy) }
          else { expect(fx).toHaveLength(0); expect(s.caption.synergy).toBeNull(); if (b.event.boosted.length) boostedOnly++ }
        } else if (b.type === 'summary') expect(fx.length > 0).toBe(b.synergies.length > 0)
        else expect(fx).toHaveLength(0)
      })
    }
    expect(proven).toBeGreaterThan(100)
    expect(boostedOnly).toBeGreaterThan(100)
  })

  it('五種核心演出都有，而且動作順序合理', () => {
    const all = GAMES.flatMap((g) => g.scenes)
    const ids = (k: Scene['kind']) => all.find((s) => s.kind === k)!.steps.map((s) => s.id)
    expect(ids('home-run')).toEqual(expect.arrayContaining(['windup', 'pitch', 'contact', 'flight', 'run', 'reveal']))
    const hr = ids('home-run'); expect(hr.indexOf('pitch')).toBeLessThan(hr.indexOf('contact')); expect(hr.indexOf('flight')).toBeLessThan(hr.indexOf('reveal'))
    const k = ids('strikeout'); expect(k.slice(0, 4).filter((x) => x !== 'tension')).toEqual(['windup', 'pitch', 'contact', 'reveal'])
    expect(ids('steal')).toEqual(expect.arrayContaining(['jump', 'throw', 'slide', 'reveal']))
    expect(ids('catch')).toEqual(expect.arrayContaining(['contact', 'flight', 'field', 'reveal']))
    const moments = all.filter((s) => s.moment === 'comeback' || s.moment === 'walkoff' || s.moment === 'go-ahead')
    expect(moments.length).toBeGreaterThan(0)
    for (const s of moments) { expect(s.steps[0].id).toBe('tension'); expect(s.steps[s.steps.length - 1].id).toBe('celebrate') }
    expect(all.some((s) => s.moment === 'walkoff')).toBe(true)
  })

  it('再見只給整場最後一個事件、而且是我方超前；改變領先才算逆轉／超前', () => {
    for (const { r } of GAMES) for (const e of r.events) {
      const m = momentOf(e, e.index === r.events.length - 1, r.win)
      if (m === 'walkoff') { expect(e.index).toBe(r.events.length - 1); expect(e.us).toBeGreaterThan(e.them) }
      if (m) expect(e.runs).toBeGreaterThan(0)
    }
  })

  it('不認識的事件：退回通用演出，仍然會揭曉，播放不中斷', () => {
    const { t, r } = GAMES[0]
    const e = { ...r.events[0], kind: 'mystery' } as unknown as MatchEvent
    const s = sceneOf({ type: 'event', event: e, priority: 1 }, { label: '1局上', us: 0, them: 0, outs: 0, bases: [false, false, false] }, ctxOf(t, r), { isLastEvent: false, win: false })
    expect(s.kind).toBe('generic')
    expect(s.steps.some((x) => x.reveal)).toBe(true)
    expect(s.ms).toBeGreaterThan(0)
  })
})

describe('戰鬥畫面', () => {
  const { scenes } = GAMES.find((g) => g.scenes.some((s) => s.steps.some((x) => x.synergy)))!
  const synBeat = scenes.findIndex((s) => s.steps.some((x) => x.synergy))

  const mount = (reducedMotion: boolean) => {
    document.body.innerHTML = '<div id="h"></div><div id="log"></div>'
    const timers = new FakeTimers()
    let view: BattleView | null = null
    const c = new PlaybackController(scenes, timers, (x) => view?.update(x), false)
    view = new BattleView(document.getElementById('h')!, c, { opp: OPPONENTS[0], logHost: document.getElementById('log'), reducedMotion })
    return { c, view, h: document.getElementById('h')! }
  }
  const goTo = (c: PlaybackController, beat: number, pred: (s: Scene['steps'][number]) => boolean) => {
    while (c.position.beat < beat || !pred(scenes[c.position.beat].steps[c.position.step])) c.advance()
  }

  it('揭曉前記分板顯示事件前、揭曉後顯示事件後；連攜發動時出現徽章與強調', () => {
    const { c, h } = mount(false)
    goTo(c, synBeat, () => true)
    const s = scenes[synBeat]
    expect(h.querySelector('.sb-us b')!.textContent).toBe(String(s.before.us))
    expect(h.querySelector('.syn-ribbon')).toBeNull()
    goTo(c, synBeat, (x) => !!x.synergy)
    expect(h.querySelector('.sb-us b')!.textContent).toBe(String(s.after.us))
    expect(h.querySelector('.syn-ribbon')!.getAttribute('data-synergy')).toBe(s.caption.synergy)
    expect(h.querySelector('.cap-syn')).not.toBeNull()
  })

  it('控制列：暫停按鈕與速度狀態清楚標示；終局換成「看比賽結果」', () => {
    const { c, h } = mount(false)
    expect(h.querySelector('[data-speed="1"]')!.getAttribute('aria-pressed')).toBe('true')
    c.setSpeed(4)
    expect(h.querySelector('[data-speed="4"]')!.getAttribute('aria-pressed')).toBe('true')
    c.pause()
    expect(h.querySelector('[data-act="pause"]')!.getAttribute('aria-pressed')).toBe('true')
    expect(h.querySelector('.field2')!.classList.contains('paused')).toBe(true)
    c.skip()
    expect(h.querySelector('[data-act="finish"]')).not.toBeNull()
    expect(h.querySelector('.cap-title.final')).not.toBeNull()
  })

  it('Reduced Motion：沒有彩帶、標記 rm 讓 CSS 關掉位移動畫；比分與字幕照常更新', () => {
    const { c, h } = mount(true)
    expect(h.querySelector('.battle')!.classList.contains('rm')).toBe(true)
    c.skip()
    expect(h.querySelectorAll('.confetti-slot i')).toHaveLength(0)
    expect(h.querySelector('.field2')!.classList.contains('confetti')).toBe(false)
    const last = scenes[scenes.length - 1]
    expect(h.querySelector('.sb-us b')!.textContent).toBe(String(last.after.us))
  })

  it('背景分頁：隱藏時自動暫停，回來後繼續；玩家自己按的暫停不會被解除；destroy 移除監聽', () => {
    const { c, view } = mount(false)
    const setHidden = (v: boolean) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => v }); document.dispatchEvent(new Event('visibilitychange')) }
    setHidden(true); expect(c.paused).toBe(true)
    setHidden(false); expect(c.paused).toBe(false)
    c.pause(); setHidden(true); setHidden(false); expect(c.paused).toBe(true)
    c.resume(); view.destroy(); setHidden(true); expect(c.paused).toBe(false)
    setHidden(false)
  })

  it('戰報只列出已經揭曉的拍（不先爆雷）', () => {
    const { c } = mount(false)
    c.advance()
    const n = document.querySelectorAll('#log li').length
    expect(n).toBeLessThanOrEqual(1)
    c.skip()
    expect(document.querySelectorAll('#log li').length).toBe(scenes.length - 1)
  })
})
