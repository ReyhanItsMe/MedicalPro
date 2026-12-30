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
const MARKER = '# MedicalPro: ML Kit registrar keep rules'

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

// ---------- 2b. Izin jaringan ----------
// Proyek Gradle hasil `tauri android init` tidak selalu memuat izin ini, padahal
// tanpa INTERNET semua panggilan Rust ke Server Pusat gagal/tergantung, dan tanpa
// ACCESS_NETWORK_STATE `navigator.onLine` di WebView selalu melaporkan "online"
// sehingga tombol verifikasi tidak pernah tahu perangkat sedang offline.
const MANIFEST = join(APP, 'src/main/AndroidManifest.xml')
const PERMISSIONS = [
  ['android.permission.INTERNET', 'akses internet ke Server Pusat'],
  ['android.permission.ACCESS_NETWORK_STATE', 'status koneksi untuk tombol verifikasi'],
]
if (existsSync(MANIFEST)) {
  let xml = readFileSync(MANIFEST, 'utf8')
  const before = xml
  for (const [name, why] of PERMISSIONS) {
    if (new RegExp(`android:name="${name.replace(/\./g, '\\.')}"`).test(xml)) continue
    const tag = `    <uses-permission android:name="${name}" /> <!-- ${why} -->`
    xml = xml.includes('<application')
      ? xml.replace(/(\n\s*<application)/, `\n${tag}$1`)
      : xml.replace('</manifest>', `${tag}\n</manifest>`)
  }
  if (xml !== before) {
    writeFileSync(MANIFEST, xml)
    console.log('[android] Izin INTERNET & ACCESS_NETWORK_STATE ditambahkan ke AndroidManifest.xml.')
  } else {
    console.log('[android] Izin jaringan sudah ada di AndroidManifest.xml.')
  }
} else {
  console.error(`[android] ${MANIFEST} tidak ditemukan. Jalankan "npx tauri android init --ci" lebih dulu.`)
  process.exit(1)
}

// ---------- 3. Status bar & navigation bar gelap ----------
// Android modern (target 35+, edge-to-edge) sering mengabaikan `android:statusBarColor`
// di tema, jadi kita lakukan dua-duanya: tema XML + MainActivity.kt. Hasilnya bar
// sistem berlatar gelap dengan ikon terang (jam, baterai, sinyal) yang mudah dibaca,
// sama seperti navigasi bawaan HP.
const BAR_COLOR = '#0F172A'
const BAR_ITEMS = [
  ['android:statusBarColor', BAR_COLOR],
  ['android:navigationBarColor', BAR_COLOR],
  ['android:windowLightStatusBar', 'false'],
  ['android:windowLightNavigationBar', 'false'],
]

function patchTheme(file) {
  if (!existsSync(file)) return false
  let xml = readFileSync(file, 'utf8')
  const before = xml
  for (const [attr, value] of BAR_ITEMS) {
    const re = new RegExp(`<item name="${attr}"[^>]*>[^<]*</item>`, 'g')
    const line = `<item name="${attr}">${value}</item>`
    if (re.test(xml)) xml = xml.replace(re, line)
    else if (xml.includes('</style>')) xml = xml.replace('</style>', `    ${line}\n</style>`)
  }
  if (xml !== before) {
    writeFileSync(file, xml)
    return true
  }
  return false
}

const themes = [
  join(RES, 'values/themes.xml'),
  join(RES, 'values-night/themes.xml'),
]
let themed = 0
for (const f of themes) {
  if (patchTheme(f)) themed++
}
// styles.xml pada sebagian template ikut memuat tema utama.
const stylesXml = join(RES, 'values/styles.xml')
if (patchTheme(stylesXml)) themed++

// Warna juga disediakan sebagai resource agar mudah dipakai ulang.
const colorsXml = join(RES, 'values/colors.xml')
const colorEntry = `    <color name="mp_system_bar">${BAR_COLOR}</color>\n`
let colors = existsSync(colorsXml) ? readFileSync(colorsXml, 'utf8') : '<resources>\n</resources>\n'
if (!colors.includes('name="mp_system_bar"')) {
  colors = colors.includes('</resources>')
    ? colors.replace('</resources>', `${colorEntry}</resources>`)
    : `<resources>\n${colorEntry}</resources>\n`
  writeFileSync(colorsXml, colors)
}

// MainActivity: paksa warna bar + ikon terang (juga saat edge-to-edge aktif).
const activities = [
  join(GEN, 'app/src/main/java/com/prixmastudio/medicalpro/MainActivity.kt'),
  join(APP, 'src/main/java/com/prixmastudio/medicalpro/MainActivity.kt'),
]
const ACTIVITY_MARK = '// MedicalPro: bar sistem gelap'
const ACTIVITY_BODY = `${ACTIVITY_MARK}
        // Bar status & navigasi gelap dengan ikon terang (edge-to-edge tetap aman).
        androidx.core.view.WindowCompat.setDecorFitsSystemWindows(window, true)
        val barColor = android.graphics.Color.parseColor("${BAR_COLOR}")
        @Suppress("DEPRECATION")
        window.statusBarColor = barColor
        @Suppress("DEPRECATION")
        window.navigationBarColor = barColor
        val bars = androidx.core.view.WindowInsetsControllerCompat(window, window.decorView)
        bars.isAppearanceLightStatusBars = false
        bars.isAppearanceLightNavigationBars = false
`
let activityPatched = false
for (const file of activities) {
  if (!existsSync(file)) continue
  const kt = readFileSync(file, 'utf8')
  if (kt.includes(ACTIVITY_MARK)) {
    activityPatched = true
    break
  }
  if (!kt.includes('override fun onCreate')) {
    // Belum punya onCreate: tambahkan sendiri setelah deklarasi kelas.
    const injected = kt.replace(
      /class MainActivity\s*:\s*TauriActivity\(\)\s*\{/,
      `class MainActivity : TauriActivity() {\n    override fun onCreate(savedInstanceState: android.os.Bundle?) {\n        super.onCreate(savedInstanceState)\n${ACTIVITY_BODY}    }\n`,
    )
    if (injected !== kt) {
      writeFileSync(file, injected)
      activityPatched = true
      break
    }
    continue
  }
  // Sisipkan di AKHIR onCreate (bukan setelah super.onCreate) supaya menang
  // atas `enableEdgeToEdge()` yang mungkin dipanggil template.
  const at = kt.indexOf('override fun onCreate')
  const open = kt.indexOf('{', at)
  let depth = 0
  let close = -1
  for (let i = open; i < kt.length; i++) {
    if (kt[i] === '{') depth++
    else if (kt[i] === '}') {
      depth--
      if (depth === 0) {
        close = i
        break
      }
    }
  }
  if (at >= 0 && open > 0 && close > 0) {
    const patched = `${kt.slice(0, close)}${ACTIVITY_BODY}    ${kt.slice(close)}`
    writeFileSync(file, patched)
    activityPatched = true
    break
  }
}

console.log(
  `[android] Bar sistem gelap: ${themed} berkas tema dipatch, MainActivity ${activityPatched ? 'dipatch' : 'TIDAK ditemukan (cek manual)'}.`,
)
