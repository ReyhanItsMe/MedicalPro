import { CloudDownload, LogOut, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomModal } from '@/components/organisms/CustomModal'
import { BlockingOverlay } from '@/components/organisms/BlockingOverlay'
import { errorMessage } from '@/lib/error'
import { call } from '@/services/api'
import { useApp } from '@/stores/app'
import { toast } from '@/stores/ui'
import type { AppStatus } from '@/types'

interface RestoreState {
  status: 'NONE' | 'RUNNING' | 'DONE' | 'CANCELLED'
  finished_at?: string | null
  restart?: boolean
}

/** Jeda antar pemeriksaan status pemulihan (hemat kuota, cukup cepat untuk layar kunci). */
const POLL_MS = 15_000

/**
 * Penjaga pemulihan data untuk **perangkat Client Cloud**.
 *
 * Tiga tugasnya:
 * 1. saat Akun Pusat (Host) sedang memulihkan data, seluruh interaksi dikunci
 *    dengan pemberitahuan agar pengguna menunggu;
 * 2. begitu pemulihan selesai, aplikasi dimuat ulang otomatis (reload bersih);
 * 3. setelah dibuka kembali, muncul dialog untuk mengunduh data terbaru
 *    (Lanjut) atau keluar dari akun Cloud (Keluar).
 *
 * Foto tidak ikut diunduh paksa: berkas backup hanya berisi data, dan unduhan
 * foto tetap mengikuti pengaturan di halaman Setelan.
 */
export function CloudRestoreGate() {
  const status = useApp((s) => s.status)
  const setStatus = useApp((s) => s.setStatus)
  const refresh = useApp((s) => s.refresh)
  const [running, setRunning] = useState(false)
  const [restarting, setRestarting] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const sudahMuatUlang = useRef(false)

  const clientCloud = status?.mode === 'client' && !!status.cloud_enabled
  const pending = status?.cloud_restore_pending ?? null

  const periksa = useCallback(async () => {
    try {
      const v = await call<RestoreState>('cloud.restore_state')
      setRunning(v.status === 'RUNNING')
      if (v.restart && !sudahMuatUlang.current) {
        sudahMuatUlang.current = true
        setRestarting(true)
      }
    } catch {
      // Offline / server belum menjawab: biarkan status terakhir, jangan galat.
    }
  }, [])

  useEffect(() => {
    if (!clientCloud) return
    void periksa()
    const t = setInterval(() => void periksa(), POLL_MS)
    return () => clearInterval(t)
  }, [clientCloud, periksa])

  // Muat ulang aplikasi sekali saja agar dialog "sudah selesai" muncul bersih.
  useEffect(() => {
    if (!restarting) return
    const t = setTimeout(() => window.location.reload(), 1800)
    return () => clearTimeout(t)
  }, [restarting])

  const lanjut = async () => {
    setBusy('lanjut')
    try {
      await call('cloud.pull')
      await call('cloud.restore_clear')
      toast('success', 'Data terbaru sudah diunduh', 'Aplikasi siap dipakai kembali.')
      await refresh()
    } catch (e) {
      toast('error', 'Gagal mengunduh data', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const keluar = async () => {
    setBusy('keluar')
    try {
      const next = await call<AppStatus>('app.logout')
      await call('cloud.restore_clear').catch(() => undefined)
      await setStatus(next)
    } catch (e) {
      toast('error', 'Gagal keluar', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  if (!clientCloud) return null

  return (
    <>
      <BlockingOverlay
        open={running && !restarting}
        tone="warning"
        title="Pemulihan data sedang dilakukan di Akun Pusat (Host), mohon menunggu"
        note="Data sekolah sedang diganti dari berkas cadangan. Perangkat ini tidak bisa dipakai sampai prosesnya selesai."
        steps={['Menunggu Akun Pusat menyelesaikan pemulihan…']}
      />

      <BlockingOverlay
        open={restarting}
        title="Pemulihan data selesai"
        note="Aplikasi akan dimulai ulang sebentar lagi untuk memuat data terbaru."
      />

      <CustomModal
        open={!running && !restarting && !!pending}
        title="Pemulihan data di Cloud sudah selesai"
        description="Data sekolah di Server Pusat sudah diperbarui dari berkas cadangan Akun Pusat."
        onClose={() => undefined}
        size="sm"
        footer={
          <div className="flex flex-wrap justify-end gap-2">
            <Button variant="secondary" icon={LogOut} loading={busy === 'keluar'} onClick={() => void keluar()}>
              Keluar
            </Button>
            <Button variant="primary" icon={CloudDownload} loading={busy === 'lanjut'} onClick={() => void lanjut()}>
              Lanjut
            </Button>
          </div>
        }
      >
        <div className="grid gap-3 text-body">
          <p className="text-text-secondary">
            Tekan <strong className="font-semibold text-text-primary">Lanjut</strong> untuk mengunduh data terbaru dari
            Server Pusat, atau <strong className="font-semibold text-text-primary">Keluar</strong> bila perangkat ini
            tidak dipakai lagi.
          </p>
          <p className="flex items-start gap-2 rounded-md bg-bg-subtle px-3 py-2 text-caption text-text-secondary">
            <RefreshCw size={14} className="mt-0.5 shrink-0 text-pmi-600" />
            Foto tidak ikut diunduh pada langkah ini. Unduhan foto tetap diatur di Setelan.
          </p>
        </div>
      </CustomModal>
    </>
  )
}
