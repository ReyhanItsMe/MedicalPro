import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

export default defineConfig(({ mode }) => ({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [react(), tailwindcss()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: process.env.TAURI_DEV_HOST || false,
    // `npm run dev` di browser biasa memakai devserver Rust (lihat README).
    // Mode mock (dev:mock) TANPA backend Rust: tanpa proxy, request /dev gagal cepat (404)
    // alih-alih spam ECONNREFUSED ke port 1430.
    proxy: mode === 'mock' ? undefined : { '/dev': 'http://127.0.0.1:1430' },
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: { target: ['es2022', 'chrome111', 'safari16.4'], chunkSizeWarningLimit: 1100 },
}))

