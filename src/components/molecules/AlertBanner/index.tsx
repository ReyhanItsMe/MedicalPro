import { motion } from 'framer-motion'
import type { LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { Icon } from '@/components/atoms/Icon'
import { ease } from '@/design-system/motion'
import { cx, type Tone } from '@/lib/format'

export const AlertBanner = ({ tone, icon, title, children, action }: { tone: Tone; icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) => (
  <motion.div role="status" initial={{ opacity: 0, y: -4 }} animate={{ opacity: 1, y: 0 }} transition={ease.standard} className={cx('flex flex-wrap items-center gap-3 rounded-md px-4 py-3', TONE[tone])}>
    <Icon as={icon} size={20} className="shrink-0" />
    <div className="min-w-0 flex-1 basis-48">
      <p className="font-bold">{title}</p>
      {children && <div className="text-text-primary">{children}</div>}
    </div>
    {action}
  </motion.div>
)
