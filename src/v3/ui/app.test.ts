// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { V3_SAVE_KEY } from '../infrastructure/save'
import type { RunState } from '../application/run'
import { FakeLockManager, MemoryStorage } from '../testkit'
import { mountV3, STALE_TEXT, type V3App } from './app'

let root: HTMLElement
let store: MemoryStorage
let locks: FakeLockManager
let app: V3App
/** 點按鈕並等存檔寫入完成 */
const click = async (sel: string, r: HTMLElement = root, a: V3App = app) => { const el = r.querySelector<HTMLElement>(sel); if (!el) throw new Error('找不到 ' + sel); el.click(); await a.idle() }
const saved = () => JSON.parse(store.getItem(V3_SAVE_KEY)!) as RunState
const mountAt = (el: HTMLElement, l: FakeLockManager | null = locks) => mountV3(el, { storage: store, locks: l, newSeed: () => 2024, autoplay: false, watchStorage: false })
const mount = () => { app?.destroy(); root.innerHTML = ''; app = mountAt(root) }

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div><div id="tab2"></div>'
  root = document.getElementById('app')!
  store = new MemoryStorage()
  locks = new FakeLockManager()
  mount()
})

describe('V3 畫面流程', () => {
  it('標題 → 三選一：要先點卡才能確認；確認後到賽前並存檔', async () => {
    expect(app.view()).toBe('title')
    await click('[data-act="new"]')
    expect(app.view()).toBe('draft')
    expect(root.querySelectorAll('.draft-card')).toHaveLength(3)
    expect(root.querySelector<HTMLButtonElement>('[data-act="pick"]')!.disabled).toBe(true)
    // 每張卡都顯示：主要影響、得到／失去的連攜、持續多久
    const first = root.querySelector('.draft-card')!
    expect(first.textContent).toContain('主要影響')
    expect(first.querySelector('.scope')!.textContent).toMatch(/整趟有效|只有本場/)
    expect(root.querySelector('.chip.lose')).not.toBeNull()
    await click('[data-act="select"]')
    await click('[data-act="pick"]')
    expect(app.view()).toBe('prep')
    expect(saved().phase).toBe('prep')
    expect(root.querySelector('.syn.on')).not.toBeNull()
  })

  it('陣容：點兩個位置互換、調整棒次；畫面與存檔都更新', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]')
    await click('[data-act="lineup"]')
    expect(app.view()).toBe('lineup')
    const before = saved().team.slots
    await click('[data-slot="OF"]')
    expect(root.querySelector('[data-slot="OF"]')!.getAttribute('aria-pressed')).toBe('true')
    await click('[data-slot="IF"]')
    expect(saved().team.slots.OF).toBe(before.IF)
    expect(saved().team.slots.IF).toBe(before.OF)
    expect(root.textContent).toContain('守位不合')
    const order = saved().team.order
    await click('[data-act="down"][data-i="0"]')
    expect(saved().team.order).toEqual([order[1], order[0], order[2], order[3]])
    await click('[data-act="done"]')
    expect(app.view()).toBe('prep')
  })

  it('開始比賽 → 加速 → 跳過 → 看結果；結果與存檔一致，重複結算沒有作用', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]')
    await click('[data-act="start"]')
    expect(app.view()).toBe('battle')
    expect(root.querySelector('[data-speed="1"]')!.getAttribute('aria-pressed')).toBe('true')
    await click('[data-speed="2"]')
    expect(root.querySelector('[data-speed="2"]')!.getAttribute('aria-pressed')).toBe('true')
    await click('[data-act="pause"]')
    expect(root.querySelector('[data-act="pause"]')!.getAttribute('aria-pressed')).toBe('true')
    await click('[data-act="pause"]')
    expect(root.querySelector('[data-act="pause"]')!.getAttribute('aria-pressed')).toBe('false')
    await click('[data-act="skip"]')
    expect(root.querySelector('.cap-title.final')).not.toBeNull()
    await click('[data-act="finish"]')
    expect(app.view()).toBe('result')
    const s = saved()
    expect(s.records).toHaveLength(1)
    expect(root.querySelector('.hero .score')!.textContent!.replace(/\s/g, '')).toBe(s.records[0].us + ':' + s.records[0].them)
    expect(root.textContent).toContain('得分來源')
    expect(root.textContent).toContain('失分原因')
    // 舊的按鈕（例如另一個分頁）再按一次結算：被擋下、紀錄不變
    app.render()
    root.insertAdjacentHTML('beforeend', '<button data-act="finish" id="dup"></button>')
    await click('#dup')
    expect(saved().records).toHaveLength(1)
    expect(root.querySelector('.toast')!.textContent).toContain('已經結算')
    expect(saved().seq).toBe(app.state()!.seq)
  })

  it('繼續：贏了進下一關三選一、輸了扣命重試', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]')
    await click('[data-act="start"]'); await click('[data-act="skip"]'); await click('[data-act="finish"]')
    const win = saved().records[0].win
    await click('[data-act="next"]')
    if (win) { expect(app.view()).toBe('draft'); expect(saved().stage).toBe(2) } else { expect(app.view()).toBe('prep'); expect(saved().lives).toBe(2) }
  })

  it('重新整理：從標題「繼續征途」回到同一個畫面；比賽中離開會重建同一場比賽', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]'); await click('[data-act="start"]')
    await click('[data-act="skip"]')
    const final = root.querySelector('.battle')!.textContent
    mount()
    expect(app.view()).toBe('title')
    expect(root.textContent).toContain('繼續征途')
    await click('[data-act="resume"]')
    expect(app.view()).toBe('battle')
    await click('[data-act="skip"]')
    expect(root.querySelector('.battle')!.textContent).toBe(final)
  })

  it('壞掉的存檔：標題顯示警告，開始新征途會先備份', async () => {
    store.setItem(V3_SAVE_KEY, '{"version":1}')
    mount()
    expect(root.querySelector('.warn')!.textContent).toContain('存檔無法讀取')
    await click('[data-act="new"]')
    expect(store.getItem('dice-baseball-v3.run.bad')).toBe('{"version":1}')
    expect(saved().version).toBe(1)
  })

  it('手機版樣式：單欄、側欄在窄螢幕隱藏、主要按鈕至少 48px；不寫死超過 390px 的寬度', async () => {
    const css = readFileSync(resolve(process.cwd(), 'src/v3/ui/style.css'), 'utf8')
    expect(css).toMatch(/\.side \{ display: none; \}/)
    expect(css).toMatch(/@media \(min-width: 1000px\)/)
    expect(css).toMatch(/\.btn \{[^}]*min-height: 52px/)
    const outside = css.replace(/@media[^{]+\{([^{}]*\{[^}]*\})*[^}]*\}/g, '')
    for (const m of outside.matchAll(/(?:^|[;{\s])(?:min-)?width:\s*(\d+)px/g)) expect(Number(m[1]), m[0]).toBeLessThanOrEqual(390)
  })

  it('兩個分頁：A 選卡後，B 用舊畫面選另一張 → 不覆寫、B 更新成最新狀態並提示', async () => {
    await click('[data-act="new"]')
    const r2 = document.getElementById('tab2')!
    const b = mountAt(r2)
    await click('[data-act="resume"]', r2, b)
    expect(b.view()).toBe('draft')
    await click('[data-act="select"]')
    await click('[data-act="pick"]')
    const picked = saved().picks[0].cardId
    await click('[data-act="select"]:nth-child(2)', r2, b)
    await click('[data-act="pick"]', r2, b)
    expect(saved().picks).toEqual([{ stage: 1, cardId: picked }])
    expect(b.view()).toBe('prep')
    expect(r2.querySelector('.toast')!.textContent).toBe(STALE_TEXT)
    // B 已經是最新狀態：之後的操作正常
    await click('[data-act="start"]', r2, b)
    expect(saved().phase).toBe('battle')
    b.destroy()
  })

  it('兩個分頁同時按結算：只結算一次', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]'); await click('[data-act="start"]')
    const r2 = document.getElementById('tab2')!
    const b = mountAt(r2)
    await click('[data-act="resume"]', r2, b)
    await click('[data-act="skip"]'); await click('[data-act="skip"]', r2, b)
    root.querySelector<HTMLElement>('[data-act="finish"]')!.click()
    r2.querySelector<HTMLElement>('[data-act="finish"]')!.click()
    await Promise.all([app.idle(), b.idle()])
    expect(saved().records).toHaveLength(1)
    expect([app.view(), b.view()]).toEqual(['result', 'result'])
    b.destroy()
  })

  it('其他分頁寫入時（storage 事件）：自動改成最新狀態、清掉選到一半的卡', async () => {
    await click('[data-act="new"]')
    const r2 = document.getElementById('tab2')!
    const b = mountAt(r2)
    await click('[data-act="resume"]', r2, b)
    await click('[data-act="select"]', r2, b)
    await click('[data-act="select"]'); await click('[data-act="pick"]')
    b.sync()
    expect(b.view()).toBe('prep')
    expect(r2.querySelector('.toast')!.textContent).toBe(STALE_TEXT)
    b.destroy()
  })

  it('寫入失敗：畫面停在原本的狀態並顯示錯誤；重試成功後才前進', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]')
    store.failWrites = true
    await click('[data-act="pick"]')
    expect(app.view()).toBe('draft')
    expect(saved().phase).toBe('draft')
    expect(root.querySelector('.toast')!.textContent).toContain('無法保存')
    // 重新整理：還是三選一
    mount()
    await click('[data-act="resume"]')
    expect(app.view()).toBe('draft')
    store.failWrites = false
    await click('[data-act="select"]'); await click('[data-act="pick"]')
    expect(app.view()).toBe('prep')
    expect(saved().seq).toBe(1)
  })

  it('開始新征途時寫入失敗：留在標題並顯示錯誤', async () => {
    store.failWrites = true
    await click('[data-act="new"]')
    expect(app.view()).toBe('title')
    expect(store.getItem(V3_SAVE_KEY)).toBeNull()
    expect(root.querySelector('.toast')!.textContent).toContain('無法保存')
  })

  it('結算時寫入失敗：不新增紀錄，可以重試', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]'); await click('[data-act="start"]'); await click('[data-act="skip"]')
    store.failWrites = true
    await click('[data-act="finish"]')
    expect(app.view()).toBe('battle')
    expect(saved().records).toHaveLength(0)
    store.failWrites = false
    await click('[data-act="finish"]')
    expect(app.view()).toBe('result')
    expect(saved().records).toHaveLength(1)
  })

  it('不支援 Web Locks：標題顯示限制說明，開始按鈕停用', async () => {
    app.destroy(); root.innerHTML = ''
    app = mountAt(root, null)
    expect(root.querySelector('.warn')!.textContent).toContain('Web Locks')
    expect(root.querySelector<HTMLButtonElement>('[data-act="new"]')!.disabled).toBe(true)
  })

  it('損壞的存檔（null、team=null…）：不白屏，標題顯示警告', async () => {
    for (const raw of ['null', '{"version":1,"team":null}', '[]', '"x"']) {
      store.setItem(V3_SAVE_KEY, raw)
      expect(() => mount()).not.toThrow()
      expect(root.querySelector('.warn')!.textContent).toContain('存檔無法讀取')
    }
  })

  it('離開比賽畫面（結算、回標題、卸載）時清掉播放計時器，不在背景繼續播放', async () => {
    const live = new Set<number>()
    let id = 0
    app.destroy(); root.innerHTML = ''
    app = mountV3(root, { storage: store, locks, newSeed: () => 2024, watchStorage: false, setTimer: () => { live.add(++id); return id }, clearTimer: (h) => { live.delete(h as number) } })
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]'); await click('[data-act="start"]')
    expect(live.size).toBe(1)
    await click('[data-act="home"]')
    expect(live.size).toBe(0)
    await click('[data-act="resume"]')
    expect(live.size).toBe(1)
    await click('[data-act="skip"]')
    expect(live.size).toBe(0)
    await click('[data-act="finish"]')
    expect(app.view()).toBe('result')
    expect(live.size).toBe(0)
    await click('[data-act="next"]')
    if (app.view() === 'prep') { await click('[data-act="start"]'); expect(live.size).toBe(1); app.destroy(); expect(live.size).toBe(0) }
  })

  it('比賽畫面重畫（例如顯示提示）不會從頭播放', async () => {
    await click('[data-act="new"]'); await click('[data-act="select"]'); await click('[data-act="pick"]'); await click('[data-act="start"]')
    await click('[data-act="skip"]')
    app.render()
    expect(root.querySelector('[data-act="finish"]')).not.toBeNull()
  })
})
