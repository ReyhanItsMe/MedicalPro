import { create } from 'zustand'
import { sound } from '@/design-system/sound/SoundEngine'
import type { Patient, Treatment } from '@/types'

export type Page = 'dashboard' | 'patients' | 'inventory' | 'duty' | 'cash' | 'settings'
export type ToastKind = 'success' | 'warning' | 'error' | 'info'
export interface Toast { id: number; kind: ToastKind; title: string; text?: string }
export interface ConfirmOptions { title: string; text: string; action: string; danger?: boolean }
export interface TreatmentDraft { patient?: Patient; qr?: string; edit?: Treatment }

interface Ui {
  page: Page
  section?: string
  toasts: Toast[]
  confirm: (ConfirmOptions & { done: (ok: boolean) => void }) | null
  scan: { title: string; hint?: string; done: (qr: string | null) => void } | null
  treatment: TreatmentDraft | null
  network: boolean
}

export const useUi = create<Ui>()(() => ({
  page: 'dashboard', toasts: [], confirm: null, scan: null, treatment: null, network: false,
}))
const set = useUi.setState

export const go = (page: Page, section?: string) => {
  if (useUi.getState().page !== page) history.pushState({ page }, '')
  set({ page, section })
}

let nextId = 1
export const dismiss = (id: number) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) }))
export const toast = (kind: ToastKind, title: string, text?: string) => {
  if (kind !== 'info') sound.play(kind)
  set((s) => ({ toasts: [...s.toasts.filter((t) => t.title !== title), { id: nextId++, kind, title, text }].slice(-4) }))
}

/** Pengganti window.confirm berbasis CustomModal. */
export const ask = (o: ConfirmOptions) =>
  new Promise<boolean>((ok) =>
    set({ confirm: { ...o, done: (v) => { set({ confirm: null }); ok(v) } } }),
  )

/** Membuka QrScannerOverlay dan menunggu hasil mentah, atau null bila dibatalkan. */
export const scanQr = (title: string, hint?: string) =>
  new Promise<string | null>((ok) =>
    set({ scan: { title, hint, done: (v) => { set({ scan: null }); ok(v) } } }),
  )

export const openTreatment = (treatment: TreatmentDraft) => set({ treatment })
export const closeTreatment = () => set({ treatment: null })
export const openNetwork = (network: boolean) => set({ network })
