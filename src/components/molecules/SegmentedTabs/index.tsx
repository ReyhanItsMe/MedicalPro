import { motion } from 'framer-motion'
import { useId, type ReactNode } from 'react'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'

export function SegmentedTabs<T extends string | number>({ value, onChange, tabs, label }: { value: T; onChange: (v: T) => void; tabs: { value: T; label: ReactNode }[]; label: string }) {
  const id = useId()
  const play = useSfx()
  return (
    <div role="tablist" aria-label={label} className="no-scrollbar flex overflow-x-auto border-b border-border-subtle">
      {tabs.map((t) => {
        const on = t.value === value
        return (
          <button key={t.value} type="button" role="tab" aria-selected={on}
            onClick={() => {
              play('tab_switch')
              onChange(t.value)
            }}
            className={cx('relative h-11 shrink-0 rounded-full px-4 font-semibold transition-colors', on ? 'text-pmi-700' : 'text-text-secondary hover:text-text-primary')}>
            {t.label}
            {on && <motion.span layoutId={id} transition={spring.snappy} className="absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-pmi-600" />}
          </button>
        )
      })}
    </div>
  )
}
