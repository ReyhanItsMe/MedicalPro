import type { AttendanceStatus, MutationType, RabStatus, SanctionLevel } from '@/types'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

const pad = (n: number) => String(n).padStart(2, '0')
export const isoDate = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
export const isoTime = (d: Date) => `${pad(d.getHours())}:${pad(d.getMinutes())}`
/** Waktu lokal tanpa zona, format yang sama dengan database. */
export const isoNow = (d = new Date()) => `${isoDate(d)}T${isoTime(d)}:${pad(d.getSeconds())}`
export const today = () => isoDate(new Date())
export const parseDate = (s: string) => new Date(s.length === 10 ? `${s}T00:00:00` : s)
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
export const daysUntil = (s: string) => Math.round((parseDate(s.slice(0, 10)).getTime() - parseDate(today()).getTime()) / 86_400_000)

const num = new Intl.NumberFormat('id-ID')
export const number = (n: number) => num.format(n)
export const rupiah = (n: number) => `${n < 0 ? '-' : ''}Rp${num.format(Math.abs(n))}`
export const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember']
export const DAYS = ['Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu', 'Minggu']
export const date = (s: string) => {
  const d = parseDate(s)
  return `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)} ${d.getFullYear()}`
}
export const time = (s: string) => s.slice(11, 16)
export const dateTime = (s: string) => `${date(s)}, ${time(s)}`
export const duration = (m: number) => (m < 60 ? `${m} mnt` : `${Math.floor(m / 60)} jam${m % 60 ? ` ${m % 60} mnt` : ''}`)
export const clock = (sec: number) => `${pad(Math.floor(sec / 3600))}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`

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
  const m = /^medpro:\/\/pair\?h=([\d.]+)&p=(\d+)&u=(.+)$/.exec(raw.trim())
  return m ? `${m[1]}:${m[2]}@${decodeURIComponent(m[3])}` : null
}
