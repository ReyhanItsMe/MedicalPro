#!/usr/bin/env python3
"""Membuat set ikon Android (legacy + adaptive) dari dua aset logo MedicalPro.

Sumber:
  - src-tauri/icons/source.png  -> logo aplikasi (latar merah PMI) untuk ikon legacy
  - public/logo.png             -> logo transparan untuk layer foreground adaptive

Hasil ditulis ke src-tauri/icons/android/{mipmap-*}/, lalu disalin ke proyek Gradle
oleh `node scripts/prepare-android-assets.mjs`.

Jalankan ulang bila logo berubah:  python3 scripts/android-adaptive-icons.py
Butuh Pillow:  pip install pillow
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parent.parent
ICONS = ROOT / 'src-tauri' / 'icons' / 'android'
SOURCE = ROOT / 'src-tauri' / 'icons' / 'source.png'
TRANSPARENT_LOGO = ROOT / 'public' / 'logo.png'

# Rasio aman ikon adaptif: konten di dalam 66/108 dp tidak pernah terpotong mask apa pun.
SAFE_RATIO = 0.62

# Densitas -> (ukuran ikon legacy, ukuran kanvas layer adaptive 108dp)
DENSITIES = {
    'mdpi': (48, 108),
    'hdpi': (72, 162),
    'xhdpi': (96, 216),
    'xxhdpi': (144, 324),
    'xxxhdpi': (192, 432),
}

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
  <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
  <background android:drawable="@color/ic_launcher_background"/>
</adaptive-icon>
"""

BACKGROUND_XML = """<?xml version="1.0" encoding="utf-8"?>
<resources>
  <!-- Merah utama PMI, sesuai token pmi-600 di DESIGN.md bagian 2.1 -->
  <color name="ic_launcher_background">#C8102E</color>
</resources>
"""


def circle_mask(size: int) -> Image.Image:
    mask = Image.new('L', (size, size), 0)
    ImageDraw.Draw(mask).ellipse((0, 0, size - 1, size - 1), fill=255)
    return mask


def main() -> None:
    red = Image.open(SOURCE).convert('RGBA')
    logo = Image.open(TRANSPARENT_LOGO).convert('RGBA')

    for density, (legacy, canvas) in DENSITIES.items():
        folder = ICONS / f'mipmap-{density}'
        folder.mkdir(parents=True, exist_ok=True)

        # Ikon legacy: logo penuh (latar merah) dipakai apa adanya.
        square = red.resize((legacy, legacy), Image.LANCZOS)
        square.save(folder / 'ic_launcher.png', optimize=True)

        # Varian bulat untuk launcher lama yang meminta ikon bulat.
        rounded = square.copy()
        rounded.putalpha(circle_mask(legacy))
        rounded.save(folder / 'ic_launcher_round.png', optimize=True)

        # Layer foreground adaptive: logo transparan di kanvas 108dp (safe zone).
        layer = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
        inner = max(1, round(canvas * SAFE_RATIO))
        scaled = logo.resize((inner, inner), Image.LANCZOS)
        layer.paste(scaled, ((canvas - inner) // 2, (canvas - inner) // 2), scaled)
        layer.save(folder / 'ic_launcher_foreground.png', optimize=True)

        print(f'mipmap-{density}: legacy {legacy}px, foreground {canvas}px')

    anydpi = ICONS / 'mipmap-anydpi-v26'
    anydpi.mkdir(parents=True, exist_ok=True)
    (anydpi / 'ic_launcher.xml').write_text(ADAPTIVE_XML)
    (anydpi / 'ic_launcher_round.xml').write_text(ADAPTIVE_XML)

    values = ICONS / 'values'
    values.mkdir(parents=True, exist_ok=True)
    (values / 'ic_launcher_background.xml').write_text(BACKGROUND_XML)

    print('Ikon Android adaptif selesai dibuat.')


if __name__ == '__main__':
    main()
