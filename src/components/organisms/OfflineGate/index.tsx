import { WifiOff } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomModal } from '@/components/organisms/CustomModal'
import { errorMessage } from '@/lib/error'
import { useOnline } from '@/lib/hooks'
import { call } from '@/services/api'
import { ask, toast } from '@/stores/ui'
import { useApp } from '@/stores/app'
import type { AppStatus } from '@/types'

/**
 * Pemberitahuan otomatis saat sambungan internet hilang pada perangkat yang
 * memakai Cloud.
 *
 * Tanpa ini, pengguna hanya melihat data lama atau pesan galat yang muncul
 * belakangan. Dua pilihan yang tersedia: **Coba Lagi** (memeriksa ulang
 * sambungan ke Server Pusat) dan **Keluar** (melepas perangkat dari akun Cloud).
 * Popup menutup sendiri begitu sambungan kembali.
 */
export function OfflineGate() {
  const status = useApp((s) => s.status)
  const setStatus = useApp((s) => s.setStatus)
  const refresh = useApp((s) => s.refresh)
  const online = useOnline()
  const [ok, setOk] = useState(false)
  const [busy, setBusy] = useState(false)

  // Sambungan kembali: popup ditutup dan status aplikasi diperbarui.
  useEffect(() => {
    if (online) {
      setOk(false)
      return
    }
    setOk(false)
  }, [online])

  const aktif = !online && !ok && !!status && status.mode !== 'none' && !!status.cloud_enabled
  if (!status) return null

  const cek = async () => {
    setBusy(true)
    try {
      await call('cloud.ping')
      setOk(true)
      toast('success', 'Sambungan pulih', 'Perangkat kembali terhubung ke Server Pusat.')
      await refresh()
    } catch (e) {
      toast('error', 'Masih belum tersambung', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const keluar = async () => {
    const ya = await ask({
      title: 'Keluar dari akun Cloud?',
      text: 'Perangkat ini akan dilepas dari akun Cloud. Data yang sudah ada di perangkat tetap tersimpan, tetapi tidak bisa diperbarui sampai masuk kembali.',
      action: 'Keluar',
      danger: true,
    })
    if (!ya) return
    setBusy(true)
    try {
      const next = await call<AppStatus>('app.logout')
      await setStatus(next)
    } catch (e) {
      toast('error', 'Gagal keluar', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CustomModal
      open={aktif}
      onClose={() => setOk(true)}
      size="sm"
      title="Sambungan internet terputus"
      description="Perangkat ini memakai Server Pusat, jadi sebagian data belum bisa dimuat atau dikirim."
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="secondary" icon={WifiOff} loading={busy} onClick={() => void keluar()}>
            Keluar
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void cek()}>
            Coba Lagi
          </Button>
        </div>
      }
    >
      <div className="grid gap-3 text-body">
        <p className="text-text-secondary">
          Sambungkan HP ke internet (data seluler atau Wi-Fi), lalu tekan{' '}
          <strong className="font-semibold text-text-primary">Coba Lagi</strong>. Data yang sudah tersimpan tetap aman,
          dan perubahan yang belum terkirim akan dikirim otomatis setelah sambungan pulih.
        </p>
      </div>
    </CustomModal>
  )
}
