import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { SoftBlob } from '@/components/atoms/SoftBlob'
import { Icon } from '@/components/atoms/Icon'
import { ease } from '@/design-system/motion'
import { cx, type Tone } from '@/lib/format'

/** Texture & bentuk dekor mengikuti tone banner. */
const DECOR: Record<Tone, { variant: number; tint: string; texture: number; blob: string }> = {
  pmi: { variant: 0, tint: 'text-pmi-600', texture: 0, blob: 'bg-gradient-to-br from-pmi-100 via-pmi-50 to-transparent' },
  success: { variant: 6, tint: 'text-success', texture: 1, blob: 'bg-gradient-to-br from-success-soft via-bg-subtle to-transparent' },
  warning: { variant: 3, tint: 'text-warning', texture: 2, blob: 'bg-gradient-to-br from-warning-soft via-bg-subtle to-transparent' },
  danger: { variant: 5, tint: 'text-danger', texture: 2, blob: 'bg-gradient-to-br from-danger-soft via-bg-subtle to-transparent' },
  info: { variant: 2, tint: 'text-info', texture: 0, blob: 'bg-gradient-to-br from-info-soft via-bg-subtle to-transparent' },
  neutral: { variant: 6, tint: 'text-text-secondary', texture: 1, blob: 'bg-gradient-to-br from-bg-soft via-bg-subtle to-transparent' },
}

export const AlertBanner = ({ tone, icon, title, children, action }: { tone: Tone; icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) => {
  const d = DECOR[tone]
  return (
    <motion.div
      role="status"
      initial={{ opacity: 0, y: -4 }}
      animate={{ opacity: 1, y: 0 }}
      transition={ease.standard}
      className={cx('relative flex flex-wrap items-center gap-3 overflow-hidden rounded-2xl px-4 py-3', TONE[tone])}
    >
      {/* Texture + bola gradasi + shape di sudut kanan (ikuti tone) */}
      <CardTexture i={d.texture} opacity="opacity-[0.14]" />
      <SoftBlob tint={d.blob} className="absolute -top-12 -right-10 size-36" />
      <CardDecor variant={d.variant} className="absolute -right-4 -bottom-6 h-20 w-20 opacity-60" />
      <Icon as={icon} size={20} className="relative shrink-0" />
      <div className="relative min-w-0 flex-1 basis-48">
        <p className="font-bold">{title}</p>
        {children && <div className="text-text-primary">{children}</div>}
      </div>
      {action && <div className="relative">{action}</div>}
    </motion.div>
  )
}
