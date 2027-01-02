import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { CardDecor } from '@/components/atoms/CardDecor'
import { Icon } from '@/components/atoms/Icon'

export const EmptyState = ({ icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) => (
  <div className="relative grid justify-items-center gap-2 overflow-hidden rounded-xl border border-dashed border-border-strong px-6 py-10 text-center">
    <CardDecor variant={6} className="absolute -right-5 -bottom-7 h-24 w-24 opacity-50 text-pmi-600" />
    <Icon as={icon} size={28} className="text-text-muted" />
    <p className="text-h3">{title}</p>
    {text && <p className="max-w-sm text-text-secondary">{text}</p>}
    {action && <div className="mt-2">{action}</div>}
  </div>
)
