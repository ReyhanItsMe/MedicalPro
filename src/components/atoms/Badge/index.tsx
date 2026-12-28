import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { cx, type Tone } from '@/lib/format'
import { Icon } from '../Icon'

export const TONE: Record<Tone, string> = {
  success: 'bg-success-soft text-success',
  warning: 'bg-warning-soft text-warning',
  danger: 'bg-danger-soft text-danger',
  info: 'bg-info-soft text-info',
  pmi: 'bg-pmi-50 text-pmi-800',
  neutral: 'bg-bg-subtle text-text-secondary',
}

export const Badge = ({ tone = 'neutral', icon, children, className }: { tone?: Tone; icon?: LucideIcon; children: ReactNode; className?: string }) => (
  <span className={cx('inline-flex items-center gap-1 rounded-sm px-2 py-1 text-caption whitespace-nowrap', TONE[tone], className)}>
    {icon && <Icon as={icon} size={13} />}
    {children}
  </span>
)
