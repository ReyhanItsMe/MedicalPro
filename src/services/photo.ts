const MAX = 1024

/** Batas keras satu foto (sama dengan aturan bucket Supabase Storage). */
export const MAX_PHOTO_BYTES = 1_000_000

/** Perkiraan ukuran byte dari data URL base64. */
export function dataUrlBytes(url: string): number {
  const i = url.indexOf(',')
  const b64 = i >= 0 ? url.slice(i + 1) : url
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0
  return Math.floor((b64.length * 3) / 4) - pad
}

/**
 * Kompres data URL (hasil edit foto) sampai benar-benar ≤ 1 MB.
 * Kualitas diturunkan lebih dulu, lalu dimensi, sehingga foto tetap tajam.
 */
export async function compressDataUrl(url: string, max = MAX_PHOTO_BYTES): Promise<string> {
  const img = new Image()
  img.src = url
  await img.decode()
  let w = Math.min(MAX, img.naturalWidth || MAX)
  let h = Math.max(1, Math.round(((img.naturalHeight || MAX) * w) / (img.naturalWidth || MAX)))
  let quality = 0.85
  for (;;) {
    const c = document.createElement('canvas')
    c.width = w
    c.height = h
    const g = c.getContext('2d')
    if (!g) throw new Error('Peramban tidak mendukung canvas')
    g.fillStyle = 'white'
    g.fillRect(0, 0, w, h)
    g.drawImage(img, 0, 0, w, h)
    const out = c.toDataURL('image/jpeg', quality)
    if (dataUrlBytes(out) <= max) return out
    if (quality > 0.5) {
      quality = Math.round((quality - 0.1) * 100) / 100
      continue
    }
    if (w > 480) {
      w = Math.round(w * 0.75)
      h = Math.max(1, Math.round(h * 0.75))
      quality = 0.7
      continue
    }
    throw new Error('Foto tidak dapat dikompres di bawah 1 MB. Pilih foto lain.')
  }
}

/** Membaca file gambar jadi data URL (untuk dibuka di editor foto). */
export function readPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result ?? ''))
    reader.onerror = () => reject(new Error('Foto tidak bisa dibaca'))
    reader.readAsDataURL(file)
  })
}

/** Kompresi foto di perangkat (maks lebar 1024px, JPEG, ≤ 1 MB) sebelum ke inti Rust. */
export async function compressPhoto(file: File): Promise<string> {
  return compressDataUrl(await readPhoto(file))
}
