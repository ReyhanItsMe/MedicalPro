import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { CoreError, CoreEvent } from '@/types'
import { inTauri } from './platform'
import { MOCK_BACKEND, mockCall, mockOnEvent } from './mock'

const toError = (e: unknown): CoreError =>
  e && typeof e === 'object' && 'kind' in e && 'message' in e
    ? (e as CoreError)
    : { kind: 'internal', message: typeof e === 'string' ? e : 'Terjadi kesalahan tak terduga' }

async function dev<T>(path: string, init?: RequestInit): Promise<T> {
  // Pengaman mode preview: jangan pernah menyentuh jaringan devserver Rust.
  if (MOCK_BACKEND) throw { kind: 'business', message: 'Mode preview: backend Rust tidak tersedia' } as CoreError
  const r = await fetch(path, init)
  if (!r.ok) throw await r.json()
  return r.json()
}

/** Satu pintu ke inti Rust. `requestId` membuat mutasi aman dikirim ulang. */
export async function call<T>(cmd: string, args: object = {}, requestId?: string): Promise<T> {
  try {
    if (MOCK_BACKEND) return await mockCall<T>(cmd, args)
    if (inTauri) return await invoke<T>('core_invoke', { cmd, args, requestId })
    return await dev<T>('/dev/invoke', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ cmd, args, request_id: requestId }),
    })
  } catch (e) {
    throw toError(e)
  }
}

export function onEvent(fn: (e: CoreEvent) => void) {
  if (MOCK_BACKEND) return mockOnEvent()
  if (inTauri) {
    const off = listen<CoreEvent>('medpro', (e) => fn(e.payload))
    return () => void off.then((f) => f())
  }
  const es = new EventSource('/dev/events')
  es.onmessage = (m) => fn(JSON.parse(m.data))
  return () => es.close()
}

const download = (name: string, blob: Blob) => {
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000)
}

const toBase64 = (blob: Blob) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result).split(',')[1] ?? '')
    r.onerror = () => fail(r.error)
    r.readAsDataURL(blob)
  })

/** Mengembalikan false bila pengguna membatalkan dialog simpan. */
/** Menyimpan berkas base64 dari perintah backend (surat/LPJ/CSV) lewat `saveFile`. */
export async function saveB64(name: string, b64: string): Promise<boolean> {
  const bin = atob(b64)
  const bytes = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
  const ext = name.split('.').pop()?.toLowerCase() ?? 'pdf'
  const mime =
    ext === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : ext === 'csv'
        ? 'text/csv'
        : 'application/pdf'
  return saveFile(name, new Blob([bytes], { type: mime }))
}

export async function saveFile(name: string, blob: Blob): Promise<boolean> {
  try {
    if (inTauri) return await invoke<boolean>('save_file', { name, data: await toBase64(blob) })
    download(name, blob)
    return true
  } catch (e) {
    throw toError(e)
  }
}

export async function saveBackup(): Promise<boolean> {
  try {
    if (MOCK_BACKEND) {
      // Preview: backup nyata butuh SQLite — tulis berkas contoh agar alur tombol terasa.
      const isi = JSON.stringify({ preview: true, generated_at: new Date().toISOString() }, null, 2)
      download('MedicalPro-backup-PREVIEW.json', new Blob([isi], { type: 'application/json' }))
      return true
    }
    if (inTauri) return await invoke<boolean>('save_backup')
    const r = await fetch('/dev/backup')
    if (!r.ok) throw await r.json()
    download('MedicalPro-backup.zip', await r.blob())
    return true
  } catch (e) {
    throw toError(e)
  }
}

/** Backup Cloud ke Lokal: tarik semua data Cloud lalu simpan `.medpro-backup`. */
export async function saveCloudBackup(): Promise<boolean> {
  try {
    if (MOCK_BACKEND) {
      const isi = JSON.stringify({ preview: true, source: 'cloud', generated_at: new Date().toISOString() }, null, 2)
      download('MedicalPro-cloud-backup-PREVIEW.json', new Blob([isi], { type: 'application/json' }))
      return true
    }
    if (inTauri) return await invoke<boolean>('save_cloud_backup')
    const r = await fetch('/dev/cloud-backup')
    if (!r.ok) throw await r.json()
    download('MedicalPro-cloud-backup.medpro-backup.zip', await r.blob())
    return true
  } catch (e) {
    throw toError(e)
  }
}

const pickFile = () =>
  new Promise<File | null>((ok) => {
    const i = document.createElement('input')
    i.type = 'file'
    i.onchange = () => ok(i.files?.[0] ?? null)
    i.oncancel = () => ok(null)
    i.click()
  })

export async function restoreBackup(): Promise<boolean> {
  try {
    if (MOCK_BACKEND) {
      // Preview tanpa inti Rust: pemulihan tak ada yang dituju, jadi sampaikan dengan rapi.
      const err: CoreError = { kind: 'business', message: 'Mode preview: pemulihan backup tidak tersedia' }
      throw err
    }
    if (inTauri) return await invoke<boolean>('restore_backup')
    const f = await pickFile()
    return f ? await dev<boolean>('/dev/restore', { method: 'POST', body: f }) : false
  } catch (e) {
    throw toError(e)
  }
}
