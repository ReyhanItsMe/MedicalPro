import { useId } from 'react'

interface Props {
  /** Varian bentuk: 0 lengkungan, 1 gelombang, 2 lingkaran, 3 diagonal, 4 dokumen, 5 detak ECG, 6 daun berlapis — berulang. */
  variant?: number
  /** Kelas posisi & warna, mis. "absolute -right-2 -bottom-3 h-24 w-24 text-pmi-600". */
  className?: string
}

/**
 * Dekorasi abstrak sudut kanan-bawah kartu (Modern Floating Soft UI) — bergaya
 * contoh: bentuk TEBAL dengan GRADASI memudar dari warna aksen ke transparan.
 * Murni SVG statis, tidak menerima pointer events, tidak ikut toggle animasi.
 * Warna ikut `currentColor` (kelas text-…) sementara gradien mengatur opasitas,
 * jadi pemakaian cukup memberi warna penuh tanpa menulis /10 /12.
 */
export function CardDecor({ variant = 0, className = 'absolute -right-3 -bottom-4 h-24 w-24 text-pmi-600' }: Props) {
  const v = ((variant % 7) + 7) % 7
  const gid = useId()
  return (
    <svg viewBox="0 0 120 120" fill="none" aria-hidden className={`pointer-events-none select-none ${className}`}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="currentColor" stopOpacity="0.5" />
          <stop offset="1" stopColor="currentColor" stopOpacity="0.03" />
        </linearGradient>
      </defs>
      {v === 0 && (
        <g stroke={`url(#${gid})`}>
          <path d="M124 124 A84 84 0 0 0 40 40" strokeWidth="18" />
          <path d="M124 124 A48 48 0 0 0 76 76" strokeWidth="13" />
          <circle cx="106" cy="106" r="8" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
      {v === 1 && (
        <g stroke={`url(#${gid})`}>
          <path d="M-4 94 Q22 72 48 94 T100 94 T152 94" strokeWidth="13" />
          <path d="M-4 118 Q22 96 48 118 T100 118 T152 118" strokeWidth="13" />
          <circle cx="102" cy="62" r="10" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
      {v === 2 && (
        <g stroke={`url(#${gid})`}>
          <circle cx="76" cy="78" r="36" strokeWidth="16" />
          <circle cx="106" cy="48" r="14" strokeWidth="11" />
          <circle cx="106" cy="106" r="7" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
      {v === 3 && (
        <g stroke="none">
          <path d="M52 130 L126 56 L152 82 L78 156 Z" fill={`url(#${gid})`} />
          <path d="M94 134 L140 88 L156 104 L110 150 Z" fill={`url(#${gid})`} opacity="0.55" />
        </g>
      )}
      {v === 4 && (
        <g stroke={`url(#${gid})`}>
          {/* dokumen dengan lipatan + garis isi + tanda plus medis */}
          <rect x="34" y="10" width="54" height="100" rx="12" strokeWidth="9" />
          <path d="M62 10 v18 h26" strokeWidth="8" />
          <path d="M46 52 h24 M46 66 h30 M46 80 h20" strokeWidth="7" strokeLinecap="round" />
          <path d="M96 32 h9 v9 h9 v9 h-9 v9 h-9 v-9 h-9 v-9 h9 z" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
      {v === 5 && (
        <g stroke={`url(#${gid})`}>
          {/* garis detak jantung diagonal + dua kapsul kecil */}
          <path d="M2 84 H34 L48 58 66 104 82 44 94 84 H118" strokeWidth="10" strokeLinecap="round" strokeLinejoin="round" />
          <rect x="86" y="16" width="34" height="14" rx="7" strokeWidth="8" />
          <rect x="98" y="36" width="22" height="12" rx="6" strokeWidth="7" />
          <circle cx="26" cy="30" r="9" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
      {v === 6 && (
        <g stroke={`url(#${gid})`}>
          {/* sepasang daun/lengkung organik berlapis */}
          <path d="M8 118 C8 62 62 24 118 20 C104 66 66 108 8 118 Z" strokeWidth="12" />
          <path d="M40 118 C58 84 92 60 118 52" strokeWidth="9" strokeLinecap="round" />
          <circle cx="106" cy="108" r="10" fill={`url(#${gid})`} stroke="none" />
        </g>
      )}
    </svg>
  )
}
