import type { ReactNode } from 'react'
import { cx } from '@/lib/format'

export interface FieldProps {
  label?: string
  hint?: string
  error?: string | false
  required?: boolean
  className?: string
}

/** Label, hint, dan pesan error yang sama untuk semua kontrol. */
export const Field = ({ id, label, hint, error, required, className, children }: FieldProps & { id?: string; children: ReactNode }) => (
  /* `min-w-0` wajib: tanpa ini kotak isian di dalam baris fleksibel/grid bisa
     melebar melebihi wadahnya (border kanan-kiri tampak terpotong). */
  <div className={cx('grid min-w-0 content-start gap-1.5', className)}>
    {label && (
      <label htmlFor={id} className="text-caption font-semibold text-text-secondary">
        {label}
        {required && <span className="text-pmi-600"> *</span>}
      </label>
    )}
    {children}
    {error ? <p role="alert" className="text-caption text-danger">{error}</p> : hint && <p className="text-caption font-normal text-text-secondary">{hint}</p>}
  </div>
)
export const controlClass = (error?: string | false) =>
  cx(
    // `min-w-0 max-w-full`: kotak isian selalu muat di wadah, jadi border dan
    // cincin fokusnya tampil utuh (tidak terpotong sisi kanan/kiri).
    'w-full min-w-0 max-w-full rounded-md border bg-bg-canvas text-body text-text-primary transition-colors',
    'focus-within:border-pmi-600 focus-within:ring-3 focus-within:ring-pmi-100 hover:border-border-strong',
    error ? 'border-danger' : 'border-border-subtle',
  )
