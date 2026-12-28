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

Workflow `.github/workflows/build.yml` berjalan otomatis pada tag `v*.*.*` atau pemicu manual (`workflow_dispatch`):
- **Windows**: `.msi` dan `.exe` (NSIS)
- **Linux**: `.AppImage` dan `.deb`
- **Android**: **1 file `MedicalPro-universal.apk`** berisi `armeabi-v7a` (32-bit) + `arm64-v8a` (64-bit)

### GitHub Secrets untuk Signing Android
Tambahkan secret berikut di repositori GitHub (jangan pernah commit `.jks`/`.keystore`):
- `ANDROID_KEYSTORE_BASE64`
- `ANDROID_KEYSTORE_PASSWORD`
- `ANDROID_KEY_ALIAS`
- `ANDROID_KEY_PASSWORD`
