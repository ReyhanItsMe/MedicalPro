import type { LucideIcon } from 'lucide-react'
import { ChevronRight } from 'lucide-react'
import type { ReactNode } from 'react'
import { TONE } from '@/components/atoms/Badge'
import { CardTexture } from '@/components/atoms/CardTexture'
import { Icon } from '@/components/atoms/Icon'
import { cx, type Tone } from '@/lib/format'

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
  /** Indeks tekstur latar (0 garis, 1 gelombang, 2 kertas, lalu berulang) — kosongkan untuk polos. */
  texture?: number
}

/**
 * Kartu statistik. Dengan `onClick` kartu berubah menjadi tombol penuh
 * (area sentuh > 44 px) yang menavigasi ke halaman sumber datanya, sehingga
 * angka di dashboard bisa langsung ditelusuri.
 */
export const StatCard = ({ label, value, note, icon, tone = 'neutral', onClick, actionLabel, texture }: Props) => {
  const body = (
    <>
      <div className="mb-2 flex items-start justify-between gap-2">
        <p className="text-caption text-text-secondary">{label}</p>
        <span className={cx('grid size-8 shrink-0 place-items-center rounded-sm', TONE[tone])}>
          <Icon as={icon} size={17} />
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

  const base = 'mp-aurora mp-hover-lift mp-sheen min-w-0 relative rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs'

  const isi = (
    <>
      {texture !== undefined && <CardTexture i={texture} />}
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
        'min-h-11 text-left transition-colors select-none',
        'hover:border-border-strong hover:bg-bg-subtle focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pmi-600',
        'active:scale-[0.995]',
      )}
    >
      {isi}
    </button>
  )
}
