/**
 * Akses Online (Cloud) MedicalPro — klien ringan Supabase berbasis `fetch`.
 *
 * Hanya kunci *publishable* yang dipakai; seluruh izin ditegakkan RLS di server
 * sehingga kunci ini aman berada di dalam aplikasi. Sesi (access + refresh
 * token) disimpan di `localStorage` perangkat, jadi relawan tidak perlu login
 * ulang tiap membuka aplikasi.
 *
 * Dipakai oleh halaman `CloudPage`: login akun sekolah, gabung pakai kode
 * lisensi, pendaftaran perangkat, baca/tulis pasien & kunjungan langsung ke
 * cloud tanpa Akun Pusat (Host) lokal.
 */
export const CLOUD_URL = 'https://wzvdlkjeimocececclsy.supabase.co'
export const CLOUD_KEY = 'sb_publishable_WhBG-iog8lwSKOHVg4_o5g_KClpOvYl'

const SESSION_KEY = 'medpro.cloud.session'

export type CloudRole = 'OWNER' | 'ADVISOR' | 'VOLUNTEER'
export type CloudPlatform = 'ANDROID' | 'WINDOWS' | 'LINUX' | 'MACOS' | 'WEB'
export type CloudTier = 'SCHOOL' | 'PMR'

export interface CloudSession {
  access_token: string
  refresh_token: string
  /** Epoch milidetik. */
  expires_at: number
  user_id: string
  email: string
}

export interface CloudDevice {
  id?: string
  name: string
  platform: string
  role: string
  last_seen_at: string | null
}

export interface CloudBootstrap {
  school_id: string
  school_name: string
  level: string
  role: CloudRole
  cloud_plan: string
  license_tier: string
  settings: Record<string, string>
  devices: CloudDevice[]
}

export interface CloudPatient {
  id: string
  full_name: string
  qr_code: string | null
  class_id: string | null
  class_name: string
  allergies: string | null
  emergency_contact: string | null
  blood_type: string | null
  medical_notes: string | null
  created_at?: string
}

export interface CloudTreatment {
  id: string
  patient_id: string
  full_name: string
  complaint: string
  action_note: string | null
  check_in_at: string
  check_out_at: string | null
  status: string
  triage: string | null
  created_by_device: string | null
}

export interface CloudClass {
  id: string
  name: string
}

/** Kesalahan dari cloud, sudah berbahasa Indonesia dan membawa kode Postgres. */
export class CloudError extends Error {
  code?: string
  constructor(message: string, code?: string) {
    super(message)
    this.name = 'CloudError'
    this.code = code
  }
}

const FRIENDLY: Record<string, string> = {
  invalid_credentials: 'Email atau password salah.',
  email_not_confirmed: 'Email belum dikonfirmasi.',
  user_already_exists: 'Email ini sudah terdaftar. Coba masuk.',
  weak_password: 'Password terlalu lemah (minimal 6 karakter).',
  over_email_send_rate_limit: 'Terlalu banyak percobaan. Tunggu sebentar.',
  PGRST116: 'Data tidak ditemukan.',
  '23505': 'Data ini sudah ada.',
  '42501': 'Akun ini tidak punya izin untuk aksi tersebut.',
  '22023': 'Permintaan belum bisa diproses. Periksa kode atau data yang diisi.',
  '42P01': 'Tabel cloud belum siap. Jalankan migrasi Supabase.',
}

const BY_MESSAGE: [RegExp, string][] = [
  [/already registered/i, 'Email ini sudah terdaftar. Silakan masuk.'],
  [/invalid login credentials/i, 'Email atau password salah.'],
  [/email not confirmed/i, 'Email belum dikonfirmasi. Cek kotak masuk.'],
  [/password should be at least/i, 'Password terlalu pendek (minimal 6 karakter).'],
  [/for security purposes/i, 'Terlalu banyak percobaan masuk. Tunggu sebentar.'],
  [/kode lisensi tidak aktif/i, 'Kode lisensi belum diaktifkan OWNER sekolah.'],
]

const toCloudError = (body: unknown, status: number): CloudError => {
  const b = (body ?? {}) as { message?: string; msg?: string; code?: string; error?: string; error_description?: string }
  const raw = b.message ?? b.msg ?? b.error_description ?? b.error ?? `Cloud menolak permintaan (HTTP ${status})`
  const code = b.code
  const byText = BY_MESSAGE.find(([re]) => re.test(raw))?.[1]
  return new CloudError(FRIENDLY[code ?? ''] ?? FRIENDLY[b.error ?? ''] ?? byText ?? raw, code ?? b.error)
}

const offline = () =>
  new CloudError('Tidak ada koneksi internet. Akses Online butuh jaringan; data lokal tetap aman.')

async function request<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers)
  headers.set('apikey', CLOUD_KEY)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  let res: Response
  try {
    res = await fetch(`${CLOUD_URL}${path}`, { ...init, headers })
  } catch {
    throw offline()
  }
  if (res.status === 204) return undefined as T
  const text = await res.text()
  const body = text ? JSON.parse(text) : null
  if (!res.ok) throw toCloudError(body, res.status)
  return body as T
}

/* ------------------------------------------------------------------ sesi */

export function loadSession(): CloudSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const s = JSON.parse(raw) as CloudSession
    return s.access_token && s.refresh_token ? s : null
  } catch {
    return null
  }
}

export function saveSession(s: CloudSession | null) {
  if (!s) localStorage.removeItem(SESSION_KEY)
  else localStorage.setItem(SESSION_KEY, JSON.stringify(s))
}

interface AuthPayload {
  access_token?: string
  refresh_token?: string
  expires_in?: number
  user?: { id: string; email?: string }
}

const toSession = (p: AuthPayload, email: string): CloudSession => {
  if (!p.access_token || !p.refresh_token) throw new CloudError('Server tidak mengirim token sesi.')
  return {
    access_token: p.access_token,
    refresh_token: p.refresh_token,
    expires_at: Date.now() + (p.expires_in ?? 3600) * 1000,
    user_id: p.user?.id ?? '',
    email: p.user?.email ?? email,
  }
}

export async function signIn(email: string, password: string): Promise<CloudSession> {
  const payload = await request<AuthPayload>('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), password }),
  })
  const s = toSession(payload, email.trim())
  saveSession(s)
  return s
}

export async function signUp(email: string, password: string): Promise<CloudSession> {
  await request<AuthPayload>('/auth/v1/signup', {
    method: 'POST',
    body: JSON.stringify({ email: email.trim(), password }),
  })
  // Auto-confirm aktif di project ini, jadi langsung masuk.
  return signIn(email, password)
}

export async function signOut(session: CloudSession | null): Promise<void> {
  try {
    if (session) await request('/auth/v1/logout', { method: 'POST' }, session.access_token)
  } catch {
    // Token kedaluwarsa / offline: sesi lokal tetap dibersihkan.
  }
  saveSession(null)
}

/** Memperbarui token bila hampir kedaluwarsa; null bila sesi sudah tidak sah. */
export async function freshSession(): Promise<CloudSession | null> {
  const s = loadSession()
  if (!s) return null
  if (s.expires_at - Date.now() > 60_000) return s
  try {
    const payload = await request<AuthPayload>('/auth/v1/token?grant_type=refresh_token', {
      method: 'POST',
      body: JSON.stringify({ refresh_token: s.refresh_token }),
    })
    const next = toSession(payload, s.email)
    saveSession(next)
    return next
  } catch {
    saveSession(null)
    return null
  }
}

async function authed<T>(fn: (token: string) => Promise<T>): Promise<T> {
  const s = await freshSession()
  if (!s) throw new CloudError('Sesi berakhir. Silakan masuk lagi.', '401')
  try {
    return await fn(s.access_token)
  } catch (e) {
    if (e instanceof CloudError && e.code === '401') {
      saveSession(null)
      throw new CloudError('Sesi berakhir. Silakan masuk lagi.', '401')
    }
    throw e
  }
}

/* ------------------------------------------------------- RPC & tabel cloud */

const rpc = <T>(name: string, args: object = {}) =>
  authed((t) =>
    request<T>(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) }, t),
  )

const get = <T>(path: string) => authed((t) => request<T>(`/rest/v1/${path}`, { method: 'GET' }, t))

const post = <T>(path: string, rows: object) =>
  authed((t) =>
    request<T>(`/rest/v1/${path}`, {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(rows),
    }, t),
  )

/**
 * Ringkasan sekolah + peran + perangkat. Mengembalikan null bila akun belum
 * tergabung ke sekolah mana pun (server menandainya dengan kode 22023).
 */
export async function bootstrap(): Promise<CloudBootstrap | null> {
  try {
    const res = await rpc<CloudBootstrap | null>('client_bootstrap')
    return res && res.school_id ? res : null
  } catch (e) {
    if (e instanceof CloudError && (e.code === '22023' || /belum terhubung/i.test(e.message))) return null
    throw e
  }
}

export const registerDevice = (name: string, platform: CloudPlatform) =>
  rpc<CloudDevice>('register_device', { p_device_name: name.trim(), p_platform: platform })

export const createSchool = (name: string, level: string, city: string, advisor: string, year: string) =>
  rpc<string>('create_school', {
    p_name: name.trim(),
    p_level: level,
    p_city: city.trim(),
    p_advisor: advisor.trim(),
    p_academic_year: year.trim(),
  })

export const joinSchool = (code: string) =>
  rpc<string>('join_school_with_code', { p_code: code.trim() })

export const activateLicense = (code: string, tier: CloudTier, licenseId?: string) =>
  rpc<string>('activate_license', {
    p_code: code.trim(),
    p_tier: tier,
    p_license_id: licenseId ?? null,
  })

const eq = (v: string) => encodeURIComponent(v)

export const listPatients = (schoolId: string) =>
  get<Record<string, unknown>[]>(
    `patients?select=id,full_name,qr_code,class_id,allergies,emergency_contact,blood_type,medical_notes,created_at` +
      `&school_id=eq.${eq(schoolId)}&deleted_at=is.null&order=full_name.asc&limit=300`,
  ).then((rows) => rows.map((r) => ({ ...r, class_name: '' }) as unknown as CloudPatient))

export const listClasses = (schoolId: string) =>
  get<CloudClass[]>(
    `classes?select=id,name&school_id=eq.${eq(schoolId)}&deleted_at=is.null&order=name.asc`,
  )

export const createClass = (schoolId: string, name: string) =>
  post<CloudClass[]>('classes', { school_id: schoolId, name: name.trim() })

export interface NewPatient {
  full_name: string
  class_id: string | null
  qr_code: string | null
  blood_type: string | null
  allergies: string | null
  emergency_contact: string | null
  medical_notes: string | null
}

export const createPatient = (schoolId: string, p: NewPatient) =>
  post<CloudPatient[]>('patients', {
    school_id: schoolId,
    full_name: p.full_name.trim(),
    class_id: p.class_id,
    qr_code: p.qr_code?.trim() ? p.qr_code.trim() : null,
    blood_type: p.blood_type?.trim() ? p.blood_type.trim() : null,
    allergies: p.allergies?.trim() ? p.allergies.trim() : null,
    emergency_contact: p.emergency_contact?.trim() ? p.emergency_contact.trim() : null,
    medical_notes: p.medical_notes?.trim() ? p.medical_notes.trim() : null,
  })

interface RawTreatment {
  id: string
  patient_id: string
  complaint: string
  action_note: string | null
  check_in_at: string
  check_out_at: string | null
  status: string
  triage: string | null
  created_by_device: string | null
  patients?: { full_name: string } | null
}

export const listTreatments = (schoolId: string, limit = 50) =>
  get<RawTreatment[]>(
    `treatments?select=id,patient_id,complaint,action_note,check_in_at,check_out_at,status,triage,created_by_device,patients(full_name)` +
      `&school_id=eq.${eq(schoolId)}&deleted_at=is.null&order=check_in_at.desc&limit=${limit}`,
  ).then((rows) =>
    rows.map((r) => ({
      id: r.id,
      patient_id: r.patient_id,
      full_name: r.patients?.full_name ?? 'Pasien',
      complaint: r.complaint,
      action_note: r.action_note,
      check_in_at: r.check_in_at,
      check_out_at: r.check_out_at,
      status: r.status,
      triage: r.triage,
      created_by_device: r.created_by_device,
    })),
  )

export interface NewTreatment {
  patient_id: string
  complaint: string
  action_note: string | null
  triage: string | null
  device: string
}

export const createTreatment = (schoolId: string, t: NewTreatment) =>
  post<RawTreatment[]>('treatments', {
    school_id: schoolId,
    patient_id: t.patient_id,
    complaint: t.complaint.trim(),
    action_note: t.action_note?.trim() ? t.action_note.trim() : null,
    triage: t.triage,
    status: 'RESTING',
    check_in_at: new Date().toISOString(),
    created_by_device: t.device,
  })

export const listDevices = (schoolId: string) =>
  get<{ id: string; device_name: string; platform: string; device_role: string; last_seen_at: string | null; user_id: string }[]>(
    `devices?select=id,device_name,platform,device_role,last_seen_at,user_id` +
      `&school_id=eq.${eq(schoolId)}&deleted_at=is.null&order=last_seen_at.desc`,
  )

export const countVolunteers = (schoolId: string) =>
  authed(async (t) => {
    const res = await fetch(
      `${CLOUD_URL}/rest/v1/volunteers?select=id&school_id=eq.${eq(schoolId)}&deleted_at=is.null`,
      {
        headers: {
          apikey: CLOUD_KEY,
          Authorization: `Bearer ${t}`,
          Prefer: 'count=exact',
          Range: '0-0',
        },
      },
    ).catch(() => null)
    if (!res || !res.ok) return 0
    const range = res.headers.get('content-range') ?? ''
    const total = Number(range.split('/')[1] ?? 0)
    return Number.isFinite(total) ? total : 0
  })

/** Platform aplikasi saat ini, dipakai saat mendaftarkan perangkat ke cloud. */
export const currentPlatform = (): CloudPlatform => {
  const ua = navigator.userAgent.toLowerCase()
  if (ua.includes('android')) return 'ANDROID'
  if (ua.includes('win')) return 'WINDOWS'
  if (ua.includes('mac')) return 'MACOS'
  if (ua.includes('linux')) return 'LINUX'
  return 'WEB'
}

export const deviceName = () => {
  const p = currentPlatform()
  const label: Record<CloudPlatform, string> = {
    ANDROID: 'HP Android',
    WINDOWS: 'PC Windows',
    LINUX: 'PC Linux',
    MACOS: 'Mac',
    WEB: 'Browser',
  }
  return `${label[p]} ${new Date().getFullYear()}`
}
