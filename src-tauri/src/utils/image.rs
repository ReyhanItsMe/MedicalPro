use std::path::Path;

use base64::{engine::general_purpose::STANDARD as B64, Engine};
use image::{codecs::jpeg::JpegEncoder, DynamicImage, GenericImageView};

use crate::error::{biz, AppError, AppResult};

/// Batas sisi foto: lebar **dan** tinggi maksimal 1024 px. Foto potret dari HP
/// (mis. 1080 × 4000) dulu hanya dikecilkan lebarnya sehingga tetap tinggi.
pub const MAX_WIDTH: u32 = 1024;
pub const MAX_HEIGHT: u32 = 1024;
/// Batas keras satu foto: 1 MB, sama dengan aturan bucket Supabase Storage.
pub const MAX_BYTES: usize = 1_000_000;
/// Panjang teks base64 maksimal sebelum di-decode (± 15 MB data biner). Men-decode
/// teks raksasa lebih dulu bisa menghabiskan RAM perangkat kelas bawah.
const MAX_B64_LEN: usize = 21_000_000;

/// Ukuran akhir setelah dibatasi lebar & tinggi, rasio tetap.
fn fit(w: u32, h: u32) -> (u32, u32) {
    if w == 0 || h == 0 {
        return (1, 1);
    }
    let scale = (f64::from(MAX_WIDTH) / f64::from(w))
        .min(f64::from(MAX_HEIGHT) / f64::from(h))
        .min(1.0);
    if scale >= 1.0 {
        return (w, h);
    }
    let nw = (f64::from(w) * scale).round().max(1.0) as u32;
    let nh = (f64::from(h) * scale).round().max(1.0) as u32;
    (nw, nh)
}

/// Nilai **Orientation** EXIF (1–8). Kamera HP menyimpan foto miring di dalam
/// piksel dan menandai putarannya di EXIF; tanpa dibaca, foto potret tampil miring.
fn orientation_of(bytes: &[u8]) -> u16 {
    // JPEG wajib diawali SOI `FF D8`.
    if bytes.len() < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8 {
        return 1;
    }
    let mut i = 2usize;
    while i + 4 <= bytes.len() {
        if bytes[i] != 0xFF {
            return 1;
        }
        let marker = bytes[i + 1];
        // Penanda tanpa panjang.
        if marker == 0xD8 || marker == 0x01 || (0xD0..=0xD7).contains(&marker) {
            i += 2;
            continue;
        }
        // Awal data gambar / akhir berkas: EXIF sudah terlewat.
        if marker == 0xDA || marker == 0xD9 {
            return 1;
        }
        let len = usize::from(u16::from_be_bytes([bytes[i + 2], bytes[i + 3]]));
        if len < 2 || i + 2 + len > bytes.len() {
            return 1;
        }
        let seg = &bytes[i + 4..i + 2 + len];
        if marker == 0xE1 && seg.len() > 14 && &seg[..6] == b"Exif\0\0" {
            return orientation_from_tiff(&seg[6..]);
        }
        i += 2 + len;
    }
    1
}

/// Membaca tag `Orientation` (0x0112) dari blok TIFF di dalam segmen APP1.
fn orientation_from_tiff(t: &[u8]) -> u16 {
    if t.len() < 8 {
        return 1;
    }
    let little = match &t[..2] {
        b"II" => true,
        b"MM" => false,
        _ => return 1,
    };
    let rd16 = |o: usize| -> Option<u16> {
        let b = [*t.get(o)?, *t.get(o + 1)?];
        Some(if little {
            u16::from_le_bytes(b)
        } else {
            u16::from_be_bytes(b)
        })
    };
    let rd32 = |o: usize| -> Option<u32> {
        let b = [*t.get(o)?, *t.get(o + 1)?, *t.get(o + 2)?, *t.get(o + 3)?];
        Some(if little {
            u32::from_le_bytes(b)
        } else {
            u32::from_be_bytes(b)
        })
    };
    if rd16(2) != Some(42) {
        return 1;
    }
    let Some(ifd) = rd32(4) else { return 1 };
    let ifd = ifd as usize;
    let Some(count) = rd16(ifd) else { return 1 };
    for k in 0..usize::from(count) {
        let e = ifd + 2 + k * 12;
        if rd16(e) == Some(0x0112) {
            // Nilai SHORT disimpan pada 2 byte pertama field nilai.
            return rd16(e + 8).unwrap_or(1);
        }
    }
    1
}

/// Menerapkan orientasi EXIF ke gambar.
fn apply_orientation(img: DynamicImage, orientation: u16) -> DynamicImage {
    use image::imageops;
    let out = match orientation {
        2 => imageops::flip_horizontal(&img),
        3 => imageops::rotate180(&img),
        4 => imageops::flip_vertical(&img),
        5 => imageops::flip_horizontal(&imageops::rotate90(&img)),
        6 => imageops::rotate90(&img),
        7 => imageops::flip_horizontal(&imageops::rotate270(&img)),
        8 => imageops::rotate270(&img),
        _ => return img,
    };
    DynamicImage::ImageRgba8(out)
}

/// Menyimpan foto (data URL/base64) sebagai JPEG maksimal 1024 × 1024. Mengembalikan nama file.
pub fn save_photo(dir: &Path, data: &str) -> AppResult<String> {
    let raw = data.rsplit("base64,").next().unwrap_or(data);
    // Periksa panjang teks lebih dulu, baru decode.
    if raw.len() > MAX_B64_LEN {
        return biz("Ukuran foto terlalu besar. Perkecil dulu sebelum menyimpan.");
    }
    let bytes = B64
        .decode(raw)
        .map_err(|_| AppError::Business("Data foto rusak".into()))?;
    if bytes.len() > 15_000_000 {
        return biz("Ukuran foto terlalu besar. Perkecil dulu sebelum menyimpan.");
    }
    let img = image::load_from_memory(&bytes).map_err(|_| {
        AppError::Business("Format foto tidak didukung (gunakan JPG, PNG, atau WebP)".into())
    })?;
    // Orientasi kamera diterapkan sebelum pengecilan ukuran.
    let img = apply_orientation(img, orientation_of(&bytes));
    let (w0, h0) = img.dimensions();
    let (mut w, mut h) = fit(w0, h0);
    // Kompres bertahap sampai di bawah 1 MB: turunkan kualitas lebih dulu, lalu ukuran.
    let mut current = img;
    let mut cur = (w0, h0);
    let mut quality: u8 = 80;
    let out = loop {
        // `resize_exact` hanya dipanggil ketika ukuran memang berubah, sehingga
        // penurunan kualitas tidak mengulang penskalaan gambar yang sama.
        if cur != (w, h) {
            current = current.resize_exact(w, h, image::imageops::FilterType::Triangle);
            cur = (w, h);
        }
        let mut buf = Vec::new();
        JpegEncoder::new_with_quality(&mut buf, quality).encode_image(&current.to_rgb8())?;
        if buf.len() <= MAX_BYTES {
            break buf;
        }
        if quality > 50 {
            quality -= 10;
            continue;
        }
        if w > 480 {
            w = (w * 3 / 4).max(320);
            h = (h * 3 / 4).max(1);
            quality = 70;
            continue;
        }
        return biz("Foto tidak dapat dikompres di bawah 1 MB. Pilih gambar lain atau perkecil dahulu.");
    };
    std::fs::create_dir_all(dir)?;
    let name = format!("{}.jpg", &super::random_token()[..24]);
    std::fs::write(dir.join(&name), out)?;
    Ok(name)
}

/// Nama foto selalu buatan kita sendiri; tolak apa pun yang menyerupai path.
pub fn is_safe_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
}

pub fn read_photo(dir: &Path, name: &str) -> AppResult<String> {
    if !is_safe_name(name) {
        return biz("Nama foto tidak valid");
    }
    let bytes = std::fs::read(dir.join(name)).map_err(|_| AppError::Business("Foto tidak ditemukan".into()))?;
    Ok(format!("data:image/jpeg;base64,{}", B64.encode(bytes)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ukuran_dibatasi_lebar_dan_tinggi() {
        assert_eq!(fit(3000, 2000), (1024, 683));
        // Foto potret tinggi juga harus dikecilkan.
        assert_eq!(fit(1080, 4000), (276, 1024));
        // Gambar kecil tidak dibesarkan.
        assert_eq!(fit(320, 240), (320, 240));
        assert_eq!(fit(0, 0), (1, 1));
    }

    #[test]
    fn bukan_jpeg_berarti_tanpa_orientasi() {
        assert_eq!(orientation_of(b"bukan gambar"), 1);
        assert_eq!(orientation_of(&[0xFF, 0xD8, 0xFF, 0xD9]), 1);
    }

    #[test]
    fn nama_foto_aman() {
        assert!(is_safe_name("abc123.jpg"));
        assert!(!is_safe_name("../etc/passwd"));
        assert!(!is_safe_name(".hidden"));
        assert!(!is_safe_name(""));
    }
}
