/**
 * Mesin musik latar (playlist `.mp3` pilihan pengguna).
 *
 * Berkas dibaca lewat perintah Tauri `music_read` (mendukung `content://`
 * Android lewat plugin fs) lalu diputar sebagai `data:` URL oleh `<audio>`.
 * WebView Android menolak autoplay tanpa gestur: pemutaran pertama menunggu
 * satu sentuhan setelah aplikasi dibuka.
 */

import { invoke } from '@tauri-apps/api/core'
import { call } from '@/services/api'
import { inTauri } from '@/services/platform'

export interface BgmState {
  paths: string[]
  enabled: boolean
  volume: number
}

let audio: HTMLAudioElement | null = null
let paths: string[] = []
let idx = 0
let volume = 0.6
let gestured = false
let waitingGesture = false

const extOf = (p: string) => (p.split('.').pop() ?? 'mp3').toLowerCase()
const mimeOf = (p: string) => (extOf(p) === 'm4a' ? 'mp4' : extOf(p))

async function playIndex(i: number) {
  if (!inTauri || !paths.length) return
  idx = ((i % paths.length) + paths.length) % paths.length
  try {
    const b64 = await invoke<string>('music_read', { path: paths[idx] })
    audio?.pause()
    audio = new Audio(`data:audio/${mimeOf(paths[idx])};base64,${b64}`)
    audio.volume = volume
    audio.onended = () => void playIndex(idx + 1)
    await audio.play().catch(() => {
      /* autoplay ditolak: menunggu gestur berikutnya lewat `startBgm` */
    })
  } catch {
    // Berkas gagal dibaca/hilang: lewati, lanjut ke lagu berikutnya.
    if (paths.length > 1) void playIndex(idx + 1)
  }
}

function kick() {
  gestured = true
  if (paths.length) void playIndex(idx)
}

/** Dipanggil sekali saat aplikasi dibuka (App.tsx). */
export function startBgm() {
  if (!inTauri || waitingGesture) return
  waitingGesture = true
  window.addEventListener(
    'pointerdown',
    () => {
      gestured = true
      waitingGesture = false
      if (paths.length && !audio) kick()
    },
    { once: true },
  )
  void loadBgm()
}

export function stopBgm() {
  audio?.pause()
  audio = null
}

/** Muat ulang playlist & status dari pengaturan — dipanggil kartu musik setelah diubah. */
export async function loadBgm() {
  if (!inTauri) return
  try {
    const s = await call<BgmState>('bgm.state')
    paths = s.paths ?? []
    volume = Math.min(1, Math.max(0, (s.volume ?? 60) / 100))
    if (!s.enabled || !paths.length) {
      stopBgm()
      return
    }
    if (!audio) {
      // Sudah pernah ada gestur → langsung main; belum → startBgm menunggu sentuhan.
      if (gestured) kick()
    } else {
      audio.volume = volume
    }
  } catch {
    /* pengaturan belum tersedia (perangkat baru) */
  }
}

/** Pratinjau dari kartu pengaturan: mulai dari lagu pertama sekarang. */
export function previewBgm() {
  gestured = true
  idx = 0
  if (audio) {
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
  } else {
    kick()
  }
}
