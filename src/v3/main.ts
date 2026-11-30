// V3 三關 Prototype 的獨立入口（/v3/）：不載入 V2 的任何狀態
import './ui/style.css'
import { mountV3 } from './ui/app'

const root = document.getElementById('app')!
mountV3(root, { storage: window.localStorage })
