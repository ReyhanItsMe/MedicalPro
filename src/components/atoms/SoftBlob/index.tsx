interface Props {
  /** Kelas posisi & ukuran, mis. "absolute -top-10 -right-8 size-44". */
  className?: string
  /** Warna gradasi bola (kelas from-/via-/to-). Default lembut merah PMI. */
  tint?: string
}

/**
 * Bola gradasi lembut (soft gradient sphere) untuk mempercantik sudut kartu —
 * Modern Floating Soft UI. Blur besar + opasitas rendah, tidak menerima
 * pointer events. Kombinasikan dengan `CardTexture` & `CardDecor`.
 */
export function SoftBlob({ className = 'absolute -top-10 -right-8 size-44', tint = 'bg-gradient-to-br from-pmi-100 via-pmi-50 to-transparent' }: Props) {
  return <div aria-hidden className={`pointer-events-none select-none rounded-full blur-2xl ${tint} ${className}`} />
}
