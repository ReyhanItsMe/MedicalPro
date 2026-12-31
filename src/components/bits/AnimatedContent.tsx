import { motion, useInView } from 'framer-motion'
import { useRef, type CSSProperties, type ReactNode } from 'react'

export interface AnimatedContentProps {
  children?: ReactNode
  /** Jarak awal (px) sebelum konten muncul. */
  distance?: number
  direction?: 'vertical' | 'horizontal'
  delay?: number
  duration?: number
  className?: string
  style?: CSSProperties
}

/**
 * Varian ringan ala react-bits: konten muncul halus sekali saat pertama
 * terlihat di viewport. Ringan (tanpa gsap) dan otomatis mengikuti
 * MotionConfig reduced-motion pembungkus aplikasi.
 */
export default function AnimatedContent({
  children,
  distance = 16,
  direction = 'vertical',
  delay = 0,
  duration = 0.55,
  className,
  style,
}: AnimatedContentProps) {
  const ref = useRef<HTMLDivElement>(null)
  const inView = useInView(ref, { once: true, margin: '-24px' })
  const hidden = direction === 'horizontal' ? { x: distance } : { y: distance }
  return (
    <motion.div
      ref={ref}
      className={className}
      style={style}
      initial={{ ...hidden, opacity: 0 }}
      animate={inView ? { x: 0, y: 0, opacity: 1 } : { ...hidden, opacity: 0 }}
      transition={{ delay, duration, ease: [0.22, 1, 0.36, 1] }}
    >
      {children}
    </motion.div>
  )
}
