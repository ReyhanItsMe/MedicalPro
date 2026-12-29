import { create } from 'zustand'
import * as cloud from '@/services/cloud'
import type {
  CloudBootstrap,
  CloudClass,
  CloudDevice,
  CloudPatient,
  CloudSession,
  CloudTreatment,
} from '@/services/cloud'

interface State {
  /** Sesi login cloud (null = belum masuk). */
  session: CloudSession | null
  /** Sekolah + peran + perangkat; null = akun belum terhubung ke sekolah. */
  boot: CloudBootstrap | null
  patients: CloudPatient[]
  treatments: CloudTreatment[]
  classes: CloudClass[]
  devices: CloudDevice[]
  volunteers: number
  /** True setelah percobaan bootstrap pertama selesai. */
  ready: boolean
  loading: boolean
  error: string | null
}

const msg = (e: unknown) =>
  e && typeof e === 'object' && 'message' in e ? String((e as { message: unknown }).message) : 'Terjadi kesalahan'

export const useCloud = create<State>()(() => ({
  session: cloud.loadSession(),
  boot: null,
  patients: [],
  treatments: [],
  classes: [],
  devices: [],
  volunteers: 0,
  ready: false,
  loading: false,
  error: null,
}))

const set = useCloud.setState
const get = useCloud.getState

/** Perangkat hanya didaftarkan sekali per sesi aplikasi (upsert di server). */
let deviceSynced = false

export const cloudError = (e: unknown) => {
  set({ error: msg(e) })
}

/** Muat ulang ringkasan + data sekolah dari cloud. `silent` untuk refresh latar. */
export async function loadCloud(silent = false): Promise<void> {
  const session = await cloud.freshSession()
  set({ session })
  if (!session) {
    set({ boot: null, ready: true })
    return
  }
  if (!silent) set({ loading: true, error: null })
  try {
    let boot = await cloud.bootstrap()
    if (!boot) {
      set({ boot: null, patients: [], treatments: [], classes: [], devices: [], volunteers: 0 })
      return
    }
    // Perangkat ini mencatat dirinya sekali agar muncul di daftar perangkat sekolah.
    if (!deviceSynced) {
      await cloud.registerDevice(cloud.deviceName(), cloud.currentPlatform()).catch(() => undefined)
      deviceSynced = true
      boot = (await cloud.bootstrap().catch(() => boot)) ?? boot
    }
    set({ boot })
    const [patients, treatments, classes, devices, volunteers] = await Promise.all([
      cloud.listPatients(boot.school_id),
      cloud.listTreatments(boot.school_id),
      cloud.listClasses(boot.school_id),
      cloud.listDevices(boot.school_id),
      cloud.countVolunteers(boot.school_id),
    ])
    const classMap = new Map(classes.map((c) => [c.id, c.name]))
    set({
      patients: patients.map((p) => ({ ...p, class_name: (p.class_id && classMap.get(p.class_id)) || '' })),
      treatments,
      classes,
      devices: devices.map((d) => ({
        id: d.id,
        name: d.device_name,
        platform: d.platform,
        role: d.device_role,
        last_seen_at: d.last_seen_at,
      })),
      volunteers,
    })
  } catch (e) {
    cloudError(e)
    if (e && typeof e === 'object' && (e as { code?: string }).code === '401') set({ session: null, boot: null })
  } finally {
    set({ loading: false, ready: true })
  }
}

/** Dipanggil sekali saat aplikasi dibuka bila ada sesi tersimpan. */
export async function startCloud(): Promise<void> {
  if (!cloud.loadSession()) {
    set({ ready: true })
    return
  }
  await loadCloud()
}

export async function masuk(email: string, password: string) {
  deviceSynced = false
  set({ loading: true, error: null })
  try {
    const session = await cloud.signIn(email, password)
    set({ session })
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function daftar(email: string, password: string) {
  deviceSynced = false
  set({ loading: true, error: null })
  try {
    const session = await cloud.signUp(email, password)
    set({ session })
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function keluar(): Promise<void> {
  deviceSynced = false
  await cloud.signOut(get().session)
  set({ session: null, boot: null, patients: [], treatments: [], classes: [], devices: [], volunteers: 0, error: null })
}

export async function buatSekolah(name: string, level: string, city: string, advisor: string, year: string) {
  set({ loading: true, error: null })
  try {
    await cloud.createSchool(name, level, city, advisor, year)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function gabungSekolah(code: string) {
  set({ loading: true, error: null })
  try {
    await cloud.joinSchool(code)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function aktifkanLisensi(code: string, tier: cloud.CloudTier) {
  set({ loading: true, error: null })
  try {
    await cloud.activateLicense(code, tier)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function daftarkanPerangkat(name: string, platform: cloud.CloudPlatform) {
  set({ loading: true, error: null })
  try {
    await cloud.registerDevice(name, platform)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function tambahKelas(name: string) {
  const boot = get().boot
  if (!boot) throw new cloud.CloudError('Belum terhubung ke sekolah cloud.')
  set({ loading: true, error: null })
  try {
    await cloud.createClass(boot.school_id, name)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function tambahPasien(p: cloud.NewPatient) {
  const boot = get().boot
  if (!boot) throw new cloud.CloudError('Belum terhubung ke sekolah cloud.')
  set({ loading: true, error: null })
  try {
    await cloud.createPatient(boot.school_id, p)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export async function tambahKunjungan(t: cloud.NewTreatment) {
  const boot = get().boot
  if (!boot) throw new cloud.CloudError('Belum terhubung ke sekolah cloud.')
  set({ loading: true, error: null })
  try {
    await cloud.createTreatment(boot.school_id, t)
    await loadCloud(true)
  } catch (e) {
    cloudError(e)
    throw e
  } finally {
    set({ loading: false })
  }
}

export const resetCloudError = () => set({ error: null })
