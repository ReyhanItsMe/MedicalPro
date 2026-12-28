import { toString } from 'qrcode'
import { useEffect, useState } from 'react'
import { cx } from '@/lib/format'

/** QR sebagai SVG data URL, dibuat lokal. */
export function QrImage({ value, className }: { value: string; className?: string }) {
  const [src, set] = useState('')
  useEffect(() => {
    let live = true
    toString(value, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }).then((s) => live && set(`data:image/svg+xml,${encodeURIComponent(s)}`))
    return () => {
      live = false
    }
  }, [value])
  return src ? <img src={src} alt={`Kode QR ${value}`} className={cx('aspect-square', className)} /> : <div className={cx('aspect-square', className)} />
}
