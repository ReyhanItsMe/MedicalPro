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

/** Menampilkan notifikasi sistem. Gagal senyap bila izin ditolak. */
export async function pushNative(title: string, body: string): Promise<void> {
  if (!(await ensureNotifyPermission())) return
  try {
    sendNotification({ title, body })
  } catch {
    // abaikan: notifikasi hanyalah pelengkap, data tetap tersimpan di aplikasi
  }
}
