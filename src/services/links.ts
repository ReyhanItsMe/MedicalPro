import { openUrl } from '@tauri-apps/plugin-opener'
import { toast } from '@/stores/ui'
import { inTauri } from './platform'

/** Nomor Indonesia: `08xx`, `+628xx`, `628xx`, atau `8xx` → `628xx`. */
export function waNumber(raw: string): string {
  const digits = raw.replace(/[^\d+]/g, '').replace(/^\+/, '')
  if (digits.startsWith('62')) return digits
  if (digits.startsWith('0')) return `62${digits.slice(1)}`
  if (digits.startsWith('8')) return `62${digits}`
  return digits
}

/** Tampilan ramah: `0812-3456-7890` untuk nomor Indonesia. */
export function prettyPhone(raw: string): string {
  const n = waNumber(raw)
  const local = n.startsWith('62') ? `0${n.slice(2)}` : n
  return local.replace(/^(\d{4})(\d{4})(\d+)$/, '$1-$2-$3')
}

async function open(target: string, fallback: string) {
  try {
    if (inTauri) {
      await openUrl(target)
      return
    }
    window.open(target, '_blank', 'noopener')
  } catch {
    try {
      await navigator.clipboard.writeText(fallback)
      toast('info', 'Nomor disalin', 'Tidak bisa membuka aplikasi lain — nomor sudah disalin ke papan klip.')
    } catch {
      toast('error', 'Tidak bisa membuka tautan', fallback)
    }
  }
}

/** Membuka WhatsApp dengan pesan siap kirim. */
export const openWhatsApp = (phone: string, text?: string) =>
  open(`https://wa.me/${waNumber(phone)}${text ? `?text=${encodeURIComponent(text)}` : ''}`, phone)

/** Membuka tautan umum (mis. halaman unduh versi terbaru). */
export const openExternal = (url: string) => open(url, url)

/** Membuka aplikasi telepon. */
export const callNumber = (phone: string) => open(`tel:+${waNumber(phone)}`, phone)
