import { useRef } from 'react'

export function CustomSlider({ value, onChange, onCommit, label }: { value: number; onChange: (v: number) => void; onCommit?: () => void; label: string }) {
  const track = useRef<HTMLDivElement>(null)
  const clamp = (v: number) => Math.max(0, Math.min(100, Math.round(v)))
  const at = (x: number) => {
    const r = track.current!.getBoundingClientRect()
    onChange(clamp(((x - r.left) / r.width) * 100))
  }
  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId)
        at(e.clientX)
      }}
      onPointerMove={(e) => e.buttons && at(e.clientX)}
      onPointerUp={onCommit}
      onKeyDown={(e) => {
        const d = { ArrowRight: 5, ArrowUp: 5, ArrowLeft: -5, ArrowDown: -5 }[e.key]
        if (!d) return
        e.preventDefault()
        onChange(clamp(value + d))
        onCommit?.()
      }}
      className="flex h-11 cursor-pointer touch-none items-center rounded-sm px-2.5"
    >
      <div ref={track} className="relative h-1.5 w-full rounded-full bg-border-subtle">
        <div className="absolute inset-0 origin-left rounded-full bg-pmi-600" style={{ transform: `scaleX(${value / 100})` }} />
        <div className="absolute top-1/2 size-5 -translate-1/2 rounded-full border-2 border-pmi-600 bg-white shadow-md" style={{ left: `${value}%` }} />
      </div>
    </div>
  )
}
