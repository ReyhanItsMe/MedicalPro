import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react'
import { useEffect } from 'react'
import { Icon } from '@/components/atoms/Icon'
import { ease, spring } from '@/design-system/motion'
import { cx } from '@/lib/format'
import { dismiss, useUi, type Toast, type ToastKind } from '@/stores/ui'

const META: Record<ToastKind, { icon: typeof Info; bar: string; iconCls: string }> = {
  success: { icon: CheckCircle2, bar: 'bg-success', iconCls: 'text-success' },
  warning: { icon: AlertTriangle, bar: 'bg-warning', iconCls: 'text-warning' },
  error: { icon: XCircle, bar: 'bg-danger', iconCls: 'text-danger' },
  info: { icon: Info, bar: 'bg-info', iconCls: 'text-info' },
}

const DURATION = 4200

function ToastItem({ item }: { item: Toast }) {
  const m = META[item.kind]
  useEffect(() => {
    const t = setTimeout(() => dismiss(item.id), DURATION)
    return () => clearTimeout(t)
  }, [item.id])

  return (
    <motion.div
      layout
      role={item.kind === 'error' ? 'alert' : 'status'}
      initial={{ opacity: 0, x: 24, scale: 0.96 }}
      animate={{ opacity: 1, x: 0, scale: 1 }}
      exit={{ opacity: 0, x: 24, scale: 0.96, transition: ease.exit }}
      transition={spring.soft}
      drag="x"
      dragConstraints={{ left: 0, right: 0 }}
      dragElastic={{ left: 0.1, right: 0.7 }}
      onDragEnd={(_, info) => {
        if (info.offset.x > 70 || info.velocity.x > 400) dismiss(item.id)
      }}
      className="pointer-events-auto relative overflow-hidden rounded-md border border-border-subtle bg-bg-elevated shadow-md"
    >
      <div className="flex items-start gap-3 px-4 py-3 pr-2">
        <Icon as={m.icon} size={18} className={cx('mt-0.5 shrink-0', m.iconCls)} />
        <div className="min-w-0 flex-1 py-0.5">
          <p className="font-semibold text-text-primary">{item.title}</p>
          {item.text && <p className="mt-0.5 text-caption font-normal text-text-secondary">{item.text}</p>}
        </div>
        <button
          type="button"
          aria-label="Tutup notifikasi"
          onClick={() => dismiss(item.id)}
          className="-my-1 grid size-9 shrink-0 place-items-center rounded-sm text-text-muted transition-colors hover:bg-bg-subtle hover:text-text-primary"
        >
          <Icon as={X} size={15} />
        </button>
      </div>
      <motion.span
        aria-hidden
        initial={{ scaleX: 1 }}
        animate={{ scaleX: 0 }}
        transition={{ duration: DURATION / 1000, ease: 'linear' }}
        className={cx('block h-0.5 origin-left', m.bar)}
      />
    </motion.div>
  )
}

export function CustomToast() {
  const toasts = useUi((s) => s.toasts)
  return (
    <div
      aria-live="polite"
      className="pointer-events-none fixed inset-x-4 bottom-[calc(80px+env(safe-area-inset-bottom))] z-[100] flex flex-col gap-2 lg:inset-x-auto lg:top-[72px] lg:right-4 lg:bottom-auto lg:w-96"
    >
      <AnimatePresence initial={false}>
        {toasts.map((t) => (
          <ToastItem key={t.id} item={t} />
        ))}
      </AnimatePresence>
    </div>
  )
}
