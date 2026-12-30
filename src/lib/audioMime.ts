/**
 * Helper murni tipe berkas musik — dipisah dari `bgm.ts` agar bisa diuji
 * tanpa DOM/Tauri. MIME `<audio>` mengikuti ekstensi: `.m4a` memakai kontainer
 * `mp4`, sisanya mengikuti ekstensinya (`.mp3`, `.ogg`, `.wav`).
 */
export const extOf = (p: string) => {
  const seg = p.includes('.') ? p.split('.').pop() : undefined
  return (seg || 'mp3').toLowerCase()
}
export const mimeOf = (p: string) => (extOf(p) === 'm4a' ? 'mp4' : extOf(p))
