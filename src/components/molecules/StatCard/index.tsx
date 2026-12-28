import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { Icon } from '@/components/atoms/Icon'
import { cx, type Tone } from '@/lib/format'

export const StatCard = ({ label, value, note, icon, tone = 'neutral' }: { label: string; value: ReactNode; note?: ReactNode; icon: LucideIcon; tone?: Tone }) => (
  <div className="min-w-0 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
    <div className="mb-2 flex items-start justify-between gap-2">
      <p className="text-caption text-text-secondary">{label}</p>
      <span className={cx('grid size-8 shrink-0 place-items-center rounded-sm', TONE[tone])}><Icon as={icon} size={17} /></span>
    </div>
    <p className="tnum text-h1 break-words lg:text-display">{value}</p>
    {note && <p className="tnum mt-1 text-caption font-normal text-text-secondary">{note}</p>}
  </div>
)
