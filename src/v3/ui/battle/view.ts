// 戰鬥畫面：球場、角色、球、跑者、橫幅、連攜特效。
// 每一拍只建一次 DOM；每一步只改屬性與位置（CSS transition／animation 負責動作），不在每個影格重建整個畫面。
import { PLAYERS, SYNERGIES } from '../../domain/data'
import type { Opponent } from '../../domain/data'
import { opponentSprite, playerSprite } from '../sprite'
import { badge, esc } from '../view'
import type { Cursor, PlaybackController } from './controller'
import type { ActorId, Board, Pt, Runner, Scene, Sprite, Step } from './present'

const ACTORS: ActorId[] = ['OF', 'IF', 'P', 'C', 'B']
const BATTER: Pt = { x: 43, y: 83 }
const BASE_PTS: Pt[] = [{ x: 73, y: 63 }, { x: 50, y: 41 }, { x: 27, y: 63 }]

/** 這一步之前（含）所有步驟累積出來的畫面狀態：任何一步都能直接畫出來（跳過、重新整理、切回分頁都一樣） */
export interface Frame {
  board: Board
  revealed: boolean
  ball: { at: Pt; arc?: boolean } | null
  poses: Partial<Record<ActorId, string>>
  at: Record<ActorId, Pt | null>
  runners: Runner[]
  banner: Step['banner'] | null
  synergy: Step['synergy'] | undefined
  highlight: ActorId[]
  highlightRunners: string[]
  confetti: boolean
  caption: boolean
}
export function frameAt(scene: Scene, step: number): Frame {
  const f: Frame = {
    board: scene.before, revealed: false, ball: null, poses: {}, runners: [], banner: null, synergy: undefined, highlight: [], highlightRunners: [], confetti: false, caption: false,
    at: Object.fromEntries(ACTORS.map((a) => [a, scene.actors[a]?.at ?? null])) as Frame['at'],
  }
  for (let i = 0; i <= step && i < scene.steps.length; i++) {
    const st = scene.steps[i]
    if (st.ball !== undefined) f.ball = st.ball
    if (st.poses) f.poses = { ...f.poses, ...st.poses }
    if (st.move) for (const [k, v] of Object.entries(st.move)) f.at[k as ActorId] = v!
    if (st.runners) f.runners = st.runners
    if (st.banner !== undefined) f.banner = st.banner
    if (st.reveal) { f.board = scene.after; f.revealed = true }
    if (st.synergy) { f.synergy = st.synergy; f.highlight = st.highlight ?? []; f.highlightRunners = st.highlightRunners ?? [] }
    if (st.confetti) f.confetti = true
    if (st.caption) f.caption = true
  }
  return f
}

const spriteHtml = (s: Sprite, opp: Opponent, u = 2) => (s.kind === 'player' && PLAYERS[s.id] ? playerSprite(s.id, u) : opponentSprite(opp, u))
const pos = (p: Pt) => `left:${p.x}%;top:${p.y}%`
const reducedMotion = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

export interface BattleViewOptions {
  opp: Opponent
  /** 桌機右側的戰報（可能不存在） */
  logHost?: HTMLElement | null
  reducedMotion?: boolean
}

export class BattleView {
  private root!: HTMLElement
  private field!: HTMLElement
  private beat = -1
  private lastBanner = ''
  private lastSyn = ''
  private shownScore = ''
  private readonly rm: boolean
  private readonly onVisibility = () => this.visibility()
  private autoPaused = false

  constructor(private readonly host: HTMLElement, private readonly controller: PlaybackController, private readonly opts: BattleViewOptions) {
    this.rm = opts.reducedMotion ?? reducedMotion()
    if (typeof document !== 'undefined') document.addEventListener('visibilitychange', this.onVisibility)
    this.update(controller.position)
  }

  /** 背景分頁：自動暫停，切回來繼續（玩家自己按的暫停不會被解除） */
  private visibility() {
    if (document.hidden) { if (!this.controller.paused) { this.autoPaused = true; this.controller.pause() } }
    else if (this.autoPaused) { this.autoPaused = false; this.controller.resume() }
  }

  destroy() { if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', this.onVisibility) }

  update(c: Cursor) {
    const scene = this.controller.scenes[c.beat]
    if (c.beat !== this.beat) this.build(c.beat)
    const step = scene.steps[c.step]
    const f = frameAt(scene, c.step)
    // 這一步的動作長度（跟著速度）
    this.field.style.setProperty('--d', this.controller.stepMs(c) + 'ms')
    this.field.dataset.step = step.id
    this.field.classList.toggle('paused', this.controller.paused)
    for (const a of ACTORS) {
      const el = this.field.querySelector<HTMLElement>('.actor.a-' + a)
      if (!el) continue
      const p = f.at[a]
      if (p) { el.style.left = p.x + '%'; el.style.top = p.y + '%' }
      el.dataset.pose = f.poses[a] ?? 'idle'
      el.classList.toggle('hl', f.highlight.includes(a))
    }
    this.runners(f)
    this.field.classList.toggle('batter-running', f.runners.some((r) => r.id === 'rb'))
    const ball = this.field.querySelector<HTMLElement>('.ball')!
    ball.hidden = !f.ball
    if (f.ball) { ball.style.left = f.ball.at.x + '%'; ball.style.top = f.ball.at.y + '%'; ball.classList.toggle('arc', !!f.ball.arc) }
    // 壘包：揭曉前顯示事件前，揭曉後顯示事件後（正式資料）
    this.field.querySelectorAll<HTMLElement>('.base[data-b]').forEach((el) => el.classList.toggle('on', f.board.bases[Number(el.dataset.b)]))
    this.banner(f)
    this.synergy(f, scene)
    this.field.classList.toggle('confetti', f.confetti && !this.rm)
    this.board(f.board)
    this.caption(scene, f)
    this.controls()
    this.log(c, f.revealed)
  }

  private build(beatIdx: number) {
    this.beat = beatIdx
    this.lastBanner = ''
    this.lastSyn = ''
    const scene = this.controller.scenes[beatIdx]
    const opp = this.opts.opp
    const actors = ACTORS.map((a) => {
      const x = scene.actors[a]
      return x ? `<div class="actor a-${a}" data-pose="idle" style="${pos(x.at)}">${spriteHtml(x.sprite, opp, 3)}</div>` : ''
    }).join('')
    this.host.innerHTML = `<section class="screen battle${this.rm ? ' rm' : ''}" data-screen="battle" data-kind="${scene.kind}">
      <div class="sb" role="group" aria-label="記分板">
        <span class="sb-inn"></span><span class="outs sb-outs"></span>
        <span class="sb-score"><span class="sb-us"><small>我方</small><b class="px"></b></span><span class="px sep">:</span><span class="sb-them"><b class="px"></b><small>${esc(opp.short)}</small></span></span>
      </div>
      <div class="field2" data-kind="${scene.kind}">
        <div class="grass"></div><div class="dirt"></div><div class="infield-grass"></div><div class="mound"></div>
        ${BASE_PTS.map((p, i) => `<i class="base" data-b="${i}" style="${pos(p)}"></i>`).join('')}<i class="base home" style="left:50%;top:86%"></i>
        <div class="layer">${actors}<div class="runners"></div><div class="ball" hidden></div></div>
        <div class="fx"><div class="banner-slot" aria-live="polite"></div><div class="syn-slot"></div><div class="confetti-slot">${this.rm ? '' : Array.from({ length: 14 }, (_, i) => `<i style="--i:${i}"></i>`).join('')}</div></div>
      </div>
      <div class="cap card"></div>
      <div class="ctrl"></div>
      <details class="log-more mobile-only"><summary>完整戰報</summary><ol class="log"></ol></details>
    </section>`
    this.root = this.host.firstElementChild as HTMLElement
    this.field = this.root.querySelector('.field2')!
    this.shownScore = ''
  }

  private runners(f: Frame) {
    const layer = this.field.querySelector<HTMLElement>('.runners')!
    const keep = new Set(f.runners.map((r) => r.id))
    layer.querySelectorAll<HTMLElement>('.runner').forEach((el) => { if (!keep.has(el.dataset.id!)) el.remove() })
    for (const r of f.runners) {
      let el = layer.querySelector<HTMLElement>(`.runner[data-id="${r.id}"]`)
      if (!el) {
        // 打者跑出去：從打擊區出發，而不是直接出現在壘上
        const from = r.id === 'rb' ? BATTER : r.at
        el = document.createElement('div'); el.className = 'runner'; el.dataset.id = r.id; el.style.left = from.x + '%'; el.style.top = from.y + '%'; layer.append(el)
        if (from !== r.at) void el.offsetWidth
      }
      el.style.left = r.at.x + '%'
      el.style.top = r.at.y + '%'
      el.classList.toggle('out', !!r.out)
      el.classList.toggle('home', !!r.home)
      el.classList.toggle('hl', f.highlightRunners.includes(r.id))
    }
  }

  private banner(f: Frame) {
    const slot = this.field.querySelector<HTMLElement>('.banner-slot')!
    const key = f.banner ? f.banner.text + '|' + (f.banner.sub ?? '') : ''
    if (key === this.lastBanner) return
    this.lastBanner = key
    slot.innerHTML = f.banner ? `<div class="banner tone-${f.banner.tone}"><b>${esc(f.banner.text)}</b>${f.banner.sub ? `<small>${esc(f.banner.sub)}</small>` : ''}</div>` : ''
  }

  /** 連攜特效：只有被證明改變結果（proven）時才出現 */
  private synergy(f: Frame, scene: Scene) {
    const slot = this.field.querySelector<HTMLElement>('.syn-slot')!
    const key = f.synergy ?? ''
    if (key === this.lastSyn) return
    this.lastSyn = key
    if (!f.synergy) { slot.innerHTML = ''; return }
    const def = SYNERGIES[f.synergy]
    this.field.style.setProperty('--syn', def.color)
    slot.innerHTML = `<div class="syn-ribbon" data-synergy="${f.synergy}" style="--syn:${def.color}">${badge(f.synergy)}<b>連攜發動：${esc(def.name)}</b></div><div class="syn-burst" data-synergy="${f.synergy}" data-scene="${scene.kind}"></div>`
  }

  private board(b: Board) {
    const r = this.root
    r.querySelector('.sb-inn')!.textContent = b.label
    r.querySelector('.sb-outs')!.innerHTML = [0, 1, 2].map((i) => `<i class="${i < b.outs ? 'on' : ''}"></i>`).join('')
    r.querySelector('.sb-outs')!.setAttribute('aria-label', b.outs + ' 出局')
    const key = b.us + ':' + b.them
    const us = r.querySelector('.sb-us b')!, them = r.querySelector('.sb-them b')!
    if (this.shownScore && key !== this.shownScore) {
      const [pu, pt] = this.shownScore.split(':').map(Number)
      const bump = (el: Element) => { el.classList.remove('bump'); void (el as HTMLElement).offsetWidth; el.classList.add('bump') }
      if (b.us > pu) bump(us.parentElement!)
      if (b.them > pt) bump(them.parentElement!)
    }
    this.shownScore = key
    us.textContent = String(b.us)
    them.textContent = String(b.them)
  }

  private caption(scene: Scene, f: Frame) {
    const el = this.root.querySelector<HTMLElement>('.cap')!
    const c = scene.caption
    const key = (f.caption ? 'r' : 'p') + this.beat
    if (el.dataset.key === key) return
    el.dataset.key = key
    if (!f.caption) { el.innerHTML = `<div class="cap-pre">${esc(c.pre)}</div>`; return }
    const syn = c.synergy
      ? `<details class="cap-syn" style="--syn:${SYNERGIES[c.synergy].color}"><summary>${badge(c.synergy)}<b>${scene.kind === 'summary' ? '' : '因為'}${esc(SYNERGIES[c.synergy].name)}</b><span class="why-btn">為什麼？</span></summary><p>${esc(c.counterfactual ?? '')}</p></details>`
      : c.boosted.length ? `<div class="cap-boost">${esc(c.boosted.map((k) => SYNERGIES[k].name).join('、'))}提高了這次的機率（沒有它結果也一樣）</div>` : ''
    el.innerHTML = `<div class="cap-pre">${esc(c.pre)}</div><b class="cap-title${scene.kind === 'final' ? ' beat final' : ''}">${esc(c.title)}</b>${c.delta ? `<span class="cap-delta">${esc(c.delta)}</span>` : ''}${syn}${c.why ? `<div class="cap-why">⚠ ${esc(c.why)}</div>` : ''}`
  }

  private controls() {
    const el = this.root.querySelector<HTMLElement>('.ctrl')!
    const end = this.controller.atEnd
    const key = end ? 'end' : (this.controller.paused ? 'p' : 'r') + this.controller.speed
    if (el.dataset.key === key) return
    el.dataset.key = key
    if (end) { el.innerHTML = '<button class="btn primary" data-act="finish">看比賽結果 ▶</button>'; return }
    const sp = this.controller.speed
    el.innerHTML = `<button class="btn ghost ctl-pause" data-act="pause" aria-pressed="${this.controller.paused}" aria-label="${this.controller.paused ? '繼續' : '暫停'}">${this.controller.paused ? '▶ 繼續' : '❚❚ 暫停'}</button>
      <div class="speeds" role="group" aria-label="播放速度">${[1, 2, 4].map((x) => `<button class="btn ghost spd" data-act="speed" data-speed="${x}" aria-pressed="${sp === x}">×${x}</button>`).join('')}</div>
      <button class="btn ghost ctl-skip" data-act="skip">跳過 ▶▶</button>`
  }

  private log(c: Cursor, revealed: boolean) {
    const items: string[] = []
    const upto = revealed ? c.beat : c.beat - 1
    for (let i = 0; i <= upto; i++) {
      const s = this.controller.scenes[i]
      if (s.kind === 'final') continue
      items.push(`<li>${s.caption.synergy ? badge(s.caption.synergy) : '<span class="bd blank"></span>'}<span><b>${esc(s.after.label)}</b> ${esc(s.caption.title)}${s.caption.delta ? ' → ' + esc(s.caption.delta) : ''}${s.caption.synergy && s.caption.counterfactual ? `<br><em>${esc(s.caption.counterfactual)}</em>` : ''}</span></li>`)
    }
    const html = items.reverse().join('')
    const ol = this.root.querySelector<HTMLElement>('.log-more .log')!
    if (ol.dataset.n !== String(items.length)) { ol.innerHTML = html; ol.dataset.n = String(items.length) }
    const side = this.opts.logHost
    if (side && side.dataset.n !== String(items.length)) { side.innerHTML = `<div class="px side-h">PLAY LOG</div><ol class="log">${html}</ol>`; side.dataset.n = String(items.length) }
  }
}
