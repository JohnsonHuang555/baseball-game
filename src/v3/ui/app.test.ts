// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { V3_SAVE_KEY, type KV } from '../infrastructure/save'
import type { RunState } from '../application/run'
import { mountV3, type V3App } from './app'

const mem = (): KV & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k) }
}
let root: HTMLElement
let store: ReturnType<typeof mem>
let app: V3App
const click = (sel: string) => { const el = root.querySelector<HTMLElement>(sel); if (!el) throw new Error('找不到 ' + sel); el.click() }
const saved = () => JSON.parse(store.getItem(V3_SAVE_KEY)!) as RunState
const mount = () => { app?.destroy(); root.innerHTML = ''; app = mountV3(root, { storage: store, newSeed: () => 2024, autoplay: false }) }

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>'
  root = document.getElementById('app')!
  store = mem()
  mount()
})

describe('V3 畫面流程', () => {
  it('標題 → 三選一：要先點卡才能確認；確認後到賽前並存檔', () => {
    expect(app.view()).toBe('title')
    click('[data-act="new"]')
    expect(app.view()).toBe('draft')
    expect(root.querySelectorAll('.draft-card')).toHaveLength(3)
    expect(root.querySelector<HTMLButtonElement>('[data-act="pick"]')!.disabled).toBe(true)
    // 每張卡都顯示：主要影響、得到／失去的連攜、持續多久
    const first = root.querySelector('.draft-card')!
    expect(first.textContent).toContain('主要影響')
    expect(first.querySelector('.scope')!.textContent).toMatch(/整趟有效|只有本場/)
    expect(root.querySelector('.chip.lose')).not.toBeNull()
    click('[data-act="select"]')
    click('[data-act="pick"]')
    expect(app.view()).toBe('prep')
    expect(saved().phase).toBe('prep')
    expect(root.querySelector('.syn.on')).not.toBeNull()
  })

  it('陣容：點兩個位置互換、調整棒次；畫面與存檔都更新', () => {
    click('[data-act="new"]'); click('[data-act="select"]'); click('[data-act="pick"]')
    click('[data-act="lineup"]')
    expect(app.view()).toBe('lineup')
    const before = saved().team.slots
    click('[data-slot="OF"]')
    expect(root.querySelector('[data-slot="OF"]')!.getAttribute('aria-pressed')).toBe('true')
    click('[data-slot="IF"]')
    expect(saved().team.slots.OF).toBe(before.IF)
    expect(saved().team.slots.IF).toBe(before.OF)
    expect(root.textContent).toContain('守位不合')
    const order = saved().team.order
    click('[data-act="down"][data-i="0"]')
    expect(saved().team.order).toEqual([order[1], order[0], order[2], order[3]])
    click('[data-act="done"]')
    expect(app.view()).toBe('prep')
  })

  it('開始比賽 → 加速 → 跳過 → 看結果；結果與存檔一致，重複結算沒有作用', () => {
    click('[data-act="new"]'); click('[data-act="select"]'); click('[data-act="pick"]')
    click('[data-act="start"]')
    expect(app.view()).toBe('battle')
    expect(root.querySelector('[data-act="speed"]')!.textContent).toBe('×1')
    click('[data-act="speed"]')
    expect(root.querySelector('[data-act="speed"]')!.textContent).toBe('×2')
    click('[data-act="skip"]')
    expect(root.querySelector('.beat.final')).not.toBeNull()
    click('[data-act="finish"]')
    expect(app.view()).toBe('result')
    const s = saved()
    expect(s.records).toHaveLength(1)
    expect(root.querySelector('.banner .score')!.textContent!.replace(/\s/g, '')).toBe(s.records[0].us + ':' + s.records[0].them)
    expect(root.textContent).toContain('得分來源')
    expect(root.textContent).toContain('失分原因')
    // 舊的按鈕（例如另一個分頁）再按一次結算：被擋下、紀錄不變
    app.render()
    root.insertAdjacentHTML('beforeend', '<button data-act="finish" id="dup"></button>')
    click('#dup')
    expect(saved().records).toHaveLength(1)
    expect(root.querySelector('.toast')!.textContent).toContain('已經結算')
  })

  it('繼續：贏了進下一關三選一、輸了扣命重試', () => {
    click('[data-act="new"]'); click('[data-act="select"]'); click('[data-act="pick"]')
    click('[data-act="start"]'); click('[data-act="skip"]'); click('[data-act="finish"]')
    const win = saved().records[0].win
    click('[data-act="next"]')
    if (win) { expect(app.view()).toBe('draft'); expect(saved().stage).toBe(2) } else { expect(app.view()).toBe('prep'); expect(saved().lives).toBe(2) }
  })

  it('重新整理：從標題「繼續征途」回到同一個畫面；比賽中離開會重建同一場比賽', () => {
    click('[data-act="new"]'); click('[data-act="select"]'); click('[data-act="pick"]'); click('[data-act="start"]')
    click('[data-act="skip"]')
    const final = root.querySelector('.beat.final')!.textContent
    mount()
    expect(app.view()).toBe('title')
    expect(root.textContent).toContain('繼續征途')
    click('[data-act="resume"]')
    expect(app.view()).toBe('battle')
    click('[data-act="skip"]')
    expect(root.querySelector('.beat.final')!.textContent).toBe(final)
  })

  it('壞掉的存檔：標題顯示警告，開始新征途會先備份', () => {
    store.setItem(V3_SAVE_KEY, '{"version":1}')
    mount()
    expect(root.querySelector('.warn')!.textContent).toContain('存檔無法讀取')
    click('[data-act="new"]')
    expect(store.getItem('dice-baseball-v3.run.bad')).toBe('{"version":1}')
    expect(saved().version).toBe(1)
  })

  it('手機版樣式：單欄、側欄在窄螢幕隱藏、主要按鈕至少 48px；不寫死超過 390px 的寬度', () => {
    const css = readFileSync(resolve(process.cwd(), 'src/v3/ui/style.css'), 'utf8')
    expect(css).toMatch(/\.side \{ display: none; \}/)
    expect(css).toMatch(/@media \(min-width: 1000px\)/)
    expect(css).toMatch(/\.btn \{[^}]*min-height: 52px/)
    const outside = css.replace(/@media[^{]+\{([^{}]*\{[^}]*\})*[^}]*\}/g, '')
    for (const m of outside.matchAll(/(?:^|[;{\s])(?:min-)?width:\s*(\d+)px/g)) expect(Number(m[1]), m[0]).toBeLessThanOrEqual(390)
  })
})
