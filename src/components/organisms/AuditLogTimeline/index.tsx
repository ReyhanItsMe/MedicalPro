import { History } from 'lucide-react'
import { Badge } from '@/components/atoms/Badge'
import { Icon } from '@/components/atoms/Icon'
import { EmptyState } from '@/components/molecules/EmptyState'
import { dateTime } from '@/lib/format'
import type { AuditLog } from '@/types'

const ACTION_LABEL: Record<string, string> = {
  'app.register': 'Buat Akun',
  'session.login': 'Login Perangkat',
  'session.kick': 'Putus Sesi',
  'account.update': 'Profil Sekolah',
  'account.change_password': 'Ganti Password',
  'settings.set': 'Pengaturan',
  'license.activate': 'Aktivasi Lisensi',
  'backup.restore': 'Restore Backup',
}

export function AuditLogTimeline({ logs }: { logs: AuditLog[] }) {
  if (!logs.length) {
    return <EmptyState icon={History} title="Belum ada aktivitas" text="Semua perubahan data akan tercatat otomatis di sini." />
  }
  return (
    <ol className="relative space-y-3 border-l border-border-subtle pl-5">
      {logs.map((l) => (
        <li key={l.id} className="relative rounded-md border border-border-subtle bg-bg-elevated p-3">
          <span
            aria-hidden
            className="absolute top-4 -left-[25px] grid size-2.5 rounded-full border-2 border-bg-canvas bg-pmi-600"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            {/* Nama perintah panjang (mis. account.change_password) dipotong agar
                tidak mendorong waktu ke luar kartu di HP kecil. */}
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Badge tone="neutral" className="max-w-[52vw] sm:max-w-none">
                <span className="truncate">{ACTION_LABEL[l.action] ?? l.action}</span>
              </Badge>
              <span className="min-w-0 max-w-full truncate text-caption font-semibold text-text-secondary">
                {l.device_name}
              </span>
            </div>
            <time className="tnum shrink-0 text-caption font-normal text-text-muted">{dateTime(l.created_at)}</time>
          </div>
          <p className="mt-1.5 flex items-start gap-1.5 text-body text-text-primary">
            <Icon as={History} size={14} className="mt-1 shrink-0 text-text-muted" />
            <span className="min-w-0 break-words">{l.summary}</span>
          </p>
        </li>
      ))}
    </ol>
  )
}
