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
const HANDLE = 'absolute size-8 touch-none rounded-sm border-2 border-white bg-pmi-600/70 shadow-sm'

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

/** Kotak persegi terbesar yang masih muat, terpusat di gambar. */
function centeredBox(w: number, h: number): Box {
  const size = Math.max(MIN_PX, Math.round(Math.min(w, h) * 0.84))
  return { x: Math.round((w - size) / 2), y: Math.round((h - size) / 2), size }
}

export function PhotoEditor({ src, onCancel, onDone }: Props) {
  const [rot, setRot] = useState(0)
  const [flipH, setFlipH] = useState(false)
  const [flipV, setFlipV] = useState(false)
  const [box, setBox] = useState<Box>({ x: 0, y: 0, size: MIN_PX })
  const [dims, setDims] = useState({ w: 0, h: 0 })
  const [drag, setDrag] = useState<{ mode: DragMode; start: Box; ox: number; oy: number } | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      imgRef.current = img
      setRot(0)
      setFlipH(false)
      setFlipV(false)
      draw()
      const c = canvasRef.current
      if (c) setBox(centeredBox(c.width, c.height))
    }
    img.src = src
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src])

  /** Menggambar hasil transformasi (rotasi + flip) ke canvas pratinjau. */
  const draw = useCallback(() => {
    const img = imgRef.current
    const canvas = canvasRef.current
    if (!img || !canvas) return
    const quarter = ((rot % 360) + 360) % 360
    const swap = quarter === 90 || quarter === 270
    const w = swap ? img.naturalHeight : img.naturalWidth
    const h = swap ? img.naturalWidth : img.naturalHeight
    canvas.width = w
    canvas.height = h
    const g = canvas.getContext('2d')
    if (!g) return
    g.save()
    g.clearRect(0, 0, w, h)
    g.translate(w / 2, h / 2)
    g.rotate((quarter * Math.PI) / 180)
    g.scale(flipH ? -1 : 1, flipV ? -1 : 1)
    g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2)
    g.restore()
    setDims({ w, h })
  }, [rot, flipH, flipV])

  useEffect(() => {
    draw()
  }, [draw])

  // Rotasi 90° menukar lebar/tinggi kanvas: kotak persegi dibuat ulang agar
  // tetap utuh di dalam gambar (flip tidak mengubah ukuran, jadi tidak direset).
  useEffect(() => {
    const c = canvasRef.current
    if (c && c.width && c.height) setBox(centeredBox(c.width, c.height))
  }, [rot])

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
    setBox(dims.w && dims.h ? centeredBox(dims.w, dims.h) : { x: 0, y: 0, size: MIN_PX })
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
          className="relative mx-auto w-fit max-w-full touch-none select-none overflow-hidden rounded-md border border-border-subtle bg-black/90"
        >
          <canvas ref={canvasRef} className="block max-h-[52vh] w-auto max-w-full" />

          {/* Bingkai crop persegi: bisa digeser utuh; overlay gelap di luar bingkai
              dibuat dengan box-shadow raksasa agar tetap satu elemen ringan. */}
          <div
            onPointerDown={(e) => begin(e, 'move')}
            className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
            style={{
              left: `${(box.x / Math.max(1, dims.w)) * 100}%`,
              top: `${(box.y / Math.max(1, dims.h)) * 100}%`,
              width: `${(box.size / Math.max(1, dims.w)) * 100}%`,
              height: `${(box.size / Math.max(1, dims.h)) * 100}%`,
            }}
          >
            {/* garis bantu sepertiga */}
            <span className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <span className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <span className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <span className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/25" />

            <span role="presentation" aria-label="Perbesar/perkecil dari pojok kiri atas" onPointerDown={(e) => begin(e, 'nw')} className={cx(HANDLE, '-left-4 -top-4 cursor-nwse-resize')} />
            <span role="presentation" aria-label="Perbesar/perkecil dari pojok kanan atas" onPointerDown={(e) => begin(e, 'ne')} className={cx(HANDLE, '-right-4 -top-4 cursor-nesw-resize')} />
            <span role="presentation" aria-label="Perbesar/perkecil dari pojok kiri bawah" onPointerDown={(e) => begin(e, 'sw')} className={cx(HANDLE, '-bottom-4 -left-4 cursor-nesw-resize')} />
            <span role="presentation" aria-label="Perbesar/perkecil dari pojok kanan bawah" onPointerDown={(e) => begin(e, 'se')} className={cx(HANDLE, '-bottom-4 -right-4 cursor-nwse-resize')} />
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
          <Button size="sm" variant="secondary" icon={Square} onClick={() => setBox(centeredBox(dims.w, dims.h))}>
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
