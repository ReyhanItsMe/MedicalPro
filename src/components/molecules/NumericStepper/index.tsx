import { AnimatePresence, motion } from 'framer-motion'
import { Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Icon } from '@/components/atoms/Icon'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx, number } from '@/lib/format'

interface Props { value: number; onChange: (v: number) => void; min?: number; max?: number; label: string }

/** [-] angka [+]. Tahan tombol untuk mengulang, ketuk angka untuk mengetik langsung. */
export function NumericStepper({ value, onChange, min = 0, max = 999_999, label }: Props) {
  const play = useSfx()
  const [dir, setDir] = useState(1)
  const [draft, setDraft] = useState<string | null>(null)
  const live = useRef(value)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  useEffect(() => {
    live.current = value
  }, [value])
  useEffect(() => () => clearTimeout(timer.current), [])

  const step = (d: number) => {
    const n = Math.max(min, Math.min(max, live.current + d))
    if (n === live.current) return stop()
    live.current = n
    setDir(d)
    play(d > 0 ? 'step_up' : 'step_down')
    onChange(n)
  }
  const stop = () => clearTimeout(timer.current)
  const hold = (d: number) => {
    stop()
    step(d)
    let wait = 380
    const loop = () => {
      step(d)
      wait = Math.max(55, wait * 0.8)
      timer.current = setTimeout(loop, wait)
    }
    timer.current = setTimeout(loop, wait)
  }
  const btn = (d: number, off: boolean) => (
    <motion.button type="button" whileTap={{ scale: 0.9 }} disabled={off} aria-label={`${d > 0 ? 'Tambah' : 'Kurangi'} ${label}`}
      onPointerDown={(e) => e.button === 0 && hold(d)}
      onPointerUp={stop}
      onPointerLeave={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          step(d)
        }
      }}
      className="grid size-11 touch-manipulation place-items-center rounded-md text-text-primary transition-colors hover:bg-pmi-50 hover:text-pmi-700 disabled:opacity-35">
      <Icon as={d > 0 ? Plus : Minus} />
    </motion.button>
  )
  return (
    <div role="group" aria-label={label} className="inline-flex h-11 shrink-0 items-center rounded-md border border-border-subtle bg-bg-canvas">
      {btn(-1, value <= min)}
      <div className="relative h-full w-14 overflow-hidden">
        <input
          aria-label={label}
          inputMode="numeric"
          value={draft ?? String(value)}
          onFocus={(e) => {
            setDraft(String(value))
            e.target.select()
          }}
          onChange={(e) => setDraft(e.target.value.replace(/\D/g, '').slice(0, 6))}
          onBlur={() => {
            if (draft !== null && draft !== '') onChange(Math.max(min, Math.min(max, Number(draft))))
            setDraft(null)
          }}
          onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          className={cx('tnum absolute inset-0 w-full bg-transparent text-center font-semibold', draft === null && 'opacity-0')}
        />
        {draft === null && (
          <AnimatePresence initial={false} mode="popLayout" custom={dir}>
            <motion.span key={value} custom={dir} aria-hidden
              variants={{ in: (d: number) => ({ y: d * 18, opacity: 0 }), on: { y: 0, opacity: 1 }, out: (d: number) => ({ y: d * -18, opacity: 0 }) }}
              initial="in" animate="on" exit="out" transition={{ duration: 0.14 }}
              className="tnum pointer-events-none absolute inset-0 grid place-items-center font-semibold">
              {number(value)}
            </motion.span>
          </AnimatePresence>
        )}
      </div>
      {btn(1, value >= max)}
    </div>
  )
}
