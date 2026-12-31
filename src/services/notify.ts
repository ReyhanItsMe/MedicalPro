import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification'
import { inTauri } from './platform'

let granted: boolean | null = null

/** Memastikan izin notifikasi (Android 13+ meminta sekali saat pertama dipakai). */
export async function ensureNotifyPermission(): Promise<boolean> {
  if (!inTauri) return false
  if (granted !== null) return granted
  try {
    granted = await isPermissionGranted()
    if (!granted) granted = (await requestPermission()) === 'granted'
  } catch {
    granted = false
  }
  return granted
}

/**
 * Status izin notifikasi tanpa memunculkan dialog (untuk halaman Perangkat).
 * `null` = tidak tersedia (desktop/browser tanpa plugin).
 */
export async function notifyPermission(): Promise<'granted' | 'denied' | 'prompt' | null> {
  if (!inTauri) return null
  try {
    return (await isPermissionGranted()) ? 'granted' : 'prompt'
  } catch {
    return null
  }
}

/** Meminta izin notifikasi secara eksplisit (tombol di halaman Perangkat). */
export async function requestNotify(): Promise<'granted' | 'denied' | 'prompt' | null> {
  const state = await notifyPermission()
  if (state === null || state === 'granted') return state
  try {
    const res = await requestPermission()
    granted = res === 'granted'
    return res === 'granted' ? 'granted' : 'denied'
  } catch {
    return null
  }
}

/** Menampilkan notifikasi sistem (ikon MedicalPro dari res/drawable). Gagal senyap bila izin ditolak. */
export async function pushNative(title: string, body: string): Promise<boolean> {
  if (!(await ensureNotifyPermission())) return false
  try {
    sendNotification({ title, body, icon: 'ic_notification' })
    // `true` = notifikasi benar-benar diminta ke sistem. Pemanggil bisa memberi
    // pesan yang jujur kalau izin ditolak atau plugin tidak tersedia.
    return true
  } catch {
    return false
  }
}
