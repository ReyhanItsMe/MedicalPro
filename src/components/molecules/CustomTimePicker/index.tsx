import { Clock } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { controlClass, Field, type FieldProps } from '@/components/atoms/Field'
import { Icon } from '@/components/atoms/Icon'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { Popover } from '../Popover'

const two = (n: number) => String(n).padStart(2, '0')

export function CustomTimePicker({ value, onChange, step = 5, label, ...field }: FieldProps & { value: string; onChange: (v: string) => void; step?: number }) {
  const id = useId()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const play = useSfx()
  const [h, m] = value.split(':')
  return (
    <Field id={id} label={label} {...field}>
      <button ref={anchor} id={id} type="button" aria-haspopup="dialog" aria-expanded={open}
        onClick={() => {
          play('tap')
          setOpen((o) => !o)
        }}
        className={cx(controlClass(field.error), 'flex h-11 items-center gap-2 px-3 text-left')}>
        <Icon as={Clock} className="text-text-muted" />
        <span className="tnum">{value}</span>
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} title={label ?? 'Pilih jam'} width={200}>
        <div className="grid h-64 grid-cols-2 gap-2">
          <Column label="Jam" value={h} items={Array.from({ length: 24 }, (_, i) => two(i))} onPick={(v) => onChange(`${v}:${m}`)} />
          <Column label="Menit" value={m} items={[...new Set([...Array.from({ length: 60 / step }, (_, i) => two(i * step)), m])].sort()}
            onPick={(v) => {
              onChange(`${h}:${v}`)
              setOpen(false)
            }} />
        </div>
      </Popover>
    </Field>
  )
}

function Column({ label, value, items, onPick }: { label: string; value: string; items: string[]; onPick: (v: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const play = useSfx()
  useEffect(() => {
    box.current?.querySelector('[aria-pressed=true]')?.scrollIntoView({ block: 'center' })
  }, [])
  return (
    <div ref={box} aria-label={label} role="group" className="no-scrollbar overflow-y-auto">
      {items.map((v) => (
        <button key={v} type="button" aria-pressed={v === value}
          onClick={() => {
            play('select')
            onPick(v)
          }}
          className={cx('tnum h-11 w-full rounded-sm font-medium', v === value ? 'bg-pmi-600 text-white' : 'hover:bg-bg-subtle')}>
          {v}
        </button>
      ))}
    </div>
  )
}
