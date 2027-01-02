import type { LucideIcon } from 'lucide-react'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { SoftBlob } from '@/components/atoms/SoftBlob'
import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { Icon } from '@/components/atoms/Icon'
import { cx, type Tone } from '@/lib/format'

/** Aksen dekor per kategori (Modern Floating Soft UI): bentuk abstrak + warna pastel. */
const DECOR: Record<Tone, { variant: number; tint: string; texture: number; blob: string }> = {
  pmi: { variant: 0, tint: 'text-pmi-600', texture: 0, blob: 'bg-gradient-to-br from-pmi-100 via-pmi-50 to-transparent' },
  success: { variant: 1, tint: 'text-success', texture: 1, blob: 'bg-gradient-to-br from-success-soft via-bg-subtle to-transparent' },
  warning: { variant: 3, tint: 'text-warning', texture: 2, blob: 'bg-gradient-to-br from-warning-soft via-bg-subtle to-transparent' },
  danger: { variant: 3, tint: 'text-danger', texture: 2, blob: 'bg-gradient-to-br from-danger-soft via-bg-subtle to-transparent' },
  info: { variant: 2, tint: 'text-info', texture: 0, blob: 'bg-gradient-to-br from-info-soft via-bg-subtle to-transparent' },
  neutral: { variant: 6, tint: 'text-text-secondary', texture: 1, blob: 'bg-gradient-to-br from-bg-soft via-bg-subtle to-transparent' },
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
      <div className="mb-2 flex items-center gap-2">
        <span className={cx('grid size-9 shrink-0 place-items-center rounded-xl', TONE[tone])}>
          <Icon as={icon} size={19} />
        </span>
        <p className="min-w-0 text-caption font-bold text-text-primary">{label}</p>
      </div>
      <p className="tnum break-words text-[22px] leading-7 font-bold text-text-primary">{value}</p>
      {note && <p className="tnum mt-0.5 min-h-4 text-[11px] leading-4 text-text-secondary">{note}</p>}
      {onClick && actionLabel && (
        <span className="mt-2 flex items-center gap-1 text-[11px] font-bold text-pmi-700">
          {actionLabel}
          <Icon as={ChevronRight} size={14} />
        </span>
      )}
    </>
  )

  const base = 'mp-glass min-w-0 relative overflow-hidden rounded-2xl p-3 sm:p-4'

  const isi = (
    <>
      {/* Background texture putih (bg-paper, auto-crop object-cover) sebagai
          dasar kartu — terlihat jelas namun tetap lembut; di atasnya bola
          gradasi & shape pojok per kategori. */}
      <CardTexture i={2} opacity="opacity-[0.55]" />
      <SoftBlob tint={decor.blob} className="absolute -top-10 -right-8 size-32" />
      <CardDecor variant={decor.variant} className={cx('absolute -right-5 -bottom-7 h-24 w-24 opacity-75', decor.tint)} />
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
