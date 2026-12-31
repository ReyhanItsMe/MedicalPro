import { Cloud, CalendarClock, CloudOff, KeyRound, RefreshCw, ShieldCheck, TimerReset, Wifi } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput } from '@/components/atoms/CustomInput'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CLOUD_CODE_HINT, isCloudCode, normalizeCloudCode } from '@/lib/cloudCode'
import { errorMessage } from '@/lib/error'
import { date, dateTime } from '@/lib/format'
import { useOnline } from '@/lib/hooks'
import { withTimeout } from '@/lib/timeout'
import { call } from '@/services/api'
import { useApp } from '@/stores/app'
import { toast } from '@/stores/ui'
import type { AppStatus } from '@/types'

/**
 * Kartu Lisensi Cloud di dalam halaman **Profil Sekolah** (bukan halaman baru).
 * Semua aksi diteruskan ke Rust lewat `core_invoke`; tidak ada panggilan Supabase dari UI.
 */
const STATUS_TONE = { ACTIVE: 'success', GRACE: 'warning', EXPIRED: 'danger', NONE: 'neutral' } as const
const STATUS_TEXT = {
  ACTIVE: 'Cloud aktif',
  GRACE: 'Masa tenggang',
  EXPIRED: 'Berakhir',
  NONE: 'Belum berlangganan',
} as const

/**
 * Batas waktu tampilan (20 detik). Backend Rust sudah membatasi dirinya 15 detik,
 * jadi angka ini hanya jaring pengaman terakhir: apa pun yang terjadi, spinner
 * berhenti dan pengguna mendapat penjelasan.
 */
const UI_TIMEOUT_MS = 20_000
/** Tes koneksi boleh lebih pendek: hanya satu permintaan ringan ke Server Pusat. */
const PING_TIMEOUT_MS = 8_000
const TIMEOUT_TEXT = 'Verifikasi belum selesai dalam 20 detik. Periksa koneksi internet, lalu coba lagi.'
const PING_TIMEOUT_TEXT = 'Server Pusat tidak menjawab dalam 8 detik. Sinyal internet mungkin lambat.'
const OFFLINE_TEXT = 'Tidak ada koneksi internet. Sambungkan perangkat ke internet untuk memverifikasi kode Cloud.'

export function CloudLicenseCard() {
  const status = useApp((s) => s.status)
  const boot = useApp((s) => s.boot)
  const setStatus = useApp((s) => s.setStatus)
  const refresh = useApp((s) => s.refresh)
  const isHost = status?.mode === 'host'
  const cloud = status?.cloud
  const state = (status?.cloud_state ?? cloud?.status ?? 'NONE') as keyof typeof STATUS_TEXT
  const [busy, setBusy] = useState<string | null>(null)
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState<string | null>(null)
  // Saat langganan aktif, input token disembunyikan (profil bersih); muncul
  // kembali hanya lewat tombol "Perpanjang Masa Langganan".
  const [showExtend, setShowExtend] = useState(false)
  // Status internet perangkat: tombol verifikasi dimatikan saat jelas offline.
  const online = useOnline()
  // Baris antrean yang berhenti dicoba otomatis (perlu kirim ulang manual).
  const failed = status?.sync_failed ?? 0

  const run = async (key: string, cmd: string, args: object, ok: string) => {
    setBusy(key)
    try {
      // `withTimeout` menjaga spinner: IPC/WebView yang tidak membalas tidak boleh
      // membuat tombol berputar selamanya.
      const next = await withTimeout(call<AppStatus>(cmd, args), UI_TIMEOUT_MS, TIMEOUT_TEXT)
      // Rust membalas status aplikasi lengkap (termasuk `mode`), jadi tidak ada
      // panggilan `app.status` tambahan sebelum spinner dimatikan.
      if (next && typeof next === 'object' && 'mode' in next) await setStatus(next)
      else await refresh()
      toast('success', ok)
      setCode('')
    } catch (e) {
      // Aman untuk galat apa pun: Rust mengirim `{ kind, message }`, tapi kegagalan
      // jaringan di sisi web bisa berupa Error/string biasa.
      toast('error', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  /**
   * Menanyakan langsung ke Server Pusat apakah benar-benar terjangkau.
   *
   * Dipakai sebelum verifikasi: lebih cepat dan jauh lebih jelas daripada menunggu
   * 20 detik lalu menebak "tidak ada internet" padahal internet perangkat hidup.
   * Galat DNS/TLS/koneksi/batas waktu diteruskan apa adanya dari Rust.
   */
  const ping = async (): Promise<boolean> => {
    try {
      const r = await withTimeout(
        call<{ ok: boolean; ms: number }>('cloud.ping'),
        PING_TIMEOUT_MS,
        PING_TIMEOUT_TEXT,
      )
      return r?.ok !== false
    } catch (e) {
      toast('error', errorMessage(e))
      return false
    }
  }

  return (
    <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Cloud size={18} className="text-pmi-600" />
          <div>
            <h2 className="text-h2">Lisensi Cloud</h2>
            <p className="text-caption text-text-secondary">
              Akses online dari mana saja. Data tetap tersimpan lokal; Cloud hanya jalur jaringan.
            </p>
          </div>
        </div>
        <Badge tone={STATUS_TONE[state]} icon={state === 'ACTIVE' ? ShieldCheck : state === 'NONE' ? CloudOff : TimerReset}>
          {STATUS_TEXT[state]}
        </Badge>
      </div>

      {state !== 'NONE' && cloud?.signed_in && (
        <dl className="grid gap-1 rounded-md bg-bg-subtle p-3 text-caption sm:grid-cols-2">
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Akun cloud</dt>
            <dd className="truncate font-semibold">Otomatis dari kode lisensi</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Peran</dt>
            <dd className="font-semibold">{cloud.role === 'supervisor' ? 'supervisor (Host)' : 'client'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Paket</dt>
            <dd className="font-semibold">{cloud.plan ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Tanggal berakhir</dt>
            <dd className="tnum font-semibold">{cloud.expires_at ? date(String(cloud.expires_at)) : '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">{state === 'GRACE' ? 'Sisa masa tenggang' : 'Sisa hari aktif'}</dt>
            <dd className="tnum font-semibold">
              {state === 'ACTIVE'
                ? `${status?.cloud_days_left ?? cloud?.days_left ?? 0} hari`
                : state === 'GRACE'
                  ? `${status?.cloud_days_left ?? cloud?.grace_days_left ?? 0} hari`
                  : 'habis'}
            </dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Masa tenggang sampai</dt>
            <dd className="tnum font-semibold">{cloud.grace_until ? date(String(cloud.grace_until)) : '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Terakhir sinkron ke Cloud</dt>
            <dd className="tnum font-semibold">
              {boot?.settings?.cloud_synced_at ? dateTime(String(boot.settings.cloud_synced_at)) : '—'}
            </dd>
          </div>
        </dl>
      )}

      {state === 'GRACE' && (
        <AlertBanner tone="warning" icon={TimerReset} title="Masa tenggang 7 hari">
          Penulisan data baru ke Cloud ditolak. Backup &amp; ekspor masih bisa dijalankan. Perpanjang lisensi cloud agar relawan bisa menulis lagi.
        </AlertBanner>
      )}
      {state === 'EXPIRED' && (
        <AlertBanner tone="danger" icon={CloudOff} title="Langganan Cloud berakhir">
          Aplikasi kembali ke mode Lokal/LAN dan QR Pairing lokal ditampilkan lagi. Client otomatis keluar dan harus scan QR Host untuk masuk kembali.
        </AlertBanner>
      )}

      {isHost && failed > 0 && (
        <AlertBanner tone="warning" icon={RefreshCw} title={`${failed} data gagal terkirim`}>
          <p className="mb-2">
            Pengiriman data ini sudah dicoba beberapa kali lalu dihentikan otomatis supaya tidak mengulang terus. Periksa
            koneksi internet, lalu masukkan kembali ke antrean. Rincian tiap data (beserta tombol coba ulang &amp; hapus
            per baris) ada di bagian <b>Antrean Cloud</b> di bawah.
          </p>
          <Button
            variant="secondary"
            icon={RefreshCw}
            loading={busy === 'retry'}
            onClick={() => void run('retry', 'cloud.retry_failed', {}, 'Data yang gagal dimasukkan ke antrean ulang')}
          >
            Kirim Ulang Data Gagal
          </Button>
        </AlertBanner>
      )}

      {!isHost && (
        <AlertBanner tone="info" icon={ShieldCheck} title="Hanya Host (supervisor)">
          Aktivasi dan perpanjangan lisensi cloud hanya bisa dilakukan dari perangkat Akun Pusat.
        </AlertBanner>
      )}

      {isHost && (
        <div className="grid gap-3">
          {state === 'ACTIVE' && !showExtend && (
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="primary" icon={CalendarClock} onClick={() => setShowExtend(true)}>
                Perpanjang Masa Langganan
              </Button>
              <p className="text-caption text-text-muted">Token baru hanya perlu diisi saat memperpanjang.</p>
            </div>
          )}
          {(state !== 'ACTIVE' || showExtend) && (
          <>
          <form
            className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              // Ditolak di perangkat lebih dulu: tidak ada panggilan jaringan untuk
              // ketikan yang jelas bukan token Cloud.
              const kode = normalizeCloudCode(code)
              if (!isCloudCode(kode)) {
                setCodeError(`Format token Cloud: ${CLOUD_CODE_HINT}`)
                toast('error', 'Kode Cloud tidak valid')
                return
              }
              setCodeError(null)
              setCode(kode)
              void (async () => {
                // Periksa jaringan lebih dulu: bila server memang tidak terjangkau,
                // pengguna langsung tahu penyebabnya tanpa menunggu 20 detik.
                setBusy('verify')
                const sehat = await ping()
                setBusy(null)
                if (!sehat) return
                void run('verify', 'cloud.activate', { code: kode }, 'Token Cloud berhasil diverifikasi')
              })()
            }}
          >
            <CustomInput
              label="Token / Kode Cloud"
              placeholder={CLOUD_CODE_HINT}
              value={code}
              onChange={(v) => {
                setCode(v)
                if (codeError) setCodeError(null)
              }}
              error={codeError ?? undefined}
              icon={KeyRound}
              mono
              disabled={!online}
              required
            />
            <Button
              type="submit"
              variant="primary"
              loading={busy === 'verify'}
              disabled={!online}
              className="h-11"
            >
              Verifikasi
            </Button>
          </form>
          {!online && (
            <p role="status" className="rounded-md bg-warning-soft px-3 py-2 text-caption font-semibold text-warning">
              {OFFLINE_TEXT}
            </p>
          )}
          <p className="text-caption font-normal text-text-muted">
            Tempel <strong>token Cloud</strong> yang diberikan admin (bentuknya {CLOUD_CODE_HINT}). Aplikasi langsung
            memeriksa nama sekolah, masa aktif, dan sisa harinya ke Server Pusat — paket dan durasi diatur admin, jadi
            tidak perlu dipilih di sini. Token terkunci ke nama sekolah: kode yang tersebar tidak bisa dipakai sekolah lain.
          </p>
          {state === 'ACTIVE' && (
            <Button variant="ghost" onClick={() => setShowExtend(false)}>
              Tutup Formulir Perpanjangan
            </Button>
          )}
          </>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={Wifi}
              loading={busy === 'ping'}
              onClick={() => {
                setBusy('ping')
                void ping()
                  .then((sehat) => {
                    if (sehat) toast('success', 'Server Pusat terjangkau', 'Koneksi internet perangkat siap dipakai.')
                  })
                  .finally(() => setBusy(null))
              }}
            >
              Tes Koneksi
            </Button>
            <Button
              variant="secondary"
              icon={RefreshCw}
              loading={busy === 'refresh'}
              disabled={!online}
              onClick={() => void run('refresh', 'cloud.refresh', {}, 'Status langganan diperbarui')}
            >
              Perbarui Status Langganan
            </Button>
            <Button
              variant="ghost"
              icon={CloudOff}
              loading={busy === 'logout'}
              onClick={() => void run('logout', 'cloud.logout', {}, 'Koneksi cloud di perangkat ini dilepas')}
            >
              Lepas Koneksi Cloud
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
