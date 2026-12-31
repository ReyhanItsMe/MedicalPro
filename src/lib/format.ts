import type { AttendanceStatus, MutationType, RabStatus, SanctionLevel } from '@/types'

export const SITE_URL = 'https://medicalpro.prixmastudio.web.id'

/** Nomor WhatsApp dukungan resmi (sama dengan yang tertera di situs MedicalPro). */
export const SUPPORT_WA = '6283177694170'

/** Versi aplikasi (sinkron dengan tauri.conf.json & package.json). */
export const APP_VERSION = '1.20.4'

/** Repo & profil GitHub resmi proyek ini (dipakai di Tentang Aplikasi). */
export const GITHUB_REPO = 'https://github.com/ReyhanItsMe/MedicalPro'
export const GITHUB_PROFILE = 'https://github.com/ReyhanItsMe'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

/**
 * Ukuran berkas dalam bahasa awam: `820 KB`, `1,4 MB`, `12 MB`.
 * Angka desimal memakai koma supaya sesuai kebiasaan penulisan Indonesia.
 */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB'
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb.toFixed(mb >= 10 ? 0 : 1).replace('.', ',')} MB`
}

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const isoTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
/** Waktu lokal tanpa zona, format yang sama dengan database. */
export const isoNow = (d = new Date()) => `${isoDate(d)}T${isoTime(d)}:${pad(d.getSeconds())}`
export const today = () => isoDate(new Date())
/**
 * Membaca tanggal/jam dari database atau Cloud tanpa bergantung pada parser bawaan
 * WebKit: `"2026-12-29 08:00:00"` (spasi) tidak sah menurut spesifikasi, jadi
 * spasinya diganti `T` lebih dulu. Offset `Z`/`+07:00` dibiarkan apa adanya.
 */
export const parseDate = (s: string) => {
  const t = String(s ?? '').trim()
  if (!t) return new Date(NaN)
  if (t.length === 10) return new Date(`${t}T00:00:00`)
  // "YYYY-MM-DD HH:MM(:SS)" → "YYYY-MM-DDTHH:MM(:SS)"
  const iso = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(t) ? t.replace(' ', 'T') : t
  return new Date(iso)
}

/** Tanggal sah? Dipakai semua formatter agar tidak menampilkan "NaN". */
const valid = (d: Date) => !Number.isNaN(d.getTime())
export const addDays = (s: string, n: number) => {
  const d = parseDate(s)
  d.setDate(d.getDate() + n)
  return isoDate(d)
}
/** Menambah bulan tanpa meluber: 31 Jan + 1 bulan = 28/29 Feb. */
export const addMonths = (s: string, n: number) => {
  const d = parseDate(s)
  const day = d.getDate()
  d.setDate(1)
  d.setMonth(d.getMonth() + n)
  d.setDate(Math.min(day, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate()))
  return isoDate(d)
}
export const daysUntil = (s: string) => {
  const d = parseDate(s.slice(0, 10))
  if (!valid(d)) return 0
  return Math.round((d.getTime() - parseDate(today()).getTime()) / 86_400_000)
}

const num = new Intl.NumberFormat('id-ID')
export const number = (n: number) => (Number.isFinite(n) ? num.format(n) : '–')

/**
 * Angka desimal bersih tanpa artefak floating-point.
 *
 * `decimal(34.5000000004)` → `"34,5"` (gaya Indonesia, bukan `"34.5000000004"`),
 * `decimal(1.005, 2)` → `"1,01"`. Dipakai untuk suhu, jumlah stok, persentase, dan
 * rata-rata statistik.
 */
export const decimal = (n: number | null | undefined, digits = 2): string => {
  if (n == null || !Number.isFinite(n)) return '–'
  const d = Math.max(0, Math.min(6, digits))
  const factor = 10 ** d
  // Pembulatan simetris: -1.5 dengan 0 desimal menjadi -2 (Math.round(-1.5) = -1).
  const rounded = (Math.sign(n) * Math.round(Math.abs(n) * factor + Number.EPSILON)) / factor
  // Selalu gaya Indonesia: koma desimal, titik ribuan, nol di belakang dibuang.
  return new Intl.NumberFormat('id-ID', { maximumFractionDigits: d }).format(rounded)
}
export const rupiah = (n: number) => {
  if (!Number.isFinite(n)) return 'Rp0'
  return `${n < 0 ? '-' : ''}Rp${num.format(Math.abs(Math.round(n)))}`
}
/** Label periode sanksi: `2026-12` → "Desember 2026", `2026-ganjil` → "Semester Ganjil 2026". */
export const periodLabel = (key: string | null | undefined): string => {
  const k = String(key ?? '').trim()
  if (!k) return '–'
  const bulan = /^(\d{4})-(\d{2})$/.exec(k)
  if (bulan) return `${MONTHS[Number(bulan[2]) - 1] ?? bulan[2]} ${bulan[1]}`
  const semester = /^(\d{4})-(ganjil|genap)$/i.exec(k)
  if (semester) return `Semester ${semester[2] === 'ganjil' ? 'Ganjil' : 'Genap'} ${semester[1]}`
  if (k.toLowerCase() === 'manual') return 'Periode Manual'
  return k
}
export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
export const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu']
export const date = (s: string) => {
  const d = parseDate(s)
  if (!valid(d)) return '–'
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`
}
export const time = (s: string) => {
  const t = parseDate(s)
  return valid(t) ? `${pad(t.getHours())}:${pad(t.getMinutes())}` : String(s ?? '').slice(11, 16)
}
/** Tanggal ringkas `29/12` — untuk label sumbu grafik agar tidak bertumpuk. */
export const shortDate = (iso: string) => {
  const d = parseDate(iso)
  if (!valid(d)) return '–'
  return `${d.getDate()}/${d.getMonth() + 1}`
}
export const dateTime = (s: string) => {
  const d = parseDate(s)
  if (!valid(d)) return '–'
  return `${date(s)}, ${pad(d.getHours())}:${pad(d.getMinutes())}`
}
export const duration = (m: number) => {
  if (!Number.isFinite(m) || m < 0) return '–'
  const menit = Math.round(m)
  return menit < 60 ? `${menit} mnt` : `${Math.floor(menit / 60)} jam${menit % 60 ? ` ${menit % 60} mnt` : ''}`
}
export const clock = (sec: number) => {
  if (!Number.isFinite(sec) || sec < 0) return '--:--:--'
  const s = Math.floor(sec)
  return `${pad(Math.floor(s / 3600))}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
}

export type Tone = 'success' | 'warning' | 'danger' | 'info' | 'pmi' | 'neutral'
export const ATTENDANCE: Record<AttendanceStatus, [string, Tone]> = {
  PRESENT: ['Hadir', 'success'],
  LATE: ['Terlambat', 'warning'],
  EXCUSED: ['Izin', 'info'],
  SWAPPED: ['Tukar Shift', 'info'],
  ABSENT: ['Tidak Hadir', 'danger'],
}
export const SANCTION: Record<SanctionLevel, [string, Tone]> = {
  LIGHT: ['Ringan', 'warning'],
  MEDIUM: ['Sedang', 'warning'],
  HEAVY: ['Berat', 'danger'],
}
export const MUTATION: Record<MutationType, [string, Tone]> = {
  IN: ['Stok Masuk', 'success'],
  OUT: ['Pemakaian Pasien', 'info'],
  ADJUST: ['Penyesuaian', 'neutral'],
  RAB: ['Realisasi RAB', 'success'],
  DISPOSE: ['Dibuang', 'danger'],
}
export const RAB_STATUS: Record<RabStatus, [string, Tone]> = {
  DRAFT: ['Draft', 'info'],
  APPROVED: ['Disetujui', 'warning'],
  REALIZED: ['Direalisasi', 'success'],
}
/**
 * Membaca kamus label dengan aman. Nilai yang tidak dikenal (mis. data dari versi
 * lebih baru atau hasil sinkronisasi Cloud) tidak boleh membuat halaman blank:
 * tampilkan teks apa adanya dengan warna netral.
 */
export const lookup = <K extends string, V>(map: Record<K, V>, key: string | null | undefined, fallback?: V): V => {
  const found = key && Object.prototype.hasOwnProperty.call(map, key) ? map[key as K] : undefined
  return (found ?? fallback ?? ([key ? String(key) : '–', 'neutral'] as unknown as V)) as V
}

export const NETWORK_MODES = { LAN: 'LAN', HOTSPOT: 'Hotspot', WIFI: 'WiFi Router', CLOUD: 'Cloud' } as const

export const pairingUri = (ip: string, port: number, user: string) => `medpro://pair?h=${ip}&p=${port}&u=${encodeURIComponent(user)}`
/** QR Pairing mode Cloud: membawa token undangan (bukan IP lokal). */
export const cloudPairingUri = (token: string) => `medpro://cloud?t=${encodeURIComponent(token)}`
export const parseCloudPairing = (s: string): string | null => {
  if (!s.startsWith('medpro://cloud?')) return null
  try {
    const t = new URLSearchParams(s.slice('medpro://cloud?'.length)).get('t')
    return t && t.trim() ? t.trim() : null
  } catch {
    return null
  }
}
/** Mengubah isi QR pairing menjadi alamat manual `IP:PORT@username`. */
export const parsePairing = (raw: string) => {
  const m = /^medpro:\/\/pair\?h=([\d.]+)&p=(\d+)&u=(.+)$/.exec(String(raw ?? '').trim())
  if (!m) return null
  let user = m[3]
  try {
    user = decodeURIComponent(m[3])
  } catch {
    // QR lama/rusak bisa memuat escape tidak lengkap ("%", "%zz"): pakai apa adanya
    // daripada membuat seluruh halaman gagal.
  }
  return `${m[1]}:${m[2]}@${user}`
}
