import { ChevronDown } from 'lucide-react'
import { useRef, useState } from 'react'
import { controlClass, Field, type FieldProps } from '@/components/atoms/Field'
import { Icon } from '@/components/atoms/Icon'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { OptionList, type Option } from '../CustomSelect'
import { Popover } from '../Popover'

interface Props<T> extends FieldProps { value: T[]; onChange: (v: T[]) => void; options: Option<T>[]; placeholder?: string }

export function CustomMultiSelect<T extends string | number>({ value, onChange, options, placeholder = 'Pilih', label, ...field }: Props<T>) {
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  const play = useSfx()
  const names = options.filter((o) => value.includes(o.value)).map((o) => o.label)
  return (
    <Field label={label} {...field}>
      <button ref={anchor} type="button" aria-haspopup="listbox" aria-expanded={open} aria-label={label}
        onClick={() => {
          play('tap')
          setOpen((o) => !o)
        }}
        className={cx(controlClass(field.error), 'flex h-11 items-center justify-between gap-2 px-3 text-left')}>
        <span className={cx('truncate', !names.length && 'text-text-muted')}>{names.join(', ') || placeholder}</span>
        <Icon as={ChevronDown} className="text-text-secondary" />
      </button>
      <Popover open={open} onClose={() => setOpen(false)} anchor={anchor} title={label ?? placeholder}>
        <OptionList options={options} selected={value} search={options.length > 7} empty="Tidak ada pilihan"
          onPick={(v) => {
            play('tick')
            onChange(value.includes(v) ? value.filter((x) => x !== v) : [...value, v])
          }} />
      </Popover>
    </Field>
  )
}
