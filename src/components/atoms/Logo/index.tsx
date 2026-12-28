import type { CSSProperties } from 'react'
import { cx } from '@/lib/format'

// Logo asli MedicalPro (public/logo.png): palang medis + garis EKG + lingkar
// orbit. Digambar sebagai mask sehingga warnanya selalu mengikuti token tema
// (bukan berkas putih yang dipaku), dan tetap tajam di ukuran apa pun.
const MASK: CSSProperties = {
  maskImage: 'url(/logo.png)',
  WebkitMaskImage: 'url(/logo.png)',
  maskSize: 'contain',
  WebkitMaskSize: 'contain',
  maskRepeat: 'no-repeat',
  WebkitMaskRepeat: 'no-repeat',
  maskPosition: 'center',
  WebkitMaskPosition: 'center',
}

/**
 * Tanda merek MedicalPro: kotak merah membulat berisi logo asli.
 * `inverse` membalik warna (latar putih + logo merah) untuk panel merah.
 */
export const Logo = ({ className, inverse }: { className?: string; inverse?: boolean }) => (
  <span
    className={cx(
      'grid aspect-square shrink-0 place-items-center overflow-hidden rounded-[26%]',
      inverse ? 'bg-white' : 'bg-pmi-600',
      className,
    )}
  >
    <span aria-hidden className={cx('block size-full', inverse ? 'bg-pmi-600' : 'bg-white')} style={MASK} />
  </span>
)
