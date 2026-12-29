import type { LucideIcon } from 'lucide-react'
import { useEffect, useId, useState, type InputHTMLAttributes, type ReactNode } from 'react'
import { cx, number } from '@/lib/format'
import { controlClass, Field, type FieldProps } from '../Field'
import { Icon } from '../Icon'

interface Props extends FieldProps, Omit<InputHTMLAttributes<HTMLInputElement>, 'onChange' | 'value' | 'className' | 'required'> {
  value: string
  onChange: (v: string) => void
  icon?: LucideIcon
  prefix?: string
  suffix?: ReactNode
  mono?: boolean
}

export function CustomInput({ label, hint, error, required, className, value, onChange, icon, prefix, suffix, mono, ...rest }: Props) {
  const id = useId()
  return (
    <Field {...{ id, label, hint, error, required, className }}>
      <div className={cx(controlClass(error), 'flex h-11 items-center gap-2 px-3')}>
        {icon && <Icon as={icon} className="text-text-muted" />}
        {prefix && <span className="text-text-secondary">{prefix}</span>}
        <input
          id={id}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          aria-invalid={!!error}
          autoComplete="off"
          className={cx('h-full w-full min-w-0 bg-transparent', mono && 'font-mono text-mono')}
          {...rest}
        />
        {suffix}
      </div>
    </Field>
  )
}

export function CustomTextarea({ label, hint, error, required, className, value, onChange, placeholder, rows = 3 }: FieldProps & { value: string; onChange: (v: string) => void; placeholder?: string; rows?: number }) {
  const id = useId()
  return (
    <Field {...{ id, label, hint, error, required, className }}>
      <textarea
        id={id}
        rows={rows}
        value={value}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={!!error}
        className={cx(controlClass(error), 'resize-none px-3 py-2.5')}
      />
    </Field>
  )
}

/** Angka dengan pemisah ribuan; `decimal` mengizinkan koma desimal (2,5). */
const parseNum = (s: string, decimal: boolean): number | null => {
  const clean = decimal ? s.replace(/[^\d.,]/g, '').replace(/,/g, '.') : s.replace(/\D/g, '')
  if (!clean || clean === '.') return null
  const n = Number(clean)
  return Number.isFinite(n) ? n : null
}
const showNum = (v: number | null, decimal: boolean) =>
  v === null ? '' : decimal ? String(v).replace('.', ',') : number(v)

export const NumberInput = ({
  value,
  onChange,
  decimal = false,
  ...rest
}: Omit<Props, 'value' | 'onChange'> & {
  value: number | null
  onChange: (v: number | null) => void
  /** Izinkan angka desimal (dipakai jumlah stok yang bisa pecahan). */
  decimal?: boolean
}) => {
  const [text, setText] = useState(() => showNum(value, decimal))
  // Nilai dari luar (mis. modal dibuka dengan isi awal) disalin ke kotak isian,
  // kecuali bila teks yang sedang diketik sudah mewakili nilai itu. Tanpa ini,
  // mengetik "2," akan langsung berubah jadi "2".
  useEffect(() => {
    if (parseNum(text, decimal) !== value) setText(showNum(value, decimal))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, decimal])
  return (
    <CustomInput
      {...rest}
      inputMode={decimal ? 'decimal' : 'numeric'}
      value={text}
      onChange={(raw) => {
        const clean = decimal ? raw.replace(/[^\d.,]/g, '').replace(/,/g, '.') : raw.replace(/\D/g, '')
        setText(decimal ? clean.replace('.', ',') : clean)
        onChange(parseNum(clean, decimal))
      }}
    />
  )
}
