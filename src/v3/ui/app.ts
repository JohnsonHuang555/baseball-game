// V3 畫面控制：持有征途狀態與畫面暫存（選中的卡、選中的位置、播放進度），每次操作後存檔並重畫
import { PLAYERS, SLOT_NAME, SLOTS, STAGES, START_LIVES, type Slot } from '../domain/data'
import { BEAT_MS, beats } from '../domain/playback'
import { currentMatch, dispatch, lineupOf, newRun, opponentFor, type Command, type RunState } from '../application/run'
import { backupInvalid, loadRun, saveRun, type KV, type LoadResult } from '../infrastructure/save'
import { battleLog, battleScreen, type Playback } from './screens/battle'
import { draftScreen } from './screens/draft'
import { lineupScreen, prepScreen } from './screens/prep'
import { endScreen, resultScreen } from './screens/result'
import { titleScreen } from './screens/title'
import { playerSprite } from './sprite'
import { esc, hearts, playerTags, statLine, synergyList } from './view'

export interface MountOptions {
  storage: KV
  newSeed?: () => number
  /** 測試可以關掉自動播放 */
  autoplay?: boolean
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (h: unknown) => void
}

export interface V3App {
  state: () => RunState | null
  view: () => string
  render: () => void
  destroy: () => void
}

export function mountV3(root: HTMLElement, opts: MountOptions): V3App {
  const setT = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const newSeed = opts.newSeed ?? (() => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0)
  let save: LoadResult = loadRun(opts.storage)
  let s: RunState | null = null
  let view: 'title' | 'run' | 'lineup' = 'title'
  let selectedCard: string | null = null
  let selectedSlot: Slot | null = null
  let play: Playback | null = null
  let timer: unknown = null
  let toast = ''
  let saveOk = true

  const stopTimer = () => { if (timer !== null) clearT(timer); timer = null }
  const schedule = () => {
    stopTimer()
    if (!play || opts.autoplay === false || play.idx >= play.beats.length - 1) return
    timer = setT(() => { timer = null; if (play) { play.idx++; render(); schedule() } }, BEAT_MS / play.speed)
  }
  const ensurePlayback = () => {
    if (s?.phase === 'battle' && !play) {
      const result = currentMatch(s)!
      play = { beats: beats(result), idx: 0, speed: 1, result }
      schedule()
    }
    if (s?.phase !== 'battle') { play = null; stopTimer() }
  }

  const persist = () => { if (s) saveOk = saveRun(opts.storage, s) }
  const run = (cmd: Command) => {
    if (!s) return
    const r = dispatch(s, cmd)
    if (!r.ok) { toast = r.error; render(); return }
    s = r.state
    toast = ''
    persist()
    if (cmd.type === 'pick') selectedCard = null
    if (cmd.type !== 'swapSlots' && cmd.type !== 'benchIn') selectedSlot = null
    if (cmd.type === 'start' || cmd.type === 'next') view = 'run'
    ensurePlayback()
    render()
  }

  const onClick = (ev: Event) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')
    if (!el || (el as HTMLButtonElement).disabled) return
    const act = el.dataset.act!
    switch (act) {
      case 'new':
        backupInvalid(opts.storage)
        s = newRun(newSeed()); persist(); view = 'run'; selectedCard = null; selectedSlot = null; play = null; stopTimer(); render(); return
      case 'resume':
        if (save.kind === 'ok') { s = save.state; view = 'run'; ensurePlayback(); render() } return
      case 'home':
        stopTimer(); play = null; save = loadRun(opts.storage); view = 'title'; render(); return
      case 'select': selectedCard = el.dataset.id!; render(); return
      case 'pick': if (selectedCard) run({ type: 'pick', cardId: selectedCard }); return
      case 'lineup': view = 'lineup'; render(); return
      case 'done': view = 'run'; selectedSlot = null; render(); return
      case 'slot': {
        const slot = el.dataset.slot as Slot
        if (!selectedSlot) { selectedSlot = slot; render(); return }
        if (selectedSlot === slot) { selectedSlot = null; render(); return }
        const a = selectedSlot
        selectedSlot = null
        run({ type: 'swapSlots', a, b: slot })
        return
      }
      case 'bench': if (selectedSlot) { const slot = selectedSlot; selectedSlot = null; run({ type: 'benchIn', slot, playerId: el.dataset.id! }) } return
      case 'up': case 'down': { const i = Number(el.dataset.i); run({ type: 'moveOrder', from: i, to: act === 'up' ? i - 1 : i + 1 }); return }
      case 'start': run({ type: 'start' }); return
      case 'speed': if (play) { play.speed = play.speed === 1 ? 2 : play.speed === 2 ? 4 : 1; schedule(); render() } return
      case 'skip': if (play) { play.idx = play.beats.length - 1; stopTimer(); render() } return
      case 'finish': run({ type: 'finish' }); return
      case 'next': run({ type: 'next' }); return
    }
  }

  function sideTeam(st: RunState): string {
    const l = lineupOf(st)
    const rows = SLOTS.map((slot) => {
      const id = st.team.slots[slot]
      const bat = st.team.order.indexOf(id)
      return `<li class="card mini-p">${playerSprite(id, 3)}<div class="grow"><div><b>${esc(PLAYERS[id].name)}</b> <small>${SLOT_NAME[slot]}${bat >= 0 ? '・' + (bat + 1) + ' 棒' : ''}</small>${(st.team.stars[id] ?? 1) >= 2 ? '<span class="star">★2</span>' : ''}</div><div class="tags">${playerTags(l, slot)}<small>${statLine(l, slot)}</small></div></div></li>`
    }).join('')
    return `<div class="px side-h">TEAM</div><ul class="team-list">${rows}</ul><div class="px side-h">SYNERGY</div>${synergyList(l, { compact: true })}`
  }
  function sideRight(st: RunState): string {
    if (play) return battleLog(play)
    const opp = opponentFor(st.stage)
    return `<div class="px side-h">ROUTE</div><ol class="route-list">${[1, 2, 3].map((n) => {
      const rec = st.records.filter((r) => r.stage === n)
      const o = opponentFor(n)
      return `<li class="${n === st.stage ? 'cur' : ''}"><b>第 ${n} 關</b> ${esc(o.name)}<small>${esc(o.style)}${rec.length ? '・' + rec.map((r) => (r.win ? '勝 ' : '敗 ') + r.us + ':' + r.them).join('／') : ''}</small></li>`
    }).join('')}</ol><div class="px side-h">NOW</div><p class="hint">對手：${esc(opp.name)}<br>${esc(opp.threat)}</p>`
  }

  function screen(st: RunState): string {
    if (view === 'lineup' && st.phase === 'prep') return lineupScreen(st, selectedSlot)
    switch (st.phase) {
      case 'draft': return draftScreen(st, selectedCard)
      case 'prep': return prepScreen(st)
      case 'battle': return battleScreen(st, play!)
      case 'result': return resultScreen(st)
      default: return endScreen(st)
    }
  }

  function render() {
    if (view === 'title' || !s) {
      root.innerHTML = `<div class="v3-app solo"><main class="main">${titleScreen(save)}</main></div>`
      return
    }
    const st = s
    const route = Array.from({ length: STAGES }, (_, i) => {
      const n = i + 1
      const won = st.records.some((r) => r.stage === n && r.win)
      return `<i class="${won ? 'won' : n === st.stage && st.phase !== 'cleared' ? 'cur' : ''}"></i>`
    }).join('')
    root.innerHTML = `<div class="v3-app">
      <aside class="side left">${sideTeam(st)}</aside>
      <main class="main">
        <header class="top"><span class="route">${route}</span><b>第 ${st.stage}／${STAGES} 關</b>${hearts(st.lives, START_LIVES)}
          <span class="saved ${saveOk ? '' : 'bad'}">${saveOk ? '已自動保存' : '無法保存（這個瀏覽器不允許）'}</span>
          <button class="icon" data-act="home" aria-label="回標題（進度已保存）">⏸</button></header>
        ${toast ? `<div class="toast" role="alert">${esc(toast)}</div>` : ''}
        ${screen(st)}
      </main>
      <aside class="side right">${sideRight(st)}</aside>
    </div>`
  }

  root.addEventListener('click', onClick)
  render()
  return {
    state: () => s,
    view: () => (view === 'title' || !s ? 'title' : view === 'lineup' && s.phase === 'prep' ? 'lineup' : s.phase),
    render,
    destroy: () => { stopTimer(); root.removeEventListener('click', onClick) },
  }
}
