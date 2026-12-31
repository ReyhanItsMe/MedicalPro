# Kebijakan Privasi MedicalPro (DRAF)

> ⚠️ **Draf kerja, bukan nasihat hukum.** Wajib ditinjau/disetujui oleh ahli hukum
> sebelum dipakai komersial. Disusun mengacu pada UU No. 27 Tahun 2022 (UU PDP).
> Terakhir diperbarui: 31 Desember 2026 · Berlaku untuk: aplikasi MedicalPro,
> Server Pusat (Supabase), dan situs medicalpro.prixmastudio.web.id.

## 1. Siapa yang mengolah data

- **Sekolah (Pengendali Data):** sekolah pengguna lisensi adalah pengendali data
  murid/pasien UKS-nya. MedicalPro hanya memproses atas perintah sekolah.
- **Prixma Studio (Pemroses/Operator):** menyediakan aplikasi, penyimpanan cloud,
  dan dukungan teknis. Kami tidak menjual atau membagikan data untuk iklan.

## 2. Data yang diproses

- **Data spesifik pribadi (menurut UU PDP):** catatan kesehatan UKS — keluhan,
  tindakan, tanda vital, alergi, riwayat penyakit, catatan surat/rujukan. Termasuk
  **data anak** karena subjeknya murid sekolah.
- **Data pribadi umum:** nama, kelas, QR identitas, kontak darurat & WhatsApp
  orang tua/wali, foto profil (opsional, ≤ 1 MB).
- **Data perangkat:** nama perangkat, platform, versi aplikasi, log audit aktivitas,
  metadata sinkronisasi. **Tidak ada** pelacak iklan/analitik pihak ketiga.

## 3. Dasar & tujuan pemrosesan

Pemrosesan dilakukan atas **persetujuan** sekolah/orang tua dan kepentingan
**layanan kesehatan sekolah** (pasal UU PDP: kepentingan vital, penyediaan layanan
kesehatan, kewajiban hukum). Tujuan: pencatatan kunjungan UKS, keselamatan murid,
komunikasi darurat ke orang tua/wali, laporan administratif sekolah, keamanan sistem.

## 4. Di mana data disimpan

- **Utama — perangkat sekolah:** database lokal di perangkat Akun Pusat (sandbox
  aplikasi). Sekolah dapat memakai mode Lokal sepenuhnya tanpa cloud.
- **Opsional — Cloud:** replika di Supabase (region sesuai proyek) hanya bila
  sekolah mengaktifkan Lisensi Cloud. Setiap baris data terikat `school_id` dan
  diisolasi **Row Level Security** (teruji: sekolah lain tidak dapat membaca/menulis).
- Backup ZIP dibuat hanya atas tindakan pengguna; disarankan disimpan aman.

## 5. Berapa lama disimpan

Data disimpan selama lisensi/langganan aktif dan sekolah masih membutuhkannya.
Saat berhenti berlangganan: data lokal tetap milik sekolah; replika cloud dihapus
sesuai permintaan sekolah atau setelah masa retensi teknis berakhir. Log keamanan
disimpan maksimal untuk investigasi insiden.

## 6. Hak subjek data

Orang tua/wali murid berhak (melalui sekolah): mengakses, memperbaiki, menghapus,
meminta henti pemrosesan, dan menarik persetujuan. Sekolah sebagai pengendali
melakukan ini langsung di aplikasi (edit/hapus pasien, lepas Cloud). Kami membantu
sekolah menjawab permintaan subjek data maksimal 3 hari kerja.

## 7. Keamanan

APK ditandatangani; koneksi cloud terenkripsi HTTPS; izin ditegakkan **server-side**
(RLS + hak Host/Client); QR pairing sekali pakai & dapat dicabut; pembatasan
percobaan kode; log audit per perangkat. Rincian: `docs/KEAMANAN.md`.

## 8. Pihak ketiga

Supabase (hosting database & auth) dan GitHub (pendistribusian rilis). Tidak ada
pemroses lain. Transfer data internasional (bila region server di luar Indonesia)
dilindungi dengan enkripsi transport & kontrol akses, serta dipilih region terdekat
bila tersedia.

## 9. Insiden kebocoran

Prosedur resmi: `docs/PROSEDUR-INSIDEN.md` — notifikasi ke sekolah (pengendali data)
**maksimal 3×24 jam** sejak diketahui, disertai lingkup data, langkah penanganan,
dan mitigasi; sekolah meneruskan ke pihak berwenang/subjek data sesuai kewajiban
UU PDP.

## 10. Anak di bawah umur

Data murid SD–SMA adalah **data anak (sangat spesifik)**. Pemrosesan hanya dilakukan
dengan persetujuan **orang tua/wali** (lihat `docs/PERSETUJUAN-ORTU.md`) yang
dikumpulkan disimpan oleh sekolah, dan sebatas keperluan layanan UKS.

## 11. Kontak

Prixma Studio — WA 0831-7769-4170 — medicalpro.prixmastudio.web.id
Permintaan terkait data & laporan insiden: respons maksimal 3 hari kerja.
