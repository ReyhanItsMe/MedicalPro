import { AnimatePresence, motion, useDragControls, type PanInfo } from 'framer-motion'
import { X } from 'lucide-react'
import { useEffect, useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from '@/components/atoms/Icon'
import { ease, spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { useIsMobile, useLayer } from '@/lib/hooks'

interface Props {
  open: boolean
  onClose: () => void
  title: string
  description?: string
  size?: 'sm' | 'md' | 'lg'
  footer?: ReactNode
  children: ReactNode
}

const SIZE = { sm: 'lg:max-w-md', md: 'lg:max-w-xl', lg: 'lg:max-w-3xl' }

/** Modal tengah di desktop, Bottom Sheet dengan drag-to-dismiss di mobile. */
export function CustomModal({ open, onClose, title, description, size = 'md', footer, children }: Props) {
  const mobile = useIsMobile()
  const titleId = useId()
  const play = useSfx()
  // Geser-untuk-tutup HANYA dari bar kecil di atas (dragListener=false): geseran
  // di dalam isi sheet (mis. menggeser bingkai crop di editor foto) tidak boleh
  // menutup sheet seperti jenguk-jenguk app native tanpa sengaja.
  const dragControls = useDragControls()

  useLayer(open, onClose)

  useEffect(() => {
    if (open) play('sheet_open')
  }, [open, play])

  const closeWithSfx = () => {
    play('sheet_close')
    onClose()
  }

  const onDragEnd = (_: MouseEvent | TouchEvent | PointerEvent, info: PanInfo) => {
    if (info.offset.y > 90 || info.velocity.y > 500) closeWithSfx()
  }

  return createPortal(
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-[80] flex items-end justify-center lg:items-center lg:p-6">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0, transition: ease.exit }}
            transition={{ duration: 0.18 }}
            onClick={closeWithSfx}
            className="absolute inset-0 bg-backdrop backdrop-blur-[4px]"
            aria-hidden
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={mobile ? { y: '100%' } : { opacity: 0, scale: 0.96, y: 10 }}
            animate={mobile ? { y: 0 } : { opacity: 1, scale: 1, y: 0 }}
            exit={mobile ? { y: '100%', transition: ease.exit } : { opacity: 0, scale: 0.97, y: 6, transition: ease.exit }}
            transition={spring.soft}
            drag={mobile ? 'y' : false}
            dragListener={false}
            dragControls={dragControls}
            dragConstraints={{ top: 0, bottom: 0 }}
            dragElastic={{ top: 0, bottom: 0.6 }}
            onDragEnd={onDragEnd}
            className={cx(
              'relative z-10 flex w-full flex-col border border-border-subtle bg-bg-elevated shadow-lg',
              mobile ? 'max-h-[90dvh] rounded-t-xl pb-safe' : cx('max-h-[88dvh] rounded-lg', SIZE[size]),
            )}
          >
            {mobile && (
              <div
                className="flex h-11 shrink-0 touch-none items-center justify-center"
                aria-hidden
                onPointerDown={(e) => dragControls.start(e)}
              >
                <span className="h-1.5 w-12 rounded-full bg-border-strong" />
              </div>
            )}
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-border-subtle px-5 py-4">
              <div className="min-w-0">
                <h2 id={titleId} className="text-h2">{title}</h2>
                {description && <p className="mt-0.5 text-caption font-normal text-text-secondary">{description}</p>}
              </div>
              <button
                type="button"
                aria-label="Tutup dialog"
                onClick={closeWithSfx}
                className="-m-2 grid size-11 shrink-0 place-items-center rounded-md text-text-secondary transition-colors hover:bg-bg-subtle hover:text-text-primary"
              >
                <Icon as={X} size={18} />
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto overflow-x-hidden px-5 py-4">{children}</div>
            {footer && (
              <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border-subtle bg-bg-subtle/60 px-5 py-3">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
