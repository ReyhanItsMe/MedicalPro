import { Crop, FlipHorizontal2, FlipVertical2, Maximize2, RotateCcw, RotateCw, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomModal } from '@/components/organisms/CustomModal'
import { cx } from '@/lib/format'

/**
 * Editor foto ringan sebelum disimpan/diunggah: **putar**, **potong (crop)**,
 * dan **balik** horizontal/vertikal. Semua diproses di perangkat dengan canvas,
 * hasilnya JPEG yang tetap dikompres ≤1 MB oleh `compressDataUrl()`.
 *
 * Crop memakai **bingkai tetap** dengan handle di keempat pojok yang bisa
 * diseret (perbesar/perkecil), plus area di luar bingkai diberi overlay gelap
 * supaya batas potongan terlihat jelas. Bingkai juga bisa digeser utuh.
 */
interface Props {
  src: string
  onCancel: () => void
  onDone: (dataUrl: string) => void
}

interface Rect {
  x: number
  y: number
  w: number
  h: number
}

type Corner = 'nw' | 'ne' | 'sw' | 'se'
type DragMode = 'move' | Corner

/** Bingkai awal: 84% di tengah foto, sisanya jadi margin overlay gelap. */
const INITIAL: Rect = { x: 0.08, y: 0.08, w: 0.84, h: 0.84 }
const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }
const MIN = 0.08
/** Jari butuh sasaran sentuh lebih besar dari kotak visualnya. */
const HANDLE = 'absolute size-8 touch-none rounded-sm border-2 border-white bg-pmi-600/70 shadow-sm'

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function PhotoEditor({ src, onCancel, onDone }: Props) {
  const [rot, setRot] = useState(0)
  const [flipH, setFlipH] = useState(false)
  const [flipV, setFlipV] = useState(false)
  const [crop, setCrop] = useState<Rect>(INITIAL)
  const [drag, setDrag] = useState<{ mode: DragMode; start: Rect; ox: number; oy: number } | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      imgRef.current = img
      setCrop(INITIAL)
      setRot(0)
      setFlipH(false)
      setFlipV(false)
      draw()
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
  }, [rot, flipH, flipV])

  useEffect(() => {
    draw()
  }, [draw])

  /** Koordinat pointer → fraksi (0–1) terhadap foto yang tampil. */
  const point = (e: React.PointerEvent) => {
    const box = boxRef.current
    if (!box) return { x: 0, y: 0 }
    const r = box.getBoundingClientRect()
    return {
      x: clamp((e.clientX - r.left) / r.width, 0, 1),
      y: clamp((e.clientY - r.top) / r.height, 0, 1),
    }
  }

  const begin = (e: React.PointerEvent, mode: DragMode) => {
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    const p = point(e)
    setDrag({ mode, start: crop, ox: p.x, oy: p.y })
  }

  const move = (e: React.PointerEvent) => {
    if (!drag) return
    const p = point(e)
    const dx = p.x - drag.ox
    const dy = p.y - drag.oy
    const s = drag.start
    if (drag.mode === 'move') {
      setCrop({
        ...s,
        x: clamp(s.x + dx, 0, 1 - s.w),
        y: clamp(s.y + dy, 0, 1 - s.h),
      })
      return
    }
    // Pojok yang diseret bergerak, pojok seberang tetap di tempat.
    let left = s.x
    let top = s.y
    let right = s.x + s.w
    let bottom = s.y + s.h
    if (drag.mode === 'nw' || drag.mode === 'sw') left = clamp(s.x + dx, 0, right - MIN)
    if (drag.mode === 'ne' || drag.mode === 'se') right = clamp(right + dx, left + MIN, 1)
    if (drag.mode === 'nw' || drag.mode === 'ne') top = clamp(s.y + dy, 0, bottom - MIN)
    if (drag.mode === 'sw' || drag.mode === 'se') bottom = clamp(bottom + dy, top + MIN, 1)
    setCrop({ x: left, y: top, w: right - left, h: bottom - top })
  }

  const apply = () => {
    const canvas = canvasRef.current
    if (!canvas) return
    const sx = Math.round(crop.x * canvas.width)
    const sy = Math.round(crop.y * canvas.height)
    const sw = Math.max(1, Math.round(crop.w * canvas.width))
    const sh = Math.max(1, Math.round(crop.h * canvas.height))
    const out = document.createElement('canvas')
    out.width = sw
    out.height = sh
    const g = out.getContext('2d')
    if (!g) return
    g.fillStyle = 'white'
    g.fillRect(0, 0, sw, sh)
    g.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh)
    onDone(out.toDataURL('image/jpeg', 0.9))
  }

  const px = canvasRef.current
  const cropLabel = px
    ? `${Math.round(crop.w * px.width)} × ${Math.round(crop.h * px.height)} px`
    : '—'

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
        <div
          ref={boxRef}
          onPointerMove={move}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          className="relative mx-auto w-fit max-w-full touch-none select-none overflow-hidden rounded-md border border-border-subtle bg-black/90"
        >
          <canvas ref={canvasRef} className="block max-h-[52vh] w-auto max-w-full" />

          {/* Bingkai crop: bisa digeser utuh; overlay gelap di luar bingkai
              dibuat dengan box-shadow raksasa agar tetap satu elemen ringan. */}
          <div
            onPointerDown={(e) => begin(e, 'move')}
            className="absolute cursor-move touch-none border-2 border-white shadow-[0_0_0_9999px_rgba(0,0,0,0.55)]"
            style={{
              left: `${crop.x * 100}%`,
              top: `${crop.y * 100}%`,
              width: `${crop.w * 100}%`,
              height: `${crop.h * 100}%`,
            }}
          >
            {/* garis bantu sepertiga */}
            <span className="pointer-events-none absolute inset-y-0 left-1/3 w-px bg-white/25" />
            <span className="pointer-events-none absolute inset-y-0 left-2/3 w-px bg-white/25" />
            <span className="pointer-events-none absolute inset-x-0 top-1/3 h-px bg-white/25" />
            <span className="pointer-events-none absolute inset-x-0 top-2/3 h-px bg-white/25" />

            <span role="presentation" aria-label="Perkecil dari pojok kiri atas" onPointerDown={(e) => begin(e, 'nw')} className={cx(HANDLE, '-left-4 -top-4 cursor-nwse-resize')} />
            <span role="presentation" aria-label="Perkecil dari pojok kanan atas" onPointerDown={(e) => begin(e, 'ne')} className={cx(HANDLE, '-right-4 -top-4 cursor-nesw-resize')} />
            <span role="presentation" aria-label="Perkecil dari pojok kiri bawah" onPointerDown={(e) => begin(e, 'sw')} className={cx(HANDLE, '-bottom-4 -left-4 cursor-nesw-resize')} />
            <span role="presentation" aria-label="Perkecil dari pojok kanan bawah" onPointerDown={(e) => begin(e, 'se')} className={cx(HANDLE, '-bottom-4 -right-4 cursor-nwse-resize')} />
          </div>
        </div>

        <p className="text-caption font-normal text-text-secondary">
          Geser bingkai atau tarik keempat pojoknya untuk mengatur area potong. Hasil: <strong className="tnum">{cropLabel}</strong>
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
          <Button size="sm" variant="secondary" icon={Maximize2} onClick={() => setCrop(FULL)}>
            Seluruh Foto
          </Button>
          <Button size="sm" variant="ghost" icon={Undo2} onClick={() => { setCrop(INITIAL); setRot(0); setFlipH(false); setFlipV(false) }}>
            Atur Ulang
          </Button>
        </div>
      </div>
    </CustomModal>
  )
}
