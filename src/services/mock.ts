/**
 * Mode preview frontend-only — `npm run dev:mock` (Vite mode `mock`, env `VITE_MOCK_BACKEND=1`).
 *
 * Semua perintah inti (`call`) dijawab dari data dummy rapi di sini TANPA backend Rust:
 * tidak ada fetch ke `/dev/invoke`, tidak ada EventSource ke `/dev/events`. Dipakai untuk
 * merancang/preview UI di browser biasa. Build produksi & `npm run dev` biasa TIDAK
 * terpengaruh: `MOCK_BACKEND` false → cabang mock dibuang saat build (tree-shaking).
 *
 * Struktur data mengikuti `src/types/index.ts` lewat anotasi tipe eksplisit, jadi kalau
 * kontrak berubah, typecheck langsung gagal.
 */
import type {
  Account,
  AppNotification,
  AppStatus,
  AuditLog,
  Batch,
  Bootstrap,
  CalendarEvent,
  CalendarMonth,
  CashBook,
  CashTx,
  ChecklistToday,
  CloudConflict,
  CloudConflicts,
  CloudInfo,
  CloudPhotoInfo,
  CoreError,
  Count,
  DutyDay,
  EmergencyContact,
  Item,
  ItemDetail,
  LicenseStatus,
  MedicalAsset,
  Mutation,
  NotifyInbox,
  Patient,
  PatientDetail,
  QueueEntry,
  Rab,
  RabItem,
  Report,
  RekapRow,
  RosterEntry,
  Sanction,
  Schedule,
  SchoolClass,
  Session,
  SettingsMap,
  ShoppingList,
  Stats,
  StatsFull,
  Treatment,
  Volunteer,
  VolunteerDetail,
  VolunteerLink,
} from '@/types'

// Deteksi berlapis supaya tidak pernah gagal diam-diam:
// 1) flag env dari `.env.mock` (npm run dev:mock) — diganti statis oleh Vite,
// 2) nama mode `mock`,
// 3) paksa lewat URL `?mock` (berguna saat cache browser menyimpan bundel lama).
const envFlag = import.meta.env?.VITE_MOCK_BACKEND === '1'
const modeFlag = import.meta.env?.MODE === 'mock'
const urlFlag =
  typeof window !== 'undefined' && new URLSearchParams(window.location.search).has('mock')

export const MOCK_BACKEND = envFlag || modeFlag || urlFlag

if (MOCK_BACKEND && typeof console !== 'undefined') {
  // Penanda di DevTools: kalau baris ini TIDAK muncul berarti browser memakai bundel lama (cache).
  console.info('[MedicalPro] Mode preview mock aktif — backend Rust tidak dipanggil')
}

type Args = Record<string, unknown>
type Handler = (a: Args) => unknown

const asStr = (v: unknown, d = ''): string => (typeof v === 'string' ? v : d)
const asNum = (v: unknown, d: number): number => (typeof v === 'number' ? v : d)

// ---------- waktu (dihitung saat modul dimuat supaya preview selalu "hari ini") ----------
const toDay = (d: Date): string => d.toLocaleDateString('en-CA')
const offsetDay = (n: number): string => {
  const d = new Date()
  d.setDate(d.getDate() + n)
  return toDay(d)
}
const at = (day: string, hm: string): string => `${day}T${hm}:00`
const iso = (d: Date): string => d.toISOString()
const TODAY = offsetDay(0)
const NOW = new Date()
const NAMA_HARI = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']

// ---------- identitas sekolah contoh ----------
const SEKOLAH = 'MI Contoh Sejahtera'
const TAHUN_AJARAN = '2026/2027'
const PERIODE = `${TAHUN_AJARAN}-S1`

const ACCOUNT: Account = {
  school_name: SEKOLAH,
  school_level: 'MI',
  username: 'ketua.uks',
  academic_year: TAHUN_AJARAN,
  advisor_name: 'Rahmi Handayani, S.Pd',
  created_at: '2026-07-15T01:30:00.000Z',
}

const SETTINGS: SettingsMap = {
  cloud_synced_at: iso(new Date(NOW.getTime() - 25 * 60_000)),
  sanction_light_text: 'Teguran lisan & catat jurnal UKS',
  sanction_medium_text: 'Membersihkan ruang UKS bersama petugas',
  sanction_heavy_text: 'Pemanggilan wali & surat perjanjian jaga',
  sanction_reset_period: 'monthly',
  expiry_warning_days: 30,
  rest_limit_minutes: 60,
  uks_capacity: 8,
  late_after_minutes: 15,
  absent_after_minutes: 30,
  backup_interval_days: 3,
  network_mode: 'LAN',
  host_port: 1430,
  last_backup_at: iso(new Date(NOW.getTime() - 26 * 3600_000)),
}

const CLASSES: SchoolClass[] = [
  { id: 1, name: '1A', grade: '1', patient_count: 3, homeroom_name: 'Nur Aisyah', homeroom_phone: '0812-1111-0101' },
  { id: 2, name: '2A', grade: '2', patient_count: 2, homeroom_name: 'Bambang Sutrisno', homeroom_phone: '0812-1111-0202' },
  { id: 3, name: '3A', grade: '3', patient_count: 2, homeroom_name: 'Dwi Puspita', homeroom_phone: '0812-1111-0303' },
  { id: 4, name: '4B', grade: '4', patient_count: 3, homeroom_name: 'Ahmad Fauzi', homeroom_phone: '0812-1111-0404' },
  { id: 5, name: '5A', grade: '5', patient_count: 2, homeroom_name: 'Siti Marlina', homeroom_phone: '0812-1111-0505' },
  { id: 6, name: '6A', grade: '6', patient_count: 2, homeroom_name: 'Hasan Basri', homeroom_phone: '0812-1111-0606' },
]

const CATEGORIES = ['Obat Bebas', 'Obat Bebas Terbatas', 'Alat Kesehatan', 'Perawatan', 'Vitamin']

const LICENSE: LicenseStatus = {
  active: true,
  tier: 'SCHOOL',
  school: SEKOLAH,
  issued_at: '2026-07-20T02:00:00.000Z',
  id: 'LIC-2026-0042',
  reason: null,
}

const CLOUD: CloudInfo = {
  signed_in: true,
  email: 'uks.contoh@sekolah.sch.id',
  school_id: 'sch-contoh-01',
  role: 'supervisor',
  plan: 'SCHOOL',
  status: 'ACTIVE',
  cloud_active: true,
  in_grace: false,
  can_write: true,
  starts_at: '2026-07-20T00:00:00.000Z',
  expires_at: iso(new Date(NOW.getTime() + 21 * 86400_000)),
  grace_until: null,
  days_left: 21,
  grace_days_left: 0,
}

const STATUS: AppStatus = {
  mode: 'host',
  cloud_enabled: true,
  cloud_state: 'ACTIVE',
  cloud_days_left: 21,
  pending_sync: 0,
  sync_failed: 0,
  cloud: CLOUD,
  cloud_restore_pending: null,
  restore_running: false,
  device_name: 'UKS-Host',
  terms_ok: true,
  local_account: { school_name: SEKOLAH, username: 'ketua.uks' },
  lan_clients: 2,
  network_mode: 'LAN',
  server: { running: true, port: 1430, ips: ['192.168.1.10', '10.0.0.5'] },
  remote: null,
  connected: true,
  queue_count: 0,
  license: LICENSE,
}

const BOOT: Bootstrap = {
  account: ACCOUNT,
  settings: SETTINGS,
  classes: CLASSES,
  categories: CATEGORIES,
  license: LICENSE,
}

// ---------- inventaris ----------
const batch = (id: number, code: string | null, qty: number, exp: string | null, recv: string): Batch => ({
  id,
  batch_code: code,
  qty_remaining: qty,
  expired_date: exp,
  received_at: recv,
})
const mut = (id: number, type: Mutation['type'], qty: number, note: string | null, code: string | null, when: string): Mutation => ({
  id,
  type,
  qty,
  note,
  batch_code: code,
  created_at: when,
})

const ITEMS: Item[] = [
  { id: 1, name: 'Paracetamol 500mg tablet', category: 'Obat Bebas', unit: 'tablet', conversion_note: '1 strip = 4 tablet', unit_price: 350, min_stock: 40, photo_path: 'paracetamol.webp', notes: null, stock: 128, usable: 120, expired_qty: 0, expiring_qty: 24, nearest_expiry: offsetDay(21), is_low: false },
  { id: 2, name: 'Oralit sachet', category: 'Obat Bebas', unit: 'sachet', conversion_note: null, unit_price: 1500, min_stock: 10, photo_path: 'oralit.webp', notes: null, stock: 18, usable: 18, expired_qty: 0, expiring_qty: 6, nearest_expiry: offsetDay(12), is_low: true },
  { id: 3, name: 'Betadine 15ml', category: 'Perawatan', unit: 'botol', conversion_note: null, unit_price: 9500, min_stock: 4, photo_path: null, notes: 'Cairan luar', stock: 7, usable: 6, expired_qty: 1, expiring_qty: 2, nearest_expiry: offsetDay(40), is_low: false },
  { id: 4, name: 'Kasa steril 10x10', category: 'Alat Kesehatan', unit: 'pack', conversion_note: null, unit_price: 4500, min_stock: 6, photo_path: null, notes: null, stock: 22, usable: 22, expired_qty: 0, expiring_qty: 0, nearest_expiry: offsetDay(240), is_low: false },
  { id: 5, name: 'Plester luka uk. S', category: 'Perawatan', unit: 'box', conversion_note: '1 box = 20 pcs', unit_price: 8000, min_stock: 3, photo_path: null, notes: null, stock: 5, usable: 5, expired_qty: 0, expiring_qty: 0, nearest_expiry: null, is_low: false },
  { id: 6, name: 'Antasida cair 60ml', category: 'Obat Bebas Terbatas', unit: 'botol', conversion_note: null, unit_price: 11000, min_stock: 4, photo_path: null, notes: null, stock: 3, usable: 3, expired_qty: 0, expiring_qty: 1, nearest_expiry: offsetDay(9), is_low: true },
  { id: 7, name: 'Termometer digital', category: 'Alat Kesehatan', unit: 'unit', conversion_note: null, unit_price: 55000, min_stock: 1, photo_path: null, notes: 'Kalibrasi tiap semester', stock: 2, usable: 2, expired_qty: 0, expiring_qty: 0, nearest_expiry: null, is_low: false },
  { id: 8, name: 'Tensimeter analog', category: 'Alat Kesehatan', unit: 'unit', conversion_note: null, unit_price: 185000, min_stock: 1, photo_path: null, notes: null, stock: 2, usable: 2, expired_qty: 0, expiring_qty: 0, nearest_expiry: null, is_low: false },
  { id: 9, name: 'Vitamin B Complex tablet', category: 'Vitamin', unit: 'tablet', conversion_note: '1 strip = 10 tablet', unit_price: 500, min_stock: 50, photo_path: null, notes: null, stock: 90, usable: 82, expired_qty: 8, expiring_qty: 0, nearest_expiry: offsetDay(60), is_low: false },
  { id: 10, name: 'Salbutamol inhaler', category: 'Obat Bebas Terbatas', unit: 'unit', conversion_note: null, unit_price: 92000, min_stock: 1, photo_path: null, notes: 'Untuk siswa asma terdaftar', stock: 1, usable: 1, expired_qty: 0, expiring_qty: 0, nearest_expiry: offsetDay(150), is_low: false },
]

const ITEM_DETAIL_1: ItemDetail = {
  batches: [
    batch(11, 'PCT-A7', 64, offsetDay(300), offsetDay(-90)),
    batch(12, 'PCT-B2', 56, offsetDay(21), offsetDay(-45)),
    batch(13, 'PCT-C1', 8, offsetDay(-5), offsetDay(-200)),
  ],
  mutations: [
    mut(41, 'IN', 72, 'Pembelian bulan lalu', 'PCT-B2', at(offsetDay(-45), '09:20')),
    mut(42, 'OUT', 2, 'Kunjungan #3', 'PCT-B2', at(offsetDay(-1), '08:05')),
    mut(43, 'DISPOSE', 8, 'Kadaluarsa', 'PCT-C1', at(offsetDay(-4), '15:40')),
  ],
}
const ITEM_DETAIL_2: ItemDetail = {
  batches: [batch(21, 'ORA-K3', 18, offsetDay(12), offsetDay(-30))],
  mutations: [mut(51, 'IN', 24, 'Donasi dinkes', 'ORA-K3', at(offsetDay(-30), '10:00')), mut(52, 'OUT', 6, 'Kunjungan #5', 'ORA-K3', at(offsetDay(-2), '09:15'))],
}
const itemDetail = (id: number): ItemDetail =>
  id === 1 ? ITEM_DETAIL_1 : id === 2 ? ITEM_DETAIL_2 : { batches: [batch(id * 10, null, ITEMS[id - 1]?.stock ?? 0, ITEMS[id - 1]?.nearest_expiry ?? null, offsetDay(-60))], mutations: [] }

// ---------- pasien ----------
const pat = (id: number, name: string, classId: number, qr: string, extra: Partial<Patient> = {}): Patient => {
  const cls = CLASSES.find((c) => c.id === classId)
  return {
    id,
    qr_code: qr,
    full_name: name,
    class_id: classId,
    class_name: cls?.name ?? '-',
    allergies: null,
    emergency_contact: null,
    wali_phone: null,
    blood_type: null,
    medical_notes: null,
    volunteer_id: null,
    ...extra,
  }
}

const PATIENTS: Patient[] = [
  pat(1, 'Aisyah Putri', 1, '2026001', { allergies: 'Debu', emergency_contact: 'Ibu — 0813-2000-0001', wali_phone: '6281320000001', blood_type: 'A', volunteer_id: 1 }),
  pat(2, 'Fajar Nugroho', 1, '2026002', { emergency_contact: 'Bapak — 0813-2000-0002', wali_phone: '6281320000002', blood_type: 'O', volunteer_id: 2 }),
  pat(3, 'Bilal Ramadhan', 2, '2026003', { allergies: 'Seafood', wali_phone: '6281320000003', blood_type: 'B' }),
  pat(4, 'Nadia Kirana', 2, '2026004', { medical_notes: 'Asma — inhaler tersimpan di UKS', wali_phone: '6281320000004', volunteer_id: 3 }),
  pat(5, 'Rafi Adiputra', 3, '2026005', { blood_type: 'AB' }),
  pat(6, 'Zahra Amelia', 3, '2026006', { allergies: 'Pollinasi', emergency_contact: 'Ibu — 0813-2000-0006', wali_phone: '6281320000006', volunteer_id: 4 }),
  pat(7, 'Hafiz Al Ghifari', 4, '2026007', { blood_type: 'O' }),
  pat(8, 'Salma Nabila', 4, '2026008', { medical_notes: 'Migrain berulang', wali_phone: '6281320000008', volunteer_id: 5 }),
  pat(9, 'Yusuf Maulana', 4, '2026009'),
  pat(10, 'Keisha Anindya', 5, '2026010', { blood_type: 'A', volunteer_id: 6 }),
  pat(11, 'Arkan Dhia', 5, '2026011', { allergies: 'Kutu air (riwayat)' }),
  pat(12, 'Laila Ramadhani', 6, '2026012', { emergency_contact: 'Bapak — 0813-2000-0012', wali_phone: '6281320000012', volunteer_id: 1 }),
  pat(13, 'Faris Hidayat', 6, '2026013', { blood_type: 'B' }),
  pat(14, 'Nayla Sukma', 1, '2026014'),
]

// ---------- relawan ----------
const sched = (day: number, start: string, end: string): Schedule => ({ day_of_week: day, start_time: start, end_time: end })
const VOLUNTEER_SCHEDULES: Record<number, Schedule[]> = {
  1: [sched(1, '07:00', '12:00'), sched(3, '07:00', '12:00')],
  2: [sched(1, '12:00', '14:00'), sched(4, '07:00', '12:00')],
  3: [sched(2, '07:00', '12:00')],
  4: [sched(2, '12:00', '14:00'), sched(5, '07:00', '12:00')],
  5: [sched(3, '12:00', '14:00')],
  6: [sched(4, '12:00', '14:00'), sched(5, '12:00', '14:00')],
}
const VOLUNTEER_LINKS: VolunteerLink[] = [
  { id: 1, patient_id: 1, full_name: 'Aisyah Putri', is_active: 1 },
  { id: 2, patient_id: 2, full_name: 'Fajar Nugroho', is_active: 1 },
  { id: 3, patient_id: 4, full_name: 'Nadia Kirana', is_active: 1 },
  { id: 4, patient_id: 6, full_name: 'Zahra Amelia', is_active: 1 },
  { id: 5, patient_id: 8, full_name: 'Salma Nabila', is_active: 1 },
  { id: 6, patient_id: 10, full_name: 'Keisha Anindya', is_active: 1 },
]

/** `volunteer.list` asli mengembalikan objek penuh (kontrak Volunteer) — dipakai DutyPage & PatientsPage. */
const VOLUNTEERS: Volunteer[] = VOLUNTEER_LINKS.map((link, idx) => {
  const p = PATIENTS.find((x) => x.id === link.patient_id)
  const advisor = idx === 0
  return {
    id: link.id,
    patient_id: link.patient_id,
    qr_code: p?.qr_code ?? null,
    full_name: link.full_name,
    class_name: p?.class_name ?? null,
    whatsapp: p?.wali_phone ?? null,
    photo_path: null,
    role_title: advisor ? 'Pembimbing UKS' : 'Relawan UKS',
    grade_level: p?.class_name ?? null,
    is_advisor: advisor ? 1 : 0,
    advisor_note: advisor ? 'Pendamping jaga pagi & penanggung jawab alat' : null,
    joined_at: '2026-07-21',
    notes: null,
    schedules: VOLUNTEER_SCHEDULES[link.id] ?? [],
  }
})

// ---------- kunjungan (14 hari terakhir, sebagian masih istirahat) ----------
const treat = (id: number, p: Patient, day: string, masuk: string, complaint: string, action: string | null, status: Treatment['status'], extra: Partial<Treatment> = {}): Treatment => {
  const dur = status === 'DONE' ? 45 : null
  return {
    id,
    patient_id: p.id,
    full_name: p.full_name,
    class_name: p.class_name,
    allergies: p.allergies,
    emergency_contact: p.emergency_contact,
    wali_phone: p.wali_phone,
    complaint,
    action_note: action,
    check_in_at: at(day, masuk),
    check_out_at: status === 'DONE' ? at(day, `${String(Number(masuk.slice(0, 2)) + 1).padStart(2, '0')}${masuk.slice(2)}`) : null,
    duration_minutes: dur,
    status,
    created_by_device: 'UKS-Host',
    items_text: null,
    blood_type: p.blood_type,
    spo2: null,
    systolic: null,
    diastolic: null,
    pulse: null,
    temperature: null,
    respiration: null,
    triage: null,
    referral: null,
    vitals_note: null,
    handlers_text: 'Aisyah Putri',
    handler_ids: '1',
    ...extra,
  }
}

const TREATMENTS: Treatment[] = [
  treat(301, PATIENTS[0], TODAY, '07:45', 'Demam', 'Paracetamol 1 tablet + kompres', 'RESTING', { items_text: 'Paracetamol 500mg tablet x2', temperature: 37.8, pulse: 96, spo2: 98, triage: 'RINGAN' }),
  treat(302, PATIENTS[6], TODAY, '08:10', 'Nyeri perut', 'Istirahat + antasida', 'RESTING', { items_text: 'Antasida cair 60ml x1 dosis', temperature: 36.9, pulse: 88, spo2: 99, triage: 'RINGAN', handlers_text: 'Salma Nabili', handler_ids: '5' }),
  treat(303, PATIENTS[3], TODAY, '09:00', 'Asma kambuh (lama olahraga)', 'Istirahat + inhaler 2 puff', 'RESTING', { items_text: 'Salbutamol inhaler x2 puff', spo2: 94, pulse: 104, temperature: 36.8, respiration: 24, triage: 'SEDANG', vitals_note: 'Monitor 15 menit', handlers_text: 'Nadia Kirana', handler_ids: '3' }),
  treat(304, PATIENTS[1], offsetDay(-1), '07:55', 'Luka geser saat upacara', 'Bersihkan luka + Betadine + plester', 'DONE', { items_text: 'Betadine 15ml x1, Plester luka uk. S x2', check_out_at: at(offsetDay(-1), '08:50'), duration_minutes: 55, temperature: 36.7, pulse: 90, spo2: 99, triage: 'RINGAN' }),
  treat(305, PATIENTS[2], offsetDay(-1), '10:05', 'Diare sejak pagi', 'Oralit 1 sachet', 'DONE', { items_text: 'Oralit sachet x1', check_out_at: at(offsetDay(-1), '11:20'), duration_minutes: 75, temperature: 37.2, pulse: 95, spo2: 98, triage: 'SEDANG' }),
  treat(306, PATIENTS[9], offsetDay(-2), '08:30', 'Pusing setelah sarapan', 'Istirahat 30 menit', 'DONE', { check_out_at: at(offsetDay(-2), '09:10'), duration_minutes: 40, pulse: 82, spo2: 99, temperature: 36.6, triage: 'RINGAN' }),
  treat(307, PATIENTS[5], offsetDay(-2), '12:40', 'Nyeri kepala', 'Paracetamol setengah dosis', 'DONE', { items_text: 'Paracetamol 500mg tablet x1', check_out_at: at(offsetDay(-2), '13:30'), duration_minutes: 50, temperature: 37.0, triage: 'RINGAN' }),
  treat(308, PATIENTS[4], offsetDay(-3), '09:15', 'Mual setelah makan kantin', 'Istirahat + air putih', 'DONE', { check_out_at: at(offsetDay(-3), '10:00'), duration_minutes: 45, temperature: 36.8, triage: 'RINGAN' }),
  treat(309, PATIENTS[11], offsetDay(-4), '07:50', 'Flu & hidung tersumbat', 'Istirahat + vitamin', 'DONE', { items_text: 'Vitamin B Complex tablet x1', check_out_at: at(offsetDay(-4), '08:55'), duration_minutes: 65, temperature: 37.4, pulse: 92, triage: 'RINGAN' }),
  treat(310, PATIENTS[7], offsetDay(-5), '13:05', 'Migrain kambuh', 'Ruangan gelap + istirahat', 'DONE', { check_out_at: at(offsetDay(-5), '14:10'), duration_minutes: 65, pulse: 78, temperature: 36.6, triage: 'RINGAN' }),
  treat(311, PATIENTS[10], offsetDay(-6), '09:40', 'Gatal-gatal (curiga alergi)', 'Kompres dingin + jaga area', 'DONE', { check_out_at: at(offsetDay(-6), '10:35'), duration_minutes: 55, temperature: 36.9, triage: 'RINGAN' }),
  treat(312, PATIENTS[12], offsetDay(-7), '08:20', 'Tersendat saat makan', 'Minum air hangat', 'DONE', { check_out_at: at(offsetDay(-7), '08:50'), duration_minutes: 30, temperature: 36.7, triage: 'RINGAN' }),
  treat(313, PATIENTS[8], offsetDay(-8), '10:30', 'Lecet di lutut', 'Bersihkan + tutup plester', 'DONE', { items_text: 'Plester luka uk. S x1', check_out_at: at(offsetDay(-8), '11:10'), duration_minutes: 40, temperature: 36.8, triage: 'RINGAN' }),
  treat(314, PATIENTS[13], offsetDay(-9), '12:55', 'Kelelahan setelah ekskul', 'Istirahat 20 menit', 'DONE', { check_out_at: at(offsetDay(-9), '13:20'), duration_minutes: 25, pulse: 88, temperature: 36.8, triage: 'RINGAN' }),
  treat(315, PATIENTS[6], offsetDay(-11), '09:05', 'Asma ringan', 'Inhaler 1 puff + pantau', 'DONE', { spo2: 95, pulse: 100, temperature: 36.9, triage: 'SEDANG', referral: 'Puskesmas Kecamatan (kontrol)', check_out_at: at(offsetDay(-11), '10:15'), duration_minutes: 70 }),
  treat(316, PATIENTS[2], offsetDay(-13), '11:15', 'Perut sakit berulang', 'Oralit + istirahat', 'DONE', { items_text: 'Oralit sachet x1', check_out_at: at(offsetDay(-13), '12:30'), duration_minutes: 75, temperature: 37.1, triage: 'SEDANG' }),
]

const patientDetail = (id: number): PatientDetail => {
  const p = PATIENTS.find((x) => x.id === id) ?? PATIENTS[0]
  return { patient: p, treatments: TREATMENTS.filter((t) => t.patient_id === p.id) }
}

// ---------- piket & kehadiran ----------
const ROSTER: RosterEntry[] = [
  { volunteer_id: 1, full_name: 'Aisyah Putri', start_time: '07:00', end_time: '12:00', replaces: null, status: 'PRESENT', scanned_at: at(TODAY, '06:58'), note: null, swap_with_name: null, absence_count: 0 },
  { volunteer_id: 3, full_name: 'Nadia Kirana', start_time: '07:00', end_time: '12:00', replaces: null, status: 'LATE', scanned_at: at(TODAY, '07:22'), note: 'Antre drop-off', swap_with_name: null, absence_count: 1 },
  { volunteer_id: 2, full_name: 'Fajar Nugroho', start_time: '12:00', end_time: '14:00', replaces: 'Salma Nabila', status: null, scanned_at: null, note: 'Salma izin lomba', swap_with_name: null, absence_count: 0 },
  { volunteer_id: 5, full_name: 'Salma Nabila', start_time: '12:00', end_time: '14:00', replaces: null, status: 'SWAPPED', scanned_at: null, note: 'Digantikan Fajar', swap_with_name: 'Fajar Nugroho', absence_count: 0 },
]
const dutyDay = (date?: string): DutyDay => {
  const d = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : TODAY
  return { date: d, day_of_week: new Date(`${d}T12:00:00`).getDay(), is_holiday: false, period_key: PERIODE, roster: ROSTER }
}

const REKAP: RekapRow[] = [
  { id: 1, full_name: 'Aisyah Putri', grade_level: '1A', hadir: 11, pengganti: 0, digantikan: 0, telat: 1, ijin: 0, alfa: 0, jam: 22, poin: 110 },
  { id: 2, full_name: 'Fajar Nugroho', grade_level: '1A', hadir: 10, pengganti: 2, digantikan: 0, telat: 0, ijin: 0, alfa: 0, jam: 20, poin: 100 },
  { id: 3, full_name: 'Nadia Kirana', grade_level: '2A', hadir: 9, pengganti: 0, digantikan: 0, telat: 3, ijin: 1, alfa: 1, jam: 18, poin: 90 },
  { id: 4, full_name: 'Zahra Amelia', grade_level: '3A', hadir: 12, pengganti: 0, digantikan: 1, telat: 0, ijin: 0, alfa: 0, jam: 24, poin: 120 },
  { id: 5, full_name: 'Salma Nabila', grade_level: '4B', hadir: 10, pengganti: 0, digantikan: 2, telat: 1, ijin: 1, alfa: 0, jam: 20, poin: 100 },
  { id: 6, full_name: 'Keisha Anindya', grade_level: '5A', hadir: 11, pengganti: 1, digantikan: 0, telat: 0, ijin: 0, alfa: 0, jam: 22, poin: 110 },
]

const SANCTIONS: Sanction[] = [
  { id: 1, volunteer_id: 3, full_name: 'Nadia Kirana', period_key: PERIODE, absence_count: 1, level: 'LIGHT', sanction_text: SETTINGS.sanction_light_text, resolved: 0, created_at: at(offsetDay(-2), '13:00') },
]

const volunteerDetail = (id: number): VolunteerDetail => {
  const link = VOLUNTEER_LINKS.find((v) => v.id === id) ?? VOLUNTEER_LINKS[0]
  const p = PATIENTS.find((x) => x.id === link.patient_id)
  return {
    volunteer: {
      id: link.id,
      patient_id: link.patient_id,
      qr_code: p?.qr_code ?? null,
      full_name: link.full_name,
      class_name: p?.class_name ?? null,
      whatsapp: p?.wali_phone ?? null,
      photo_path: null,
      role_title: 'Relawan UKS',
      grade_level: p?.class_name ?? null,
      is_advisor: 0,
      advisor_note: null,
      joined_at: '2026-07-21',
      notes: null,
      schedules: VOLUNTEER_SCHEDULES[link.id] ?? [],
    },
    schedules: VOLUNTEER_SCHEDULES[link.id] ?? [],
    attendance: [
      { status: 'PRESENT', count: 11 },
      { status: 'LATE', count: 2 },
      { status: 'EXCUSED', count: 1 },
    ],
    handled: TREATMENTS.filter((t) => t.status === 'DONE').slice(0, 4).map((t) => ({
      id: t.id,
      check_in_at: t.check_in_at,
      complaint: t.complaint,
      full_name: t.full_name,
      patient_id: t.patient_id,
    })),
  }
}

// ---------- ceklis, belanja, kas, RAB ----------
const CHECKLIST: ChecklistToday = {
  date: TODAY,
  items: {
    'Cek suhu & kebersihan ruang UKS': true,
    'Rapikan tempat tidur/istirahat': true,
    'Cek stok obat rutin': true,
    'Cek tanggal kadaluarsa terdekat': true,
    'Isi buku register kunjungan': false,
    'Cek tabung oksigen & tensimeter': true,
    'Pastikan kontak darurat terpasang': false,
    'Catat serah terima jaga': false,
  },
  notes: 'Stok Oralit menipis — masukkan daftar belanja.',
  checked_by: 'Aisyah Putri',
  created_at: at(TODAY, '06:55'),
}

const SHOPPING: ShoppingList = {
  items: [
    { id: 1, inventory_item_id: 2, source: 'low_stock', name: 'Oralit sachet', qty: 20, unit: 'sachet', est_price: 30000, note: 'Stok di bawah minimum', done: 0 },
    { id: 2, inventory_item_id: 6, source: 'low_stock', name: 'Antasida cair 60ml', qty: 6, unit: 'botol', est_price: 66000, note: '1 botol mendekati kadaluarsa', done: 0 },
    { id: 3, inventory_item_id: 1, source: 'expiry', name: 'Paracetamol 500mg tablet', qty: 40, unit: 'tablet', est_price: 14000, note: 'Ganti batch PCT-B2', done: 0 },
    { id: 4, inventory_item_id: null, source: 'manual', name: 'Sabun antiseptik 250ml', qty: 3, unit: 'botol', est_price: 51000, note: 'Usulan jaga sore', done: 1 },
  ],
  est_total: 161000,
}

const CASH_TXS: CashTx[] = [
  { id: 1, type: 'INCOME', category: 'Kas Awal', amount: 500000, description: 'Saldo awal semester', date: offsetDay(-30), ref_rab_id: null, balance: 500000 },
  { id: 2, type: 'EXPENSE', category: 'Obat', amount: 165000, description: 'Pembelian Paracetamol & Betadine', date: offsetDay(-27), ref_rab_id: null, balance: 335000 },
  { id: 3, type: 'EXPENSE', category: 'Alat', amount: 55000, description: 'Termometer digital cadangan', date: offsetDay(-20), ref_rab_id: null, balance: 280000 },
  { id: 4, type: 'INCOME', category: 'Donasi', amount: 150000, description: 'Donasi wali murid kelas 4B', date: offsetDay(-14), ref_rab_id: null, balance: 430000 },
  { id: 5, type: 'EXPENSE', category: 'Perawatan', amount: 42000, description: 'Plester & kasa', date: offsetDay(-9), ref_rab_id: null, balance: 388000 },
  { id: 6, type: 'EXPENSE', category: 'Vitamin', amount: 25000, description: 'Vitamin B Complex 1 box', date: offsetDay(-6), ref_rab_id: null, balance: 363000 },
  { id: 7, type: 'INCOME', category: 'Iuran', amount: 100000, description: 'Iuran UKS bulan ini', date: offsetDay(-3), ref_rab_id: null, balance: 463000 },
]
const cashBook = (): CashBook => {
  const rows = CASH_TXS
  const income = rows.filter((t) => t.type === 'INCOME').reduce((s, t) => s + t.amount, 0)
  const expense = rows.filter((t) => t.type === 'EXPENSE').reduce((s, t) => s + t.amount, 0)
  return { income, expense, balance: rows.at(-1)?.balance ?? 0, transactions: rows }
}

const RAB_ITEMS_A: Required<RabItem>[] = [
  { id: 1, item_id: 2, item_name: 'Oralit sachet', category: 'Obat Bebas', unit: 'sachet', qty: 20, unit_price: 1500 },
  { id: 2, item_id: 6, item_name: 'Antasida cair 60ml', category: 'Obat Bebas Terbatas', unit: 'botol', qty: 6, unit_price: 11000 },
]
const RAB_ITEMS_B: Required<RabItem>[] = [
  { id: 1, item_id: 4, item_name: 'Kasa steril 10x10', category: 'Alat Kesehatan', unit: 'pack', qty: 10, unit_price: 4500 },
  { id: 2, item_id: 3, item_name: 'Betadine 15ml', category: 'Perawatan', unit: 'botol', qty: 4, unit_price: 9500 },
]
const RABS: Rab[] = [
  { id: 1, title: `RAB Belanja Rutin ${TODAY.slice(0, 7)}`, status: 'DRAFT', total_amount: RAB_ITEMS_A.reduce((s, i) => s + i.qty * i.unit_price, 0), created_at: at(offsetDay(-2), '10:00'), realized_at: null, items: RAB_ITEMS_A },
  { id: 2, title: 'RAB Alat UKS Semester 1', status: 'APPROVED', total_amount: RAB_ITEMS_B.reduce((s, i) => s + i.qty * i.unit_price, 0), created_at: at(offsetDay(-15), '09:30'), realized_at: null, items: RAB_ITEMS_B },
]

// ---------- aset medis, kalender, kontak, notifikasi ----------
const ASSETS: MedicalAsset[] = [
  { id: 1, name: 'Tabung Oksigen Portable', kind: 'OKSIGEN', qty: 2, unit: 'tabung', min_qty: 1, capacity_note: 'Tekanan ±140 bar', location: 'Ruang istirahat', note: 'Refill tiap 3 bulan', last_checked_at: at(offsetDay(-2), '07:30'), updated_at: at(offsetDay(-2), '07:30'), status: 1 },
  { id: 2, name: 'Tensimeter Digital', kind: 'ALAT', qty: 1, unit: 'unit', min_qty: 1, capacity_note: null, location: 'Mejika UKS', note: 'Baterai baru', last_checked_at: at(TODAY, '07:05'), updated_at: at(TODAY, '07:05'), status: 1 },
  { id: 3, name: 'Ranjang Istirahat', kind: 'LAIN', qty: 6, unit: 'unit', min_qty: 4, capacity_note: 'Kapasitas UKS 8 tempat', location: 'Ruang istirahat', note: null, last_checked_at: at(offsetDay(-7), '08:00'), updated_at: at(offsetDay(-7), '08:00'), status: 0 },
]

const CAL_EVENTS: CalendarEvent[] = [
  { id: 1, date: offsetDay(3), title: 'Imunisasi DT (kelas 1)', kind: 'REMINDER', note: 'Bekerja sama Puskesmas', done: 0 },
  { id: 2, date: offsetDay(6), title: 'Libur hari guru', kind: 'HOLIDAY', note: null, done: 0 },
  { id: 3, date: offsetDay(10), title: 'Cek berkala tensimeter', kind: 'REMINDER', note: 'Kalibrasi ringan', done: 0 },
  { id: 4, date: offsetDay(13), title: 'Libur semester', kind: 'HOLIDAY', note: null, done: 0 },
  { id: 5, date: offsetDay(-4), title: 'Simulasi P3K', kind: 'REMINDER', note: 'Selesai', done: 1 },
]
const calendarMonth = (from?: string, to?: string): CalendarMonth => {
  const f = from ?? offsetDay(-(NOW.getDay() + 1))
  const t = to ?? offsetDay(20)
  const inRange = (d: string) => d >= f && d <= t
  return {
    from: f,
    to: t,
    events: CAL_EVENTS.filter((e) => inRange(e.date)),
    expiring: ITEMS.filter((i) => i.expiring_qty > 0 && i.nearest_expiry && inRange(i.nearest_expiry)).map((i) => ({ name: i.name, expired_date: i.nearest_expiry as string, qty_remaining: i.expiring_qty, unit: i.unit })),
    holidays: CAL_EVENTS.filter((e) => e.kind === 'HOLIDAY' && inRange(e.date)).map((e) => ({ date: e.date, note: e.note })),
    today: TODAY,
  }
}

const CONTACTS: EmergencyContact[] = [
  { id: 1, name: 'Puskesmas Kecamatan', role: 'Rujukan', channel: 'CALL', phone: '(022) 555-0100', note: '24 jam', is_active: 1, sort_order: 1 },
  { id: 2, name: 'Ambulans PMI', role: 'Darurat', channel: 'CALL', phone: '118', note: null, is_active: 1, sort_order: 2 },
  { id: 3, name: 'Wali — Kelas 1A', role: 'Wali murid', channel: 'WA', phone: '6281320000001', note: 'Grup kelas', is_active: 1, sort_order: 3 },
]

const NOTIFICATIONS: AppNotification[] = [
  { id: 1, kind: 'WARNING', title: 'Stok Oralit menipis', body: 'Sisa 18 sachet (minimum 10). Sudah masuk daftar belanja.', page: 'inventory', read_at: null, created_at: at(TODAY, '08:40') },
  { id: 2, kind: 'INFO', title: 'Jaga siang berganti', body: 'Fajar Nugroho menggantikan Salma Nabila hari ini.', page: 'duty', read_at: null, created_at: at(TODAY, '11:50') },
  { id: 3, kind: 'SUCCESS', title: 'Backup selesai', body: 'Backup otomatis tersimpan (1,2 MB).', page: null, read_at: at(offsetDay(-1), '17:02'), created_at: at(offsetDay(-1), '17:00') },
  { id: 4, kind: 'WARNING', title: 'Oralit mendekati kadaluarsa', body: '6 sachet kadaluarsa 12 hari lagi.', page: 'inventory', read_at: at(offsetDay(-2), '09:10'), created_at: at(offsetDay(-2), '09:00') },
  { id: 5, kind: 'INFO', title: 'Sanksi ringan dicatat', body: 'Nadia Kirana — terlambat 22 menit.', page: 'duty', read_at: at(offsetDay(-2), '13:30'), created_at: at(offsetDay(-2), '13:05') },
]
const inbox = (): NotifyInbox => ({ unread: NOTIFICATIONS.filter((n) => !n.read_at).length, items: NOTIFICATIONS })

const SESSIONS: Session[] = [
  { id: 1, device_name: 'Tablet-UKS-2', ip_address: '192.168.1.24', connected_at: at(TODAY, '07:02'), last_seen_at: iso(new Date(NOW.getTime() - 40_000)) },
  { id: 2, device_name: 'Laptop-Wakil', ip_address: '192.168.1.31', connected_at: at(TODAY, '07:40'), last_seen_at: iso(new Date(NOW.getTime() - 120_000)) },
]

const AUDITS: AuditLog[] = [
  { id: 1, device_name: 'UKS-Host', action: 'treatment.create', target_table: 'treatments', summary: 'Kunjungan baru: Aisyah Putri (1A) — Demam', created_at: at(TODAY, '07:45') },
  { id: 2, device_name: 'UKS-Host', action: 'duty.scan', target_table: 'attendances', summary: 'Presensi jaga: Aisyah Putri PRESENT', created_at: at(TODAY, '06:58') },
  { id: 3, device_name: 'Tablet-UKS-2', action: 'checklist.save', target_table: 'checklist', summary: 'Ceklis harian disimpan (5/8)', created_at: at(TODAY, '06:56') },
  { id: 4, device_name: 'UKS-Host', action: 'item.save', target_table: 'items', summary: 'Barang diperbarui: Oralit sachet', created_at: at(offsetDay(-1), '14:22') },
  { id: 5, device_name: 'UKS-Host', action: 'shopping.generate', target_table: 'shopping', summary: '3 usulan belanja ditambahkan', created_at: at(offsetDay(-1), '14:30') },
  { id: 6, device_name: 'Laptop-Wakil', action: 'cash.save', target_table: 'cash', summary: 'Pemasukan Iuran UKS Rp100.000', created_at: at(offsetDay(-3), '10:15') },
  { id: 7, device_name: 'UKS-Host', action: 'app.backup', target_table: 'backups', summary: 'Backup otomatis (interval 3 hari)', created_at: at(offsetDay(-1), '17:00') },
  { id: 8, device_name: 'UKS-Host', action: 'license.activate', target_table: 'app_state', summary: 'Lisensi SCHOOL aktif untuk MI Contoh Sejahtera', created_at: '2026-07-20T02:00:00.000Z' },
]

const QUEUE: QueueEntry[] = []

// ---------- cloud ----------
interface MockDevice { id: string; device_name: string; platform: string; role: string; is_revoked: boolean; last_seen_at: string | null; user_email: string | null }
const DEVICES: MockDevice[] = [
  { id: 'dev-01', device_name: 'UKS-Host', platform: 'windows', role: 'supervisor', is_revoked: false, last_seen_at: iso(new Date(NOW.getTime() - 3 * 60_000)), user_email: 'uks.contoh@sekolah.sch.id' },
  { id: 'dev-02', device_name: 'Tablet-UKS-2', platform: 'android', role: 'client', is_revoked: false, last_seen_at: iso(new Date(NOW.getTime() - 41 * 60_000)), user_email: 'uks.contoh@sekolah.sch.id' },
]
interface SyncDiag {
  realtime: { state: string; last_event_secs_ago: number | null }
  last_pull: string
  queue: { pending: number; failed: number; failed_sample: { table_name: string; op: string; error: string }[] }
  conflicts: number
  devices: { device_id: string; device_name: string; updated_at: string }[]
}
const DIAG: SyncDiag = {
  realtime: { state: 'connected', last_event_secs_ago: 12 },
  last_pull: iso(new Date(NOW.getTime() - 25 * 60_000)),
  queue: { pending: 0, failed: 0, failed_sample: [] },
  conflicts: 0,
  devices: DEVICES.map((d) => ({ device_id: d.id, device_name: d.device_name, updated_at: d.last_seen_at ?? '' })),
}
const CONFLICTS: CloudConflicts = { count: 0, items: [] as CloudConflict[] }
const PHOTOS: CloudPhotoInfo = {
  total: 12,
  total_bytes: 1_842_000,
  have: 12,
  have_bytes: 1_842_000,
  pending: 0,
  done: 0,
  failed: 0,
  bytes: 0,
  state: 'idle',
  have_local: 12,
  have_local_bytes: 1_842_000,
  signed_in: true,
  offline: false,
  message: 'Semua foto tersinkron',
}
const RESTORE = { status: 'NONE', finished_at: null, restart: false } as const

// ---------- statistik ----------
const cnt = (rows: [string, number][], unit?: string): Count[] =>
  rows.sort((a, b) => b[1] - a[1]).map(([name, count]) => (unit ? { name, count, unit } : { name, count }))

const complaintsOf = (rows: Treatment[]): Count[] =>
  cnt(Object.entries(rows.reduce<Record<string, number>>((acc, t) => ((acc[t.complaint] = (acc[t.complaint] ?? 0) + 1), acc), {})))

const classesOf = (rows: Treatment[]): Count[] =>
  cnt(Object.entries(rows.reduce<Record<string, number>>((acc, t) => ((acc[t.class_name] = (acc[t.class_name] ?? 0) + 1), acc), {})))

const itemsOf = (rows: Treatment[]): Count[] =>
  cnt(
    Object.entries(
      rows.reduce<Record<string, number>>((acc, t) => {
        for (const raw of (t.items_text ?? '').split(', ')) {
          const m = raw.match(/^(.*?) x/)
          if (m) acc[m[1]] = (acc[m[1]] ?? 0) + 1
        }
        return acc
      }, {}),
    ),
    'unit',
  )

const series14 = () =>
  Array.from({ length: 14 }, (_, k) => {
    const d = offsetDay(k - 13)
    return { date: d, count: TREATMENTS.filter((t) => t.check_in_at.slice(0, 10) === d).length }
  })

const inRange = (rows: Treatment[], from?: string, to?: string): Treatment[] =>
  rows.filter((t) => (!from || t.check_in_at.slice(0, 10) >= from) && (!to || t.check_in_at.slice(0, 10) <= to))

const statsSummary = (a: Args): Stats => {
  const rows = inRange(TREATMENTS, asStr(a.from) || undefined, asStr(a.to) || undefined)
  const low = ITEMS.filter((i) => i.is_low)
  const expiring = ITEMS.filter((i) => i.expiring_qty > 0)
  const expired = ITEMS.filter((i) => i.expired_qty > 0)
  const occupied = TREATMENTS.filter((t) => t.status === 'RESTING').length
  return {
    from: asStr(a.from, offsetDay(-13)),
    to: asStr(a.to, TODAY),
    capacity: { limit: SETTINGS.uks_capacity, occupied, level: occupied >= 6 ? 'HIGH' : occupied >= 3 ? 'MEDIUM' : 'OK' },
    visits: {
      today: TREATMENTS.filter((t) => t.check_in_at.slice(0, 10) === TODAY).length,
      week: TREATMENTS.filter((t) => t.check_in_at.slice(0, 10) >= offsetDay(-6)).length,
      month: TREATMENTS.filter((t) => t.check_in_at.slice(0, 10) >= offsetDay(-29)).length,
      resting: occupied,
    },
    visit_series: series14(),
    top_complaints: complaintsOf(rows),
    top_classes: classesOf(rows),
    top_items: itemsOf(rows),
    inventory: { total: ITEMS.length, asset_value: ITEMS.reduce((s, i) => s + i.stock * i.unit_price, 0), low, expiring, expired },
    duty: { by_status: [
      { status: 'PRESENT', count: 11 },
      { status: 'LATE', count: 2 },
      { status: 'EXCUSED', count: 1 },
      { status: 'SWAPPED', count: 2 },
    ], active_sanctions: SANCTIONS.filter((s) => !s.resolved).length },
    cash: { income: 750000, expense: 287000, balance: 463000 },
  }
}

const statsFull = (a: Args): StatsFull => {
  const from = asStr(a.from, offsetDay(-29))
  const to = asStr(a.to, TODAY)
  const rows = inRange(TREATMENTS, from, to)
  const done = rows.filter((t) => t.status === 'DONE')
  const durs = done.map((t) => t.duration_minutes ?? 0).filter((n) => n > 0)
  const byClass = CLASSES.map((c) => ({ name: c.name, count: rows.filter((t) => t.class_name === c.name).length, students: c.patient_count })).filter((c) => c.count > 0)
  const freqMap = rows.reduce<Record<number, number>>((acc, t) => ((acc[t.patient_id] = (acc[t.patient_id] ?? 0) + 1), acc), {})
  const frequent = Object.entries(freqMap)
    .filter(([, v]) => v >= 2)
    .map(([pid, visits]) => {
      const p = PATIENTS.find((x) => x.id === Number(pid))
      const last = rows.filter((t) => t.patient_id === Number(pid)).at(-1)
      return { patient_id: Number(pid), full_name: p?.full_name ?? '-', class_name: p?.class_name ?? '-', visits, complaints: last?.complaint ?? null, last_visit: last?.check_in_at ?? TODAY, flag_id: null }
    })
    .sort((x, y) => y.visits - x.visits)
  return {
    from,
    to,
    capacity: { limit: SETTINGS.uks_capacity, occupied: rows.filter((t) => t.status === 'RESTING').length, level: 'OK' },
    totals: {
      visits: rows.length,
      patients_served: new Set(rows.map((t) => t.patient_id)).size,
      patients_total: PATIENTS.length,
      resting: rows.filter((t) => t.status === 'RESTING').length,
      rest_done: done.length,
      avg_rest_minutes: durs.length ? Math.round(durs.reduce((s, n) => s + n, 0) / durs.length) : 0,
      longest_rest: durs.length ? Math.max(...durs) : 0,
      flagged: 1,
    },
    by_class: byClass,
    by_hour: Array.from({ length: 10 }, (_, k) => {
      const hour = `0${k + 7}`.slice(-2)
      return { hour: `${hour}:00`, count: rows.filter((t) => t.check_in_at.slice(11, 13) === hour).length }
    }),
    by_weekday: NAMA_HARI.slice(1).concat(NAMA_HARI[0]).map((dow, idx) => ({
      dow,
      count: rows.filter((t) => new Date(t.check_in_at).getDay() === (idx + 1) % 7).length,
    })),
    by_complaint: complaintsOf(rows),
    by_triage: (['RINGAN', 'SEDANG', 'BERAT'] as const).map((tri) => ({ triage: tri, count: rows.filter((t) => t.triage === tri).length })),
    vitals: {
      measured: rows.filter((t) => t.temperature !== null).length,
      spo2_low: rows.filter((t) => t.spo2 !== null && t.spo2 < 95).length,
      fever: rows.filter((t) => t.temperature !== null && t.temperature >= 37.5).length,
      hypertension: rows.filter((t) => t.systolic !== null && t.systolic >= 140).length,
      series: Array.from({ length: 10 }, (_, k) => {
        const d = offsetDay(k - 9)
        const dayRows = rows.filter((t) => t.check_in_at.slice(0, 10) === d && t.spo2 !== null)
        const avg = (sel: (t: Treatment) => number | null) => {
          const vals = dayRows.map(sel).filter((v): v is number => v !== null)
          return vals.length ? Math.round((vals.reduce((s, n) => s + n, 0) / vals.length) * 10) / 10 : null
        }
        return { date: d, spo2_avg: avg((t) => t.spo2), temp_avg: avg((t) => t.temperature), pulse_avg: avg((t) => t.pulse) }
      }),
    },
    referrals: rows.filter((t) => t.referral).map((t) => ({ id: t.id, date: t.check_in_at.slice(0, 10), full_name: t.full_name, class_name: t.class_name, complaint: t.complaint, referral: t.referral as string, triage: t.triage })),
    handlers: [
      { full_name: 'Aisyah Putri', role_title: 'Relawan UKS', count: 9 },
      { full_name: 'Salma Nabila', role_title: 'Relawan UKS', count: 3 },
      { full_name: 'Nadia Kirana', role_title: 'Relawan UKS', count: 2 },
    ],
    medicines: itemsOf(rows),
    frequent,
    duty: { by_status: [{ status: 'PRESENT', count: 43 }, { status: 'LATE', count: 6 }, { status: 'EXCUSED', count: 3 }, { status: 'SWAPPED', count: 5 }], active_sanctions: SANCTIONS.filter((s) => !s.resolved).length },
    treatments: rows.slice(0, 50),
  }
}

const REPORT: Report = {
  from: offsetDay(-29),
  to: TODAY,
  account: ACCOUNT,
  patients: PATIENTS.map((p) => ({ full_name: p.full_name, class_name: p.class_name, qr_code: p.qr_code, allergies: p.allergies, emergency_contact: p.emergency_contact })),
  treatments: TREATMENTS,
  items: ITEMS,
  mutations: ITEM_DETAIL_1.mutations.map((m) => ({ ...m, item_name: 'Paracetamol 500mg tablet', unit: 'tablet', expired_date: offsetDay(21) }))
    .concat(ITEM_DETAIL_2.mutations.map((m) => ({ ...m, item_name: 'Oralit sachet', unit: 'sachet', expired_date: offsetDay(12) }))),
  attendances: [
    { date: TODAY, full_name: 'Aisyah Putri', status: 'PRESENT', scanned_at: at(TODAY, '06:58'), note: null, swap_with_name: null },
    { date: TODAY, full_name: 'Nadia Kirana', status: 'LATE', scanned_at: at(TODAY, '07:22'), note: 'Antre drop-off', swap_with_name: null },
    { date: TODAY, full_name: 'Salma Nabila', status: 'SWAPPED', scanned_at: null, note: 'Digantikan Fajar', swap_with_name: 'Fajar Nugroho' },
    { date: offsetDay(-1), full_name: 'Zahra Amelia', status: 'PRESENT', scanned_at: at(offsetDay(-1), '06:55'), note: null, swap_with_name: null },
    { date: offsetDay(-2), full_name: 'Keisha Anindya', status: 'PRESENT', scanned_at: at(offsetDay(-2), '07:01'), note: null, swap_with_name: null },
  ],
  sanctions: SANCTIONS,
  cash: cashBook(),
  rabs: RABS,
}

// ---------- surat, LPJ, foto ----------
const PDF_B64 =
  'JVBERi0xLjQKMSAwIG9iajw8L1R5cGUvQ2F0YWxvZy9QYWdlcyAyIDAgUj4+ZW5kb2JqCjIgMCBvYmo8PC9UeXBlL1BhZ2VzL0tpZHNbMyAwIFJdL0NvdW50IDE+PmVuZG9iagozIDAgb2JqPDwvVHlwZS9QYWdlL1BhcmVudCAyIDAgUi9NZWRpYUJveFswIDAgNTk1IDg0Ml0vUmVzb3VyY2VzPDwvRm9udDw8L0YxIDQgMCBSPj4+Pi9Db250ZW50cyA1IDAgUj4+ZW5kb2JqCjQgMCBvYmo8PC9UeXBlL0ZvbnQvU3VidHlwZS9UeXBlMS9CYXNlRm9udC9IZWx2ZXRpY2E+PmVuZG9iago1IDAgb2JqPDwvTGVuZ3RoIDkyPj4Kc3RyZWFtCkJUIC9GMSAxNiBUZiA2MCA3ODAgVGQgKE1lZGljYWxQcm8gLSBNb2RlIFByZXZpZXcpIFRqIEVUCjAuNSB3IDYwIDc1MCBtIDUzNSA3NTAgbCBTCmVuZHN0cmVhbQplbmRvYmoKdHJhaWxlcjw8L1Jvb3QgMSAwIFI+PgolJUVPRg=='

const letterDraft = (a: Args) => {
  const t = TREATMENTS.find((x) => x.id === asNum(a.treatment_id, TREATMENTS[0].id)) ?? TREATMENTS[0]
  const kind = asStr(a.kind, 'kegiatan')
  return {
    treatment_id: t.id,
    kind,
    student_name: t.full_name,
    class_name: t.class_name,
    complaint: t.complaint,
    action_note: t.action_note ?? 'Istirahat di ruang UKS',
    entered_at: t.check_in_at,
    exited_at: t.check_out_at ?? iso(NOW),
    destination: kind === 'rujukan' ? 'Puskesmas Kecamatan' : 'Orang Tua/Wali',
    officer_name: 'Aisyah Putri (Relawan Jaga)',
    advisor_name: ACCOUNT.advisor_name ?? '',
    notes: 'Dibuat pada mode preview — isi contoh.',
    school_name: SEKOLAH,
    academic_year: TAHUN_AJARAN,
  }
}

/** Placeholder foto: kartu palang merah (SVG inline, tanpa aset eksternal & tanpa hex literal). */
const PHOTO_URL =
  'data:image/svg+xml;base64,' +
  btoa(
    `<svg xmlns="http://www.w3.org/2000/svg" width="96" height="96"><rect width="96" height="96" rx="12" fill="rgb(246 247 249)"/><rect x="40" y="18" width="16" height="60" rx="5" fill="rgb(200 16 46)"/><rect x="18" y="40" width="60" height="16" rx="5" fill="rgb(200 16 46)"/></svg>`,
  )

// ---------- daftar handler: satu entri per perintah inti ----------
const HANDLERS: Record<string, Handler> = {
  // status & bootstrap
  'app.status': () => STATUS,
  bootstrap: () => BOOT,
  'app.update': () => null,
  'app.host_start': () => STATUS,
  'app.host_stop': () => STATUS,
  'app.login': () => STATUS,
  'app.logout': () => STATUS,
  'app.register': () => STATUS,
  'app.connect': () => STATUS,
  'app.set_device_name': () => STATUS,
  'account.change_password': () => ({}),
  'account.update': () => ({}),
  'license.activate': () => LICENSE,

  // kelas & sesi & audit
  'class.list': () => CLASSES,
  'class.save': () => ({}),
  'class.delete': () => ({}),
  'class.import': () => ({}),
  'session.list': () => SESSIONS,
  'session.kick': () => ({}),
  'session.login': () => ({}),
  'audit.list': () => AUDITS,

  // antrean LAN
  'queue.list': () => QUEUE,
  'queue.retry': () => ({}),
  'queue.discard': () => ({}),

  // pasien & kunjungan
  'patient.list': (a) => {
    const q = asStr(a.search).toLowerCase()
    const cls = asNum(a.class_id, 0)
    return PATIENTS.filter((p) => (!cls || p.class_id === cls) && (!q || p.full_name.toLowerCase().includes(q) || (p.qr_code ?? '').includes(q)))
  },
  'patient.detail': (a) => patientDetail(asNum(a.id, 1)),
  'patient.by_qr': (a) => PATIENTS.find((p) => p.qr_code === asStr(a.qr)) ?? null,
  'patient.save': () => ({}),
  'patient.delete': () => ({}),
  'treatment.list': (a) => {
    const status = asStr(a.status)
    const q = asStr(a.search).toLowerCase()
    const limit = asNum(a.limit, 0)
    let rows = TREATMENTS
    if (status) rows = rows.filter((t) => t.status === status)
    if (q) rows = rows.filter((t) => t.full_name.toLowerCase().includes(q) || t.complaint.toLowerCase().includes(q))
    rows = [...rows].sort((x, y) => y.check_in_at.localeCompare(x.check_in_at))
    return limit ? rows.slice(0, limit) : rows
  },
  'treatment.create': () => ({}),
  'treatment.update': () => ({}),
  'treatment.checkout': () => ({}),
  'treatment.delete': () => ({}),

  // relawan & piket & sanksi
  'volunteer.list': () => VOLUNTEERS,
  'volunteer.detail': (a) => volunteerDetail(asNum(a.id, 1)),
  'volunteer.save': () => ({}),
  'volunteer.delete': () => ({}),
  'duty.day': (a) => dutyDay(asStr(a.date) || undefined),
  'duty.rekap': () => REKAP,
  'duty.scan': (a) => {
    const qr = asStr(a.qr)
    const v = VOLUNTEER_LINKS.find((x) => PATIENTS.find((p) => p.id === x.patient_id)?.qr_code === qr) ?? VOLUNTEER_LINKS[0]
    return { full_name: v.full_name, status: 'PRESENT' as const }
  },
  'duty.mark': () => ({}),
  'duty.holiday': () => ({}),
  'sanction.list': () => SANCTIONS,
  'sanction.resolve': () => ({}),
  'sanction.reset': () => ({}),

  // ceklis harian
  'checklist.today': () => CHECKLIST,
  'checklist.save': () => ({}),

  // inventaris & belanja & foto
  'item.list': (a) => {
    const q = asStr(a.search).toLowerCase()
    const cat = asStr(a.category)
    return ITEMS.filter((i) => (!q || i.name.toLowerCase().includes(q)) && (!cat || i.category === cat))
  },
  'item.detail': (a) => itemDetail(asNum(a.id, 1)),
  'item.save': () => ({}),
  'item.delete': () => ({}),
  'photo.get': () => PHOTO_URL,
  'shopping.list': () => SHOPPING,
  'shopping.save': () => ({}),
  'shopping.remove': () => ({}),
  'shopping.done': () => ({}),
  'shopping.generate': () => ({ added: 3 }),
  'shopping.to_rab': () => ({}),

  // kas & RAB
  'cash.list': () => cashBook(),
  'cash.save': () => ({}),
  'cash.delete': () => ({}),
  'rab.list': () => RABS,
  'rab.save': () => ({}),
  'rab.delete': () => ({}),
  'rab.status': () => ({}),
  'rab.realize': () => ({}),

  // aset medis
  'asset.list': () => ASSETS,
  'asset.save': () => ({}),
  'asset.delete': () => ({}),
  'asset.adjust': () => ({}),

  // kalender & kontak & notifikasi
  'calendar.list': (a) => calendarMonth(asStr(a.from) || undefined, asStr(a.to) || undefined),
  'calendar.save': () => ({}),
  'calendar.delete': () => ({}),
  'calendar.toggle': () => ({}),
  'contact.list': () => CONTACTS,
  'contact.save': () => ({}),
  'contact.delete': () => ({}),
  'notify.list': () => inbox(),
  'notify.read': () => ({}),
  'notify.sync': () => ({ ...inbox(), created: [] }),

  // statistik & laporan
  'stats.summary': (a) => statsSummary(a),
  'stats.full': (a) => statsFull(a),
  'stats.report': () => REPORT,
  'lpj_pdf': () => ({ name: `LPJ-${TODAY}.pdf`, data: PDF_B64 }),
  'lpj_xlsx': () => ({ name: `LPJ-${TODAY}.xlsx`, data: PDF_B64 }),

  // surat
  'letters.compose': (a) => letterDraft(a),
  'letters.save': () => ({ id: 1 }),
  'letters.pdf': () => ({ name: `surat-${TODAY}.pdf`, data: PDF_B64 }),

  // cloud
  'cloud.ping': () => ({ ok: true, ms: 38 }),
  'cloud.diag': () => DIAG,
  'cloud.devices': () => DEVICES,
  'cloud.photos': () => PHOTOS,
  'cloud.conflicts': () => CONFLICTS,
  'cloud.conflicts_clear': () => ({}),
  'cloud.queue_list': () => QUEUE,
  'cloud.queue_retry': () => ({}),
  'cloud.queue_discard': () => ({}),
  'cloud.retry_failed': () => ({}),
  'cloud.pair': () => ({ token: 'preview-mock-token-v1', expires_at: iso(new Date(NOW.getTime() + 86400_000)) }),
  'cloud.revoke': () => ({}),
  'cloud.pull': () => ({}),
  'cloud.activate': () => STATUS,
  'cloud.claim': () => STATUS,
  'cloud.logout': () => STATUS,
  'cloud.refresh': () => STATUS,
  'cloud.restore_state': () => RESTORE,
  'cloud.restore_begin': () => ({}),
  'cloud.restore_push': () => ({}),
  'cloud.restore_end': () => ({}),
  'cloud.restore_clear': () => ({}),

  // setelan
  'settings.set': () => ({}),
}

/** Semua perintah yang dijawab mode preview (untuk pengujian cakupan). */
export const MOCK_COMMANDS = Object.keys(HANDLERS)

/** Panggilan IPC palsu — bentuk & kesalahan sama seperti `call` biasa. */
export async function mockCall<T>(cmd: string, args: object = {}): Promise<T> {
  const a: Args = args as Args
  const handler = HANDLERS[cmd]
  if (!handler) {
    const err: CoreError = { kind: 'business', message: `Perintah "${cmd}" belum tersedia di mode preview` }
    throw err
  }
  // Jeda kecil supaya skeleton loading terlihat natural di preview (total tetap ringan).
  await new Promise((r) => setTimeout(r, 15 + Math.random() * 25))
  return handler(a) as T
}

/** Mode preview tidak punya event nyata — langganan jadi no-op. */
export function mockOnEvent(): () => void {
  return () => {}
}
