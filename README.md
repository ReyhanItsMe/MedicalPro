# MedicalPro

Aplikasi manajemen **Unit Kesehatan Sekolah (UKS)** mandiri lintas platform (**Windows**, **Linux**, dan **Android Universal APK**) berbasis **Tauri v2**, **React + TypeScript + Tailwind CSS**, dan **100% Local-First SQLite**.

## Dokumen Utama
- [`PRD.md`](PRD.md) — Spesifikasi fitur, alur bisnis, dan skema database.
- [`DESIGN.md`](DESIGN.md) — Sistem desain (tema terang + merah PMI `#C8102E`), Atomic Design, animasi, dan SFX sintetis Web Audio API.
- [`AGENTS.md`](AGENTS.md) — Aturan teknis dan kontrak kerja repositori.

## Pengembangan Lokal

```bash
npm install
npm run typecheck
npm run lint      # ESLint + scripts/check-rules.mjs
npm test
npm run build
```

### Pengujian Inti Rust (tanpa WebKit/GTK)

```bash
cd src-tauri
cargo test --no-default-features
```

### Preview di Browser dengan Devserver Rust

```bash
npm run build
cd src-tauri
cargo run --no-default-features --example devserver -- /tmp/medpro-dev 1430
```

Buka `http://127.0.0.1:1430` di browser.

## Build & Rilis (Fokus Android)

Pipeline utama ada di `.github/workflows/build.yml` dan hanya membangun **Android universal APK**.

| Pemicu | Yang terjadi |
| --- | --- |
| Push tag `v*.*.*` | Build APK + lampirkan ke GitHub Release (draft) |
| Manual `workflow_dispatch` (branch `main`) | Build APK, hasil hanya **artifact** (release tidak disentuh) |

- **Android**: **1 file `MedicalPro-universal.apk`** berisi `armeabi-v7a` (32-bit) + `arm64-v8a` (64-bit), `applicationId` **`com.prixmastudio.medicalpro`**.
- Build **Windows** (`.msi`/`.exe`) dan **Linux** (`.AppImage`/`.deb`) tidak dihapus — dipindah ke
  `.github/workflows/desktop-optional.yml` dan hanya berjalan bila dijalankan manual dari tab Actions.
  Konfigurasi `bundle` di `src-tauri/tauri.conf.json` tetap utuh, jadi `npm run tauri build` masih bisa
  dipakai lokal kapan saja.

### GitHub Secrets untuk Signing Android

Tambahkan secret berikut di repositori GitHub (jangan pernah commit `.jks`/`.keystore` atau password ke repo):

| Secret | Isi |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Hasil `base64 -w0 medicalpro-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Password keystore (store & key password sama) |
| `ANDROID_KEY_ALIAS` | Alias kunci (mis. `medicalpro`) |
| `ANDROID_KEY_PASSWORD` | Password kunci |

Alur signing di CI:
1. `tauri android init` menyiapkan proyek Gradle.
2. `node scripts/patch-android-signing.mjs` menyuntikkan blok `signingConfigs` + `signingConfig`
   ke `app/build.gradle.kts` (template Tauri v2 tidak memuatnya — tanpa ini APK keluar **unsigned**
   dan Android menolak dengan *"Paket tampaknya tidak valid"*).
3. CI menulis `keystore.properties` (dengan `storeFile` absolut) dari secret.
4. Bila Gradle tetap menghasilkan `*-unsigned.apk`, CI menandatangani manual dengan
   `zipalign` + `apksigner`.
5. `apksigner verify --print-certs` menjadi **gate wajib**, lalu kedua ABI diverifikasi ada di dalam APK.

### Aturan agar APK bisa langsung di-update (tanpa uninstall)

1. **Keystore rilis permanen** — jangan pernah membuat ulang/mengganti keystore setelah rilis pertama.
   Signature berbeda membuat Android menolak instalasi dengan `INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
2. **Naikkan versi setiap rilis** — ubah `version` di `src-tauri/tauri.conf.json` dan `package.json`
   (mis. `1.0.0` → `1.1.0`). `versionCode` Android diturunkan dari nilai ini, sehingga versi yang sama
   tidak bisa menimpa APK terpasang.
3. **Jangan ubah `identifier`** (`com.prixmastudio.medicalpro`) setelah rilis pertama.
4. Simpan salinan aman `medicalpro-release.jks` + password-nya di tempat rahasia (password manager/arsip
   terenkripsi). Jika keystore hilang, rilis berikutnya tidak bisa menjadi update bagi pengguna lama.

### Alur rilis yang disarankan

```bash
# 1. verifikasi lokal
npm run typecheck && npm run lint && npm test && npm run build

# 2. naikkan versi di src-tauri/tauri.conf.json + package.json, commit
git tag v1.1.0 && git push origin main --tags   # -> build + draft release

# 3. buka GitHub > Releases, periksa artefak, lalu Publish release (draft -> published)
```

Pemicu manual tanpa tag: tab **Actions** → **Build MedicalPro (Android Universal APK)** → **Run workflow**.

### Aset ikon

- `src-tauri/icons/source.png` — logo aplikasi (dengan latar merah PMI) sebagai sumber semua ukuran ikon.
- `public/logo.png` — logo transparan (tanpa background) untuk favicon/branding.

Regenerasi seluruh ukuran ikon (Windows `.ico`, macOS `.icns`, Linux PNG, Android mipmap adaptif):

```bash
npx tauri icon src-tauri/icons/source.png -o src-tauri/icons
rm -rf src-tauri/icons/ios   # iOS tidak dipakai
```
