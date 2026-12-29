import { checkPermissions, openAppSettings, requestPermissions } from '@tauri-apps/plugin-barcode-scanner'
import type { PermissionState } from '@tauri-apps/api/core'
import { isAndroid } from './platform'

/** Status izin kamera (null bila bukan Android / plugin tidak tersedia). */
export async function cameraPermission(): Promise<PermissionState | null> {
  if (!isAndroid) return null
  try {
    return await checkPermissions()
  } catch {
    return null
  }
}

/** Meminta izin kamera. Aman dipanggil berulang: dialog hanya muncul saat state `prompt`. */
export async function requestCamera(): Promise<PermissionState | null> {
  if (!isAndroid) return null
  try {
    const current = await checkPermissions()
    if (current === 'granted') return current
    return await requestPermissions()
  } catch {
    return null
  }
}

/** Membuka halaman pengaturan aplikasi (dipakai bila izin ditolak permanen). */
export async function openCameraSettings(): Promise<void> {
  if (!isAndroid) return
  try {
    await openAppSettings()
  } catch {
    // diabaikan: perangkat tanpa activity settings
  }
}

/** Membuka halaman pengaturan aplikasi Android (izin apa pun, bukan hanya kamera). */
export async function openSystemSettings(): Promise<void> {
  await openCameraSettings()
}

/** Label manusiawi untuk status izin. */
export const permissionLabel = (state: PermissionState | null): string => {
  if (state === null) return 'Tidak tersedia di perangkat ini'
  if (state === 'granted') return 'Diizinkan'
  if (state === 'denied') return 'Ditolak'
  return 'Belum diminta'
}
