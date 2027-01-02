import { AlertTriangle, Bell, BellRing, CheckCheck, CheckCircle2, Info, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { SoftBlob } from '@/components/atoms/SoftBlob'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { EmptyState } from '@/components/molecules/EmptyState'
import { cx, dateTime, lookup } from '@/lib/format'
import { pushNative } from '@/services/notify'
import { run, useQuery } from '@/services/query'
import { go, openCalendar, toast } from '@/stores/ui'
import type { AppNotification, NotifyInbox } from '@/types'

const KIND: Record<AppNotification['kind'], { label: string; tone: 'danger' | 'info' | 'success'; icon: typeof Bell }> = {
  WARNING: { label: 'Peringatan', tone: 'danger', icon: AlertTriangle },
  INFO: { label: 'Info', tone: 'info', icon: Info },
  SUCCESS: { label: 'Selesai', tone: 'success', icon: CheckCircle2 },
}

const PAGES = ['dashboard', 'patients', 'inventory', 'duty', 'cash', 'stats', 'notify', 'settings'] as const

/**
 * Pusat notifikasi: kumpulan peringatan sistem (kapasitas, stok, kedaluwarsa,
 * tindak lanjut siswa, agenda hari ini) + tombol kirim notifikasi native OS.
 */
export function NotificationsPage() {
  const inbox = useQuery<NotifyInbox>('notify.list')
  const [filter, setFilter] = useState<'all' | 'unread'>('all')
  const [syncing, setSyncing] = useState(false)

  // Sinkronisasi kondisi terkini sekali setiap halaman dibuka, lalu kirim ke OS.
  useEffect(() => {
    let live = true
    void (async () => {
      try {
        const res = await run<NotifyInbox>('notify.sync')
        if (!live || !res) return
        const created = res.value.created ?? []
        for (const c of created.slice(0, 3)) void pushNative(c.title, c.body)
      } catch {
        // abaikan: kegiatan utama tetap berjalan tanpa notifikasi
      }
    })()
    return () => {
      live = false
    }
  }, [])

  const items = inbox.data?.items ?? []
  const shown = filter === 'unread' ? items.filter((n) => !n.read_at) : items

  const markAll = async () => {
    setSyncing(true)
    await run('notify.read', {}, 'Semua notifikasi ditandai dibaca')
    setSyncing(false)
  }

  const openTarget = async (n: AppNotification) => {
    if (!n.read_at) await run('notify.read', { id: n.id })
    if (n.page === 'calendar') {
      openCalendar(true)
      return
    }
    if (n.page && (PAGES as readonly string[]).includes(n.page)) go(n.page as (typeof PAGES)[number])
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant={filter === 'all' ? 'soft' : 'secondary'} onClick={() => setFilter('all')}>
            Semua ({items.length})
          </Button>
          <Button size="sm" variant={filter === 'unread' ? 'soft' : 'secondary'} onClick={() => setFilter('unread')}>
            Belum Dibaca ({inbox.data?.unread ?? 0})
          </Button>
          <Button size="sm" variant="secondary" icon={Sparkles} onClick={() => openCalendar(true)}>
            Kalender & Pengingat
          </Button>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="secondary"
            icon={BellRing}
            onClick={async () => {
              const sent = await pushNative(
                'Notifikasi MedicalPro aktif',
                'Peringatan kapasitas, stok, dan pengingat UKS akan tampil di sini.',
              )
              // Jangan bilang "berhasil" kalau izin notifikasi ditolak perangkat.
              if (sent) toast('success', 'Notifikasi uji dikirim', 'Cek laci notifikasi perangkat.')
              else toast('error', 'Notifikasi tidak bisa ditampilkan', 'Izinkan notifikasi MedicalPro di pengaturan perangkat.')
            }}
          >
            Uji Notifikasi
          </Button>
          <Button size="sm" variant="primary" icon={CheckCheck} loading={syncing} disabled={!inbox.data?.unread} onClick={() => void markAll()}>
            Tandai Semua Dibaca
          </Button>
        </div>
      </div>

      {inbox.loading ? (
        <SkeletonList rows={4} />
      ) : shown.length ? (
        <ul className="grid gap-2">
          {shown.map((n) => {
            // Nilai `kind` tak dikenal tetap tampil rapi, bukan membuat halaman blank.
            const meta = lookup(KIND, n.kind, { label: 'Info', tone: 'info' as const, icon: Info })
            return (
              <li
                key={n.id}
                className={cx(
                  'mp-glass relative grid gap-2 overflow-hidden rounded-2xl p-4',
                  !n.read_at && 'ring-1 ring-pmi-300',
                  !n.read_at ? '' : 'opacity-80',
                )}
              >
                <CardTexture i={n.kind === 'WARNING' ? 2 : n.kind === 'SUCCESS' ? 1 : 0} opacity="opacity-[0.12]" />
                <SoftBlob tint={n.kind === 'WARNING' ? 'bg-gradient-to-br from-danger-soft via-bg-subtle to-transparent' : n.kind === 'SUCCESS' ? 'bg-gradient-to-br from-success-soft via-bg-subtle to-transparent' : 'bg-gradient-to-br from-info-soft via-bg-subtle to-transparent'} className="absolute -top-10 -right-8 size-24" />
                <CardDecor variant={n.kind === 'WARNING' ? 3 : n.kind === 'SUCCESS' ? 6 : 0} className="absolute -right-3 -bottom-6 h-16 w-16 opacity-50 text-pmi-600" />
                <div className="relative flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-start gap-3">
                    <span className={cx('mt-0.5 grid size-9 shrink-0 place-items-center rounded-sm', n.kind === 'WARNING' ? 'bg-danger-soft text-danger' : n.kind === 'SUCCESS' ? 'bg-success-soft text-success' : 'bg-info-soft text-info')}>
                      <IconLike kind={n.kind} />
                    </span>
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="min-w-0 break-words font-semibold text-text-primary">{n.title}</p>
                        <Badge tone={meta.tone}>{meta.label}</Badge>
                        {!n.read_at && <Badge tone="pmi">Baru</Badge>}
                      </div>
                      {n.body && <p className="mt-0.5 break-words text-caption font-normal text-text-secondary">{n.body}</p>}
                      <p className="mt-1 text-caption text-text-muted">{dateTime(n.created_at)}</p>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1">
                    {/* Hanya tampilkan tombol bila halamannya memang dikenal. */}
                    {n.page && (n.page === 'calendar' || (PAGES as readonly string[]).includes(n.page)) && (
                      <Button size="sm" variant="secondary" onClick={() => void openTarget(n)}>
                        Buka
                      </Button>
                    )}
                    {!n.read_at && (
                      <Button size="sm" variant="ghost" icon={CheckCheck} label="Tandai dibaca" onClick={() => void run('notify.read', { id: n.id }, 'Ditandai dibaca')} />
                    )}
                  </div>
                </div>
              </li>
            )
          })}
        </ul>
      ) : (
        <EmptyState
          icon={Bell}
          title={filter === 'unread' ? 'Tidak ada notifikasi baru' : 'Belum ada notifikasi'}
          text="Peringatan kapasitas UKS, stok menipis, obat mendekati kedaluwarsa, dan pengingat agenda akan muncul di sini."
        />
      )}
    </div>
  )
}

/** Ikon per jenis tanpa membuat tabel komponen dinamis yang berat. */
function IconLike({ kind }: { kind: AppNotification['kind'] }) {
  const Icon = lookup(KIND, kind, { label: 'Info', tone: 'info' as const, icon: Info }).icon
  return <Icon size={18} />
}
