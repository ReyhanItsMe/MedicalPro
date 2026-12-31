import { Clock, LogOut, UserCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { EmptyState } from '@/components/molecules/EmptyState'
import { cx, date, shortDate } from '@/lib/format'
import { useApp } from '@/stores/app'
import { ask, openKiosk } from '@/stores/ui'
import { useQuery } from '@/services/query'
import type { DutyDay, Treatment } from '@/types'

/**
 * Mode layar ringkas meja UKS: tampilan read-only untuk PC/tablet di meja
 * UKS — hanya siswa yang sedang dirawat dan petugas yang jaga hari ini.
 * Tanpa menu kas, pengaturan, atau data sensitif; keluar lewat konfirmasi.
 * Data menyegarkan sendiri setiap ada perubahan (sistem peristiwa aplikasi).
 */
export function KioskScreen() {
  const school = useApp((s) => s.boot?.license?.school ?? s.boot?.account?.school_name ?? 'UKS Sekolah')
  const resting = useQuery<Treatment[]>('treatment.list', { status: 'RESTING' })
  const day = useQuery<DutyDay>('duty.day', {})
  const [now, setNow] = useState(() => new Date())

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(t)
  }, [])

  const keluar = async () => {
    const ok = await ask({
      title: 'Keluar Mode Meja UKS?',
      text: 'Kembali ke aplikasi lengkap dengan menu kas, pengaturan, dan data.',
      action: 'Keluar',
    })
    if (ok) openKiosk(false)
  }

  const jam = now.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

  return (
    <div className="fixed inset-0 z-50 grid grid-rows-[auto_1fr] gap-4 overflow-auto bg-bg-canvas p-4 lg:p-8">
      <header className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="truncate text-h1 font-bold text-text-primary">{school}</h1>
          <p className="text-caption text-text-secondary">
            {shortDate(now.toISOString())} · {date(now.toISOString())}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 rounded-md border border-border-subtle bg-bg-elevated px-3 py-2">
            <Clock size={20} className="text-pmi-600" />
            <span className="tnum text-h2 font-bold">{jam}</span>
          </div>
          <Button variant="secondary" icon={LogOut} onClick={() => void keluar()}>
            Keluar
          </Button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-h2">Sedang di UKS</h2>
            <span className="tnum text-h2 font-bold text-pmi-600">{resting.data?.length ?? 0}</span>
          </div>
          {resting.data?.length ? (
            <ul className="grid gap-3">
              {resting.data.map((t) => (
                <li key={t.id} className="rounded-md border border-border-subtle bg-bg-subtle p-3">
                  <p className="text-h2 font-bold text-text-primary">{t.full_name}</p>
                  <p className="text-body text-text-secondary">
                    {t.class_name} · masuk {labelJam(t.check_in_at)}
                  </p>
                  {t.complaint && <p className="mt-1 text-caption text-text-muted">{t.complaint}</p>}
                </li>
              ))}
            </ul>
          ) : (
            <div className="grid place-items-center py-16">
              <p className="text-h2 text-text-muted">Ruang UKS kosong</p>
            </div>
          )}
        </section>

        <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
          <div className="mb-3 flex items-center gap-2">
            <UserCheck size={20} className="text-pmi-600" />
            <h2 className="text-h2">Petugas Jaga Hari Ini</h2>
          </div>
          {day.data?.roster?.length ? (
            <ul className="grid gap-3">
              {day.data.roster.map((r) => (
                <li key={`${r.volunteer_id}-${r.start_time}`} className="flex items-center justify-between rounded-md border border-border-subtle bg-bg-subtle p-3">
                  <div className="min-w-0">
                    <p className="text-h2 font-bold text-text-primary">{r.full_name}</p>
                    <p className="text-caption text-text-secondary">
                      {r.start_time.slice(0, 5)} – {r.end_time.slice(0, 5)}
                    </p>
                  </div>
                  <span className={cx('text-caption font-semibold', r.status ? 'text-success' : 'text-text-muted')}>
                    {r.status === 'PRESENT' ? 'Sudah Jaga' : r.status === 'LATE' ? 'Terlambat' : r.status ? 'Tercatat' : 'Belum Presensi'}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState icon={UserCheck} title="Belum ada jadwal jaga" text="Hari ini tidak ada relawan yang terjadwal." />
          )}
        </section>
      </div>
    </div>
  )
}

const labelJam = (iso?: string | null) => {
  const d = new Date((iso ?? '').replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}
