export type SfxId =
  | 'tap' | 'tab_switch' | 'toggle_on' | 'toggle_off' | 'step_up' | 'step_down' | 'tick' | 'select'
  | 'scan_ok' | 'scan_err' | 'success' | 'warning' | 'error' | 'sheet_open' | 'sheet_close'

/** Satu nada: frekuensi awal, akhir, mulai (ms), durasi (ms), gain relatif. */
type Tone = [from: number, to: number, at: number, ms: number, gain?: number, wave?: OscillatorType]

const PRESETS: Record<SfxId, Tone[]> = {
  tap: [[800, 600, 0, 35]],
  select: [[700, 900, 0, 40]],
  tick: [[900, 1000, 0, 28]],
  tab_switch: [[1000, 1000, 0, 28, 0.7]],
  toggle_on: [[520, 520, 0, 35], [760, 760, 35, 35]],
  toggle_off: [[680, 680, 0, 35], [460, 460, 35, 35]],
  step_up: [[560, 680, 0, 45]],
  step_down: [[520, 420, 0, 45]],
  scan_ok: [[1046, 1046, 0, 65], [1318, 1318, 70, 70]],
  scan_err: [[220, 220, 0, 75, 1, 'triangle'], [220, 220, 105, 75, 1, 'triangle']],
  success: [[523.25, 523.25, 0, 80], [783.99, 783.99, 80, 100]],
  warning: [[587, 587, 0, 90], [587, 587, 130, 90]],
  error: [[330, 220, 0, 220, 1, 'triangle']],
  sheet_open: [[300, 620, 0, 90, 0.5]],
  sheet_close: [[560, 280, 0, 80, 0.5]],
}

const COOLDOWN_MS = 50

/** SFX sintetis. AudioContext baru dibuat pada interaksi pertama agar tidak diblokir WebView. */
class SoundEngine {
  private ctx: AudioContext | null = null
  private last = new Map<SfxId, number>()
  enabled = true
  volume = 0.4

  play(id: SfxId) {
    if (!this.enabled || this.volume <= 0) return
    const now = performance.now()
    if (now - (this.last.get(id) ?? -Infinity) < COOLDOWN_MS) return
    this.last.set(id, now)
    if (!this.ctx) {
      if (!navigator.userActivation?.hasBeenActive || typeof AudioContext === 'undefined') return
      this.ctx = new AudioContext()
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume()
    for (const [from, to, at, ms, gain = 1, wave = 'sine'] of PRESETS[id]) {
      const t = this.ctx.currentTime + at / 1000
      const end = t + ms / 1000
      const osc = this.ctx.createOscillator()
      const amp = this.ctx.createGain()
      osc.type = wave
      osc.frequency.setValueAtTime(from, t)
      osc.frequency.exponentialRampToValueAtTime(to, end)
      amp.gain.setValueAtTime(0.0001, t)
      amp.gain.exponentialRampToValueAtTime(Math.max(0.0002, this.volume * gain * 0.5), t + 0.006)
      amp.gain.exponentialRampToValueAtTime(0.0001, end)
      osc.connect(amp).connect(this.ctx.destination)
      osc.start(t)
      osc.stop(end + 0.02)
    }
  }
}

export const sound = new SoundEngine()
