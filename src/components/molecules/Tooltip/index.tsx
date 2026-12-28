import { AnimatePresence, motion } from 'framer-motion'
import { useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'

/** Tooltip samping untuk sidebar ringkas; muncul setelah 250ms. */
export function Tooltip({ text, enabled = true, children }: { text: string; enabled?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null)
  const show = () => {
    if (!enabled) return
    timer.current = setTimeout(() => {
      const r = box.current?.getBoundingClientRect()
      if (r) setPos({ x: r.right + 8, y: r.top + r.height / 2 })
    }, 250)
  }
  const hide = () => {
    clearTimeout(timer.current)
    setPos(null)
  }
  return (
    <div ref={box} onPointerEnter={show} onPointerLeave={hide} onPointerDown={hide} onFocus={show} onBlur={hide}>
      {children}
      {createPortal(
        <AnimatePresence>
          {pos && (
            <motion.div role="tooltip" initial={{ opacity: 0, x: -4 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: 0.12 }}
              style={{ left: pos.x, top: pos.y, translateY: '-50%' }}
              className="pointer-events-none fixed z-[90] rounded-sm bg-text-primary px-2.5 py-1.5 text-caption text-white shadow-md">
              {text}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  )
}
