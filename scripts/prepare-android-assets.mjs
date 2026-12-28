// Menyiapkan proyek Gradle hasil `tauri android init` agar APK MedicalPro benar:
//
// 1. IKON — `tauri android init` memakai ikon default template Tauri dan TIDAK
//    menyalin `src-tauri/icons/android/**`, sehingga ikon aplikasi di HP tetap
//    logo Tauri. Skrip ini menimpa seluruh `ic_launcher*` di proyek Gradle.
// 2. PROGUARD — build rilis memakai R8 full mode yang memangkas konstruktor
//    registrar ML Kit -> kamera QR force close (lihat src-tauri/android/proguard-rules.pro).
//
// Idempoten: aman dijalankan setiap kali build.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const ICON_SRC = 'src-tauri/icons/android'
const PROGUARD_SRC = 'src-tauri/android/proguard-rules.pro'
const GEN = 'src-tauri/gen/android'
const RES = join(GEN, 'app/src/main/res')
const APP = join(GEN, 'app')
const MARKER = '// MedicalPro: ML Kit registrar keep rules'

if (!existsSync(RES)) {
  console.error(`[android] ${RES} tidak ditemukan. Jalankan "npx tauri android init --ci" lebih dulu.`)
  process.exit(1)
}

// ---------- 1. Ikon ----------
let replaced = 0
for (const dir of readdirSync(ICON_SRC, { withFileTypes: true })) {
  const srcDir = join(ICON_SRC, dir.name)
  if (!dir.isDirectory()) {
    // file lepas di root icons/android (tidak dipakai Android, lewati)
    continue
  }
  const destDir = join(RES, dir.name)
  mkdirSync(destDir, { recursive: true })

  if (dir.name.startsWith('mipmap-')) {
    // Buang ikon bawaan template (nama sama, ekstensi bisa beda -> duplikat resource).
    for (const file of readdirSync(destDir)) {
      if (file.startsWith('ic_launcher')) {
        rmSync(join(destDir, file), { force: true })
        replaced++
      }
    }
  }

  for (const file of readdirSync(srcDir)) {
    copyFileSync(join(srcDir, file), join(destDir, file))
  }
}

console.log(`[android] Ikon disalin ke proyek Gradle (${replaced} ikon bawaan template dibuang).`)

// ---------- 2. Proguard / R8 ----------
if (!existsSync(PROGUARD_SRC)) {
  console.error(`[android] ${PROGUARD_SRC} tidak ditemukan.`)
  process.exit(1)
}
const rules = readFileSync(PROGUARD_SRC, 'utf8')

// a) Sebagai file .pro terpisah (template Tauri memuat semua *.pro di folder app/).
copyFileSync(PROGUARD_SRC, join(APP, 'medicalpro-proguard.pro'))

// b) Disisipkan juga ke proguard-rules.pro bawaan agar tetap berlaku walau
//    template hanya mendaftarkan file itu secara eksplisit.
const defaultRules = join(APP, 'proguard-rules.pro')
if (existsSync(defaultRules)) {
  const current = readFileSync(defaultRules, 'utf8')
  if (!current.includes(MARKER)) {
    writeFileSync(defaultRules, `${current.trimEnd()}\n\n${MARKER}\n${rules}\n`)
    console.log('[android] Aturan ProGuard ML Kit disisipkan ke proguard-rules.pro.')
  } else {
    console.log('[android] Aturan ProGuard ML Kit sudah ada.')
  }
} else {
  writeFileSync(defaultRules, `${MARKER}\n${rules}\n`)
  console.log('[android] proguard-rules.pro dibuat dengan aturan ML Kit.')
}
