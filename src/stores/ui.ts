import { create } from 'zustand'
import { sound } from '@/design-system/sound/SoundEngine'
import type { Patient, Treatment } from '@/types'

export type Page = 'dashboard' | 'patients' | 'inventory' | 'duty' | 'cash' | 'stats' | 'notify' | 'settings'
export type ToastKind = 'success' | 'warning' | 'error' | 'info'
export interface Toast { id: number; kind: ToastKind; title: string; text?: string }
export interface ConfirmOptions { title: string; text: string; action: string; danger?: boolean }
export interface TreatmentDraft { patient?: Patient; qr?: string; edit?: Treatment }
/** Mode pemindai: catat pasien sakit (bawaan) atau absensi relawan jaga. */
export type ScanMode = 'patient' | 'duty'
export interface ScanResult { qr: string; mode: ScanMode }
export interface ScanOptions { mode?: ScanMode; allowMode?: boolean }

interface Ui {
  page: Page
  section?: string
  toasts: Toast[]
  confirm: (ConfirmOptions & { done: (ok: boolean) => void }) | null
  scan: { title: string; hint?: string; mode: ScanMode; allowMode: boolean; done: (r: ScanResult | null) => void } | null
  treatment: TreatmentDraft | null
  network: boolean
  calendar: boolean
  /** Mode layar meja UKS (read-only). */
  kiosk: boolean
}

export const useUi = create<Ui>()(() => ({
  page: 'dashboard', toasts: [], confirm: null, scan: null, treatment: null, network: false, calendar: false, kiosk: false,
}))
const set = useUi.setState

/** Buka/tutup Mode Layar Meja UKS (read-only). */
export const openKiosk = (v: boolean) => set({ kiosk: v })

export const go = (page: Page, section?: string) => {
  if (useUi.getState().page !== page) history.pushState({ page }, '')
  set({ page, section })
}

let nextId = 1
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
/**
 * Menampilkan toast ber-timer. Maksimal **3** tampil bersamaan: saat toast ke-4
 * muncul, toast paling lama (paling atas) langsung dibuang. Judul yang sama
 * tidak diduplikasi, hanya diperbarui.
 */
export const MAX_TOASTS = 3
export const toast = (kind: ToastKind, title: string, text?: string) => {
  if (kind !== 'info') sound.play(kind)
  set((s) => {
    const kept = s.toasts.filter((t) => t.title !== title)
    const next = [...kept, { id: nextId++, kind, title, text }]
    return { toasts: next.length > MAX_TOASTS ? next.slice(next.length - MAX_TOASTS) : next }
  })
}

/** Pengganti window.confirm berbasis CustomModal. */
export const ask = (o: ConfirmOptions) =>
  new Promise<boolean>((ok) =>
    set({ confirm: { ...o, done: (v) => { set({ confirm: null }); ok(v) } } }),
  )

/**
 * Membuka QrScannerOverlay dan menunggu hasil mentah, atau null bila dibatalkan.
 * `allowMode` menampilkan pilihan "Absen Relawan" di atas kamera; hasilnya ikut
 * membawa mode yang dipilih agar pemanggil tahu harus mencatat apa.
 */
export const scanQr = (title: string, hint?: string, opts: ScanOptions = {}) =>
  new Promise<ScanResult | null>((ok) =>
    set({
      scan: {
        title,
        hint,
        mode: opts.mode ?? 'patient',
        allowMode: opts.allowMode ?? false,
        done: (r) => {
          // Satu tempat terakhir: apa pun jalur selesainya (kamera, USB, batal),
          // kelas yang menyembunyikan `#root` tidak boleh tertinggal.
          document.documentElement.classList.remove('scanning')
          set({ scan: null })
          ok(r)
        },
      },
    }),
  )

/** Mengubah mode pemindai selagi kamera terbuka. */
export const setScanMode = (mode: ScanMode) =>
  set((s) => (s.scan ? { scan: { ...s.scan, mode } } : {}))

export const openTreatment = (treatment: TreatmentDraft) => set({ treatment })
export const closeTreatment = () => set({ treatment: null })
export const openNetwork = (network: boolean) => set({ network })
export const openCalendar = (calendar: boolean) => set({ calendar })
