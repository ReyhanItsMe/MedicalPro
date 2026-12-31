// Memastikan identitas aplikasi & aset ikon konsisten sebelum build.
// Dipakai oleh workflow `verify` dan bisa dijalankan manual: `node scripts/check-app-identity.mjs`
import { existsSync, readFileSync } from 'node:fs'

const EXPECTED_ID = process.env.APP_ID || 'com.prixmastudio.medicalpro'
const REQUIRED_ASSETS = [
  'src-tauri/icons/icon.ico',
  'src-tauri/icons/icon.icns',
  'src-tauri/icons/icon.png',
  'src-tauri/icons/32x32.png',
  'src-tauri/icons/128x128.png',
  'src-tauri/icons/128x128@2x.png',
  'src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher.png',
  'src-tauri/icons/android/mipmap-xxxhdpi/ic_launcher_foreground.png',
  'public/logo.png',
  'src-tauri/icons/android/mipmap-anydpi-v26/ic_launcher.xml',
  'src-tauri/icons/android/mipmap-anydpi-v26/ic_launcher_round.xml',
  'src-tauri/icons/android/values/ic_launcher_background.xml',
  'src-tauri/android/proguard-rules.pro',
]

const cfg = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'))
const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
let failed = false

const missing = REQUIRED_ASSETS.filter((f) => !existsSync(f))
if (missing.length) {
  console.error(`Ikon/aset hilang: ${missing.join(', ')}`)
  failed = true
}

if (cfg.identifier !== EXPECTED_ID) {
  console.error(`identifier "${cfg.identifier}" tidak sama dengan yang diharapkan "${EXPECTED_ID}"`)
  failed = true
}

if (cfg.version !== pkg.version) {
  console.error(`versi tauri.conf.json (${cfg.version}) dan package.json (${pkg.version}) tidak sinkron`)
  failed = true
}

// Splash & Pengaturan > Perangkat menampilkan versi aplikasi; jaga agar tidak melenceng.
// Konstantanya kini bersumber dari src/lib/format.ts (satu sumber untuk semua halaman).
const formatLib = readFileSync('src/lib/format.ts', 'utf8')
const uiVersion = /export const APP_VERSION = '([^']+)'/.exec(formatLib)?.[1]
if (uiVersion !== pkg.version) {
  console.error(`APP_VERSION di src/lib/format.ts (${uiVersion}) tidak sama dengan package.json (${pkg.version})`)
  failed = true
}

const iconList = cfg.bundle?.icon ?? []
const iconMissing = iconList.filter((f) => !existsSync(`src-tauri/${f}`))
if (iconMissing.length) {
  console.error(`bundle.icon menunjuk file yang tidak ada: ${iconMissing.join(', ')}`)
  failed = true
}

if (failed) process.exit(1)
console.log(`Identitas OK — ${cfg.identifier} v${cfg.version} (${REQUIRED_ASSETS.length} aset ikon lengkap)`)
