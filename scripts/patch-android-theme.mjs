// Menyuntikkan tema sistem bar LIGHT ke proyek Android hasil `tauri android init`.
//
// Status bar (jam, baterai, sinyal) dan navigation bar (back/home/recent)
// menjadi PUTIH dengan ikon GELAP — menyatu dengan aplikasi Modern Floating
// Soft UI yang bertema terang. Berlaku juga di values-night agar tampilan
// tetap sama meski perangkat memakai mode gelap.
//
// Skrip ini idempoten: aman dijalankan berkali-kali pada proyek yang sama.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const RES = 'src-tauri/gen/android/app/src/main/res'

if (!existsSync(RES)) {
  console.error(`[theme] ${RES} tidak ditemukan. Jalankan "tauri android init" lebih dulu.`)
  process.exit(1)
}

const MARKER = 'android:windowLightStatusBar'
const INJECT = [
  '',
  '    <!-- Modern Floating Soft UI: sistem bar putih + ikon gelap (patch-android-theme) -->',
  '    <item name="android:statusBarColor">@android:color/white</item>',
  `    <item name="${MARKER}">true</item>`,
  '    <item name="android:navigationBarColor">@android:color/white</item>',
  '    <item name="android:windowLightNavigationBar">true</item>',
  '',
].join('\n')

let patched = 0
let skipped = 0

const walk = (dir) => {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name)
    if (statSync(p).isDirectory()) {
      // Hanya direktori values* (semua varian: values, values-night, values-v27, dll)
      if (/^values/.test(name)) walk(p)
      continue
    }
    if (!/^(themes|styles)\.xml$/.test(name)) continue
    let src = readFileSync(p, 'utf8')
    if (!/<style\b/.test(src)) continue

    const next = src.replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style>)/g, (m, open, body, close) => {
      if (body.includes(MARKER)) {
        skipped++
        return m
      }
      patched++
      return `${open}${body}${INJECT}${close}`
    })
    if (next !== src) writeFileSync(p, next)
  }
}

walk(RES)
console.log(`[theme] Sistem bar light: ${patched} blok style disuntik, ${skipped} sudah ada (dilewati).`)
if (patched === 0 && skipped === 0) {
  console.error('[theme] Tidak ada blok <style> yang cocok — template berubah? Periksa themes.xml.')
  process.exit(1)
}
