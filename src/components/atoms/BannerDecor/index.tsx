interface Props {
  className?: string
}

/**
 * Dekorasi ilustrasi medis transparan untuk sisi KANAN banner utama
 * (garis detak jantung, tanda plus, dan lingkaran lembut) — Modern Floating Soft UI.
 * Statis, putih tembus pandang, tidak menerima pointer events.
 */
export function BannerDecor({ className = 'absolute inset-y-0 right-0 w-1/2 text-white' }: Props) {
  return (
    <svg viewBox="0 0 320 120" fill="none" stroke="currentColor" aria-hidden className={`pointer-events-none select-none ${className}`}>
      {/* lingkaran lembut */}
      <circle cx="252" cy="26" r="58" strokeWidth="1.5" opacity="0.22" />
      <circle cx="300" cy="94" r="84" strokeWidth="1.5" opacity="0.18" />
      <circle cx="216" cy="96" r="10" fill="currentColor" stroke="none" opacity="0.2" />
      {/* garis detak jantung */}
      <path
        d="M4 64 H74 L92 64 104 34 122 92 138 52 150 64 H186 L198 42 212 86 226 64 H316"
        strokeWidth="3.5"
        strokeLinecap="round"
        strokeLinejoin="round"
        opacity="0.65"
      />
      {/* tanda plus medis */}
      <path d="M242 52 h14 v14 h14 v14 h-14 v14 h-14 v-14 h-14 v-14 h14 z" fill="currentColor" stroke="none" opacity="0.28" />
      <path d="M292 18 h9 v9 h9 v9 h-9 v9 h-9 v-9 h-9 v-9 h9 z" fill="currentColor" stroke="none" opacity="0.2" />
    </svg>
  )
}
