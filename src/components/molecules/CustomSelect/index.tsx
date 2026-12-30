import { motion } from 'framer-motion'
import { Check, ChevronDown, Plus, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { controlClass, Field, type FieldProps } from '@/components/atoms/Field'
import { Icon } from '@/components/atoms/Icon'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { Popover } from '../Popover'

export interface Option<T> { value: T; label: string; hint?: ReactNode; disabled?: boolean }

interface Props<T> extends FieldProps {
  value: T | null
  onChange: (v: T) => void
  options: Option<T>[]
  placeholder?: string
  search?: boolean
  empty?: string
  /** Bila diisi, teks pencarian yang belum ada bisa dijadikan pilihan baru. */
  onCreate?: (label: string) => void
  disabled?: boolean
}

export function CustomSelect<T extends string | number>({ value, onChange, options, placeholder = 'Pilih', search, empty = 'Tidak ada pilihan', onCreate, disabled, label, ...field }: Props<T>) {
  const id = useId()
  const play = useSfx()
  const anchor = useRef<HTMLButtonElement>(null)
  const [open, setOpen] = useState(false)
  // Daftar pilihan hanya difokuskan otomatis bila pengguna membukanya lewat
  // keyboard (tombol panah). Membuka dengan ketukan tidak boleh memunculkan
  // keyboard layar.
  const [lewatKeyboard, setLewatKeyboard] = useState(false)
  const current = options.find((o) => o.value === value)
  const close = () => {
    setOpen(false)
    anchor.current?.focus({ preventScroll: true })
  }
  return (
    <Field id={id} label={label} {...field}>
      <button
        ref={anchor}
        id={id}
        type="button"
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        aria-controls={`${id}-list`}
        aria-invalid={!!field.error}
        disabled={disabled}
        onClick={() => {
          play('tap')
          setLewatKeyboard(false)
          setOpen((o) => !o)
        }}
        onKeyDown={(e) => {
          if (!open && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
            e.preventDefault()
            setLewatKeyboard(true)
            setOpen(true)
          }
        }}
        className={cx(controlClass(field.error), 'flex h-11 items-center justify-between gap-2 px-3 text-left disabled:opacity-55')}
      >
        <span className={cx('truncate', !current && 'text-text-muted')}>{current?.label ?? placeholder}</span>
        <motion.span animate={{ rotate: open ? 180 : 0 }} transition={spring.snappy} className="text-text-secondary">
          <Icon as={ChevronDown} />
        </motion.span>
      </button>
      <Popover open={open} onClose={close} anchor={anchor} title={label ?? placeholder}>
        <OptionList
          id={`${id}-list`}
          autoFocusList={lewatKeyboard}
          options={options}
          selected={value === null ? [] : [value]}
          search={search ?? options.length > 7}
          empty={empty}
          onCreate={onCreate && ((s) => {
            onCreate(s)
            close()
          })}
          onPick={(v) => {
            play('select')
            onChange(v)
            close()
          }}
        />
      </Popover>
    </Field>
  )
}

interface ListProps<T> { id?: string; options: Option<T>[]; selected: T[]; search: boolean; empty: string; onPick: (v: T) => void; onCreate?: (s: string) => void; autoFocusList?: boolean }

export function OptionList<T extends string | number>({ id, options, selected, search, empty, onPick, onCreate, autoFocusList }: ListProps<T>) {
  const [q, setQ] = useState('')
  const [active, setActive] = useState(() => Math.max(0, options.findIndex((o) => selected.includes(o.value))))
  const box = useRef<HTMLDivElement>(null)
  const shown = useMemo(() => {
    const s = q.trim().toLowerCase()
    return s ? options.filter((o) => o.label.toLowerCase().includes(s)) : options
  }, [q, options])
  const canCreate = !!onCreate && !!q.trim() && !options.some((o) => o.label.toLowerCase() === q.trim().toLowerCase())
  // Tanpa ini pun daftar tetap bisa dipakai dengan sentuhan; fokus otomatis
  // hanya diberikan ketika popup dibuka lewat keyboard.
  useEffect(() => {
    if (!autoFocusList) return
    box.current?.querySelector<HTMLElement>('ul[role="listbox"]')?.focus({ preventScroll: true })
  }, [autoFocusList])
  useEffect(() => {
    box.current?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [active])
  return (
    <div
      ref={box}
      className="flex min-h-0 flex-col"
      onKeyDown={(e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          setActive((i) => (shown.length ? (i + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length : 0))
        }
        if (e.key === 'Enter') {
          e.preventDefault()
          const o = shown[active]
          if (o && !o.disabled) onPick(o.value)
          else if (canCreate) onCreate!(q.trim())
        }
      }}
    >
      {search && (
        <div className={cx(controlClass(), 'mb-2 flex h-11 shrink-0 items-center gap-2 px-3')}>
          <Icon as={Search} className="text-text-muted" />
          <input value={q} aria-label="Cari pilihan" placeholder={onCreate ? 'Cari atau ketik baru' : 'Cari'} autoComplete="off"
            onChange={(e) => {
              setQ(e.target.value)
              setActive(0)
            }}
            className="h-full w-full bg-transparent" />
        </div>
      )}
      <ul id={id} role="listbox" tabIndex={-1} className="min-h-0 overflow-y-auto outline-none">
        {shown.map((o, i) => {
          const on = selected.includes(o.value)
          return (
            <li key={o.value} data-i={i} role="option" aria-selected={on} aria-disabled={o.disabled}
              onPointerEnter={() => setActive(i)}
              onClick={() => !o.disabled && onPick(o.value)}
              className={cx('flex min-h-11 cursor-pointer items-center gap-3 rounded-sm px-3 py-2 select-none', i === active && 'bg-bg-subtle', o.disabled && 'cursor-not-allowed opacity-50')}>
              <span className="min-w-0 flex-1">
                <span className={cx('block truncate', on && 'font-semibold')}>{o.label}</span>
                {o.hint && <span className="block text-caption font-normal text-text-secondary">{o.hint}</span>}
              </span>
              {on && <Icon as={Check} className="text-pmi-600" />}
            </li>
          )
        })}
      </ul>
      {!shown.length && !canCreate && <p className="px-3 py-4 text-center text-text-secondary">{q ? 'Tidak ditemukan' : empty}</p>}
      {canCreate && (
        <button type="button" onClick={() => onCreate!(q.trim())} className="flex min-h-11 items-center gap-2 rounded-sm px-3 text-left font-semibold text-pmi-700 hover:bg-pmi-50">
          <Icon as={Plus} /> Tambah “{q.trim()}”
        </button>
      )}
    </div>
  )
}
