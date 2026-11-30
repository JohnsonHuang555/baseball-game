import { START_TEAM, STAGES } from '../../domain/data'
import type { RunState } from '../../application/run'
import type { Snapshot } from '../../application/runService'
import { playerSprite } from '../sprite'
import { esc, hearts } from '../view'

const PHASE: Record<RunState['phase'], string> = { draft: '三選一', prep: '賽前', battle: '比賽中', result: '比賽結果', cleared: '已破關', failed: '征途結束' }

export function titleScreen(save: Snapshot, o: { readOnly: boolean; busy: boolean }): string {
  const dis = o.readOnly || o.busy ? 'disabled' : ''
  const team = Object.values(START_TEAM.slots).map((id, i) => `<span class="bob" style="animation-delay:${i * 0.15}s">${playerSprite(id, 4)}</span>`).join('')
  const resumable = save.kind === 'ok' && save.state.phase !== 'cleared' && save.state.phase !== 'failed'
  return `<section class="screen title" data-screen="title">
    <div class="px kicker">DICE BASEBALL V3 · PROTOTYPE</div>
    <h1>骰子棒球<br><span>小隊遠征</span></h1>
    <div class="team-row">${team}</div>
    <p class="lead">5 人小隊・${STAGES} 關・每場約 25 秒<br>選卡、排陣，看懂每一分從哪裡來</p>
    ${resumable && save.kind === 'ok' ? `<button class="btn big" data-act="resume" ${o.readOnly ? 'disabled' : ''}><span class="grow"><b>繼續征途</b><small>第 ${save.state.stage}／${STAGES} 關・${PHASE[save.state.phase]}・${hearts(save.state.lives)}</small></span><span class="px">▶</span></button>
      <button class="link" data-act="new" ${dis}>放棄進度，開始新的征途</button>`
      : `<button class="btn big" data-act="new" ${dis}>開始征途</button><span class="hint">每一步都會自動保存，可以隨時離開</span>`}
    ${o.readOnly ? `<div class="warn" role="alert">這個瀏覽器不支援跨分頁鎖（Web Locks）。為了避免多個分頁互相覆寫進度，V3 只能瀏覽、不能開始或繼續征途；請更新瀏覽器後再試。</div>` : ''}
    ${save.kind === 'invalid' ? `<div class="warn" role="alert">存檔無法讀取（${esc(save.reason)}）。開始新的征途時會先把舊存檔備份起來。</div>` : ''}
    <a class="link small" href="../">回到正式版（V2 球團）</a>
  </section>`
}
