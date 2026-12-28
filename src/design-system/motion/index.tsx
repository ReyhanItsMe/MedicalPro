import { MotionConfig, motion, useAnimationControls, type Transition } from 'framer-motion'
import { useEffect, type ReactNode } from 'react'

export const spring = {
  snappy: { type: 'spring', stiffness: 520, damping: 36 },
  soft: { type: 'spring', stiffness: 320, damping: 30 },
  toggle: { type: 'spring', stiffness: 500, damping: 32 },
} satisfies Record<string, Transition>

export const ease = {
  standard: { ease: [0.22, 1, 0.36, 1], duration: 0.22 },
  exit: { ease: [0.4, 0, 1, 1], duration: 0.15 },
} satisfies Record<string, Transition>

export const ReducedMotion = ({ children }: { children: ReactNode }) => (
  <MotionConfig reducedMotion="user">{children}</MotionConfig>
)

/** Getaran ±6px saat `trigger` bertambah (validasi gagal). */
export function Shake({ trigger, children, className }: { trigger: number; children: ReactNode; className?: string }) {
  const controls = useAnimationControls()
  useEffect(() => {
    if (trigger) void controls.start({ x: [0, -6, 6, -6, 6, 0], transition: { duration: 0.24 } })
  }, [trigger, controls])
  return (
    <motion.div animate={controls} className={className}>
      {children}
    </motion.div>
  )
}
