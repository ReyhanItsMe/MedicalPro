import type { LucideIcon } from 'lucide-react'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { CardDecor } from '@/components/atoms/CardDecor'
import { Icon } from '@/components/atoms/Icon'
import { cx, type Tone } from '@/lib/format'

/** Aksen dekor per kategori (Modern Floating Soft UI): bentuk abstrak + warna pastel. */
const DECOR: Record<Tone, { variant: number; tint: string }> = {
  pmi: { variant: 0, tint: 'text-pmi-600/10' },
  success: { variant: 1, tint: 'text-success/10' },
  warning: { variant: 3, tint: 'text-warning/10' },
  danger: { variant: 3, tint: 'text-danger/10' },
  info: { variant: 2, tint: 'text-info/10' },
  neutral: { variant: 0, tint: 'text-text-secondary/10' },
}

interface Props {
  label: string
  value: ReactNode
  note?: ReactNode
  icon: LucideIcon
  tone?: Tone
  /** Bila diisi, kartu menjadi tombol yang menavigasi ke halaman terkait. */
  onClick?: () => void
  /** Keterangan kecil di kanan bawah, mis. "Buka Inventaris". */
  actionLabel?: string
}

/**
 * Kartu statistik kaca (glass card) dengan dekorasi abstrak di sudut, ikon
 * dalam kotak pastel, dan sudut membulat besar. Dengan `onClick` kartu berubah
 * menjadi tombol penuh (area sentuh > 44 px) yang menavigasi ke halaman sumber.
 */
export const StatCard = ({ label, value, note, icon, tone = 'neutral', onClick, actionLabel }: Props) => {
  const decor = DECOR[tone]
  const body = (
    <>
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-caption text-text-secondary">{label}</p>
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-lg', TONE[tone])}>
          <Icon as={icon} size={18} />
        </span>
      </div>
      <p className="tnum text-h1 break-words lg:text-display">{value}</p>
      {note && <p className="tnum mt-1 text-caption font-normal text-text-secondary">{note}</p>}
      {onClick && actionLabel && (
        <span className="mt-2 flex items-center gap-1 text-caption font-semibold text-pmi-700">
          {actionLabel}
          <Icon as={ChevronRight} size={13} />
        </span>
      )}
    </>
  )

  const base = 'mp-glass mp-hover-lift mp-sheen min-w-0 relative overflow-hidden rounded-xl p-4'

  const isi = (
    <>
      <CardDecor variant={decor.variant} className={cx('absolute -right-3 -bottom-4 h-24 w-24', decor.tint)} />
      <div className="relative">{body}</div>
    </>
  )

  if (!onClick) return <div className={base}>{isi}</div>

  return (
    <button
      type="button"
      onClick={onClick}
      className={cx(
        base,
        'min-h-11 text-left select-none',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pmi-600',
        'active:scale-[0.995]',
      )}
    >
      {isi}
    </button>
  )
}
