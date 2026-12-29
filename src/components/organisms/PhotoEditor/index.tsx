import { Crop, FlipHorizontal2, FlipVertical2, RotateCcw, RotateCw, Undo2 } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomModal } from '@/components/organisms/CustomModal'
import { cx } from '@/lib/format'

/**
 * Editor foto ringan sebelum disimpan/diunggah: **putar**, **potong (crop)**,
 * dan **balik** horizontal/vertikal. Semua diproses di perangkat dengan canvas,
 * hasilnya JPEG yang tetap dikompres ≤1 MB oleh `compressDataUrl()`.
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

const FULL: Rect = { x: 0, y: 0, w: 1, h: 1 }

export function PhotoEditor({ src, onCancel, onDone }: Props) {
  const [rot, setRot] = useState(0)
  const [flipH, setFlipH] = useState(false)
  const [flipV, setFlipV] = useState(false)
  const [crop, setCrop] = useState<Rect>(FULL)
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null)
  const imgRef = useRef<HTMLImageElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const boxRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    const img = new Image()
    img.decoding = 'async'
    img.onload = () => {
      imgRef.current = img
      setCrop(FULL)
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

  /** Koordinat pointer → fraksi (0–1) terhadap canvas pratinjau. */
  const point = (e: React.PointerEvent) => {
    const box = boxRef.current
    if (!box) return { x: 0, y: 0 }
    const r = box.getBoundingClientRect()
    return {
      x: Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)),
      y: Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)),
    }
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

  const cropPx = canvasRef.current
    ? `${Math.round(crop.w * 100)}% × ${Math.round(crop.h * 100)}%`
    : '—'

  return (
    <CustomModal open title="Edit Foto" onClose={onCancel} footer={
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="ghost" onClick={onCancel}>Batal</Button>
        <Button variant="primary" icon={Crop} onClick={apply}>Pakai Foto</Button>
      </div>
    }>
      <div className="grid gap-4">
        <div
          ref={boxRef}
          onPointerDown={(e) => {
            e.currentTarget.setPointerCapture(e.pointerId)
            setDrag(point(e))
          }}
          onPointerMove={(e) => {
            if (!drag) return
            const p = point(e)
            setCrop({
              x: Math.min(drag.x, p.x),
              y: Math.min(drag.y, p.y),
              w: Math.abs(p.x - drag.x),
              h: Math.abs(p.y - drag.y),
            })
          }}
          onPointerUp={() => setDrag(null)}
          onPointerCancel={() => setDrag(null)}
          className="relative mx-auto max-h-[52vh] touch-none select-none overflow-hidden rounded-md border border-border-subtle bg-bg-subtle"
        >
          <canvas ref={canvasRef} className="block max-h-[52vh] w-auto max-w-full" />
          {crop.w < 1 || crop.h < 1 || crop.x > 0 || crop.y > 0 ? (
            <div
              className="pointer-events-none absolute border-2 border-pmi-600 bg-pmi-600/10"
              style={{ left: `${crop.x * 100}%`, top: `${crop.y * 100}%`, width: `${crop.w * 100}%`, height: `${crop.h * 100}%` }}
            />
          ) : null}
        </div>

        <p className="text-caption font-normal text-text-secondary">
          Tarik di atas foto untuk memilih area potong. Area terpilih: <strong className="tnum">{cropPx}</strong>
        </p>

        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={RotateCcw} onClick={() => setRot((r) => r - 90)}>Putar Kiri</Button>
          <Button size="sm" variant="secondary" icon={RotateCw} onClick={() => setRot((r) => r + 90)}>Putar Kanan</Button>
          <Button size="sm" variant="secondary" icon={FlipHorizontal2} className={cx(flipH && 'border-pmi-600 text-pmi-700')} onClick={() => setFlipH((v) => !v)}>
            Balik Horizontal
          </Button>
          <Button size="sm" variant="secondary" icon={FlipVertical2} className={cx(flipV && 'border-pmi-600 text-pmi-700')} onClick={() => setFlipV((v) => !v)}>
            Balik Vertikal
          </Button>
          <Button size="sm" variant="ghost" icon={Undo2} onClick={() => { setCrop(FULL); setRot(0); setFlipH(false); setFlipV(false) }}>
            Atur Ulang
          </Button>
        </div>
      </div>
    </CustomModal>
  )
}
