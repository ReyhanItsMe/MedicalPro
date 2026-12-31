import { Cloud, RefreshCw, Server, Trash2, Wifi, WifiOff } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomToggle } from '@/components/atoms/CustomToggle'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { Chip } from '@/components/molecules/Chip'
import { cx, dateTime, NETWORK_MODES } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { call } from '@/services/api'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, go, openNetwork, toast, useUi } from '@/stores/ui'
import type { QueueEntry, SettingsMap } from '@/types'
import { CustomModal } from '../CustomModal'
import { QrPairingCard } from '../QrPairingCard'

interface SyncDiag {
  realtime: { state: string; last_event_secs_ago: number | null }
  last_pull: string
  queue: { pending: number; failed: number; failed_sample: { table_name: string; op: string; error: string }[] }
  conflicts: number
  devices: { device_id: string; device_name: string; updated_at: string }[]
}

export function NetworkPanel() {
  const open = useUi((s) => s.network)
  const status = useApp((s) => s.status)
  const boot = useApp((s) => s.boot)
  const setStatus = useApp((s) => s.setStatus)
  const [busy, setBusy] = useState(false)

  const queue = useQuery<QueueEntry[]>('queue.list', {}, open && status?.mode === 'client')
  const diagQ = useQuery<SyncDiag>('cloud.diag', {}, open && !!status?.cloud_enabled)
  const diag = diagQ.data

  const toggleHost = async (on: boolean) => {
    setBusy(true)
    try {
      const next = await call<typeof status>(on ? 'app.host_start' : 'app.host_stop')
      if (next) await setStatus(next)
      toast(on ? 'success' : 'info', on ? 'Server lokal aktif' : 'Server lokal dimatikan')
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const setMode = async (mode: SettingsMap['network_mode']) => {
    await run('settings.set', { values: { network_mode: mode } }, `Mode jaringan diubah ke ${NETWORK_MODES[mode]}`)
  }

  const retryQueue = async () => {
    setBusy(true)
    try {
      await run('queue.retry', {}, 'Mencoba mengirim ulang antrean')
    } finally {
      setBusy(false)
    }
  }

  const discardQueue = async (id: number) => {
    const ok = await ask({
      title: 'Buang antrean ini?',
      text: 'Baris gagal dibuang dari antrean. Data yang sudah pernah terkirim tetap aman; hanya data yang belum pernah terkirim sama sekali yang ikut dihapus dari perangkat.',
      action: 'Buang',
      danger: true,
    })
    if (ok) await run('queue.discard', { id }, 'Item antrean dibuang')
  }

  const isHost = status?.mode === 'host'
  const isClient = status?.mode === 'client'

  return (
    <CustomModal
      open={open}
      onClose={() => openNetwork(false)}
      title="Status Jaringan Lokal"
      description={isHost ? 'Mode Akun Pusat (Host)' : 'Mode Perangkat Terhubung (Client)'}
      size="md"
      footer={
        <Button
          variant="secondary"
          onClick={() => {
            openNetwork(false)
            go('settings', 'network')
          }}
        >
          Pengaturan Jaringan Lengkap
        </Button>
      }
    >
      <div className="grid gap-4">
        {diag && (
          <section className="grid gap-2 rounded-lg border border-border-subtle bg-bg-subtle p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="font-semibold">Diagnostik Sinkron Cloud</p>
              <span
                className={cx(
                  'text-caption font-semibold',
                  diag.realtime.state === 'connected' ? 'text-success' : 'text-text-secondary',
                )}
              >
                {diag.realtime.state === 'connected'
                  ? 'Realtime tersambung'
                  : diag.realtime.state === 'connecting'
                    ? 'Realtime menyambung…'
                    : 'Realtime mati · polling jalan'}
              </span>
            </div>
            <div className="grid gap-1 text-caption font-normal text-text-secondary">
              <p>
                Tarik data terakhir: {diag.last_pull ? dateTime(diag.last_pull) : 'belum pernah'}
                {diag.realtime.last_event_secs_ago != null
                  ? ` · event realtime ${diag.realtime.last_event_secs_ago} dtk lalu`
                  : ''}
              </p>
              <p>
                Antrean: {diag.queue.pending} menunggu · {diag.queue.failed} gagal · konflik belum ditinjau:{' '}
                {diag.conflicts}
              </p>
              {(diag.queue.failed_sample ?? []).map((s, i) => (
                <p key={i} className="break-all text-text-muted">
                  • Gagal {s.op} {s.table_name}: {s.error}
                </p>
              ))}
              {(diag.devices ?? []).length > 0 && (
                <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
                  {diag.devices.map((d) => (
                    <span key={d.device_id} className="flex items-center gap-1.5">
                      <span
                        className={cx(
                          'size-2 rounded-full',
                          new Date(d.updated_at).getTime() > Date.now() - 120_000 ? 'bg-success' : 'bg-border-strong',
                        )}
                      />
                      {d.device_name || d.device_id}
                    </span>
                  ))}
                </div>
              )}
            </div>
          </section>
        )}
        {isHost && boot && (
          <>
            <div className="rounded-lg border border-border-subtle bg-bg-subtle p-4">
              <CustomToggle
                checked={!!status?.server.running}
                onChange={(v) => void toggleHost(v)}
                disabled={busy}
                tone="success"
                label="Aktifkan Server Jaringan Lokal"
                hint="Izinkan perangkat anggota terhubung lewat LAN, Hotspot, atau WiFi Router."
              />
            </div>

            <div className="grid gap-2">
              <p className="text-caption font-semibold text-text-secondary">Mode Jaringan</p>
              <div className="flex flex-wrap gap-2">
                {(['LAN', 'HOTSPOT', 'WIFI'] as const).map((m) => (
                  <Chip key={m} on={boot.settings?.network_mode === m} onClick={() => void setMode(m)}>
                    {NETWORK_MODES[m]}
                  </Chip>
                ))}
              </div>
            </div>

            {status?.server.running && status.server.port ? (
              <QrPairingCard
                ips={status.server.ips}
                port={status.server.port}
                username={boot.account?.username ?? ''}
                schoolName={boot.license?.school ?? boot.account?.school_name ?? ''}
              />
            ) : (
              <AlertBanner tone="info" icon={Server} title="Berjalan Offline Lokal">
                Nyalakan server lokal di atas untuk menampilkan alamat IP &amp; QR Pairing bagi perangkat anggota.
              </AlertBanner>
            )}
          </>
        )}

        {isClient && status.cloud_enabled && (
          <AlertBanner
            tone={status.cloud_state === 'ACTIVE' ? 'success' : status.cloud_state === 'GRACE' ? 'warning' : 'info'}
            icon={Cloud}
            title="Perangkat Client Cloud"
          >
            Data sekolah ditarik dari Server Pusat. Perangkat ini boleh mencatat data baru; hasilnya dikirim ke Cloud
            otomatis dan digabung dengan data Akun Pusat.{' '}
            {status.cloud_state === 'ACTIVE'
              ? 'Semua perubahan sudah tersinkron.'
              : status.cloud_state === 'GRACE'
                ? 'Server Pusat sementara tak terjangkau — masa tenggang berjalan, data aman di perangkat.'
                : 'Menunggu koneksi internet untuk menyinkronkan.'}
          </AlertBanner>
        )}

        {isClient && status?.remote && (
          <>
            <AlertBanner
              tone={status.connected ? 'success' : 'danger'}
              icon={status.connected ? Wifi : WifiOff}
              title={status.connected ? 'Terhubung ke Akun Pusat' : 'Koneksi ke Akun Pusat terputus'}
            >
              <div className="min-w-0">
                <p className="tnum overflow-x-auto whitespace-nowrap font-mono text-caption select-all">
                  {status.remote.school_name} ({status.remote.ip}:{status.remote.port}@{status.remote.username})
                </p>
              </div>
            </AlertBanner>

            <div className="grid gap-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-h3">
                  Antrean Offline <Badge tone={status.queue_count ? 'warning' : 'neutral'}>{status.queue_count}</Badge>
                </p>
                {status.queue_count > 0 && (
                  <Button size="sm" icon={RefreshCw} loading={busy} onClick={() => void retryQueue()}>
                    Kirim Ulang
                  </Button>
                )}
              </div>

              {queue.data && queue.data.length > 0 ? (
                <ul className="grid gap-2">
                  {queue.data.map((q) => (
                    <li
                      key={q.id}
                      className="flex items-start justify-between gap-3 rounded-md border border-border-subtle bg-bg-elevated p-3"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <Badge tone={q.status === 'FAILED' ? 'danger' : 'warning'}>
                            {q.status === 'FAILED' ? 'Gagal' : 'Menunggu'}
                          </Badge>
                          <code className="font-mono text-caption text-text-primary">{q.cmd}</code>
                        </div>
                        <p className="tnum mt-1 text-caption font-normal text-text-muted">{dateTime(q.created_at)}</p>
                        {q.error && <p className="mt-1 text-caption font-normal text-danger">{q.error}</p>}
                      </div>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        label="Buang antrean"
                        onClick={() => void discardQueue(q.id)}
                      />
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="rounded-md bg-bg-subtle px-4 py-3 text-caption font-normal text-text-secondary">
                  Tidak ada perubahan yang tertunda. Semua data sudah tersinkronisasi.
                </p>
              )}
            </div>
          </>
        )}
      </div>
    </CustomModal>
  )
}
