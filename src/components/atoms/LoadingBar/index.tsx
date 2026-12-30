import { cx } from '@/lib/format'

/**
 * Garis memuat berjalan kiri → kanan (indeterminate).
 *
 * Dipakai saat aplikasi menunggu jawaban yang durasinya tidak diketahui (klaim
 * QR Cloud, muat data sekolah). Sengaja bukan spinner: garis tipis di dalam panel
 * tidak menggeser tata letak dan terbaca jelas di layar HP kecil.
 */
export const LoadingBar = ({
  label,
  className,
  tone = 'brand',
}: {
  /** Teks kecil di bawah garis; sekaligus dibacakan pembaca layar. */
  label?: string
  className?: string
  tone?: 'brand' | 'neutral'
}) => (
  <div className={cx('grid gap-2', className)} role="status" aria-live="polite">
    <div
      className={cx('mp-loading-track h-1.5 w-full rounded-full', tone === 'brand' ? 'bg-pmi-100' : 'bg-bg-subtle')}
    >
      <span className={cx('mp-loading-bar', tone === 'brand' ? 'bg-pmi-600' : 'bg-text-muted')} />
    </div>
    {label && <p className="text-caption font-semibold text-text-secondary">{label}</p>}
  </div>
)
