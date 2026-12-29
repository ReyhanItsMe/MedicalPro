import { errorMessage } from '@/lib/error'
import { create } from 'zustand'
import { call, onEvent } from '@/services/api'
import { pushNative } from '@/services/notify'
import type { AppStatus, Bootstrap } from '@/types'
import { toast, useUi } from './ui'

interface App {
  status: AppStatus | null
  boot: Bootstrap | null
  fatal: string | null
  /** Naik setiap ada perubahan data; semua useQuery memuat ulang. */
  rev: number
  bump: () => void
  setStatus: (s: AppStatus) => Promise<void>
  refresh: () => Promise<void>
}

let timer: ReturnType<typeof setTimeout> | undefined

export const useApp = create<App>()((set, get) => ({
  status: null,
  boot: null,
  fatal: null,
  rev: 0,
  bump: () => {
    clearTimeout(timer)
    timer = setTimeout(() => {
      set((s) => ({ rev: s.rev + 1 }))
      void get().refresh()
    }, 60)
  },
  setStatus: async (status) => {
    if (status.mode === 'none') return set({ status, boot: null })
    try {
      set({ status, boot: await call<Bootstrap>('bootstrap'), fatal: null })
    } catch (e) {
      set({ status, fatal: errorMessage(e) })
    }
  },
  refresh: async () => get().setStatus(await call<AppStatus>('app.status')),
}))

export const startApp = () => {
  const { refresh, bump } = useApp.getState()
  const fail = (e: { message?: string }) => useApp.setState({ fatal: e.message ?? 'Aplikasi gagal dimuat' })
  refresh().catch(fail)
  return onEvent((e) => {
    if (e.type === 'changed') bump()
    if (e.type === 'status') {
      const before = useApp.getState().status
      refresh().then(() => {
        const after = useApp.getState().status
        if (before?.mode === 'client' && after?.mode === 'client' && before.connected !== after.connected) {
          if (after.connected) toast('success', 'Terhubung kembali ke Akun Pusat')
          else toast('error', 'Koneksi ke Akun Pusat terputus', 'Input tetap bisa disimpan dan dikirim nanti.')
        }
      }, fail)
    }
    if (e.type === 'kicked') {
      useUi.setState({ page: 'dashboard', treatment: null, network: false })
      toast('error', 'Sesi berakhir', e.message ?? 'Akun Pusat memutus perangkat ini. Masuk lagi untuk melanjutkan.')
      refresh().catch(fail)
    }
    // Client otomatis keluar saat langganan Cloud GRACE/EXPIRED: jelas & tanpa jalan
    // tengah, karena penulisan data lewat Cloud memang sudah ditolak server.
    if (e.type === 'cloud_locked') {
      useUi.setState({ page: 'dashboard', treatment: null, network: false })
      toast('error', e.cloud_state === 'GRACE' ? 'Cloud dalam masa tenggang' : 'Langganan Cloud berakhir', e.message)
      refresh().catch(fail)
    }
    // Host: kembali ke jalur lokal, QR Pairing lokal tampil lagi.
    if (e.type === 'cloud_local_fallback') {
      toast('warning', e.cloud_state === 'GRACE' ? 'Cloud dalam masa tenggang' : 'Langganan Cloud berakhir', e.message)
      refresh().catch(fail)
    }
    if (e.type === 'absent') toast('warning', `${e.count} relawan tercatat tidak hadir`, 'Lihat halaman Jaga & Presensi.')
    if (e.type === 'update') toast('info', `Versi ${e.update.version} tersedia`, 'Buka Pengaturan untuk halaman unduh.')
    // Notifikasi berkala dari inti Rust (mis. pasien istirahat > 7 jam):
    // tampilkan di OS + segarkan halaman Notifikasi.
    if (e.type === 'notify') {
      const first = e.items[0]
      if (first) toast('warning', first.title, first.body)
      for (const it of e.items.slice(0, 3)) void pushNative(it.title, it.body)
      bump()
    }
    if (e.type === 'sync_error') toast('error', 'Sinkronisasi Cloud tertunda', e.message)
    if (e.type === 'error') toast('error', e.message)
  })
}
