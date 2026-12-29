import { useEffect, useRef, useState, useSyncExternalStore } from 'react'

const mq = typeof window === 'undefined' ? null : window.matchMedia('(max-width: 1023px)')
export const useIsMobile = () =>
  useSyncExternalStore(
    (f) => {
      mq?.addEventListener('change', f)
      return () => mq?.removeEventListener('change', f)
    },
    () => mq?.matches ?? false,
  )

/** Tumpukan lapisan terbuka: Escape atau tombol Kembali Android menutup yang teratas. */
const layers: { close: () => void }[] = []
export const closeTopLayer = () => {
  const top = layers.at(-1)
  top?.close()
  return !!top
}
export function useLayer(open: boolean, close: () => void) {
  const fn = useRef(close)
  useEffect(() => {
    fn.current = close
  })
  useEffect(() => {
    if (!open) return
    const l = { close: () => fn.current() }
    layers.push(l)
    return () => {
      layers.splice(layers.indexOf(l), 1)
    }
  }, [open])
}
if (typeof window !== 'undefined')
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && closeTopLayer()) e.preventDefault()
  })

/**
 * Status internet perangkat (`navigator.onLine`) beserta perubahan saat kabel/
 * Wi-Fi/Data seluler hidup atau mati.
 *
 * Dipakai untuk mencegah tombol yang butuh internet (mis. verifikasi token Cloud)
 * ditekan saat perangkat jelas sedang offline, sehingga spinner tidak berputar
 * menunggu percobaan jaringan yang pasti gagal.
 */
export function useOnline(): boolean {
  return useSyncExternalStore(
    (f) => {
      window.addEventListener('online', f)
      window.addEventListener('offline', f)
      return () => {
        window.removeEventListener('online', f)
        window.removeEventListener('offline', f)
      }
    },
    () => (typeof navigator === 'undefined' ? true : navigator.onLine),
  )
}

export function useNow(ms = 1000) {
  const [now, set] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => set(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}

export function useDebounced<T>(v: T, ms = 150) {
  const [d, set] = useState(v)
  useEffect(() => {
    const t = setTimeout(() => set(v), ms)
    return () => clearTimeout(t)
  }, [v, ms])
  return d
}

/**
 * Lebar elemen terkini (px) via `ResizeObserver`.
 *
 * Dipakai grafik supaya lebar batang & jaraknya bisa dihitung dari ruang nyata
 * yang tersedia — bukan lebar tetap yang menyisakan celah kosong.
 */
export function useWidth<T extends HTMLElement = HTMLDivElement>() {
  const ref = useRef<T | null>(null)
  const [width, setWidth] = useState(0)
  useEffect(() => {
    const el = ref.current
    if (!el) return
    const set = () => setWidth(Math.round(el.getBoundingClientRect().width))
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  return [ref, width] as const
}
