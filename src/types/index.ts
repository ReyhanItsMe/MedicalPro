// Kontrak payload; harus selalu cocok dengan src-tauri/src/commands dan src-tauri/src/db.
export type Id = number
export type SchoolLevel = 'SD' | 'MI' | 'SMP' | 'MTS' | 'SMA' | 'SMK' | 'MA' | 'KULIAH'
export type Mode = 'none' | 'host' | 'client'

export type LicenseTier = 'NONE' | 'PMR' | 'SCHOOL'

export interface LicenseStatus {
  active: boolean
  tier: LicenseTier
  school: string | null
  issued_at: string | null
  id: string | null
  /** Alasan lisensi ditolak (mis. nama sekolah Akun Pusat berubah). */
  reason?: string | null
}

export interface CloudInfo {
  signed_in: boolean
  email?: string | null
  school_id?: string | null
  role?: 'supervisor' | 'client' | null
  plan?: string | null
  status?: 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'NONE'
  cloud_active?: boolean
  in_grace?: boolean
  can_write?: boolean
  starts_at?: string | null
  expires_at?: string | null
  grace_until?: string | null
  days_left?: number
  grace_days_left?: number
}

export interface CloudPhotoInfo {
  /** Jumlah foto yang tersedia di Server Pusat. */
  total: number
  /** Total ukuran foto di Server Pusat (byte). */
  total_bytes: number
  /** Jumlah foto yang sudah ada di perangkat ini. */
  have: number
  have_bytes: number
  /** Foto yang belum diunduh. */
  pending: number
  /** Kemajuan unduhan berjalan. */
  done: number
  failed: number
  bytes: number
  state: 'idle' | 'running' | 'paused'
  have_local: number
  have_local_bytes: number
  signed_in: boolean
  offline?: boolean
  message?: string
}

export interface CloudConflict {
  tabel: string
  label: string
  local_at: string | null
  server_at: string | null
}

export interface CloudConflicts {
  count: number
  items: CloudConflict[]
}

export interface AppStatus {
  mode: Mode
  cloud_enabled?: boolean
  cloud_state?: 'ACTIVE' | 'GRACE' | 'EXPIRED' | 'NONE'
  cloud_days_left?: number
  pending_sync?: number
  /** Baris antrean yang menyerah setelah beberapa percobaan (perlu kirim ulang). */
  sync_failed?: number
  cloud?: CloudInfo
  /** Ada pemulihan data dari Akun Pusat yang belum diunduh ulang perangkat ini. */
  cloud_restore_pending?: string | null
  /** Akun Pusat sedang memulihkan data (perangkat ini menunggu). */
  restore_running?: boolean
  device_name: string
  /** Persetujuan legal sudah tersimpan di perangkat ini (sekali per instalasi). */
  terms_ok?: boolean
  local_account: { school_name: string; username: string } | null
  /** Jumlah sesi LAN yang masih hidup (membedakan Host Tunggal vs LAN aktif). */
  lan_clients?: number
  /** Mode jaringan terpilih (LAN/HOTSPOT/WIFI/CLOUD) untuk label pill status. */
  network_mode?: string
  server: { running: boolean; port: number | null; ips: string[] }
  remote: { ip: string; port: number; username: string; school_name: string } | null
  connected: boolean
  queue_count: number
  license: LicenseStatus
}
export interface Account {
  school_name: string
  school_level: SchoolLevel
  username: string
  academic_year: string
  advisor_name: string | null
  created_at: string
}
export interface SettingsMap {
  /** Waktu terakhir perangkat ini berhasil menyinkronkan data ke Cloud. */
  cloud_synced_at?: string
  sanction_light_text: string
  sanction_medium_text: string
  sanction_heavy_text: string
  sanction_reset_period: 'monthly' | 'semester' | 'manual'
  expiry_warning_days: number
  rest_limit_minutes: number
  uks_capacity: number
  late_after_minutes: number
  absent_after_minutes: number
  backup_interval_days: number
  network_mode: 'LAN' | 'HOTSPOT' | 'WIFI' | 'CLOUD'
  host_port: number
  last_backup_at: string
}
export interface SchoolClass { id: Id; name: string; grade: string | null; patient_count: number; homeroom_name?: string; homeroom_phone?: string }
/** Draf surat dari data kunjungan (letters.compose). */
export interface LetterDraft {
  treatment_id: number
  kind: string
  student_name: string
  class_name: string
  complaint: string
  action_note: string
  entered_at: string
  exited_at: string
  destination: string
  officer_name: string
  advisor_name: string
  notes: string
  school_name?: string
  academic_year?: string
}
export interface ChecklistToday {
  date: string
  items: Record<string, boolean>
  notes: string
  checked_by: string
  created_at: string | null
}
export interface ShoppingItem {
  id: Id
  inventory_item_id: Id | null
  source: 'low_stock' | 'expiry' | 'manual'
  name: string
  qty: number
  unit: string
  est_price: number
  note: string
  done: 0 | 1
}
export interface ShoppingList { items: ShoppingItem[]; est_total: number }
export interface RekapRow {
  id: Id
  full_name: string
  grade_level: string | null
  hadir: number
  pengganti: number
  digantikan: number
  telat: number
  ijin: number
  alfa: number
  jam: number
  poin: number
}
export interface Bootstrap {
  /** `null` bila perangkat ini belum punya akun sekolah (mis. Client Cloud yang baru terhubung). */
  account: Account | null
  settings: SettingsMap
  classes: SchoolClass[]
  categories: string[]
  license?: LicenseStatus
}

export interface Item {
  id: Id
  name: string
  category: string
  unit: string
  conversion_note: string | null
  unit_price: number
  min_stock: number
  photo_path: string | null
  notes: string | null
  stock: number
  usable: number
  expired_qty: number
  expiring_qty: number
  nearest_expiry: string | null
  is_low: boolean
}
export interface Batch { id: Id; batch_code: string | null; qty_remaining: number; expired_date: string | null; received_at: string }
export type MutationType = 'IN' | 'OUT' | 'ADJUST' | 'RAB' | 'DISPOSE'
export interface Mutation { id: Id; type: MutationType; qty: number; note: string | null; batch_code: string | null; created_at: string }
export interface ItemDetail { batches: Batch[]; mutations: Mutation[] }

export interface Patient {
  id: Id
  qr_code: string | null
  full_name: string
  class_id: Id
  class_name: string
  allergies: string | null
  emergency_contact: string | null
  /** Nomor WhatsApp orang tua/wali untuk fitur kabar cepat. */
  wali_phone: string | null
  blood_type: string | null
  medical_notes: string | null
  volunteer_id: Id | null
}
export interface Treatment {
  id: Id
  patient_id: Id
  full_name: string
  class_name: string
  allergies: string | null
  emergency_contact: string | null
  wali_phone?: string | null
  complaint: string
  action_note: string | null
  check_in_at: string
  check_out_at: string | null
  duration_minutes: number | null
  status: 'RESTING' | 'DONE'
  created_by_device: string
  items_text: string | null
  blood_type?: string | null
  // Tanda vital (opsional) — dipakai untuk analisis dan rujukan.
  spo2: number | null
  systolic: number | null
  diastolic: number | null
  pulse: number | null
  temperature: number | null
  respiration: number | null
  triage: Triage | null
  referral: string | null
  vitals_note: string | null
  handlers_text: string | null
  handler_ids: string | null
}
export type Triage = 'RINGAN' | 'SEDANG' | 'BERAT'
export interface PatientDetail { patient: Patient; treatments: Treatment[] }

export type AttendanceStatus = 'PRESENT' | 'LATE' | 'EXCUSED' | 'SWAPPED' | 'ABSENT'
export interface RosterEntry {
  volunteer_id: Id
  full_name: string
  start_time: string
  end_time: string
  replaces: string | null
  status: AttendanceStatus | null
  scanned_at: string | null
  note: string | null
  swap_with_name: string | null
  absence_count: number
}
export interface DutyDay { date: string; day_of_week: number; is_holiday: boolean; period_key: string; roster: RosterEntry[] }
export interface Schedule { day_of_week: number; start_time: string; end_time: string }
export interface Volunteer {
  id: Id
  patient_id: Id | null
  qr_code: string | null
  full_name: string
  class_name: string | null
  whatsapp: string | null
  photo_path: string | null
  role_title: string | null
  grade_level: string | null
  is_advisor: 0 | 1
  advisor_note: string | null
  joined_at: string | null
  notes: string | null
  schedules: Schedule[]
}
/** Baris ringkas `volunteer.list` yang dipakai untuk menautkan data siswa ↔ relawan. */
export interface VolunteerLink {
  id: Id
  patient_id: Id | null
  full_name: string
  is_active: 0 | 1
}

export interface VolunteerDetail {
  volunteer: Volunteer
  schedules: Schedule[]
  attendance: { status: AttendanceStatus; count: number }[]
  handled: { id: Id; check_in_at: string; complaint: string; full_name: string; patient_id: Id }[]
}
export type ContactChannel = 'WA' | 'CALL'
export interface EmergencyContact {
  id: Id
  name: string
  role: string | null
  channel: ContactChannel
  phone: string
  note: string | null
  is_active: 0 | 1
  sort_order: number
}
export type SanctionLevel = 'LIGHT' | 'MEDIUM' | 'HEAVY'
export interface Sanction {
  id: Id
  volunteer_id: Id
  full_name: string
  period_key: string
  absence_count: number
  level: SanctionLevel
  sanction_text: string
  resolved: 0 | 1
  created_at: string
}

export interface CashTx {
  id: Id
  type: 'INCOME' | 'EXPENSE'
  category: string
  amount: number
  description: string | null
  date: string
  ref_rab_id: Id | null
  balance: number
}
export interface CashSummary { income: number; expense: number; balance: number }
export interface CashBook extends CashSummary { transactions: CashTx[] }
export interface RabItem {
  id?: Id
  item_id: Id | null
  item_name: string
  category: string
  unit: string
  qty: number
  unit_price: number
}
export type RabStatus = 'DRAFT' | 'APPROVED' | 'REALIZED'
export interface Rab { id: Id; title: string; status: RabStatus; total_amount: number; created_at: string; realized_at: string | null; items: Required<RabItem>[] }

export interface Count { name: string; count: number; unit?: string }
export interface Stats {
  from: string
  to: string
  capacity: Capacity
  visits: { today: number; week: number; month: number; resting: number }
  visit_series: { date: string; count: number }[]
  top_complaints: Count[]
  top_classes: Count[]
  top_items: Count[]
  inventory: { total: number; asset_value: number; low: Item[]; expiring: Item[]; expired: Item[] }
  duty: { by_status: { status: AttendanceStatus; count: number }[]; active_sanctions: number }
  cash: CashSummary
}
export interface Capacity { limit: number; occupied: number; level: 'OK' | 'MEDIUM' | 'HIGH' }
export interface StatsFull {
  from: string
  to: string
  capacity: Capacity
  totals: {
    visits: number
    patients_served: number
    patients_total: number
    resting: number
    rest_done: number
    avg_rest_minutes: number
    longest_rest: number
    flagged: number
  }
  by_class: { name: string; count: number; students: number }[]
  by_hour: { hour: string; count: number }[]
  by_weekday: { dow: string; count: number }[]
  by_complaint: Count[]
  by_triage: { triage: Triage | 'BELUM'; count: number }[]
  vitals: {
    measured: number
    spo2_low: number
    fever: number
    hypertension: number
    series: { date: string; spo2_avg: number | null; temp_avg: number | null; pulse_avg: number | null }[]
  }
  referrals: { id: Id; date: string; full_name: string; class_name: string; complaint: string; referral: string; triage: Triage | null }[]
  handlers: { full_name: string; role_title: string; count: number }[]
  medicines: Count[]
  frequent: {
    patient_id: Id
    full_name: string
    class_name: string
    visits: number
    complaints: string | null
    last_visit: string
    flag_id: Id | null
  }[]
  duty: { by_status: { status: AttendanceStatus; count: number }[]; active_sanctions: number }
  treatments: Treatment[]
  patients?: never
}
export interface PatientFlag {
  id: Id
  patient_id: Id
  kind: 'DOCTOR' | 'OBSERVE' | 'ALLERGY' | 'OTHER'
  note: string | null
  created_at: string
  cleared_at: string | null
  full_name: string
  class_name: string
}
export interface Report {
  from: string
  to: string
  account: Account
  patients: Pick<Patient, 'full_name' | 'class_name' | 'qr_code' | 'allergies' | 'emergency_contact'>[]
  treatments: Treatment[]
  items: Item[]
  mutations: (Mutation & { item_name: string; unit: string; expired_date: string | null })[]
  attendances: { date: string; full_name: string; status: AttendanceStatus; scanned_at: string | null; note: string | null; swap_with_name: string | null }[]
  sanctions: Sanction[]
  cash: CashBook
  rabs: Rab[]
}

export interface MedicalAsset {
  id: Id
  name: string
  kind: 'OKSIGEN' | 'ALAT' | 'LAIN'
  qty: number
  unit: string
  min_qty: number
  capacity_note: string | null
  location: string | null
  note: string | null
  last_checked_at: string | null
  updated_at: string
  status: 0 | 1 | 2
}
export interface CalendarEvent {
  id: Id
  date: string
  title: string
  kind: 'HOLIDAY' | 'REMINDER'
  note: string | null
  done: 0 | 1
}
export interface CalendarMonth {
  from: string
  to: string
  events: CalendarEvent[]
  expiring: { name: string; expired_date: string; qty_remaining: number; unit: string }[]
  holidays: { date: string; note: string | null }[]
  today: string
}
export type NotifyKind = 'WARNING' | 'INFO' | 'SUCCESS'
export interface AppNotification {
  id: Id
  kind: NotifyKind
  title: string
  body: string | null
  page: string | null
  read_at: string | null
  created_at: string
}
export interface NotifyInbox {
  unread: number
  items: AppNotification[]
  created?: { title: string; body: string }[]
}
export interface Session { id: Id; device_name: string; ip_address: string; connected_at: string; last_seen_at: string }
export interface AuditLog { id: Id; device_name: string; action: string; target_table: string; summary: string; created_at: string }
export interface QueueEntry { id: Id; cmd: string; args: string; created_at: string; status: 'PENDING' | 'FAILED'; error: string | null }

export type CoreEvent =
  | { type: 'changed'; table: string }
  | { type: 'status' }
  | { type: 'kicked'; message?: string }
  | { type: 'session_revoked'; message?: string }
  | { type: 'cloud_locked'; cloud_state: 'GRACE' | 'EXPIRED'; message: string }
  | { type: 'cloud_local_fallback'; cloud_state: 'GRACE' | 'EXPIRED'; message: string }
  | { type: 'absent'; count: number }
  | { type: 'notify'; items: { title: string; body: string }[] }
  | { type: 'sync_error'; message: string }
  | { type: 'photos' }
  | { type: 'update'; update: { version: string; current: string; download_url: string; changelog: string } }
  | { type: 'error'; message: string }
export interface CoreError { kind: 'business' | 'network' | 'unauthorized' | 'internal'; message: string }
export interface Queued { queued: true }
