/**
 * Mesin musik latar (playlist `.mp3` pilihan pengguna).
 *
 * Berkas dibaca lewat perintah Tauri `music_read` (mendukung `content://`
 * Android lewat plugin fs) lalu diputar sebagai `data:` URL oleh `<audio>`.
 * WebView Android menolak autoplay tanpa gestur: pemutaran pertama menunggu
 * satu sentuhan setelah aplikasi dibuka.
 *
 * Halaman Musik memakai snapshot `useSyncExternalStore(subscribeBgm, bgmSnapshot)`
 * untuk menampilkan lagu berjalan, daftar, dan kontrol (lanjut/sebelum, ulang,
 * acak, hapus). Perubahan daftar langsung disimpan ke `app_settings`.
 */

import { invoke } from '@tauri-apps/api/core'
import { call } from '@/services/api'
import { inTauri } from '@/services/platform'
import { mimeOf } from './audioMime'

export interface BgmState {
  paths: string[]
  enabled: boolean
  volume: number
}

/** Mode ulang: matikan, ulang semua playlist, atau ulang satu lagu. */
export type RepeatMode = 'off' | 'all' | 'one'

interface Engine {
  paths: string[]
  idx: number
  playing: boolean
  shuffle: boolean
  repeat: RepeatMode
  /** 0-100 (persen), di skala UI. */
  volume: number
  enabled: boolean
}

const engine: Engine = { paths: [], idx: 0, playing: false, shuffle: false, repeat: 'all', volume: 60, enabled: false }
/** Snapshot tak berubah antar notifikasi — syarat `useSyncExternalStore`. */
let snap: Engine = { ...engine }
const subs = new Set<() => void>()

function notify() {
  snap = { ...engine }
  for (const f of subs) f()
}

/** Berlangganan perubahan state pemutar (untuk halaman Musik). */
export function subscribeBgm(fn: () => void): () => void {
  subs.add(fn)
  return () => subs.delete(fn)
}

/** Snapshot state pemutar saat ini (stabil antar perubahan). */
export function bgmSnapshot(): Engine {
  return snap
}

let audio: HTMLAudioElement | null = null
let gestured = false
let waitingGesture = false

async function playIndex(i: number) {
  if (!inTauri || !engine.paths.length) return
  engine.idx = ((i % engine.paths.length) + engine.paths.length) % engine.paths.length
  notify()
  try {
    const b64 = await invoke<string>('music_read', { path: engine.paths[engine.idx] })
    audio?.pause()
    audio = new Audio(`data:audio/${mimeOf(engine.paths[engine.idx])};base64,${b64}`)
    audio.volume = engine.volume / 100
    audio.onended = () => onEnded()
    audio.onplay = () => {
      engine.playing = true
      notify()
    }
    audio.onpause = () => {
      engine.playing = false
      notify()
    }
    await audio.play().catch(() => {
      engine.playing = false
      notify()
    })
  } catch {
    // Berkas gagal dibaca/hilang: lewati, lanjut ke lagu berikutnya.
    if (engine.paths.length > 1) void playIndex(engine.idx + 1)
  }
}

/** Lagu acak yang berbeda dari yang sekarang (dipakai mode acak). */
function acak(): number {
  let i = engine.idx
  if (engine.paths.length > 1) {
    do {
      i = Math.floor(Math.random() * engine.paths.length)
    } while (i === engine.idx)
  }
  return i
}

function onEnded() {
  if (engine.repeat === 'one') {
    void playIndex(engine.idx)
    return
  }
  let next = engine.shuffle ? acak() : engine.idx + 1
  if (next >= engine.paths.length) {
    // Mode "ulang mati": berhenti setelah lagu terakhir; selebihnya wrap ke awal.
    if (engine.repeat === 'off') {
      audio?.pause()
      audio = null
      engine.playing = false
      notify()
      return
    }
    next = 0
  }
  void playIndex(next)
}

function kick() {
  gestured = true
  if (engine.paths.length) void playIndex(engine.idx)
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
      if (engine.paths.length && engine.enabled && !audio) kick()
    },
    { once: true },
  )
  void loadBgm()
}

export function stopBgm() {
  audio?.pause()
  audio = null
  engine.playing = false
  notify()
}

/** Muat ulang playlist & status dari pengaturan — dipanggil kartu musik setelah diubah. */
export async function loadBgm() {
  if (!inTauri) return
  try {
    const s = await call<BgmState>('bgm.state')
    const posisiLama = engine.idx
    engine.paths = s.paths ?? []
    engine.enabled = s.enabled
    engine.volume = Math.min(100, Math.max(0, s.volume ?? 60))
    if (engine.idx >= engine.paths.length) engine.idx = engine.paths.length ? posisiLama % engine.paths.length : 0
    notify()
    if (!engine.enabled || !engine.paths.length) {
      stopBgm()
      return
    }
    if (!audio) {
      // Sudah pernah ada gestur → langsung main; belum → startBgm menunggu sentuhan.
      if (gestured) kick()
    } else {
      audio.volume = engine.volume / 100
    }
  } catch {
    /* pengaturan belum tersedia (perangkat baru) */
  }
}

async function persist(patch: Partial<Pick<Engine, 'paths' | 'enabled' | 'volume'>>) {
  if (patch.paths !== undefined) engine.paths = patch.paths
  if (patch.enabled !== undefined) engine.enabled = patch.enabled
  if (patch.volume !== undefined) engine.volume = patch.volume
  if (engine.idx >= engine.paths.length) engine.idx = 0
  notify()
  try {
    await call('settings.set', {
      values: {
        bgm_paths: JSON.stringify(engine.paths),
        bgm_enabled: engine.enabled ? 1 : 0,
        bgm_volume: engine.volume,
      },
    })
    await loadBgm()
  } catch {
    /* penyimpanan gagal: state runtime tetap dipakai sampai aplikasi ditutup */
  }
}

/** ---- Kontrol dari halaman Musik ------------------------------------- */

/** Main/jeda lagu berjalan (atau mulai dari lagu pertama). */
export function bgmToggle() {
  gestured = true
  if (!audio) {
    if (engine.paths.length) void playIndex(engine.idx)
    return
  }
  if (audio.paused) void audio.play().catch(() => undefined)
  else audio.pause()
}

/** Lagu berikutnya (acak mengambil lagu acak; manual selalu pindah). */
export function bgmNext() {
  gestured = true
  if (!engine.paths.length) return
  void playIndex(engine.shuffle ? acak() : engine.idx + 1)
}

/** Lagu sebelumnya (manual, wrap ke lagu terakhir). */
export function bgmPrev() {
  gestured = true
  if (!engine.paths.length) return
  void playIndex(engine.idx === 0 ? engine.paths.length - 1 : engine.idx - 1)
}

/** Putar lagu tertentu dari daftar. */
export function bgmPlayAt(i: number) {
  gestured = true
  void playIndex(i)
}

export function bgmToggleShuffle() {
  engine.shuffle = !engine.shuffle
  notify()
}

export function bgmCycleRepeat() {
  engine.repeat = engine.repeat === 'off' ? 'all' : engine.repeat === 'all' ? 'one' : 'off'
  notify()
}

/** Hapus lagu dari daftar (bukan dari disk). Lagu berjalan ikut berhenti. */
export async function bgmRemoveAt(i: number) {
  if (i === engine.idx && audio) {
    audio.onended = null
    audio.pause()
    audio = null
    engine.playing = false
  }
  const paths = engine.paths.filter((_, j) => j !== i)
  if (engine.idx >= paths.length) engine.idx = Math.max(0, paths.length - 1)
  await persist({ paths })
}

/** Ganti seluruh playlist (hasil pilih folder: satu folder = satu playlist). */
export async function bgmSetPaths(paths: string[]) {
  audio?.pause()
  audio = null
  engine.playing = false
  engine.idx = 0
  await persist({ paths })
  if (engine.enabled && engine.paths.length && gestured) void playIndex(0)
}

/** Tambah beberapa lagu ke akhir playlist tanpa duplikat. */
export async function bgmAddPaths(tambahan: string[]) {
  const baru = tambahan.filter((p) => !engine.paths.includes(p))
  if (!baru.length) return
  await persist({ paths: [...engine.paths, ...baru] })
}

export async function bgmSetEnabled(enabled: boolean) {
  await persist({ enabled })
}

export async function bgmSetVolume(volume: number) {
  await persist({ volume })
}

/** Pratinjau dari kartu pengaturan: mulai dari lagu pertama sekarang. */
export function previewBgm() {
  gestured = true
  engine.idx = 0
  notify()
  if (audio) {
    audio.currentTime = 0
    void audio.play().catch(() => undefined)
  } else {
    kick()
  }
}
