import { Crop, FlipHorizontal2, FlipVertical2, Lock, RotateCcw, RotateCw, Square, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomModal } from '@/components/organisms/CustomModal'
import { cx } from '@/lib/format'

/**
 * Editor foto ringan sebelum disimpan/diunggah: **putar**, **potong (crop)**,
 * dan **balik** horizontal/vertikal. Semua diproses di perangkat dengan canvas,
 * hasilnya JPEG yang tetap dikompres ≤1 MB oleh `compressDataUrl()`.
 *
 * Kotak potong **terkunci 1:1 (persegi)**: keempat handle pojok hanya bisa
 * memperbesar/memperkecil dengan sisi sama panjang, jadi hasil potongan selalu
 * persegi. Area di luar kotak diberi overlay gelap, kotak bisa digeser utuh.
 */
interface Props {
  src: string
  onCancel: () => void
  onDone: (dataUrl: string) => void
}

/** Kotak potong dalam piksel gambar (selalu `w === h`). */
interface Box {
  x: number
  y: number
  size: number
}

type Corner = 'nw' | 'ne' | 'sw' | 'se'
type DragMode = 'move' | Corner

/** Sisi terkecil kotak potong (piksel gambar). */
const MIN_PX = 48
const HANDLE =
  'absolute size-7 touch-none rounded-sm border-2 border-white bg-pmi-600/70 shadow-sm transition-colors hover:bg-pmi-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80'

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/**
 * Kotak persegi terbesar yang masih muat, terpusat di gambar.
 * Ukurannya tidak boleh melebihi sisi terpendek gambar: kalau lebih, bingkai akan
 * keluar batas dan posisinya jadi negatif (foto kecil atau belum termuat).
 */
function centeredBox(w: number, h: number): Box {
  const sisi = Math.max(1, Math.min(Math.floor(w) || 1, Math.floor(h) || 1))
  const size = Math.max(1, Math.min(sisi, Math.max(MIN_PX, Math.round(sisi * 0.84))))
  return { x: Math.max(0, Math.round((w - size) / 2)), y: Math.max(0, Math.round((h - size) / 2)), size }
}

export function PhotoEditor({ src, onCancel, onDone }: Props) {
  const [rot, setRot] = useState(0)
  const [flipH, setFlipH] = useState(false)
  const [flipV, setFlipV] = useState(false)
  const [box, setBox] = useState<Box>({ x: 0, y: 0, size: MIN_PX })
  const [dims, setDims] = useState({ w: 0, h: 0 })
  // Ukuran asli foto (sebelum rotasi); dipakai agar `draw` ikut segar saat foto baru.
  const [nat, setNat] = useState({ w: 0, h: 0 })
  const [drag, setDrag] = useState<{ mode: DragMode; start: Box; ox: number; oy: number } | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    let alive = true
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      // Komponen bisa sudah ditutup saat foto selesai dibaca: jangan setState lagi.
      if (!alive) return
      imgRef.current = img
      setRot(0)
      setFlipH(false)
      setFlipV(false)
      // Digambar ulang oleh efek `[draw]` setelah ukuran asli ini tersimpan.
      setNat({ w: img.naturalWidth, h: img.naturalHeight })
    }
    img.src = src
    return () => {
      alive = false
      img.onload = null
      imgRef.current = null
    }
  }, [src])

  /** Menggambar hasil transformasi (rotasi + flip) ke canvas pratinjau. */
  const draw = useCallback(() => {
    const img = imgRef.current
    const canvas = canvasRef.current
    if (!img || !canvas || !nat.w || !nat.h) return
    const quarter = ((rot % 360) + 360) % 360
    const swap = quarter === 90 || quarter === 270
    const w = swap ? nat.h : nat.w
    const h = swap ? nat.w : nat.h
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return
    g.save()
    g.clearRect(0, 0, w, h)
    g.translate(w / 2, h / 2)
    g.rotate((quarter * Math.PI) / 180)
    g.scale(flipH ? -1 : 1, flipV ? -1 : 1)
    g.drawImage(img, -nat.w / 2, -nat.h / 2)
    g.restore()
    setDims({ w, h })
  }, [rot, flipH, flipV, nat.w, nat.h])

  // Pratinjau digambar ulang setiap kali foto, rotasi, atau balik berubah.
  useEffect(() => {
    draw()
  }, [draw])

  // Bingkai persegi dibuat ulang hanya saat ukuran kanvas berubah (foto baru atau
  // rotasi 90°/270°). Rotasi 180° tidak mengubah ukuran, jadi bingkai dibiarkan.
  useEffect(() => {
    if (dims.w && dims.h) setBox(centeredBox(dims.w, dims.h))
  }, [dims.w, dims.h])

  /** Koordinat pointer → piksel gambar. */
  const point = (e: React.PointerEvent) => {
    const canvas = canvasRef.current
    if (!canvas) return { x: 0, y: 0 }
    const r = canvas.getBoundingClientRect()
    const scale = canvas.width / (r.width || 1)
    return {
      x: clamp((e.clientX - r.left) * scale, 0, canvas.width),
      y: clamp((e.clientY - r.top) * (canvas.height / (r.height || 1)), 0, canvas.height),
    }
  }

  const begin = (e: React.PointerEvent, mode: DragMode) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = point(e)
    setDrag({ mode, start: box, ox: p.x, oy: p.y })
  }

  const move = (e: React.PointerEvent) => {
    if (!drag || !dims.w || !dims.h) return
    const p = point(e)
    const dx = p.x - drag.ox
    const dy = p.y - drag.oy
    const s = drag.start

    if (drag.mode === 'move') {
      setBox({
        ...s,
        x: clamp(s.x + dx, 0, dims.w - s.size),
        y: clamp(s.y + dy, 0, dims.h - s.size),
      })
      return
    }

    // Pojok seberang tetap di tempat; sisi selalu sama panjang (1:1).
    const anchorX = drag.mode === 'nw' || drag.mode === 'sw' ? s.x + s.size : s.x
    const anchorY = drag.mode === 'nw' || drag.mode === 'ne' ? s.y + s.size : s.y
    const maxX = drag.mode === 'nw' || drag.mode === 'sw' ? anchorX : dims.w - anchorX
    const maxY = drag.mode === 'nw' || drag.mode === 'ne' ? anchorY : dims.h - anchorY
    const limit = Math.min(maxX, maxY)
    const wanted = Math.max(Math.abs(p.x - anchorX), Math.abs(p.y - anchorY))
    const size = Math.round(clamp(wanted, MIN_PX, Math.max(MIN_PX, limit)))

    setBox({
      size,
      x: drag.mode === 'nw' || drag.mode === 'sw' ? anchorX - size : anchorX,
      y: drag.mode === 'nw' || drag.mode === 'ne' ? anchorY - size : anchorY,
    })
  }

  const apply = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    // Potongan selalu persegi: satu sisi untuk lebar & tinggi.
    const side = Math.max(1, Math.round(box.size))
    const sx = clamp(Math.round(box.x), 0, Math.max(0, canvas.width - side))
    const sy = clamp(Math.round(box.y), 0, Math.max(0, canvas.height - side))
    const out = document.createElement('canvas')
    out.width = side
    out.height = side
    const g = out.getContext('2d')
    if (!g) return
    g.fillStyle = 'white'
    g.fillRect(0, 0, side, side)
    g.drawImage(canvas, sx, sy, side, side, 0, 0, side, side)
    onDone(out.toDataURL('image/jpeg', 0.9))
  }

  const reset = () => {
    setRot(0)
    setFlipH(false)
    setFlipV(false)
    // `dims` masih ukuran rotasi lama (mis. sedang 90°, lebar/tinggi tertukar),
    // jadi bingkai dihitung dari ukuran asli gambar.
    const img = imgRef.current
    setBox(img ? centeredBox(img.naturalWidth, img.naturalHeight) : { x: 0, y: 0, size: MIN_PX })
  }

  const cropLabel = dims.w ? `${Math.round(box.size)} × ${Math.round(box.size)} px` : '—'

  return (
    <CustomModal
      open
      title="Edit Foto"
      onClose={onCancel}
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" onClick={onCancel}>
            Batal
          </Button>
          <Button variant="primary" icon={Crop} onClick={apply}>
            Pakai Foto
          </Button>
        </div>
      }
    >
      <div className="grid gap-4">
        <div className="flex items-center gap-2 rounded-md bg-bg-subtle px-3 py-2 text-caption text-text-secondary">
          <Lock size={14} className="shrink-0 text-pmi-600" />
          Rasio potong terkunci <strong className="font-semibold text-text-primary">1:1 (persegi)</strong> — semua handle
          menjaga sisi tetap sama panjang.
        </div>

        <div
          onPointerMove={move}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          /* Sentuhan/geseran di area foto **tidak** boleh menggulir halaman atau
             popup di belakangnya. `touch-action: none` mematikan gulir bawaan
             peramban untuk area ini, `onPointerDown` menahan gejolak ke atas
             (stopPropagation) dan mencegah aksi bawaan (preventDefault). Gulir
             tetap berjalan normal bila pengguna menggeser di luar area foto. */
          onPointerDown={(e) => {
            e.stopPropagation()
            e.preventDefault()
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          style={{ touchAction: 'none' }}
          className="relative mx-auto w-fit max-w-full touch-none select-none overscroll-contain"
        >
          {/* Gambar saja yang dipotong tepinya; pembungkus luar sengaja tanpa
              `overflow-hidden` agar handle pojok tetap terlihat utuh. */}
          <div className="overflow-hidden rounded-md border border-border-subtle bg-black/90">
            <canvas ref={canvasRef} className="block max-h-[52vh] w-auto max-w-full" />
          </div>

          {/* Overlay gelap di empat sisi bingkai (bukan box-shadow raksasa, yang
              membuat tepi harus dipotong dan handle pojok jadi terpangkas). */}
          <span aria-hidden className="pointer-events-none absolute inset-x-0 top-0 bg-black/55" style={{ height: `${(box.y / Math.max(1, dims.h)) * 100}%` }} />
          <span
            aria-hidden
            className="pointer-events-none absolute inset-x-0 bottom-0 bg-black/55"
            style={{ height: `${(Math.max(0, dims.h - box.y - box.size) / Math.max(1, dims.h)) * 100}%` }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute left-0 bg-black/55"
            style={{
              top: `${(box.y / Math.max(1, dims.h)) * 100}%`,
              height: `${(box.size / Math.max(1, dims.h)) * 100}%`,
              width: `${(box.x / Math.max(1, dims.w)) * 100}%`,
            }}
          />
          <span
            aria-hidden
            className="pointer-events-none absolute right-0 bg-black/55"
            style={{
              top: `${(box.y / Math.max(1, dims.h)) * 100}%`,
              height: `${(box.size / Math.max(1, dims.h)) * 100}%`,
              width: `${(Math.max(0, dims.w - box.x - box.size) / Math.max(1, dims.w)) * 100}%`,
            }}
          />

          {/* Bingkai crop persegi: bisa digeser utuh. */}
          <div
            onPointerDown={(e) => begin(e, 'move')}
            role="group"
            aria-label="Area potong foto"
            className="absolute cursor-move touch-none border-2 border-white"
            style={{
              left: `${(box.x / Math.max(1, dims.w)) * 100}%`,
              top: `${(box.y / Math.max(1, dims.h)) * 100}%`,
              width: `${(box.size / Math.max(1, dims.w)) * 100}%`,
              height: `${(box.size / Math.max(1, dims.h)) * 100}%`,
            }}
          >
            {/* garis bantu sepertiga */}
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <span aria-hidden className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <span aria-hidden className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/25" />

            <button type="button" aria-label="Perbesar atau perkecil dari pojok kiri atas" onPointerDown={(e) => begin(e, 'nw')} className={cx(HANDLE, '-left-3.5 -top-3.5 cursor-nwse-resize')} />
            <button type="button" aria-label="Perbesar atau perkecil dari pojok kanan atas" onPointerDown={(e) => begin(e, 'ne')} className={cx(HANDLE, '-right-3.5 -top-3.5 cursor-nesw-resize')} />
            <button type="button" aria-label="Perbesar atau perkecil dari pojok kiri bawah" onPointerDown={(e) => begin(e, 'sw')} className={cx(HANDLE, '-bottom-3.5 -left-3.5 cursor-nesw-resize')} />
            <button type="button" aria-label="Perbesar atau perkecil dari pojok kanan bawah" onPointerDown={(e) => begin(e, 'se')} className={cx(HANDLE, '-bottom-3.5 -right-3.5 cursor-nwse-resize')} />
          </div>
        </div>

        <p className="text-caption font-normal text-text-secondary">
          Geser bingkai atau tarik keempat pojoknya untuk mengatur area potong. Hasil selalu persegi:{' '}
          <strong className="tnum">{cropLabel}</strong>
        </p>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => setRot((r) => r - 90)}>
            Putar Kiri
          </Button>
          <Button size="sm" variant="secondary" icon={RotateCw} onClick={() => setRot((r) => r + 90)}>
            Putar Kanan
          </Button>
          <Button size="sm" variant="secondary" icon={FlipHorizontal2} className={cx(flipH && 'border-pmi-600 text-pmi-700')} onClick={() => setFlipH((v) => !v)}>
            Balik Horizontal
          </Button>
          <Button size="sm" variant="secondary" icon={FlipVertical2} className={cx(flipV && 'border-pmi-600 text-pmi-700')} onClick={() => setFlipV((v) => !v)}>
            Balik Vertikal
          </Button>
          <Button size="sm" variant="secondary" icon={Square} disabled={!dims.w || !dims.h} onClick={() => setBox(centeredBox(dims.w, dims.h))}>
            Persegi Terbesar
          </Button>
          <Button size="sm" variant="ghost" icon={Undo2} onClick={reset}>
            Atur Ulang
          </Button>
        </div>
      </div>
    </CustomModal>
  )
}
