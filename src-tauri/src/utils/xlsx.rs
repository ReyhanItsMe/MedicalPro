//! Generator XLSX minimal (Excel) tanpa dependensi baru — pakai crate `zip`
//! yang sudah ada untuk backup. Cukup teks + angka (inline string, tanpa
//! sharedStrings/styles supaya sederhana dan sah menurut Excel & LibreOffice).

use std::io::{Cursor, Write};

use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};

/// Sel di lembar kerja: teks atau angka.
pub enum Cell {
    S(String),
    N(f64),
}

impl Cell {
    pub fn s(v: impl Into<String>) -> Self {
        Cell::S(v.into())
    }
    pub fn n(v: impl Into<f64>) -> Self {
        Cell::N(v.into())
    }
}

pub struct Sheet {
    pub name: String,
    pub rows: Vec<Vec<Cell>>,
}

impl Sheet {
    pub fn new(name: impl Into<String>) -> Self {
        Self { name: name.into(), rows: Vec::new() }
    }

    pub fn row(&mut self, cells: Vec<Cell>) {
        self.rows.push(cells);
    }
}

fn xml_escape(s: &str) -> String {
    s.replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
}

/// Nama lembar Excel: maks 31 karakter & tanpa karakter terlarang.
fn sheet_name(name: &str) -> String {
    let bersih: String = name
        .chars()
        .filter(|c| !matches!(c, ':' | '\\' | '/' | '?' | '*' | '[' | ']'))
        .take(31)
        .collect();
    if bersih.is_empty() {
        "Sheet".into()
    } else {
        bersih
    }
}

fn sheet_xml(rows: &[Vec<Cell>]) -> String {
    let mut b = String::from(
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>"#,
    );
    for (i, cells) in rows.iter().enumerate() {
        let r = i + 1;
        b.push_str(&format!(r#"<row r="{r}">"#));
        for (j, c) in cells.iter().enumerate() {
            let col = kolom(j);
            match c {
                Cell::S(s) => b.push_str(&format!(
                    r#"<c r="{col}{r}" t="inlineStr"><is><t xml:space="preserve">{}</t></is></c>"#,
                    xml_escape(s)
                )),
                Cell::N(v) => b.push_str(&format!(r#"<c r="{col}{r}"><v>{v}</v></c>"#)),
            }
        }
        b.push_str("</row>");
    }
    b.push_str("</sheetData></worksheet>");
    b
}

/// Nomor kolom Excel: 0→A, 25→Z, 26→AA.
fn kolom(mut i: usize) -> String {
    let mut out = String::new();
    loop {
        out.insert(0, (b'A' + (i % 26) as u8) as char);
        if i < 26 {
            break;
        }
        i = i / 26 - 1;
    }
    out
}

/// Bangun berkas .xlsx berisi semua lembar.
pub fn build(sheets: &[Sheet]) -> Vec<u8> {
    let mut z = ZipWriter::new(Cursor::new(Vec::new()));
    let opts = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut w = |name: &str, body: &str| {
        z.start_file(name, opts).unwrap();
        z.write_all(body.as_bytes()).unwrap();
    };
    // Override content-type & relasi per lembar — semua lembar harus terdaftar
    // agar workbook valid, bukan hanya lembar pertama.
    let mut overrides = String::new();
    let mut rels = String::new();
    for i in 0..sheets.len().max(1) {
        overrides.push_str(&format!(
            r#"<Override PartName="/xl/worksheets/sheet{}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>"#,
            i + 1
        ));
        rels.push_str(&format!(
            r#"<Relationship Id="rId{}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet{}.xml"/>"#,
            i + 1,
            i + 1
        ));
    }
    w(
        "[Content_Types].xml",
        &format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>{overrides}</Types>"#
        ),
    );
    w(
        "_rels/.rels",
        r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>"#,
    );
    let mut sheets_xml = String::new();
    for (i, s) in sheets.iter().enumerate() {
        sheets_xml.push_str(&format!(
            r#"<sheet name="{}" sheetId="{}" r:id="rId{}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"/>"#,
            xml_escape(&sheet_name(&s.name)),
            i + 1,
            i + 1
        ));
    }
    w(
        "xl/workbook.xml",
        &format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheets>{sheets_xml}</sheets></workbook>"#
        ),
    );
    w(
        "xl/_rels/workbook.xml.rels",
        &format!(
            r#"<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">{rels}</Relationships>"#
        ),
    );
    for (i, s) in sheets.iter().enumerate() {
        w(&format!("xl/worksheets/sheet{}.xml", i + 1), &sheet_xml(&s.rows));
    }
    z.finish().unwrap().into_inner()
}

#[cfg(test)]
mod uji {
    use super::*;

    #[test]
    fn xlsx_sah_zip_dan_mengandung_sheet() {
        let mut s1 = Sheet::new("LPJ UKS Semester Ganjil 2026/2027:an*");
        s1.row(vec![Cell::s("Bagian"), Cell::s("Nilai")]);
        s1.row(vec![Cell::s("Kunjungan"), Cell::n(123)]);
        let b = build(&[s1]);
        assert!(b.starts_with(b"PK"), "harus zip");
        let mut ar = zip::ZipArchive::new(Cursor::new(b)).unwrap();
        let mut baca = |nama: &str| -> String {
            use std::io::Read;
            let mut buf = Vec::new();
            ar.by_name(nama).unwrap().read_to_end(&mut buf).unwrap();
            String::from_utf8_lossy(&buf).into_owned()
        };
        let isi = baca("xl/workbook.xml");
        assert!(isi.contains("LPJ UKS Semester Ganjil 2026an"));
        assert!(isi.contains("sheetId=\"1\""));
        let sheet = baca("xl/worksheets/sheet1.xml");
        assert!(sheet.contains("Kunjungan"));
        assert!(sheet.contains("<v>123</v>"));
    }

    #[test]
    fn kolom_excel_benar() {
        assert_eq!(kolom(0), "A");
        assert_eq!(kolom(25), "Z");
        assert_eq!(kolom(26), "AA");
    }
}
