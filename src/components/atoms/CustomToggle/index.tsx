import { motion } from 'framer-motion'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'

interface Props { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; tone?: 'pmi' | 'success'; disabled?: boolean }

export function CustomToggle({ checked, onChange, label, hint, tone = 'pmi', disabled }: Props) {
  const play = useSfx()
  return (
    <motion.button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      initial={false}
      whileTap="press"
      onClick={() => {
        play(checked ? 'toggle_off' : 'toggle_on')
        onChange(!checked)
      }}
      className="flex min-h-11 w-full items-center justify-between gap-4 rounded-sm text-left disabled:opacity-55"
    >
      <span>
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-caption font-normal text-text-secondary">{hint}</span>}
      </span>
      <span className={cx('flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors', checked ? (tone === 'pmi' ? 'bg-pmi-600' : 'bg-success') : 'bg-border-strong')}>
        <motion.span
          animate={{ x: checked ? 20 : 0 }}
          variants={{ press: { scaleX: 1.15 } }}
          transition={spring.toggle}
          className="size-5 rounded-full bg-white shadow-md"
        />
      </span>
    </motion.button>
  )
}
