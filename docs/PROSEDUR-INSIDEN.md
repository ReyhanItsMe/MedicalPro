# Prosedur Insiden Keamanan & Kebocoran Data (DRAF)

> ⚠️ Draf kerja — tinjau ahli hukum sebelum dipakai komersial.
> Mengacu kewajiban UU PDP: pemberitahuan kegagalan pelindungan data
> **maksimal 3×24 jam** sejak diketahui.

## 1. Definisi insiden

Kejadian yang membahayakan kerahasiaan/integritas/ketersediaan data sekolah:
akses tak sah, kebocoran data murid, malware di perangkat sekolah, kehilangan
perangkat, kerusakan database, kompromi akun/secret, penyalahgunaan akses cloud.

## 2. Peran

- **Prixma Studio (pemroses):** deteksi di Server Pusat, penahanan, forensik teknis,
  pemberitahuan ke sekolah.
- **Sekolah (pengendali):** pelaporan ke subjek data/otoritas bila diwajibkan,
  keputusan komunikasi publik.

## 3. Alur waktu

| Jam | Tindakan |
|-----|----------|
| 0 | Insiden diketahui → catat waktu, bukti awal, pelapor. Mulai log kronologis. |
| ≤ 4 jam | **Penahanan**: cabut sesi/token terkait (`cloud.revoke_device`, revoke token QR), blok akses, isolasi kredensial bocor, bekukan penyebaran backup terkait. |
| ≤ 24 jam | **Penilaian lingkup**: tabel & baris terdampak, jumlah murid, jenis data (data kesehatan/data anak = prioritas), apakah data terenkripsi, akun mana yang terpengaruh. |
| ≤ 3×24 jam | **Pemberitahuan ke sekolah terdampak**: apa yang terjadi, kapan, data apa, berapa murid, dampak, langkah yang sudah/akan dilakukan, kontak bantuan. Sekolah meneruskan sesuai kewajibannya. |
| ≤ 7 hari | **Pemulihan & perbaikan akar masalah** (patch, rotasi kunci, perkuat RLS/kebijakan), pasca-morte internal, pembaruan dokumen keamanan. |

## 4. Kanal notifikasi

- Email + WhatsApp resmi Prixma Studio ke kontak sekolah (OWNER Akun Pusat).
- Templat pesan: (a) apa yang terjadi & kapan, (b) data apa & lingkup, (c) apakah
  data sensitif terdampak, (d) langkah mitigasi, (e) apa yang sekolah perlu lakukan,
  (f) kontak dukungan.

## 5. Kepemilikan keputusan

- Prixma Studio memutuskan penahanan teknis segera (tidak menunggu izin) bila
  sedang berlangsung serangan aktif.
- Sekolah memutuskan komunikasi ke orang tua/subjek data.

## 6. Latihan & peninjauan

Minimal 1× per tahun: jalankan ulang uji RLS (`docs/uji-rls.sql`), rotasi kunci
penandatanganan APK bila terindikasi bocor, tinjau daftar akses GitHub Secrets,
dan simulasi insiden kertas.
