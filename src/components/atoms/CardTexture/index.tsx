const TEXTURES = ['/assets/bg-stripes.webp', '/assets/bg-waves.webp', '/assets/bg-paper.webp']

interface Props {
  /** Indeks tekstur: 0 garis diagonal, 1 gelombang medis, 2 tekstur kertas — diulang tiap 3. */
  i?: number
  /** Kelas opacity Tailwind; makin kecil makin samar. */
  opacity?: string
}

/**
 * Latar tekstur halus (aset sekolah terkompresi) untuk kartu kecil.
 * Taruh sebagai anak pertama kartu yang `relative overflow-hidden`,
 * lalu bungkus konten kartu dengan `relative` supaya tetap di atasnya.
 * Gambar statis — sangat murah, tidak ikut toggle animasi.
 */
export function CardTexture({ i = 0, opacity = 'opacity-30' }: Props) {
  return (
    <img
      src={TEXTURES[((i % 3) + 3) % 3]}
      alt=""
      aria-hidden
      className={`pointer-events-none absolute inset-0 size-full select-none object-cover ${opacity}`}
    />
  )
}
