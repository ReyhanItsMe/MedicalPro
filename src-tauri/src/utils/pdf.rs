//! Generator PDF minimal tanpa dependensi eksternal.
//!
//! Cukup untuk surat & laporan MedicalPro: halaman A4, font Helvetica
//! (base-14 PDF — tanpa berkas font), teks, garis, dan kotak. Halaman baru
//! ditambahkan lewat [`Pdf::new_page`]; hasil akhir [`Pdf::finish`] adalah
//! bytes PDF 1.4 siap simpan.
//!
//! Teks di-encode Latin-1 (WinAnsi); karakter di luar itu diganti `?` agar
//! struktur PDF tetap sah. Semua posisi dalam **titik (pt)** dari pojok kiri
//! atas — mudah ditata seperti layout umum.

pub const A4_W: f64 = 595.28;
pub const A4_H: f64 = 841.89;

/// Font teks: biasa atau tebal (keduanya font bawaan PDF).
#[derive(Clone, Copy)]
pub enum Font {
    Normal,
    Bold,
}

impl Font {
    fn code(self) -> &'static str {
        match self {
            Font::Normal => "F1",
            Font::Bold => "F2",
        }
    }
}

fn escape(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for c in s.chars() {
        match c {
            '\\' => out.push_str("\\\\"),
            '(' => out.push_str("\\("),
            ')' => out.push_str("\\)"),
            c if (c as u32) <= 255 => out.push(c),
            // Karakter non-Latin-1 (mis. emoji) tidak bisa dirender font bawaan.
            _ => out.push('?'),
        }
    }
    out
}

fn n(v: f64) -> String {
    // Dua desimal cukup untuk pt; hilangkan trailing nol.
    let s = format!("{v:.2}");
    s.trim_end_matches('0').trim_end_matches('.').to_string()
}

/// PDF yang sedang dibangun. Halaman pertama sudah tersedia.
pub struct Pdf {
    pages: Vec<String>,
    current: String,
}

impl Default for Pdf {
    fn default() -> Self {
        Self::new()
    }
}

impl Pdf {
    pub fn new() -> Self {
        Self { pages: Vec::new(), current: String::new() }
    }

    /// Mulai halaman baru (halaman sebelumnya dikunci).
    pub fn new_page(&mut self) {
        self.pages.push(std::mem::take(&mut self.current));
    }

    /// Tulis satu baris teks pada posisi (x, y) dari atas halaman.
    pub fn text(&mut self, x: f64, y: f64, size: f64, font: Font, s: &str) {
        self.current.push_str(&format!(
            "BT /{} {} Tf 1 0 0 1 {} {} Tm ({}) Tj ET\n",
            font.code(),
            n(size),
            n(x),
            n(A4_H - y),
            escape(s)
        ));
    }

    /// Teks rata tengah pada lebar `center_x` (posisi horizontal tengah).
    pub fn text_center(&mut self, center_x: f64, y: f64, size: f64, font: Font, s: &str) {
        let w = width(size, font, s);
        self.text(center_x - w / 2.0, y, size, font, s);
    }

    /// Teks rata kanan pada batas kanan `right_x`.
    pub fn text_right(&mut self, right_x: f64, y: f64, size: f64, font: Font, s: &str) {
        let w = width(size, font, s);
        self.text(right_x - w, y, size, font, s);
    }

    pub fn line(&mut self, x1: f64, y1: f64, x2: f64, y2: f64) {
        self.current.push_str(&format!(
            "{} {} m {} {} l S\n",
            n(x1),
            n(A4_H - y1),
            n(x2),
            n(A4_H - y2)
        ));
    }

    /// Kotak garis (outline).
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64) {
        self.current
            .push_str(&format!("{} {} {} {} re S\n", n(x), n(A4_H - y - h), n(w), n(h)));
    }

    /// Gabungkan semua halaman menjadi bytes PDF.
    pub fn finish(mut self) -> Vec<u8> {
        // Halaman yang sedang dibuka (belum new_page) tetap ikut tercetak.
        self.pages.push(std::mem::take(&mut self.current));
        let mut pages = self.pages;
        pages.retain(|p| !p.trim().is_empty());
        if pages.is_empty() {
            pages = vec![String::new()];
        }
        let count = pages.len();
        let mut objs: Vec<String> = Vec::new();
        // 1: catalog, 2: pages, 3: font normal, 4: font bold,
        // lalu per halaman: (page obj, content stream obj).
        let page_ids: Vec<usize> = (0..count).map(|i| 5 + i * 2).collect();
        let kids: Vec<String> = page_ids.iter().map(|id| format!("{id} 0 R")).collect();
        objs.push(format!(
            "<< /Type /Catalog /Pages 2 0 R >>\n"
        ));
        objs.push(format!(
            "<< /Type /Pages /Kids [{}] /Count {} >>\n",
            kids.join(" "),
            count
        ));
        objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\n".into());
        objs.push("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\n".into());
        for (i, content) in pages.iter().enumerate() {
            let stream_id = page_ids[i] + 1;
            objs.push(format!(
                "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 {A4_W} {A4_H}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents {stream_id} 0 R >>\n"
            ));
            objs.push(format!(
                "<< /Length {} >>\nstream\n{}\nendstream",
                content.len(),
                content
            ));
        }
        let mut out = String::from("%PDF-1.4\n");
        let mut offsets: Vec<usize> = Vec::with_capacity(objs.len() + 1);
        for (i, o) in objs.iter().enumerate() {
            offsets.push(out.len());
            out.push_str(&format!("{} 0 obj\n{}endobj\n", i + 1, o));
        }
        let xref_pos = out.len();
        out.push_str(&format!("xref\n0 {}\n", objs.len() + 1));
        out.push_str("0000000000 65535 f \n");
        for off in &offsets {
            out.push_str(&format!("{off:010} 00000 n \n"));
        }
        out.push_str(&format!(
            "trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n",
            objs.len() + 1
        ));
        out.into_bytes()
    }
}

/// Perkiraan lebar teks Helvetica dalam pt (tabel lebar rata-rata glyph).
/// Tidak persis sama dengan metrik asli PDF, tapi cukup untuk rata tengah/kanan.
pub fn width(size: f64, font: Font, s: &str) -> f64 {
    let mut w = 0.0;
    for c in s.chars() {
        let cw = match c {
            ' ' | 'i' | 'j' | 'l' | '!' | '\'' | '.' | ',' | ':' | ';' | '|' => 0.30,
            'f' | 't' | 'r' | '(' | ')' | '[' | ']' | '-' | '/' => 0.36,
            'm' | 'M' | 'W' => 0.85,
            'A'..='Z' | 'a'..='z' | '0'..='9' | '%' => 0.58,
            _ => 0.55,
        };
        w += cw;
    }
    let bold = match font {
        Font::Bold => 1.06,
        Font::Normal => 1.0,
    };
    w * size * bold
}

#[cfg(test)]
mod uji {
    use super::*;

    #[test]
    fn pdf_sah_dan_berisi_halaman_teks() {
        let mut p = Pdf::new();
        p.text(50.0, 60.0, 12.0, Font::Normal, "Surat Izin (tanda kurung) & angka 123");
        p.text_center(A4_W / 2.0, 40.0, 14.0, Font::Bold, "KOP SEKOLAH");
        p.line(40.0, 80.0, 300.0, 80.0);
        p.rect(40.0, 700.0, 200.0, 60.0);
        p.new_page();
        p.text(50.0, 50.0, 10.0, Font::Normal, "halaman 2 — karakter ™ diganti ?");
        let b = p.finish();
        assert!(b.starts_with(b"%PDF-1.4"));
        assert!(b.ends_with(b"%%EOF\n"));
        let s = String::from_utf8_lossy(&b);
        assert!(s.contains("/Count 2"));
        assert!(s.contains("KOP SEKOLAH"));
        assert!(s.contains("halaman 2"));
        assert!(!s.contains('™'));
        // startxref menunjuk tabel xref; offset objek 1 menunjuk "1 0 obj".
        let pos = s.find("startxref").unwrap();
        let xref: usize = s[pos..].split_whitespace().nth(1).unwrap().parse().unwrap();
        assert!(s[xref..].starts_with("xref"));
        assert!(s[9..].starts_with("1 0 obj"), "objek pertama di offset yang benar");
    }
}
