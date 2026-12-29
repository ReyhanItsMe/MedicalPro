/**
 * Batas waktu untuk pekerjaan async yang ditunggu pengguna (mis. tombol
 * "Verifikasi").
 *
 * Backend Rust sudah punya batas waktu sendiri, tetapi lapisan IPC/WebView bisa
 * saja tidak pernah membalas (proses macet, jembatan IPC tertahan, atau balasan
 * hilang). Tanpa batas di sisi tampilan, spinner bisa berputar tanpa henti.
 * Pesan galat dibuat bahasa awam supaya pengguna tahu apa yang harus dilakukan.
 */
export function withTimeout<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const limit = new Promise<never>((_, fail) => {
    timer = setTimeout(() => fail(new Error(message)), ms)
  })
  return Promise.race([work, limit]).finally(() => {
    if (timer) clearTimeout(timer)
  })
}
