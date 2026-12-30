import { CloudDownload, ImageDown, Pause, Play, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { errorMessage } from '@/lib/error'
import { formatBytes } from '@/lib/format'
import { call } from '@/services/api'
import { ask, toast } from '@/stores/ui'
import type { CloudPhotoInfo } from '@/types'

/**
 * Kartu **Penyimpanan Foto** di halaman Setelan.
 *
 * Menampilkan berapa foto yang tersedia di Server Pusat beserta ukurannya, lalu
 * memberi kendali unduhan: Mulai, Jeda/Lanjutkan, dan Hapus (membatalkan sisa
 * unduhan). Semua pekerjaan dilakukan Rust; kartu ini hanya memantau angkanya,
 * sehingga tidak ada request jaringan baru saat progres berjalan.
 */
export function CloudPhotoCard() {
  const [info, setInfo] = useState<CloudPhotoInfo | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async (refresh = false) => {
    try {
      setInfo(await call<CloudPhotoInfo>('cloud.photos', refresh ? { refresh: true } : {}))
    } catch {
      // Diamkan: kartu tetap menampilkan angka terakhir, bukan pesan galat.
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  // Selama unduhan berjalan, angka kemajuan dibaca ulang tiap 1,5 detik.
  useEffect(() => {
    if (info?.state !== 'running') return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [info?.state, load])

  const action = async (key: string, cmd: string, ok?: string) => {
    setBusy(key)
    try {
      await call(cmd)
      if (ok) toast('success', ok)
      await load(true)
    } catch (e) {
      toast('error', 'Tidak bisa memproses', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const hapus = async () => {
    const ok = await ask({
      title: 'Hapus unduhan foto?',
      text: 'Foto yang belum selesai diunduh akan dibatalkan dan dihapus dari perangkat ini. Foto yang sudah lengkap sebelumnya tetap tersimpan.',
      action: 'Hapus',
      danger: true,
    })
    if (!ok) return
    await action('hapus', 'cloud.photos.delete', 'Unduhan dibatalkan')
  }

  const total = info?.total ?? 0
  const have = info?.have ?? 0
  const pending = info?.pending ?? 0
  const running = info?.state === 'running'
  const paused = info?.state === 'paused'
  const lengkap = total > 0 && pending === 0
  const persen = total > 0 ? Math.min(100, Math.round((have / total) * 100)) : 0

  return (
    <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-h2">Foto dari Server Pusat</h2>
          <p className="text-caption text-text-secondary">
            Foto profil relawan dan foto barang inventaris ikut diunduh ke perangkat ini agar tidak tampil kosong saat
            dipakai di HP. Foto yang sudah ada tidak diunduh ulang, jadi kuota tetap hemat.
          </p>
        </div>
        <Badge tone={lengkap ? 'success' : running ? 'info' : pending > 0 ? 'warning' : 'neutral'}>
          {lengkap ? 'Semua foto lengkap' : running ? 'Sedang mengunduh' : paused ? 'Dijeda' : `${pending} foto menunggu`}
        </Badge>
      </div>

      {!info && (
        <p className="text-caption text-text-secondary">Menghitung jumlah dan ukuran foto di Server Pusat…</p>
      )}

      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-md border border-border-subtle bg-bg-subtle px-4 py-3">
          <p className="text-caption text-text-secondary">Tersedia di Server Pusat</p>
          <p className="tnum text-h2">{total} foto</p>
          <p className="tnum text-caption text-text-secondary">{formatBytes(info?.total_bytes ?? 0)}</p>
        </div>
        <div className="rounded-md border border-border-subtle bg-bg-subtle px-4 py-3">
          <p className="text-caption text-text-secondary">Sudah ada di perangkat ini</p>
          <p className="tnum text-h2">{have} foto</p>
          <p className="tnum text-caption text-text-secondary">{formatBytes(info?.have_bytes ?? 0)}</p>
        </div>
      </div>

      <div className="grid gap-1.5">
        <div className="flex items-center justify-between text-caption">
          <span className="font-semibold text-text-secondary">
            {running ? `${have} dari ${total} foto terunduh` : `Kelengkapan foto ${persen}%`}
          </span>
          <span className="tnum text-text-secondary">{persen}%</span>
        </div>
        <div className="h-2 overflow-hidden rounded-full bg-bg-subtle" role="progressbar" aria-valuenow={persen} aria-valuemin={0} aria-valuemax={100}>
          <div className="h-full rounded-full bg-pmi-500 transition-all" style={{ width: `${persen}%` }} />
        </div>
      </div>

      {info?.offline && (
        <AlertBanner tone="warning" icon={CloudDownload} title="Server Pusat belum bisa dihubungi">
          Angka di atas hanya foto yang sudah ada di perangkat ini. Sambungkan internet agar daftar foto terbaru bisa
          dibaca.
        </AlertBanner>
      )}

      {!info?.signed_in && !info?.offline && (
        <AlertBanner tone="info" icon={CloudDownload} title="Belum tersambung ke Cloud">
          Sambungkan perangkat ke akun Cloud di bagian Profil Sekolah agar foto bisa diunduh.
        </AlertBanner>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {pending > 0 && <span className="text-caption font-semibold text-text-secondary">Ingin download?</span>}
        <Button
          variant="primary"
          icon={running ? ImageDown : Play}
          loading={busy === 'mulai'}
          disabled={running || pending === 0 || !info?.signed_in}
          onClick={() => void action('mulai', 'cloud.photos.start', 'Unduhan foto dimulai')}
        >
          {paused ? 'Lanjutkan' : 'Mulai'}
        </Button>
        {running && (
          <Button
            variant="secondary"
            icon={Pause}
            loading={busy === 'jeda'}
            onClick={() => void action('jeda', 'cloud.photos.pause', 'Unduhan dijeda')}
          >
            Jeda
          </Button>
        )}
        <Button
          variant="danger"
          icon={Trash2}
          loading={busy === 'hapus'}
          disabled={lengkap || pending === 0}
          onClick={() => void hapus()}
        >
          Hapus
        </Button>
      </div>

      {lengkap && (
        <p className="text-caption text-text-secondary">
          Semua foto sudah lengkap di perangkat ini, jadi tidak ada yang perlu diunduh atau dihapus.
        </p>
      )}

      {!lengkap && pending > 0 && (
        <p className="text-caption text-text-muted">
          Sisa {pending} foto ({formatBytes(Math.max(0, (info?.total_bytes ?? 0) - (info?.have_bytes ?? 0)))}). Unduhan
          juga berjalan otomatis setiap ada data baru dari Server Pusat
          {info?.state === 'idle' ? ', dan bisa dihentikan kapan saja dengan tombol Hapus.' : '.'}
        </p>
      )}

      {running && info?.bytes ? (
        <p className="text-caption text-text-secondary">
          {formatBytes(info.bytes)} sudah diunduh pada sesi ini
          {info.failed > 0 ? ` · ${info.failed} foto dilewati dan dicoba lagi nanti` : ''}
        </p>
      ) : null}
    </section>
  )
}
