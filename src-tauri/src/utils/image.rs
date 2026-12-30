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

/// Men-decode gambar lalu menerapkan orientasi EXIF-nya.
///
/// Kamera HP menyimpan foto miring di dalam piksel dan menandai putarannya di
/// EXIF; tanpa diterapkan, foto potret tampil miring. Sejak `image` 0.25 orientasi
/// tersedia bawaan (`ImageDecoder::orientation` + `DynamicImage::apply_orientation`)
/// — parser JPEG APP1/TIFF buatan tangan dihapus karena format yang terlewat
/// (WebP/TIFF) kini ikut benar. Tanpa EXIF, gambar dikembalikan apa adanya.
fn decode_with_orientation(bytes: &[u8]) -> AppResult<DynamicImage> {
    // `orientation()` adalah metode trait `ImageDecoder` — trait harus dalam
    // scope (diimpor anonim `as _` agar tidak menambah nama ke modul ini).
    use image::ImageDecoder as _;
    let mut decoder = image::ImageReader::new(std::io::Cursor::new(bytes))
        .with_guessed_format()
        .map_err(|e| AppError::Internal(e.to_string()))?
        .into_decoder()
        .map_err(|_| AppError::Business("Format foto tidak didukung (gunakan JPG, PNG, atau WebP)".into()))?;
    // Baca orientasi SEBELUM decoder dipindahkan ke `from_decoder`.
    let orientation = decoder.orientation().ok();
    let mut img = DynamicImage::from_decoder(decoder)
        .map_err(|_| AppError::Business("Format foto tidak didukung (gunakan JPG, PNG, atau WebP)".into()))?;
    if let Some(o) = orientation {
        img.apply_orientation(o);
    }
    Ok(img)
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
    // Orientasi kamera diterapkan di sini, sebelum pengecilan ukuran.
    let img = decode_with_orientation(&bytes)?;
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
    fn nama_foto_aman() {
        assert!(is_safe_name("abc123.jpg"));
        assert!(!is_safe_name("../etc/passwd"));
        assert!(!is_safe_name(".hidden"));
        assert!(!is_safe_name(""));
    }
}
