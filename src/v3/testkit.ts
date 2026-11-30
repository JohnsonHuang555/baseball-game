// V3 測試工具：共用儲存空間與跨分頁鎖（不依賴 V2）
import type { LockManagerLike } from './application/runService'
import type { KV } from './infrastructure/save'

/** 一個瀏覽器來源的 localStorage：多個「分頁」共用同一份 */
export class MemoryStorage implements KV {
  readonly data = new Map<string, string>()
  /** 設成 true 時，寫入會丟出 QuotaExceededError */
  failWrites = false
  writes = 0
  getItem(k: string) { return this.data.get(k) ?? null }
  setItem(k: string, v: string) {
    if (this.failWrites) throw new Error('QuotaExceededError')
    this.writes++
    this.data.set(k, v)
  }
  removeItem(k: string) { this.data.delete(k) }
}

/** 模擬 navigator.locks：同一個實例代表同一個來源，所有分頁排隊 */
export class FakeLockManager implements LockManagerLike {
  private readonly tails = new Map<string, Promise<unknown>>()
  held = 0
  maxHeld = 0
  request<T>(name: string, _o: { mode: 'exclusive' }, cb: () => Promise<T>): Promise<T> {
    const run = async () => {
      this.held++
      this.maxHeld = Math.max(this.maxHeld, this.held)
      try { await Promise.resolve(); return await cb() } finally { this.held-- }
    }
    const tail = this.tails.get(name) ?? Promise.resolve()
    const result = tail.then(run, run)
    this.tails.set(name, result.catch(() => undefined))
    return result
  }
}
