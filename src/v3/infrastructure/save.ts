// V3 Prototype 存檔：獨立的 localStorage key，不讀寫 V2 球團資料，也沒有 V2→V3 轉換。
// 寫入一律透過 application/runService.ts（跨分頁鎖＋版本檢查）；這裡只放 key 與儲存介面
export const V3_SAVE_KEY = 'dice-baseball-v3.run'
/** 讀不了的存檔在開始新征途時先搬到這裡（不默默刪掉） */
export const V3_BAD_KEY = 'dice-baseball-v3.run.bad'

export interface KV {
  getItem(k: string): string | null
  setItem(k: string, v: string): void
  removeItem(k: string): void
}
