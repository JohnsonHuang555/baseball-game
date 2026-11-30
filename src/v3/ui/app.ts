// V3 畫面控制：持有征途狀態與畫面暫存（選中的卡、選中的位置、播放進度），每次操作後存檔並重畫
import { PLAYERS, SLOT_NAME, SLOTS, STAGES, START_LIVES, type Slot } from '../domain/data'
import { beats } from '../domain/playback'
import type { MatchResult } from '../domain/sim'
import { PlaybackController } from './battle/controller'
import { scenesOf } from './battle/present'
import { BattleView } from './battle/view'
import { currentMatch, lineupOf, opponentFor, type Command, type RunState } from '../application/run'
import { createRunService, RunService, tokenOf, type LockManagerLike, type Outcome, type Snapshot } from '../application/runService'
import { V3_SAVE_KEY, type KV } from '../infrastructure/save'
import { draftScreen } from './screens/draft'
import { lineupScreen, prepScreen } from './screens/prep'
import { endScreen, resultScreen } from './screens/result'
import { titleScreen } from './screens/title'
import { playerSprite } from './sprite'
import { esc, hearts, playerTags, statLine, synergyList } from './view'

export interface MountOptions {
  storage: KV
  /** 不給就用 navigator.locks；給 null 代表不支援 Web Locks 的瀏覽器 */
  locks?: LockManagerLike | null
  newSeed?: () => number
  /** 測試可以關掉自動播放 */
  autoplay?: boolean
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (h: unknown) => void
  /** 監聽其他分頁寫入（預設用 window 的 storage 事件） */
  watchStorage?: boolean
}

export interface V3App {
  state: () => RunState | null
  view: () => string
  render: () => void
  /** 等目前的存檔寫入完成（測試用） */
  idle: () => Promise<void>
  /** 其他分頁改了存檔時呼叫（storage 事件） */
  sync: () => void
  destroy: () => void
}

export const UNSUPPORTED_TEXT = '這個瀏覽器不支援跨分頁鎖（Web Locks），為了避免多個分頁互相覆寫進度，只能瀏覽，不能開始或繼續征途。請更新瀏覽器。'
export const STALE_TEXT = '遊戲進度已在其他分頁更新'

export function mountV3(root: HTMLElement, opts: MountOptions): V3App {
  const setT = opts.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearT = opts.clearTimer ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  const newSeed = opts.newSeed ?? (() => (Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0)
  const service = opts.locks === undefined ? createRunService(opts.storage) : new RunService(opts.storage, opts.locks)
  let snap: Snapshot = service.read()
  let s: RunState | null = null
  let view: 'title' | 'run' | 'lineup' = 'title'
  let selectedCard: string | null = null
  let selectedSlot: Slot | null = null
  /** 目前這場比賽的播放（模擬結果在開賽時就固定，播放只決定什麼時候顯示什麼） */
  let play: { seed: number; result: MatchResult; controller: PlaybackController; view: BattleView | null } | null = null
  let toast = ''
  let toastKind: 'info' | 'error' = 'error'
  let pending: Promise<void> = Promise.resolve()
  let busy = false
  /** 上一次畫的是哪個畫面：換畫面時才播放進場動畫（同一畫面內的更新不閃爍） */
  let lastScreen = ''

  const stopPlayback = () => { play?.view?.destroy(); play?.controller.destroy(); play = null }
  const ensurePlayback = () => {
    if (s?.phase === 'battle' && (!play || play.seed !== s.battle!.seed)) {
      stopPlayback()
      const result = currentMatch(s)!
      const opp = opponentFor(s.stage)
      const scenes = scenesOf(beats(result), { defense: { P: s.team.slots.P, C: s.team.slots.C, IF: s.team.slots.IF, OF: s.team.slots.OF }, oppShort: opp.short, lastIndex: result.events.length - 1 })
      const p: NonNullable<typeof play> = {
        seed: s.battle!.seed, result, view: null,
        controller: new PlaybackController(scenes, { set: setT, clear: clearT }, (c) => p.view?.update(c), opts.autoplay !== false),
      }
      play = p
      p.controller.start()
    }
    if (s?.phase !== 'battle') stopPlayback()
  }
  const say = (text: string, kind: 'info' | 'error' = 'error') => { toast = text; toastKind = kind }

  /** 改成存檔裡的最新狀態：清掉已經不成立的暫存選擇 */
  function adopt(latest: Snapshot) {
    snap = latest
    selectedCard = null
    selectedSlot = null
    if (latest.kind === 'ok') {
      s = latest.state
      if (view === 'title' || (view === 'lineup' && s.phase !== 'prep')) view = 'run'
    } else { s = null; view = 'title' }
    ensurePlayback()
  }

  function handle(o: Outcome, cmd?: Command) {
    switch (o.kind) {
      case 'ok':
        toast = ''
        s = o.state
        snap = { kind: 'ok', token: tokenOf(o.state), state: o.state }
        if (cmd?.type === 'pick') selectedCard = null
        if (cmd?.type !== 'swapSlots' && cmd?.type !== 'benchIn') selectedSlot = null
        if (!cmd || cmd.type === 'start' || cmd.type === 'next') view = 'run'
        ensurePlayback()
        break
      case 'stale': adopt(o.latest); say(STALE_TEXT, 'info'); break
      case 'rejected':
        if (o.latest.token !== snap.token) { adopt(o.latest); say(STALE_TEXT, 'info') } else say(o.error)
        break
      case 'saveFailed':
        // 正式進度沒有改變：畫面維持原本的狀態，可以再按一次
        if (o.latest.token !== snap.token) adopt(o.latest)
        say(o.error + '，進度沒有改變，請再試一次')
        break
      case 'unsupported': say(UNSUPPORTED_TEXT); break
    }
  }

  /** 所有會改變正式進度的操作都走這裡：一次只送一個，寫入完成才更新畫面 */
  function submit(work: () => Promise<Outcome>, cmd?: Command) {
    if (busy) return
    busy = true
    render()
    pending = work().then((o) => handle(o, cmd), (e) => say('發生錯誤：' + (e instanceof Error ? e.message : String(e)))).finally(() => { busy = false; render() })
  }
  const run = (cmd: Command) => { if (s) { const token = tokenOf(s); submit(() => service.execute(token, cmd), cmd) } }

  const LOCAL = new Set(['select', 'lineup', 'done', 'speed', 'pause', 'skip', 'home', 'resume'])
  const onClick = (ev: Event) => {
    const el = (ev.target as HTMLElement).closest<HTMLElement>('[data-act]')
    if (!el || (el as HTMLButtonElement).disabled) return
    const act = el.dataset.act!
    if (busy && !LOCAL.has(act)) return
    switch (act) {
      case 'new': {
        const token = view === 'title' || !s ? snap.token : tokenOf(s)
        submit(() => service.startNew(token, newSeed()))
        return
      }
      case 'resume': {
        const latest = service.read()
        if (latest.kind === 'ok') { adopt(latest); view = 'run'; toast = '' } else { snap = latest; say(STALE_TEXT, 'info') }
        render()
        return
      }
      case 'home':
        stopPlayback(); snap = service.read(); s = null; view = 'title'; toast = ''; render(); return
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
      case 'speed': if (play) { const x = Number(el.dataset.speed); if (x === 1 || x === 2 || x === 4) play.controller.setSpeed(x); else play.controller.cycleSpeed() } return
      case 'pause': play?.controller.togglePause(); return
      case 'skip': play?.controller.skip(); return
      case 'finish': run({ type: 'finish' }); return
      case 'next': run({ type: 'next' }); return
    }
  }

  /** 其他分頁寫入了存檔：不在寫入中就改成最新狀態 */
  function sync() {
    if (busy) return
    const latest = service.read()
    if (view === 'title' || !s) { snap = latest; render(); return }
    if (latest.token === tokenOf(s)) return
    adopt(latest)
    say(STALE_TEXT, 'info')
    render()
  }
  const onStorage = (e: StorageEvent) => { if (e.key === null || e.key === V3_SAVE_KEY) sync() }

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
    if (play) return '<div id="v3-log"></div>'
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
      case 'battle': return '<div class="battle-host"></div>'
      case 'result': return resultScreen(st)
      default: return endScreen(st)
    }
  }

  function render() {
    if (view === 'title' || !s) {
      lastScreen = 'title'
      play?.view?.destroy()
      root.innerHTML = `<div class="v3-app solo" aria-busy="${busy}"><main class="main">${toast ? `<div class="toast ${toastKind}" role="alert">${esc(toast)}</div>` : ''}${titleScreen(snap, { readOnly: !service.crossTab, busy })}</main></div>`
      return
    }
    const st = s
    const screenKey = (view === 'lineup' && st.phase === 'prep' ? 'lineup' : st.phase) + ':' + st.stage + ':' + st.attempt
    const enter = screenKey !== lastScreen
    lastScreen = screenKey
    const route = Array.from({ length: STAGES }, (_, i) => {
      const n = i + 1
      const won = st.records.some((r) => r.stage === n && r.win)
      return `<i class="${won ? 'won' : n === st.stage && st.phase !== 'cleared' ? 'cur' : ''}"></i>`
    }).join('')
    root.innerHTML = `<div class="v3-app${busy ? ' busy' : ''}" aria-busy="${busy}">
      <aside class="side left">${sideTeam(st)}</aside>
      <main class="main">
        <header class="top"><span class="route">${route}</span><b>第 ${st.stage}／${STAGES} 關</b>${hearts(st.lives, START_LIVES)}
          <span class="saved ${toastKind === 'error' && toast ? 'bad' : ''}">${busy ? '保存中…' : toastKind === 'error' && toast ? '上一個操作沒有保存' : '已自動保存'}</span>
          <button class="icon" data-act="home" aria-label="回標題（進度已保存）">⏸</button></header>
        ${toast ? `<div class="toast ${toastKind}" role="alert">${esc(toast)}</div>` : ''}
        <div class="screen-wrap${enter ? ' enter' : ''}">${screen(st)}</div>
      </main>
      <aside class="side right">${sideRight(st)}</aside>
    </div>`
    // 戰鬥畫面由 BattleView 自己畫、自己更新（播放進度保存在控制器，重畫不會從頭播放）
    play?.view?.destroy()
    const host = root.querySelector<HTMLElement>('.battle-host')
    if (play && host) play.view = new BattleView(host, play.controller, { opp: opponentFor(st.stage), logHost: root.querySelector<HTMLElement>('#v3-log') })
    else if (play) play.view = null
  }

  root.addEventListener('click', onClick)
  const watch = opts.watchStorage !== false && typeof window !== 'undefined'
  if (watch) window.addEventListener('storage', onStorage)
  render()
  return {
    state: () => s,
    view: () => (view === 'title' || !s ? 'title' : view === 'lineup' && s.phase === 'prep' ? 'lineup' : s.phase),
    render,
    idle: () => pending,
    sync,
    destroy: () => { stopPlayback(); root.removeEventListener('click', onClick); if (watch) window.removeEventListener('storage', onStorage) },
  }
}
