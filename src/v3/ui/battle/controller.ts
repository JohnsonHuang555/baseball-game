// 共用的播放控制器：唯一的計時器。負責「第幾拍、第幾步」、暫停、加速、跳過與清理。
// 只決定什麼時候換步，畫面怎麼畫由 view 依場景資料決定；比賽結果在播放前就已經算好，這裡不會改變它
import type { Scene } from './present'

export type Speed = 1 | 2 | 4
/** ×1 時整場演出的目標上限（毫秒）：超過就等比例縮短每一步 */
export const TARGET_MS = 28000

/** 一般事件最多壓縮到原長的這個比例 */
export const MIN_NORMAL_SCALE = 0.6

/** 關鍵的拍：逆轉／超前／再見、連攜發動、終局 */
export const isKeyScene = (s: Scene) => s.kind === 'final' || (s.moment !== null && s.moment !== 'lost-lead') || s.steps.some((x) => x.synergy)

/** 超過目標長度時：先等比例壓縮一般的拍（最多到 60%），還不夠才全部一起壓縮 */
export function fitScales(scenes: Scene[]): number[] {
  const body = scenes.slice(0, -1)
  const keyMs = body.filter(isKeyScene).reduce((a, s) => a + s.ms, 0)
  const normalMs = body.reduce((a, s) => a + s.ms, 0) - keyMs
  if (keyMs + normalMs <= TARGET_MS) return scenes.map(() => 1)
  const normal = Math.max(MIN_NORMAL_SCALE, normalMs ? (TARGET_MS - keyMs) / normalMs : 1)
  const all = Math.min(1, TARGET_MS / (keyMs + normalMs * normal))
  return scenes.map((s, i) => (i === scenes.length - 1 ? 1 : (isKeyScene(s) ? 1 : normal) * all))
}

export interface Timers {
  set: (fn: () => void, ms: number) => unknown
  clear: (h: unknown) => void
}

export interface Cursor { beat: number; step: number }

export class PlaybackController {
  private cursor: Cursor = { beat: 0, step: 0 }
  private handle: unknown = null
  private destroyed = false
  speed: Speed = 1
  paused = false
  /** 每一拍的壓縮比例（≤ 1）：先壓縮一般事件，關鍵時刻與連攜發動盡量保持原長 */
  readonly scales: number[]

  constructor(
    readonly scenes: Scene[],
    private readonly timers: Timers,
    private readonly onChange: (c: Cursor) => void,
    private readonly autoplay = true,
  ) {
    this.scales = fitScales(scenes)
  }

  get position(): Cursor { return { ...this.cursor } }
  get atEnd(): boolean { return this.cursor.beat >= this.scenes.length - 1 && this.cursor.step >= this.scenes[this.scenes.length - 1].steps.length - 1 }
  /** 這一步在目前速度下的實際長度 */
  stepMs(c: Cursor = this.cursor): number {
    const st = this.scenes[c.beat]?.steps[c.step]
    return st ? Math.round((st.ms * this.scales[c.beat]) / this.speed) : 0
  }
  /** ×1 整場的實際長度（不含終局） */
  get totalMs(): number { return Math.round(this.scenes.slice(0, -1).reduce((a, s, i) => a + s.ms * this.scales[i], 0)) }

  start(): void { this.emit(); this.schedule() }

  private stop(): void { if (this.handle !== null) this.timers.clear(this.handle); this.handle = null }
  private schedule(): void {
    this.stop()
    if (this.destroyed || this.paused || !this.autoplay || this.atEnd) return
    this.handle = this.timers.set(() => { this.handle = null; this.advance() }, this.stepMs())
  }
  private emit(): void { if (!this.destroyed) this.onChange(this.position) }

  /** 下一步（最後一步就換下一拍） */
  advance(): void {
    if (this.destroyed || this.atEnd) return
    const scene = this.scenes[this.cursor.beat]
    if (this.cursor.step < scene.steps.length - 1) this.cursor = { beat: this.cursor.beat, step: this.cursor.step + 1 }
    else this.cursor = { beat: this.cursor.beat + 1, step: 0 }
    this.emit()
    this.schedule()
  }

  pause(): void { this.paused = true; this.stop(); this.emit() }
  resume(): void { if (!this.paused) return; this.paused = false; this.emit(); this.schedule() }
  togglePause(): void { if (this.paused) this.resume(); else this.pause() }
  setSpeed(s: Speed): void { this.speed = s; this.emit(); this.schedule() }
  cycleSpeed(): void { this.setSpeed(this.speed === 1 ? 2 : this.speed === 2 ? 4 : 1) }
  /** 跳到終局（最後一拍的最後一步） */
  skip(): void {
    const last = this.scenes.length - 1
    this.cursor = { beat: last, step: this.scenes[last].steps.length - 1 }
    this.paused = false
    this.stop()
    this.emit()
  }
  destroy(): void { this.destroyed = true; this.stop() }
}
