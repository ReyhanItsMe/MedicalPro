import type { LucideIcon } from 'lucide-react'
import { useId, type InputHTMLAttributes, type ReactNode } from 'react'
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

/** Angka bulat dengan pemisah ribuan. */
export const NumberInput = ({ value, onChange, ...rest }: Omit<Props, 'value' | 'onChange'> & { value: number | null; onChange: (v: number | null) => void }) => (
  <CustomInput
    {...rest}
    inputMode="numeric"
    value={value === null ? '' : number(value)}
    onChange={(s) => {
      const d = s.replace(/\D/g, '').slice(0, 12)
      onChange(d ? Number(d) : null)
    }}
  />
)
