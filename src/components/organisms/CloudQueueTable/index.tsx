import { AlertCircle, CloudUpload, Inbox, RotateCcw, Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { EmptyState } from '@/components/molecules/EmptyState'
import { dateTime } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, toast } from '@/stores/ui'

/**
 * Tabel "Antrean Cloud": rincian per baris dari `sync_queue` (bukan hanya
 * angka), dengan aksi kirim-ulang dan buang-per-baris. Antrean berubah lewat
 * siklus latar belakang yang tidak memancarkan event, jadi daftar disegarkan
 * ringan setiap 10 detik (satu baca SQLite lokal, tanpa jaringan).
 */

type QueueItem = {
  id: number
  table: string
  table_label: string
  local_id: number | null
  op: string
  status: 'PENDING' | 'SENT' | 'FAILED'
  attempts: number
  error: string | null
  next_retry_at: string | null
  created_at: string
  label: string
  in_cloud: boolean
}

const STATUS_TONE = { FAILED: 'danger', PENDING: 'warning', SENT: 'success' } as const
const STATUS_TEXT = { FAILED: 'Gagal', PENDING: 'Menunggu', SENT: 'Terkirim' } as const

export function CloudQueueTable() {
  const cloudState = useApp((s) => s.status?.cloud_state ?? s.status?.cloud?.status ?? 'NONE')
  const aktif = cloudState !== 'NONE'
  const [tick, setTick] = useState(0)
  const [busy, setBusy] = useState<number | null>(null)
  useEffect(() => {
    if (!aktif) return
    const t = setInterval(() => setTick((v) => v + 1), 10_000)
    return () => clearInterval(t)
  }, [aktif])
  const queue = useQuery<QueueItem[]>('cloud.queue_list', { tick }, aktif)
  const items = queue.data ?? []
  const gagal = items.filter((q) => q.status === 'FAILED').length

  const nama = (q: QueueItem) => q.label || `${q.table_label} #${q.local_id ?? '?'}`
  const sub = (q: QueueItem) => (q.op === 'DELETE' ? 'Hapus dari Cloud' : q.table_label)

  const cobaLagi = async (q: QueueItem) => {
    setBusy(q.id)
    await run('cloud.queue_retry', { id: q.id }, `${nama(q)} dicoba kirim ulang`)
    setBusy(null)
  }

  const buang = async (q: QueueItem) => {
    const ok = await ask({
      title: 'Hapus data dari perangkat ini?',
      text: q.in_cloud
        ? `"${nama(q)}" (${sub(q)}) dihapus dari perangkat ini beserta data turunannya, lalu penghapusannya diteruskan ke Cloud agar perangkat lain ikut sinkron. Tindakan permanen.`
        : `"${nama(q)}" (${sub(q)}) dihapus dari perangkat ini beserta data turunannya. Data ini belum pernah terkirim ke Cloud, jadi Cloud tidak berubah. Tindakan permanen.`,
      action: 'Hapus Permanen',
    })
    if (!ok) return
    setBusy(q.id)
    const res = await run<{ removed: number; cloud: number; label: string }>('cloud.queue_discard', { id: q.id })
    if (res) {
      const { removed, cloud, label } = res.value
      toast(
        'success',
        removed > 0 ? `${label}: ${removed} data dihapus` : `${label}: entri antrean dibuang`,
        cloud > 0 ? `Penghapusan diteruskan ke Cloud untuk ${cloud} data.` : 'Data belum pernah terkirim; Cloud tidak berubah.',
      )
    }
    setBusy(null)
  }

  if (!aktif) return null
  return (
    <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <CloudUpload size={18} className="text-pmi-600" />
          <div>
            <h2 className="text-h2">Antrean Cloud</h2>
            <p className="text-caption text-text-secondary">
              Data yang menunggu dikirim ke Cloud. Baris gagal bisa dicoba ulang atau dibuang dari perangkat ini.
            </p>
          </div>
        </div>
        <Badge tone={gagal ? 'danger' : items.length ? 'warning' : 'success'}>
          {gagal ? `${gagal} gagal` : items.length ? `${items.length} antre` : 'Sinkron'}
        </Badge>
      </div>

      {items.length === 0 ? (
        <EmptyState icon={Inbox} title="Antrean kosong — semua data sudah tersinkron" />
      ) : (
        <ul className="grid gap-2">
          {items.map((q) => (
            <li key={q.id} className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-wrap items-center gap-2">
                  <Badge tone={STATUS_TONE[q.status] ?? 'neutral'}>{STATUS_TEXT[q.status] ?? q.status}</Badge>
                  <p className="truncate text-body font-medium text-text-primary">{nama(q)}</p>
                  <span className="text-caption text-text-muted">{sub(q)}</span>
                </div>
                <div className="flex shrink-0 gap-1">
                  {q.status !== 'SENT' && (
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={RotateCcw}
                      label="Coba kirim ulang"
                      loading={busy === q.id}
                      onClick={() => void cobaLagi(q)}
                    >
                      Coba Lagi
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    label="Hapus dari perangkat"
                    loading={busy === q.id}
                    onClick={() => void buang(q)}
                  >
                    Hapus
                  </Button>
                </div>
              </div>
              <p className="tnum text-caption text-text-muted">
                Dicoba {q.attempts}× · dibuat {dateTime(q.created_at)}
                {q.status === 'PENDING' && q.next_retry_at ? ` · dicoba lagi ${dateTime(q.next_retry_at)}` : ''}
              </p>
              {q.error && (
                <p className="flex items-start gap-1 text-caption font-normal text-danger">
                  <AlertCircle size={14} className="mt-0.5 shrink-0" />
                  <span className="min-w-0 break-words">{q.error}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
