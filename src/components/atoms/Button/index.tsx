import { motion, type HTMLMotionProps } from 'framer-motion'
import { LoaderCircle, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { spring } from '@/design-system/motion'
import type { SfxId } from '@/design-system/sound/SoundEngine'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { Icon } from '../Icon'

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft'
const V: Record<Variant, string> = {
  // Modern Floating Soft UI: tombol utama gradien merah + bayangan merah lembut.
  primary: 'mp-gradient-red text-white shadow-pmi-soft hover:opacity-95',
  secondary: 'border border-border-subtle bg-bg-elevated text-text-primary hover:border-border-strong hover:bg-bg-subtle',
  ghost: 'text-text-secondary hover:bg-bg-subtle hover:text-text-primary',
  danger: 'border border-border-subtle bg-bg-elevated text-danger hover:bg-danger-soft',
  soft: 'bg-pmi-50 text-pmi-800 hover:bg-pmi-100',
}

interface Props extends Omit<HTMLMotionProps<'button'>, 'children'> {
  variant?: Variant
  size?: 'md' | 'sm'
  icon?: LucideIcon
  loading?: boolean
  sfx?: SfxId | null
  children?: ReactNode
  /** Wajib untuk tombol tanpa teks. */
  label?: string
}

export function Button({ variant = 'secondary', size = 'md', icon, loading, sfx = 'tap', children, label, className, onClick, disabled, ...rest }: Props) {
  const play = useSfx()
  const off = disabled || loading
  return (
    <motion.button
      type="button"
      whileTap={off ? undefined : { scale: 0.97 }}
      transition={spring.snappy}
      disabled={off}
      aria-label={label}
      aria-busy={loading}
      onClick={(e) => {
        if (sfx) play(sfx)
        onClick?.(e)
      }}
      className={cx(
        'inline-flex shrink-0 items-center justify-center gap-2 rounded-full font-semibold whitespace-nowrap transition-colors disabled:opacity-55',
        size === 'md' ? 'h-11' : 'h-11 lg:h-9',
        children ? (size === 'md' ? 'px-4' : 'px-3') : size === 'md' ? 'w-11' : 'w-11 lg:w-9',
        V[variant],
        className,
      )}
      {...rest}
    >
      {loading ? <LoaderCircle size={18} className="animate-spin" aria-hidden /> : icon && <Icon as={icon} />}
      {children}
    </motion.button>
  )
}
