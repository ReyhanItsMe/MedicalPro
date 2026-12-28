import { cx } from '@/lib/format'

export const Skeleton = ({ className }: { className?: string }) => (
  <div aria-hidden className={cx('animate-pulse rounded-md bg-border-subtle/60', className)} />
)
export const SkeletonList = ({ rows = 4 }: { rows?: number }) => (
  <div className="grid gap-3" role="status" aria-label="Memuat">
    {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16" />)}
  </div>
)
