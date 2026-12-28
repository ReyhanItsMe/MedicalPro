import { useEffect, useState } from 'react'
import { useApp } from '@/stores/app'
import { toast } from '@/stores/ui'
import type { CoreError } from '@/types'
import { call } from './api'

interface State<T> { key: string; data?: T; error?: CoreError }

/** Membaca data dan memuat ulang otomatis setiap ada perubahan dari perangkat mana pun. */
export function useQuery<T>(cmd: string, args: object = {}, enabled = true) {
  const rev = useApp((s) => s.rev)
  const key = JSON.stringify([cmd, args])
  const [state, set] = useState<State<T>>({ key })
  useEffect(() => {
    if (!enabled) return
    let live = true
    const [c, a] = JSON.parse(key) as [string, object]
    call<T>(c, a).then(
      (data) => live && set({ key, data }),
      (error: CoreError) => live && set((s) => ({ key, data: s.key === key ? s.data : undefined, error })),
    )
    return () => {
      live = false
    }
  }, [key, rev, enabled])
  // Data lama tetap tampil saat filter berganti supaya daftar tidak berkedip.
  return { data: state.data, error: state.error, loading: enabled && !state.data && !state.error }
}

export const isQueued = (v: unknown): boolean => !!v && typeof v === 'object' && 'queued' in v

/** Menjalankan mutasi, menampilkan toast, dan mengembalikan null bila gagal. */
export async function run<T = unknown>(cmd: string, args: object = {}, success?: string): Promise<{ value: T } | null> {
  try {
    const value = await call<T>(cmd, args, crypto.randomUUID?.() ?? `${Date.now()}-${Math.random()}`)
    if (isQueued(value)) toast('warning', 'Tersimpan di antrean', 'Akan dikirim otomatis saat terhubung ke Akun Pusat.')
    else if (success) toast('success', success)
    useApp.getState().bump()
    return { value }
  } catch (e) {
    const err = e as CoreError
    if (err.kind !== 'unauthorized') toast('error', err.message)
    return null
  }
}
