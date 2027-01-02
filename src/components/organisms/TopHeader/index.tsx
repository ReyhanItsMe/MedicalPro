import { Bell, CalendarDays, DatabaseBackup, QrCode } from 'lucide-react'
import { Avatar } from '@/components/atoms/Avatar'
import { Button } from '@/components/atoms/Button'
import { HeaderWave } from '@/components/atoms/HeaderWave'
import { Icon } from '@/components/atoms/Icon'
import { ConnectionPill, useConnection } from '@/components/molecules/ConnectionPill'
import { cx, daysUntil } from '@/lib/format'
import { useApp } from '@/stores/app'
import { go, openCalendar, openNetwork, useUi, type Page } from '@/stores/ui'
import { useQuery } from '@/services/query'
import type { NotifyInbox } from '@/types'

const TITLES: Record<Page, [string, string]> = {
  dashboard: ['Beranda & Statistik', 'Ringkasan operasional UKS'],
  patients: ['Pasien & Berobat', 'Layanan kunjungan dan istirahat'],
  stats: ['Statistik Lengkap', 'Semua data kunjungan, tanda vital, relawan & tindak lanjut'],
  notify: ['Notifikasi', 'Peringatan sistem, pengingat & notifikasi perangkat'],
  inventory: ['Inventaris', 'Obat, alat P3K & bahan habis pakai'],
  duty: ['Jaga & Presensi', 'Jadwal relawan, absensi QR & sanksi'],
  cash: ['Kas & RAB', 'Buku kas dan rencana anggaran biaya'],
  settings: ['Pengaturan', 'Profil sekolah, kelas, jaringan & backup'],
}

export function TopHeader({ onQuickScan }: { onQuickScan: () => void }) {
  const page = useUi((s) => s.page)
  const boot = useApp((s) => s.boot)
  const status = useApp((s) => s.status)
  const conn = useConnection()
  const inbox = useQuery<NotifyInbox>('notify.list')
  const unread = inbox.data?.unread ?? 0
  const [title, sub] = TITLES[page]
  const license = boot?.license ?? status?.license
  // Nama sekolah bisa datang dari tiga tempat: lisensi (paling resmi), akun
  // sekolah di perangkat ini, atau akun yang dibagikan Akun Pusat. Semua dibaca
  // dengan `?.` karena perangkat Client bisa belum punya akun sama sekali.
  const school = boot?.license?.school ?? boot?.account?.school_name ?? status?.local_account?.school_name

  const last = boot?.settings?.last_backup_at
  const interval = boot?.settings?.backup_interval_days ?? 7
  const backupDue =
    status?.mode === 'host' && (!last || -daysUntil(last) >= interval)

  // Konten header dipakai dua layout: mobile (gelombang merah di puncak, judul
  // langsung di latar lembut) dan desktop (bar kaca membulat ke bawah).
  const judul = (
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="truncate text-h2 lg:text-h1">{title}</h1>
            {license?.tier === 'PMR' && (
              <span className="hidden shrink-0 rounded-full border border-border-subtle bg-bg-subtle px-2 py-0.5 text-[11px] font-semibold text-text-secondary sm:inline-block">
                Edisi Komunitas — MedicalPro
              </span>
            )}
          </div>
          <p className="hidden truncate text-caption font-normal text-text-secondary lg:block">{sub}</p>
        </div>
  )
  const aksi = (
        <div className="flex shrink-0 items-center gap-2">
          {backupDue && (
            <button
              type="button"
              onClick={() => go('settings', 'backup')}
              aria-label="Pengingat backup data"
              className="relative grid size-11 place-items-center rounded-full bg-warning-soft text-warning transition-colors hover:opacity-90"
            >
              <Icon as={DatabaseBackup} size={18} />
              <span className="absolute top-2 right-2 size-2 rounded-full bg-warning" aria-hidden />
            </button>
          )}

          {/* Kalender & pengingat */}
          <button
            type="button"
            onClick={() => openCalendar(true)}
            aria-label="Buka kalender & pengingat"
            className="grid size-11 place-items-center rounded-full border border-border-subtle bg-bg-elevated/80 text-text-secondary transition-colors hover:bg-bg-subtle"
          >
            <Icon as={CalendarDays} size={18} />
          </button>

          {/* Notifikasi */}
          <button
            type="button"
            onClick={() => go('notify')}
            aria-label={unread ? `Notifikasi, ${unread} belum dibaca` : 'Notifikasi'}
            className="relative grid size-11 place-items-center rounded-full border border-border-subtle bg-bg-elevated/80 text-text-secondary transition-colors hover:bg-bg-subtle"
          >
            <Icon as={Bell} size={18} />
            {unread > 0 && (
              <span className="tnum absolute -top-1 -right-1 grid min-w-5 place-items-center rounded-full bg-pmi-600 px-1 text-caption font-bold text-white">
                {unread > 9 ? '9+' : unread}
              </span>
            )}
          </button>

          {/* Mobile compact connection dot */}
          <button
            type="button"
            onClick={() => openNetwork(true)}
            aria-label={`Status jaringan: ${conn.label}`}
            className="flex h-11 items-center gap-2 rounded-full border border-border-subtle bg-bg-elevated/80 px-3 text-caption font-semibold text-text-secondary lg:hidden"
          >
            <span
              className={cx(
                'size-2.5 rounded-full',
                conn.tone === 'success' ? 'mp-beat bg-success' : conn.tone === 'danger' ? 'bg-danger' : 'bg-text-muted',
              )}
            />
            <span className={cx('text-caption font-semibold', conn.on ? 'text-success' : 'text-text-muted')}>
              {conn.on ? 'Online' : 'Offline'}
            </span>
            {status?.queue_count ? <span className="tnum text-warning">{status.queue_count}</span> : null}
          </button>

          {/* Desktop actions */}
          <div className="hidden items-center gap-2 lg:flex">
            <ConnectionPill />
            <Button variant="primary" size="sm" icon={QrCode} onClick={onQuickScan}>
              Scan QR
            </Button>
            <button
              type="button"
              onClick={() => go('settings')}
              className="flex h-11 items-center gap-2 rounded-full px-2 text-left transition-colors hover:bg-bg-subtle"
              aria-label="Profil sekolah"
            >
              <Avatar
                name={school ?? 'UKS'}
                className="size-8 text-caption"
              />
              <span className="hidden max-w-36 truncate text-caption font-semibold text-text-primary xl:block">
                {school ?? 'MedicalPro'}
              </span>
            </button>
          </div>
        </div>
  )
  return (
    <header className="sticky top-0 z-30 pt-safe">
      {/* Mobile: gelombang merah di puncak layar, judul langsung di latar lembut */}
      <div className="relative bg-bg-canvas/70 pb-2 backdrop-blur-md lg:hidden">
        <HeaderWave />
        <div className="flex items-center justify-between gap-3 px-4 pt-1">
          {judul}
          {aksi}
        </div>
      </div>
      {/* Desktop: bar kaca membulat ke bawah */}
      <div className="mp-glass-bar hidden h-[60px] items-center justify-between gap-3 px-6 lg:flex">
        {judul}
        {aksi}
      </div>
    </header>
  )
}
