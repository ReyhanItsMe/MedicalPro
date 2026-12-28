import { isTauri } from '@tauri-apps/api/core'

export const inTauri = isTauri()
export const isAndroid = inTauri && /android/i.test(navigator.userAgent)
