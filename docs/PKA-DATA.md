# Template Perjanjian Kerja Sama Pengolahan Data (PKA) — DRAF

> ⚠️ Draf antara **Prixma Studio** (Pemroses/Operator) dan **Sekolah**
> (Pengendali Data Pribadi) untuk penggunaan MedicalPro. Tinjau ahli hukum sebelum
> dipakai komersial. Satu PKA ditandatangani per sekolah (dapat digabung ke
> perjanjian lisensi).

## Pasal 1 — Objek

Prixma Studio menyediakan perangkat lunak MedicalPro (mode Lokal/LAN/Cloud), server
pusat, dan dukungan teknis untuk pengelolaan administrasi UKS sekolah.

## Pasal 2 — Peran & ruang lingkup

1. **Sekolah adalah Pengendali Data Pribadi** atas seluruh data murid, relawan,
   dan kegiatan UKS yang dimasukkan ke aplikasi.
2. **Prixma Studio adalah Pemroses** yang hanya memproses data atas instruksi
   sekolah, sebatas penyediaan & pemeliharaan layanan (termasuk pengiriman data ke
   Cloud bila fitur diaktifkan sekolah).

## Pasal 3 — Sifat data

Data mencakup data pribadi umum (nama, kelas, kontak) dan **data spesifik**: data
kesehatan & data anak (catatan kunjungan UKS, tanda vital, alergi, tindakan).
Kedua jenis ini diperlakukan dengan perlindungan tertinggi dalam perjanjian ini.

## Pasal 4 — Kewajiban Prixma Studio (Pemroses)

1. Memproses hanya sesuai instruksi sekolah dan perjanjian ini.
2. Menjaga kerahasiaan; personel yang mengakses terikat kewajiban kerahasiaan.
3. Menerapkan ukuran keamanan yang terdokumentasi (`docs/KEAMANAN.md`), termasuk
   isolasi antar sekolah (RLS, teruji), enkripsi transport, kontrol akses
   server-side, dan pencabutan akses perangkat.
4. **Memberitahukan sekolah selambat-lambatnya 3×24 jam** sejak mengetahui insiden
   kegagalan pelindungan data (`docs/PROSEDUR-INSIDEN.md`).
5. Tidak mempergunakan data untuk iklan/profilisasi komersial; **tidak menjual data**.
6. Membantu sekolah menjawab permintaan subjek data (akses/perbaikan/penghapusan)
   maksimal 3 hari kerja setelah permintaan dari sekolah.
7. Menghapus atau mengembalikan data replika Cloud di akhir layanan, sesuai pilihan
   sekolah, kecuali kewajiban hukum menyimpan.

## Pasal 5 — Kewajiban Sekolah (Pengendali)

1. Memperoleh **persetujuan orang tua/wali** untuk pemrosesan data murid
   (`docs/PERSETUJUAN-ORTU.md`) dan menyimpan buktinya.
2. Mengelola akses petugas UKS/relawan (pencabutan akses perangkat yang keluar).
3. Menyimpan kode lisensi & kredensial Akun Pusat dengan aman.
4. Menjadi penjawab pertama permintaan subjek data dari orang tua/wali.

## Pasal 6 — Sub-pemroses

Pemroses yang digunakan saat perjanjian ini dibuat: Supabase (database/auth/cloud
storage) dan GitHub (pendistribusian aplikasi). Penambahan sub-pemroses yang
menyentuh data murid akan diinformasikan dan disepakati sekolah.

## Pasal 7 — Audit & inspeksi

Sekolah dapat meminta: bukti uji RLS terkini, ringkasan log akses administratif,
dan salinan `docs/KEAMANAN.md` versi terbaru, maksimal 1× per tahun atau setelah
insiden.

## Pasal 8 — Akhir perjanjian

Setelah perjanjian/layanan berakhir, Prixma Studio menyelesaikan penghapusan
replika Cloud atas instruksi sekolah dan menyatakan penyelesaiannya tertulis.

## Pasal 9 — Hukum yang berlaku

Perjanjian ini tunduk pada hukum Republik Indonesia, termasuk UU No. 27/2022 (PDP).

Tanda tangan:

Sekolah: ______________ Prixma Studio: ______________
Tanggal: ______________
