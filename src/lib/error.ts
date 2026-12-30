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
    // Error tanpa pesan terpakai tidak boleh jatuh ke `String(e)` yang
    // membocorkan "Error:  " ke toast pengguna.
    if (e instanceof Error) return fallback
  }
  const text = String(e)
  return text && text !== '[object Object]' ? text : fallback
}
