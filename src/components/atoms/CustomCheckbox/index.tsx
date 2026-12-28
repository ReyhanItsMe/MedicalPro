import { motion } from 'framer-motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'

export function CustomCheckbox({ checked, onChange, label }: { checked: boolean; onChange: (v: boolean) => void; label: string }) {
  const play = useSfx()
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={() => {
        play('tick')
        onChange(!checked)
      }}
      className="flex min-h-11 items-center gap-3 rounded-sm text-left font-medium"
    >
      <span className={cx('grid size-5 shrink-0 place-items-center rounded-xs border transition-colors', checked ? 'border-pmi-600 bg-pmi-600' : 'border-border-strong bg-bg-canvas')}>
        <svg viewBox="0 0 16 16" className="size-3.5" aria-hidden>
          <motion.path d="M3 8.5 6.5 12 13 4.5" fill="none" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" className="stroke-white"
            initial={false} animate={{ pathLength: checked ? 1 : 0, opacity: checked ? 1 : 0 }} transition={{ duration: 0.16 }} />
        </svg>
      </span>
      {label}
    </button>
  )
}
