import { Wifi, WifiOff } from 'lucide-react'
import { TONE } from '@/components/atoms/Badge'
import { Icon } from '@/components/atoms/Icon'
import { cx, type Tone } from '@/lib/format'
import { useApp } from '@/stores/app'
import { openNetwork } from '@/stores/ui'

export function useConnection(): { label: string; tone: Tone; on: boolean } {
  const s = useApp((x) => x.status)
  // Mode Cloud: status lisensi ikut menentukan, karena penulisan bisa dikunci
  // walau perangkat masih terhubung internet (masa tenggang / berakhir).
  if (s?.cloud_enabled) {
    if (s.cloud_state === 'ACTIVE') return { label: 'Cloud', tone: 'success', on: true }
    if (s.cloud_state === 'GRACE') return { label: 'Cloud · tenggang', tone: 'warning', on: false }
    return { label: 'Cloud · offline', tone: 'danger', on: false }
  }
  if (s?.mode === 'client') return s.connected ? { label: 'Terhubung', tone: 'success', on: true } : { label: 'Terputus', tone: 'danger', on: false }
  return s?.server.running ? { label: 'Host Aktif', tone: 'success', on: true } : { label: 'Host Nonaktif', tone: 'neutral', on: false }
}

export function ConnectionPill({ compact }: { compact?: boolean }) {
  const c = useConnection()
  const queue = useApp((s) => (s.status?.mode === 'client' ? (s.status?.queue_count ?? 0) : (s.status?.pending_sync ?? 0)))
  return (
    <button type="button" onClick={() => openNetwork(true)} aria-label={`Status jaringan: ${c.label}`}
      className={cx('relative inline-flex h-11 items-center gap-2 rounded-md px-3 text-caption font-semibold', TONE[c.tone], compact && 'w-11 justify-center px-0')}>
      <Icon as={c.on ? Wifi : WifiOff} size={16} />
      {!compact && c.label}
      {queue > 0 && <span className="tnum rounded-full bg-warning px-1.5 text-white">{queue}</span>}
    </button>
  )
}
