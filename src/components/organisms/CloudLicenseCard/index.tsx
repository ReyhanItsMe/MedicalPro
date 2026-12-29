import { Cloud, CloudOff, KeyRound, RefreshCw, ShieldCheck, TimerReset } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput } from '@/components/atoms/CustomInput'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { date } from '@/lib/format'
import { call } from '@/services/api'
import { useApp } from '@/stores/app'
import { toast } from '@/stores/ui'
import type { AppStatus } from '@/types'

/**
 * Kartu Lisensi Cloud di dalam halaman **Profil Sekolah** (bukan halaman baru).
 * Semua aksi diteruskan ke Rust lewat `core_invoke`; tidak ada panggilan Supabase dari UI.
 */
const PLANS = [
  { value: 'SCHOOL', label: 'SCHOOL' },
  { value: 'PMR', label: 'PMR' },
]
const DURATIONS = [
  { value: 30, label: '30 hari (1 bulan)' },
  { value: 90, label: '90 hari (3 bulan)' },
  { value: 180, label: '180 hari (6 bulan)' },
  { value: 365, label: '365 hari (1 tahun)' },
]

const STATUS_TONE = { ACTIVE: 'success', GRACE: 'warning', EXPIRED: 'danger', NONE: 'neutral' } as const
const STATUS_TEXT = {
  ACTIVE: 'Cloud aktif',
  GRACE: 'Masa tenggang',
  EXPIRED: 'Berakhir',
  NONE: 'Belum berlangganan',
} as const

export function CloudLicenseCard() {
  const status = useApp((s) => s.status)
  const setStatus = useApp((s) => s.setStatus)
  const refresh = useApp((s) => s.refresh)
  const isHost = status?.mode === 'host'
  const cloud = status?.cloud
  const state = (status?.cloud_state ?? cloud?.status ?? 'NONE') as keyof typeof STATUS_TEXT
  const [busy, setBusy] = useState<string | null>(null)
  const [email, setEmail] = useState(cloud?.email ?? '')
  const [password, setPassword] = useState('')
  const [code, setCode] = useState('')
  const [plan, setPlan] = useState('SCHOOL')
  const [days, setDays] = useState(365)

  const run = async (key: string, cmd: string, args: object, ok: string) => {
    setBusy(key)
    try {
      const next = await call<AppStatus>(cmd, args)
      if (next && typeof next === 'object' && 'mode' in next) await setStatus(next)
      else await refresh()
      toast('success', ok)
      setPassword('')
      setCode('')
    } catch (e) {
      toast('error', (e as { message: string }).message)
    } finally {
      setBusy(null)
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
            <dd className="truncate font-semibold">{cloud.email}</dd>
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

      {!isHost && (
        <AlertBanner tone="info" icon={ShieldCheck} title="Hanya Host (supervisor)">
          Aktivasi dan perpanjangan lisensi cloud hanya bisa dilakukan dari perangkat Akun Pusat.
        </AlertBanner>
      )}

      {isHost && !cloud?.signed_in && (
        <form
          className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end"
          onSubmit={(e) => {
            e.preventDefault()
            void run('login', 'cloud.login', { email, password }, 'Masuk akun cloud')
          }}
        >
          <CustomInput label="Email akun cloud" type="email" placeholder="namasekolah@sch.id" value={email} onChange={setEmail} required />
          <CustomInput label="Password cloud" type="password" value={password} onChange={setPassword} required />
          <Button type="submit" variant="primary" icon={Cloud} loading={busy === 'login'} className="h-11">
            Masuk
          </Button>
        </form>
      )}

      {isHost && cloud?.signed_in && (
        <div className="grid gap-3">
          <form
            className="grid gap-3 sm:grid-cols-[1fr_140px_170px_auto] sm:items-end"
            onSubmit={(e) => {
              e.preventDefault()
              void run('activate', 'cloud.activate', { code, plan, duration_days: days }, state === 'NONE' ? 'Lisensi cloud aktif' : 'Lisensi cloud diperpanjang')
            }}
          >
            <CustomInput
              label={state === 'NONE' ? 'Kode Lisensi Cloud' : 'Kode lisensi cloud baru'}
              placeholder="MEDCLOUD-xxxxx"
              value={code}
              onChange={setCode}
              icon={KeyRound}
              mono
              required
            />
            <CustomSelect label="Paket" value={plan} onChange={setPlan} options={PLANS} />
            <CustomSelect label="Durasi" value={days} onChange={setDays} options={DURATIONS} />
            <Button type="submit" variant="primary" loading={busy === 'activate'} className="h-11">
              {state === 'NONE' ? 'Aktifkan' : 'Perpanjang'}
            </Button>
          </form>
          <p className="text-caption font-normal text-text-muted">
            Verifikasi memakai lisensi offline yang aktif di perangkat ini, username Akun Pusat, dan nama sekolah yang terdaftar.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="secondary"
              icon={RefreshCw}
              loading={busy === 'refresh'}
              onClick={() => void run('refresh', 'cloud.refresh', {}, 'Status langganan diperbarui')}
            >
              Perbarui Status Langganan
            </Button>
            <Button variant="ghost" icon={CloudOff} loading={busy === 'logout'} onClick={() => void run('logout', 'cloud.logout', {}, 'Keluar dari akun cloud')}>
              Keluar Akun Cloud
            </Button>
          </div>
        </div>
      )}
    </section>
  )
}
