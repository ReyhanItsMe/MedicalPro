-- v11: Toleransi presensi 20 menit. Nilai `late_after_minutes` yang masih
-- bawaan lama (15) dinaikkan sekali ke 20 agar perangkat yang sudah terpasang
-- ikut mendapat jendela presensi baru. Kustomisasi pengguna (bukan 15) aman.
UPDATE app_settings SET value = '20' WHERE key = 'late_after_minutes' AND value = '15';
