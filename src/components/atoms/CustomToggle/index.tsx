import { motion } from 'framer-motion'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { usePrefs } from '@/stores/prefs'

interface Props { checked: boolean; onChange: (v: boolean) => void; label: string; hint?: string; tone?: 'pmi' | 'success'; disabled?: boolean }

export function CustomToggle({ checked, onChange, label, hint, tone = 'pmi', disabled }: Props) {
  const play = useSfx()
  // Efek melar: bulatan memanjang ke arah geraknya seperti ditarik lalu
  // memantul balik. Mati di perangkat lemah (toggle Animasi & Efek).
  const anim = usePrefs((s) => s.animations)
  return (
    <motion.button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      initial={false}
      whileTap="press"
      onClick={() => {
        play(checked ? 'toggle_off' : 'toggle_on')
        onChange(!checked)
      }}
      className="flex min-h-11 w-full items-center justify-between gap-4 rounded-sm text-left disabled:opacity-55"
    >
      <span>
        <span className="block font-semibold">{label}</span>
        {hint && <span className="block text-caption font-normal text-text-secondary">{hint}</span>}
      </span>
      <span className={cx('flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors', checked ? (tone === 'pmi' ? 'bg-pmi-600' : 'bg-success') : 'bg-border-strong')}>
        <motion.span
          animate={{ x: checked ? 20 : 0 }}
          variants={anim ? { press: { scaleX: 1.4, scaleY: 0.85 } } : undefined}
          whileTap={anim ? 'press' : undefined}
          style={{ originX: checked ? 1 : 0 }}
          transition={anim ? spring.toggle : { duration: 0 }}
          className="size-5 rounded-full bg-white shadow-md"
        />
      </span>
    </motion.button>
  )
}
