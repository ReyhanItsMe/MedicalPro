import type { ReactNode } from 'react'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'

export function Chip({ on, onClick, children }: { on: boolean; onClick: () => void; children: ReactNode }) {
  const play = useSfx()
  return (
    <button type="button" aria-pressed={on}
      onClick={() => {
        play('tick')
        onClick()
      }}
      className={cx('h-11 shrink-0 rounded-full border px-4 font-semibold whitespace-nowrap transition-colors lg:h-9', on ? 'border-pmi-600 bg-pmi-50 text-pmi-800' : 'border-border-subtle text-text-secondary hover:border-border-strong')}>
      {children}
    </button>
  )
}
