/**
 * Pesan galat yang aman untuk ditampilkan.
 *
 * Galat dari Rust dikirim sebagai `{ kind, message }`, tetapi kegagalan di sisi web
 * bisa berupa `Error`, string, atau bahkan objek tanpa `message`. Helper ini
 * menggantikan cast `(e as { message: string }).message` yang bisa menghasilkan
 * `undefined` (toast kosong) atau crash saat `message` tidak ada.
 */
export function errorMessage(e: unknown, fallback = 'Terjadi kesalahan. Coba lagi.'): string {
  if (e == null) return fallback
  if (typeof e === 'string') return e.trim() || fallback
  if (typeof e === 'object') {
    const msg = (e as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim()) return msg
  }
  if (e instanceof Error && e.message.trim()) return e.message
  const text = String(e)
  return text && text !== '[object Object]' ? text : fallback
}
