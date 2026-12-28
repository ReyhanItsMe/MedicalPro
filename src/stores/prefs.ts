import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { sound } from '@/design-system/sound/SoundEngine'

interface Prefs {
  sfx: boolean
  volume: number
  collapsed: boolean
  set: (p: Partial<Omit<Prefs, 'set'>>) => void
}

const apply = (p: Prefs) => {
  sound.enabled = p.sfx
  sound.volume = p.volume / 100
}

/** Preferensi per perangkat, tidak ikut disinkronkan. */
export const usePrefs = create<Prefs>()(
  persist((set) => ({ sfx: true, volume: 40, collapsed: false, set: (p) => set(p) }), {
    name: 'medpro-prefs',
    onRehydrateStorage: () => (s) => s && apply(s),
  }),
)
usePrefs.subscribe(apply)
apply(usePrefs.getState())
