import { cx } from '@/lib/format'

export const Avatar = ({ name, className }: { name: string; className?: string }) => (
  <span aria-hidden className={cx('grid size-10 shrink-0 place-items-center rounded-full bg-pmi-50 text-body font-bold text-pmi-800', className)}>
    {name.split(/\s+/).slice(0, 2).map((w) => w[0]?.toUpperCase()).join('')}
  </span>
)
