import { resolve } from 'node:path'
import { defineConfig } from 'vite'

// 兩個入口：正式版 V2（/）與 V3 三關 Prototype（/v3/）
export default defineConfig({
  build: {
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        v3: resolve(__dirname, 'v3/index.html'),
      },
    },
  },
})
