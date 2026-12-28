// Menyuntikkan konfigurasi signing rilis ke proyek Android hasil `tauri android init`.
//
// Template Gradle dari Tauri v2 TIDAK memuat blok `signingConfigs`, sehingga
// `tauri android build --apk` menghasilkan `app-*-release-unsigned.apk` yang
// ditolak Android dengan pesan "Paket tampaknya tidak valid".
//
// Skrip ini idempoten: aman dijalankan berkali-kali pada proyek yang sama.
// Rujukan: https://tauri.app/distribute/sign/android/
import { existsSync, readFileSync, writeFileSync } from 'node:fs'

const GRADLE = 'src-tauri/gen/android/app/build.gradle.kts'

if (!existsSync(GRADLE)) {
  console.error(`[signing] ${GRADLE} tidak ditemukan. Jalankan "tauri android init" lebih dulu.`)
  process.exit(1)
}

let src = readFileSync(GRADLE, 'utf8')

if (/signingConfigs\s*\{/.test(src) && /signingConfig\s*=\s*signingConfigs\.getByName\("release"\)/.test(src)) {
  console.log('[signing] Konfigurasi signing sudah ada, dilewati.')
  process.exit(0)
}

// 1) Import yang dibutuhkan blok signing.
if (!/import java\.io\.FileInputStream/.test(src)) {
  src = src.replace(/^import /m, 'import java.io.FileInputStream\nimport ')
}
if (!/import java\.util\.Properties/.test(src)) {
  src = src.replace(/^import /m, 'import java.util.Properties\nimport ')
}

// 2) Blok signingConfigs, disisipkan sebelum buildTypes di dalam blok android { }.
const signingBlock = `    signingConfigs {
        create("release") {
            val keystorePropertiesFile = rootProject.file("keystore.properties")
            if (keystorePropertiesFile.exists()) {
                val keystoreProperties = Properties()
                keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
                storeFile = file(keystoreProperties.getProperty("storeFile"))
                storePassword = keystoreProperties.getProperty("password")
                keyAlias = keystoreProperties.getProperty("keyAlias")
                keyPassword = keystoreProperties.getProperty("password")
            }
        }
    }
`

if (!/signingConfigs\s*\{/.test(src)) {
  if (!/(^|\n)\s*buildTypes\s*\{/.test(src)) {
    console.error('[signing] Blok buildTypes tidak ditemukan di build.gradle.kts.')
    process.exit(1)
  }
  src = src.replace(/(^|\n)(\s*)buildTypes\s*\{/, (_m, head, indent) => `${head}${signingBlock}${indent}buildTypes {`)
}

// 3) Pakai signing config tersebut pada buildType release.
if (!/signingConfig\s*=\s*signingConfigs\.getByName\("release"\)/.test(src)) {
  const releaseBlock = /getByName\("release"\)\s*\{/
  if (!releaseBlock.test(src)) {
    console.error('[signing] Blok buildTypes.getByName("release") tidak ditemukan.')
    process.exit(1)
  }
  src = src.replace(releaseBlock, (m) => `${m}\n            signingConfig = signingConfigs.getByName("release")`)
}

writeFileSync(GRADLE, src)
console.log('[signing] Konfigurasi signing rilis berhasil disuntikkan ke build.gradle.kts.')
