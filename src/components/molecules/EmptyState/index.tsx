import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/atoms/Icon'

export const EmptyState = ({ icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) => (
  <div className="grid justify-items-center gap-2 rounded-lg border border-dashed border-border-strong px-6 py-10 text-center">
    <Icon as={icon} size={28} className="text-text-muted" />
    <p className="text-h3">{title}</p>
    {text && <p className="max-w-sm text-text-secondary">{text}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
)
