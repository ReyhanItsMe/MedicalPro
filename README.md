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

## Build Rilis & Android Universal APK (GitHub Actions)

Workflow `.github/workflows/build.yml` berisi 3 job: `verify` → `desktop` (Windows & Linux) → `android-universal`.

| Pemicu | Yang terjadi |
| --- | --- |
| Push tag `v*.*.*` | Build semua platform **+ lampirkan artefak ke GitHub Release (draft)** |
| Manual `workflow_dispatch` (branch `main`) | Build semua platform, hasil hanya berupa **artifact** (release tidak disentuh) |

Artefak yang dihasilkan:
- **Windows**: `.msi` dan `.exe` (NSIS)
- **Linux**: `.AppImage` dan `.deb`
- **Android**: **1 file `MedicalPro-universal.apk`** berisi `armeabi-v7a` (32-bit) + `arm64-v8a` (64-bit)

### GitHub Secrets untuk Signing Android

Tambahkan secret berikut di repositori GitHub (jangan pernah commit `.jks`/`.keystore` atau password ke repo):

| Secret | Isi |
| --- | --- |
| `ANDROID_KEYSTORE_BASE64` | Hasil `base64 -w0 medicalpro-release.jks` |
| `ANDROID_KEYSTORE_PASSWORD` | Password keystore (store & key password sama) |
| `ANDROID_KEY_ALIAS` | Alias kunci (mis. `medicalpro`) |
| `ANDROID_KEY_PASSWORD` | Password kunci |

CI akan men-decode keystore ke `src-tauri/gen/android/release.keystore` dan membuat `keystore.properties`
dengan `storeFile` absolut, lalu memverifikasi APK hasil build memuat kedua ABI dan (bila `apksigner`
tersedia) menampilkan sertifikat penandatangannya.

### Aturan agar APK bisa langsung di-update (tanpa uninstall)

1. **Keystore rilis permanen** — jangan pernah membuat ulang/mengganti keystore setelah rilis pertama.
   Signature berbeda membuat Android menolak instalasi dengan `INSTALL_FAILED_UPDATE_INCOMPATIBLE`.
2. **Naikkan versi setiap rilis** — ubah `version` di `src-tauri/tauri.conf.json` dan `package.json`
   (mis. `1.0.0` → `1.1.0`). `versionCode` Android diturunkan dari nilai ini, sehingga versi yang sama
   tidak bisa menimpa APK terpasang.
3. **Jangan ubah `identifier`** (`id.medicalpro.uks`) setelah rilis pertama.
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

Pemicu manual tanpa tag (hanya artifact): tab **Actions** → **Build & Release MedicalPro** → **Run workflow**.
