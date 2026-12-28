import { motion } from 'framer-motion'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'

export interface RadioOption<T extends string> { value: T; label: string; hint?: string }

export function CustomRadio<T extends string>({ value, onChange, options, label }: { value: T; onChange: (v: T) => void; options: RadioOption<T>[]; label: string }) {
  const play = useSfx()
  return (
    <div role="radiogroup" aria-label={label} className="grid gap-2">
      {options.map((o) => {
        const on = o.value === value
        return (
          <button key={o.value} type="button" role="radio" aria-checked={on}
            onClick={() => {
              play('tick')
              onChange(o.value)
            }}
            className={cx('flex min-h-11 items-center gap-3 rounded-md border px-3 py-2.5 text-left transition-colors', on ? 'border-pmi-600 bg-pmi-50' : 'border-border-subtle hover:border-border-strong')}>
            <span className={cx('grid size-[18px] shrink-0 place-items-center rounded-full border bg-bg-canvas', on ? 'border-pmi-600' : 'border-border-strong')}>
              <motion.span initial={false} animate={{ scale: on ? 1 : 0 }} transition={spring.snappy} className="size-2.5 rounded-full bg-pmi-600" />
            </span>
            <span>
              <span className="block font-semibold">{o.label}</span>
              {o.hint && <span className="block text-caption font-normal text-text-secondary">{o.hint}</span>}
            </span>
          </button>
        )
      })}
    </div>
  )
}
