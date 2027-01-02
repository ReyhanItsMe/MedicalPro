interface Props {
  /** Varian bentuk: 0 lengkungan konsentris, 1 gelombang, 2 lingkaran, 3 bidang diagonal — berulang. */
  variant?: number
  /** Kelas posisi & warna, mis. "absolute -right-2 -bottom-3 h-24 w-24 text-pmi-600/10". */
  className?: string
}

/**
 * Dekorasi abstrak sudut kanan-bawah kartu (Modern Floating Soft UI).
 * Murni SVG statis — murah, tidak ikut toggle animasi, dan TIDAK menerima
 * pointer events sehingga tidak mengganggu interaksi kartu.
 * Taruh di dalam kartu `relative overflow-hidden`; konten kartu tetap di atasnya.
 */
export function CardDecor({ variant = 0, className = 'absolute -right-3 -bottom-4 h-24 w-24 text-pmi-600/10' }: Props) {
  const v = ((variant % 4) + 4) % 4
  return (
    <svg viewBox="0 0 120 120" fill="none" stroke="currentColor" aria-hidden className={`pointer-events-none select-none ${className}`}>
      {v === 0 && (
        <>
          <path d="M120 120 A72 72 0 0 0 48 48" strokeWidth="14" />
          <path d="M120 120 A44 44 0 0 0 76 76" strokeWidth="10" />
          <circle cx="106" cy="106" r="7" fill="currentColor" stroke="none" />
        </>
      )}
      {v === 1 && (
        <>
          <path d="M0 96 Q22 78 44 96 T88 96 T132 96" strokeWidth="9" />
          <path d="M0 116 Q22 98 44 116 T88 116 T132 116" strokeWidth="9" />
          <circle cx="102" cy="66" r="9" fill="currentColor" stroke="none" />
        </>
      )}
      {v === 2 && (
        <>
          <circle cx="78" cy="78" r="34" strokeWidth="12" />
          <circle cx="104" cy="52" r="13" strokeWidth="9" />
          <circle cx="104" cy="104" r="6" fill="currentColor" stroke="none" />
        </>
      )}
      {v === 3 && (
        <>
          <path d="M56 128 L128 56 L150 78 L78 150 Z" strokeWidth="0" fill="currentColor" />
          <path d="M92 132 L138 86 L152 100 L106 146 Z" strokeWidth="0" fill="currentColor" opacity="0.55" />
        </>
      )}
    </svg>
  )
}
