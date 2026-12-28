import { useCallback } from 'react'
import { sound, type SfxId } from './SoundEngine'

export const useSfx = () => useCallback((id: SfxId) => sound.play(id), [])
