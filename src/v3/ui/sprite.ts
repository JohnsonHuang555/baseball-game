// 像素小人：12×15 格的模板，用 box-shadow 畫（不需要圖片檔）
import { PLAYERS, type Opponent } from '../domain/data'

const K = '#0E1024'
const TPL = {
  bat: ['...kkkkkk...', '..kccccccck.', '..kcccccccck', '..kssssssk..', '..ksesseskb.', '..kssssssk.b', '...kkkkkk..b', '..kwwwwwwkb.', '.kwwxwwwwwk.', '.kswwwwwwsk.', '..kwwwwwwk..', '..kppppppk..', '..kpk..kpk..', '..kpk..kpk..', '.kkkk..kkkk.'],
  pit: ['...kkkkkk...', '..kccccccck.', '..kcccccccck', '..kssssssk..', '..ksesseskgg', '..kssssssggg', '...kkkkkk.gg', '..kwwwwwwk..', '.kwwxwwwwwk.', '.kswwwwwwsk.', '..kwwwwwwk..', '..kppppppk..', '..kpk..kpk..', '..kpk..kpk..', '.kkkk..kkkk.'],
  cat: ['...kkkkkk...', '..kccccccck.', '..kmmmmmmk..', '..kmemmemk..', '..kmmmmmmk..', '..kmmmmmmkg.', '...kkkkkkggg', '..kwwwwwwkg.', '.kwwxwwwwwk.', '.kswwwwwwsk.', '..kwwwwwwk..', '..kppppppk..', '..kpk..kpk..', '..kpk..kpk..', '.kkkk..kkkk.'],
} as const
export type Template = keyof typeof TPL
export interface Palette { c: string; s?: string; w?: string; p?: string }

export function shadow(tpl: Template, pal: Palette, u: number): string {
  const m: Record<string, string> = { k: K, e: K, b: '#C98B4F', g: '#8B5A2B', m: '#C9CED8', c: pal.c, x: pal.c, s: pal.s ?? '#F5C9A0', w: pal.w ?? '#FFF4DC', p: pal.p ?? '#3B3F66' }
  const out: string[] = []
  TPL[tpl].forEach((row, y) => [...row].forEach((ch, x) => { if (m[ch]) out.push(x * u + 'px ' + y * u + 'px 0 0 ' + m[ch]) }))
  return out.join(',')
}

/** 回傳一個 12u × 15u 的 HTML 片段 */
export function spriteHtml(tpl: Template, pal: Palette, u = 3, cls = ''): string {
  return `<span class="spr ${cls}" style="width:${12 * u}px;height:${15 * u}px" aria-hidden="true"><i style="width:${u}px;height:${u}px;box-shadow:${shadow(tpl, pal, u)}"></i></span>`
}
export function playerSprite(id: string, u = 3, cls = ''): string {
  const s = PLAYERS[id].sprite
  return spriteHtml(s.tpl, { c: s.cap, s: s.skin, w: s.shirt }, u, cls)
}
export function opponentSprite(o: Opponent, u = 3, cls = ''): string {
  return spriteHtml('bat', { c: o.color.cap, w: o.color.shirt, p: o.color.pants }, u, cls)
}
