import { AnimatePresence, motion } from 'framer-motion'
import { useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { spring, ease } from '@/design-system/motion'
import { useIsMobile, useLayer } from '@/lib/hooks'
import { CustomModal } from '@/components/organisms/CustomModal'

interface Props { open: boolean; onClose: () => void; anchor: RefObject<HTMLElement | null>; title: string; width?: number; children: ReactNode }

/** Panel melayang di desktop, Bottom Sheet di mobile. */
export function Popover(p: Props) {
  const mobile = useIsMobile()
  return mobile ? (
    <CustomModal open={p.open} onClose={p.onClose} title={p.title}>{p.children}</CustomModal>
  ) : (
    createPortal(<AnimatePresence>{p.open && <Panel {...p} />}</AnimatePresence>, document.body)
  )
}

function Panel({ onClose, anchor, width, title, children }: Props) {
  const ref = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; max: number } | null>(null)
  useLayer(true, onClose)
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor.current?.getBoundingClientRect()
      if (!r) return
      const w = Math.max(width ?? 0, r.width)
      const below = innerHeight - r.bottom - 16
      const up = below < 280 && r.top > below
      setPos({
        left: Math.max(8, Math.min(r.left, innerWidth - w - 8)),
        ...(up ? { bottom: innerHeight - r.top + 6 } : { top: r.bottom + 6 }),
        width: w,
        max: Math.min(420, (up ? r.top : below) - 8),
      })
    }
    place()
    const outside = (e: PointerEvent) => {
      const t = e.target as Node
      if (!ref.current?.contains(t) && !anchor.current?.contains(t)) onClose()
    }
    const scroll = (e: Event) => !ref.current?.contains(e.target as Node) && place()
    addEventListener('pointerdown', outside, true)
    addEventListener('scroll', scroll, true)
    addEventListener('resize', place)
    return () => {
      removeEventListener('pointerdown', outside, true)
      removeEventListener('scroll', scroll, true)
      removeEventListener('resize', place)
    }
  }, [anchor, onClose, width])
  return (
    <motion.div
      ref={ref}
      role="dialog"
      aria-label={title}
      initial={{ opacity: 0, scale: 0.96, y: pos?.bottom ? 4 : -4 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.98, transition: ease.exit }}
      transition={spring.soft}
      style={pos ? { left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.max } : { visibility: 'hidden' }}
      className="fixed z-[70] flex flex-col overflow-y-auto rounded-lg border border-border-subtle bg-bg-elevated p-2 shadow-md"
    >
      {children}
    </motion.div>
  )
}
