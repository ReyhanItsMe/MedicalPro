import { AnimatePresence, motion } from 'framer-motion'
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react'
import { useId, useRef, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { controlClass, Field, type FieldProps } from '@/components/atoms/Field'
import { Icon } from '@/components/atoms/Icon'
import { useSfx } from '@/design-system/sound/useSfx'
import { addMonths, cx, date, DAYS, isoDate, MONTHS, parseDate, today } from '@/lib/format'
import { Popover } from '../Popover'

interface Props extends FieldProps {
  value: string | null
  onChange: (v: string | null) => void
  placeholder?: string
  presets?: { label: string; months: number }[]
  clearable?: boolean
  min?: string
  max?: string
  disabled?: boolean
}

export const EXPIRY_PRESETS = [
  { label: '+1 Bulan', months: 1 },
  { label: '+6 Bulan', months: 6 },
  { label: '+1 Tahun', months: 12 },
  { label: '+2 Tahun', months: 24 },
]

export function CustomDatePicker({ value, onChange, placeholder = 'Pilih tanggal', presets, clearable, min, max, disabled, label, ...field }: Props) {
  const id = useId()
  const anchor = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const play = useSfx()
  const pick = (v: string | null) => {
    play('select')
    onChange(v)
    setOpen(false)
  }
  return (
    <Field id={id} label={label} {...field}>
      <div ref={anchor} className={cx(controlClass(field.error), 'flex h-11 items-center')}>
        <button id={id} type="button" aria-haspopup="dialog" aria-expanded={open} disabled={disabled}
          onClick={() => {
            play('tap')
            setOpen((o) => !o)
          }}
          className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md px-3 text-left disabled:opacity-55">
          <Icon as={CalendarDays} className="text-text-muted" />
          <span className={cx('tnum truncate', !value && 'text-text-muted')}>{value ? date(value) : placeholder}</span>
        </button>
        {clearable && value && (
          <button type="button" aria-label="Kosongkan tanggal" onClick={() => pick(null)} className="grid size-11 place-items-center rounded-md text-text-secondary hover:text-text-primary">
            <Icon as={X} size={16} />
          </button>
        )}
      </div>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} title={label ?? placeholder} width={332}>
        <Calendar value={value} onPick={pick} presets={presets} min={min} max={max} />
      </Popover>
    </Field>
  )
}

function Calendar({ value, onPick, presets, min, max }: { value: string | null; onPick: (v: string) => void } & Pick<Props, 'presets' | 'min' | 'max'>) {
  const play = useSfx()
  const [[month, dir], setMonth] = useState<[string, number]>([`${(value ?? today()).slice(0, 7)}-01`, 0])
  const [years, setYears] = useState(false)
  const move = (n: number) => {
    play('tap')
    setMonth([addMonths(month, n), Math.sign(n)])
  }
  const first = parseDate(month)
  const lead = (first.getDay() + 6) % 7
  const total = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate()
  const now = today()
  const base = first.getFullYear()
  return (
    <div className="p-1">
      <div className="mb-2 flex items-center justify-between">
        <Button variant="ghost" size="sm" icon={ChevronLeft} label="Bulan sebelumnya" onClick={() => move(years ? -12 : -1)} />
        <button type="button" onClick={() => setYears((y) => !y)} aria-expanded={years} className="min-h-11 rounded-sm px-3 text-h3 hover:bg-bg-subtle lg:min-h-9">
          {MONTHS[first.getMonth()]} {base}
        </button>
        <Button variant="ghost" size="sm" icon={ChevronRight} label="Bulan berikutnya" onClick={() => move(years ? 12 : 1)} />
      </div>
      {years ? (
        <div className="grid gap-3">
          <div className="grid grid-cols-5 gap-1">
            {[-2, -1, 0, 1, 2].map((d) => (
              <Cell key={d} on={d === 0} onClick={() => move(d * 12)}>{base + d}</Cell>
            ))}
          </div>
          <div className="grid grid-cols-3 gap-1">
            {MONTHS.map((m, i) => (
              <Cell key={m} on={i === first.getMonth()} onClick={() => {
                move(i - first.getMonth())
                setYears(false)
              }}>{m.slice(0, 3)}</Cell>
            ))}
          </div>
        </div>
      ) : (
        <div className="overflow-hidden">
          <div className="grid grid-cols-7 text-center text-caption text-text-secondary">
            {DAYS.map((d) => <span key={d} className="py-1">{d.slice(0, 3)}</span>)}
          </div>
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.div key={month} initial={{ x: dir * 40, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: dir * -40, opacity: 0 }} transition={{ duration: 0.16 }} className="grid grid-cols-7">
              {Array.from({ length: lead }, (_, i) => <span key={`b${i}`} />)}
              {Array.from({ length: total }, (_, i) => {
                const d = isoDate(new Date(base, first.getMonth(), i + 1))
                return (
                  <Cell key={d} on={d === value} today={d === now} disabled={(!!min && d < min) || (!!max && d > max)} onClick={() => onPick(d)}>{i + 1}</Cell>
                )
              })}
            </motion.div>
          </AnimatePresence>
        </div>
      )}
      <div className="mt-2 flex flex-wrap gap-2 border-t border-border-subtle pt-3">
        {(presets ?? [{ label: 'Hari ini', months: 0 }]).map((p) => (
          <Button key={p.label} size="sm" variant="soft" onClick={() => onPick(addMonths(now, p.months))}>{p.label}</Button>
        ))}
      </div>
    </div>
  )
}

const Cell = ({ on, today, disabled, onClick, children }: { on?: boolean; today?: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) => (
  <button type="button" disabled={disabled} aria-pressed={on} onClick={onClick}
    className={cx('tnum grid h-11 place-items-center rounded-sm font-medium transition-colors disabled:opacity-35', on ? 'bg-pmi-600 text-white' : 'hover:bg-bg-subtle', today && !on && 'font-bold text-pmi-700 ring-1 ring-pmi-600 ring-inset')}>
    {children}
  </button>
)
