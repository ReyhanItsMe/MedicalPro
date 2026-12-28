import { cx } from '@/lib/format'

export const Logo = ({ className, inverse }: { className?: string; inverse?: boolean }) => (
  <svg viewBox="0 0 40 40" className={cx('size-10 shrink-0', className)} aria-hidden>
    <rect width="40" height="40" rx="11" className={inverse ? 'fill-white' : 'fill-pmi-600'} />
    <path d="M16.5 9.2a1.6 1.6 0 0 1 1.6-1.6h3.8a1.6 1.6 0 0 1 1.6 1.6v7.3h7.3a1.6 1.6 0 0 1 1.6 1.6v3.8a1.6 1.6 0 0 1-1.6 1.6h-7.3v7.3a1.6 1.6 0 0 1-1.6 1.6h-3.8a1.6 1.6 0 0 1-1.6-1.6v-7.3H9.2a1.6 1.6 0 0 1-1.6-1.6v-3.8a1.6 1.6 0 0 1 1.6-1.6h7.3z" className={inverse ? 'fill-pmi-600' : 'fill-white'} />
    <path d="M11.7 20h4.6l1.8-3.3 3.2 6.6 2-3.3h5" fill="none" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" className={inverse ? 'stroke-white' : 'stroke-pmi-600'} />
  </svg>
)
