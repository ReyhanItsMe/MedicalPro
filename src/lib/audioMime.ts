/**
 * Helper murni tipe berkas musik — dipisah dari `bgm.ts` agar bisa diuji
 * tanpa DOM/Tauri. MIME `<audio>` mengikuti ekstensi: `.m4a` memakai kontainer
 * `mp4`, `.oga`/`.opus` memakai `audio/ogg` (bukan "oga"/"opus" yang bukan
 * MIME sah), sisanya mengikuti ekstensinya (`.mp3`, `.ogg`, `.wav`, `.flac`).
 */
export const extOf = (p: string) => {
  const seg = p.includes('.') ? p.split('.').pop() : undefined
  return (seg || 'mp3').toLowerCase()
}

const MIME: Record<string, string> = {
  m4a: 'mp4',
  oga: 'ogg',
  opus: 'ogg',
}

export const mimeOf = (p: string) => MIME[extOf(p)] ?? extOf(p)
