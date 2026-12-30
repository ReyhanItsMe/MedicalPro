import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser'
import { cancel, Format, scan as nativeScan } from '@tauri-apps/plugin-barcode-scanner'
import { AnimatePresence, motion } from 'framer-motion'
import { CameraOff, Keyboard, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/atoms/Button'
import { CustomInput } from '@/components/atoms/CustomInput'
import { Icon } from '@/components/atoms/Icon'
import { ease } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { useLayer } from '@/lib/hooks'
import { cameraPermission, openCameraSettings, requestCamera } from '@/services/permissions'
import { isAndroid } from '@/services/platform'
import { setScanMode, useUi, type ScanMode } from '@/stores/ui'

// Tauri melempar error plugin dalam bentuk apa pun (string, Error, atau objek
// JSON). Semua diubah menjadi teks yang bisa dibaca pengguna.
const describeError = (err: unknown): string => {
  if (err instanceof Error && err.message) return err.message
  if (typeof err === 'string') return err
  if (err && typeof err === 'object') {
    const o = err as Record<string, unknown>
    const msg = o.message ?? o.error ?? o.kind
    if (typeof msg === 'string') return msg
    try {
      return JSON.stringify(err)
    } catch {
      return 'kesalahan tidak dikenal'
    }
  }
  return String(err)
}

const MODES: { value: ScanMode; label: string }[] = [
  { value: 'patient', label: 'Scan Sakit' },
  { value: 'duty', label: 'Absen Relawan' },
]

export function QrScannerOverlay() {
  const req = useUi((s) => s.scan)
  const play = useSfx()
  const videoRef = useRef<HTMLVideoElement>(null)
  const controlsRef = useRef<IScannerControls | null>(null)
  const doneRef = useRef(false)
  const [manual, setManual] = useState('')
  const [showManual, setShowManual] = useState(false)
  const [camError, setCamError] = useState<string | null>(null)
  const [flash, setFlash] = useState(false)
  const [attempt, setAttempt] = useState(0)

  const finish = useCallback(
    (value: string | null) => {
      if (doneRef.current || !req) return
      doneRef.current = true
      document.documentElement.classList.remove('scanning')
      try {
        controlsRef.current?.stop()
      } catch {
        // ignore stop errors
      }
      controlsRef.current = null
      if (isAndroid) void cancel().catch(() => {})
      if (value) {
        play('scan_ok')
        setFlash(true)
        setTimeout(() => req.done({ qr: value, mode: req.mode }), 160)
      } else {
        req.done(null)
      }
    },
    [req, play],
  )

  useLayer(!!req, () => finish(null))

  // Jaring pengaman: saat komponen ini dilepas dari pohon React, kelas pindai
  // harus benar-benar hilang, termasuk bila efek kamera berhenti lebih dulu.
  useEffect(() => () => document.documentElement.classList.remove('scanning'), [])

  // Reset state whenever a new scan starts
  useEffect(() => {
    if (!req) return
    doneRef.current = false
    setManual('')
    setShowManual(false)
    setCamError(null)
    setFlash(false)
    setAttempt(0)

    // Keyboard HID USB scanner listener
    let buf = ''
    let lastKey = 0
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return
      const now = Date.now()
      if (now - lastKey > 120) buf = ''
      lastKey = now
      if (e.key === 'Enter' && buf.trim().length > 0) {
        e.preventDefault()
        finish(buf.trim())
        buf = ''
      } else if (e.key.length === 1) {
        buf += e.key
      }
    }
    window.addEventListener('keydown', onKey)

    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined

    if (isAndroid) {
      ;(async () => {
        try {
          const current = await cameraPermission()
          const perm = current === 'granted' ? current : await requestCamera()
          if (perm !== 'granted') {
            if (active) {
              setCamError(
                perm === 'denied'
                  ? 'Izin kamera ditolak permanen. Buka Pengaturan aplikasi lalu izinkan Kamera.'
                  : 'Izin kamera belum diberikan. Setujui dialog izin kamera untuk memakai pemindai.',
              )
              setShowManual(true)
            }
            return
          }
          document.documentElement.classList.add('scanning')
          // `windowed: true` membuat kamera native tampil DI BELAKANG WebView sehingga
          // bingkai bidik, laser, dan tombol aplikasi tetap terlihat di atas preview.
          // Pengaman: kalau plugin tidak pernah menjawab (mis. perangkat tanpa kamera
          // atau promise yang gagal diselesaikan), UI tidak menggantung selamanya.
          timer = setTimeout(() => {
            if (!active || doneRef.current) return
            document.documentElement.classList.remove('scanning')
            setCamError('Kamera tidak merespons. Coba lagi atau masukkan kode secara manual.')
            setShowManual(true)
            void cancel().catch(() => {})
          }, 20000)
          const res = await nativeScan({
            windowed: true,
            formats: [Format.QRCode, Format.Code128, Format.EAN13],
          })
          if (timer) clearTimeout(timer)
          document.documentElement.classList.remove('scanning')
          if (active && res.content) finish(res.content)
        } catch (err) {
          if (timer) clearTimeout(timer)
          document.documentElement.classList.remove('scanning')
          if (active && !doneRef.current) {
            const detail = describeError(err)
            console.error('[QR] pemindai native gagal:', err)
            setCamError(`Kamera gagal dibuka: ${detail}`)
            setShowManual(true)
          }
        }
      })()
    } else {
      ;(async () => {
        try {
          if (!navigator.mediaDevices?.getUserMedia) {
            setCamError('Webcam tidak tersedia. Gunakan USB QR Scanner atau ketik manual.')
            setShowManual(true)
            return
          }
          const reader = new BrowserMultiFormatReader()
          const controls = await reader.decodeFromVideoDevice(
            undefined,
            videoRef.current ?? undefined,
            (result) => {
              if (!active || doneRef.current) return
              if (result?.getText()) finish(result.getText())
            },
          )
          if (!active) {
            controls.stop()
            return
          }
          controlsRef.current = controls
        } catch {
          if (active) {
            setCamError('Tidak dapat mengakses kamera. Gunakan USB QR Scanner atau ketik manual.')
            setShowManual(true)
          }
        }
      })()
    }

    return () => {
      active = false
      if (timer) clearTimeout(timer)
      window.removeEventListener('keydown', onKey)
      document.documentElement.classList.remove('scanning')
      try {
        controlsRef.current?.stop()
      } catch {
        // ignore
      }
      controlsRef.current = null
      if (isAndroid) void cancel().catch(() => {})
    }
  }, [req, finish, attempt])

  const submitManual = () => {
    const v = manual.trim()
    if (!v) {
      play('scan_err')
      return
    }
    finish(v)
  }

  return createPortal(
    <AnimatePresence>
      {req && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={req.title}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: ease.exit }}
          className={cx(
            'qr-scanner-root fixed inset-0 z-[120] flex flex-col text-white pt-safe pb-safe',
            isAndroid ? 'bg-transparent' : 'bg-text-primary/95',
          )}
        >
          {/* Top bar */}
          <div
            className={cx(
              'flex shrink-0 items-center justify-between gap-3 px-4 py-3',
              isAndroid && 'bg-text-primary/80 backdrop-blur-sm',
            )}
          >
            <div className="min-w-0">
              <p className="truncate text-h2 text-white">{req.title}</p>
              {req.hint && <p className="truncate text-caption font-normal text-white/75">{req.hint}</p>}
            </div>
            <button
              type="button"
              aria-label="Tutup pemindai"
              onClick={() => finish(null)}
              className="grid size-11 shrink-0 place-items-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
            >
              <Icon as={X} size={20} />
            </button>
          </div>

          {/* Camera / frame */}
          <div
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6"
            style={{ '--hole': 'min(76vw, 19rem)' } as CSSProperties}
          >
            {!isAndroid && !camError && (
              <video ref={videoRef} muted playsInline className="absolute inset-0 size-full object-cover opacity-90" />
            )}

            {/* Pilihan mode: melayang DI ATAS lapisan gelap, sejajar tengah, tepat di atas kotak QR.
                Lapisan gelap tetap utuh penuh (satu-satunya lubang adalah kotak bidik). */}
            {req.allowMode && !camError && (
              <div
                role="group"
                aria-label="Mode pemindai"
                className="absolute left-1/2 z-30 flex -translate-x-1/2 gap-2"
                style={{ bottom: 'calc(50% + var(--hole) / 2 + 18px)' }}
              >
                {MODES.map((m) => {
                  const on = req.mode === m.value
                  return (
                    <button
                      key={m.value}
                      type="button"
                      aria-pressed={on}
                      onClick={() => {
                        play('tap')
                        setScanMode(m.value)
                      }}
                      className={cx(
                        'h-10 rounded-full px-4 text-caption font-semibold shadow-md transition-colors',
                        on
                          ? 'bg-pmi-600 text-white ring-2 ring-white/40'
                          : 'bg-text-primary/85 text-white backdrop-blur-sm hover:bg-text-primary',
                      )}
                    >
                      {m.label}
                    </button>
                  )
                })}
              </div>
            )}

            {camError ? (
              <div className="absolute inset-0 z-10 grid place-items-center bg-text-primary/85 p-6">
              <div className="grid max-w-sm justify-items-center gap-3 rounded-xl bg-bg-elevated/95 p-6 text-center text-text-primary shadow-lg">
                <Icon as={CameraOff} size={32} className="text-text-muted" />
                <p className="text-body text-text-primary">{camError}</p>
                <div className="flex flex-wrap justify-center gap-2">
                  <Button
                    variant="primary"
                    onClick={() => {
                      setCamError(null)
                      setShowManual(false)
                      setAttempt((n) => n + 1)
                    }}
                  >
                    Coba Lagi
                  </Button>
                  <Button variant="secondary" onClick={() => void openCameraSettings()}>
                    Buka Pengaturan
                  </Button>
                </div>
              </div>
              </div>
            ) : (
              <>
                {/* Lubang bidik: elemen ini juga yang menggambar area gelap (scrim)
                    lewat box-shadow raksasa, jadi posisi & radius selalu presisi. */}
                <motion.div
                  animate={flash ? { scale: [1, 1.06, 1] } : undefined}
                  transition={{ duration: 0.18 }}
                  className="relative"
                  style={{ width: 'var(--hole)', height: 'var(--hole)' }}
                >
                  <span aria-hidden className="qr-scanner-hole pointer-events-none absolute inset-0" />

                  {/* 4 sudut bingkai */}
                  {[
                    'top-0 left-0 border-t-4 border-l-4 rounded-tl-xl',
                    'top-0 right-0 border-t-4 border-r-4 rounded-tr-xl',
                    'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-xl',
                    'bottom-0 right-0 border-b-4 border-r-4 rounded-br-xl',
                  ].map((pos) => (
                    <span
                      key={pos}
                      className={cx(
                        'absolute size-12 transition-colors',
                        pos,
                        flash ? 'border-success' : 'border-pmi-600',
                      )}
                    />
                  ))}

                  {/* Garis pemindai bergerak di dalam lubang */}
                  <motion.span
                    aria-hidden
                    initial={{ y: 14 }}
                    animate={{ y: 'calc(var(--hole) - 56px)' }}
                    transition={{ repeat: Infinity, repeatType: 'reverse', duration: 1.8, ease: 'easeInOut' }}
                    className={cx(
                      'absolute inset-x-5 top-0 h-0.5 rounded-full',
                      flash ? 'bg-success' : 'bg-pmi-500 shadow-pmi',
                    )}
                  />
                </motion.div>

                {/* Petunjuk tepat di bawah lubang bidik */}
                <p
                  className="absolute left-1/2 -translate-x-1/2 rounded-full bg-text-primary/80 px-4 py-1.5 text-center text-caption text-white/90 backdrop-blur-sm"
                  style={{ top: 'calc(50% + var(--hole) / 2 + 16px)' }}
                >
                  Arahkan QR ke bingkai atau tempel dengan USB Scanner
                </p>
              </>
            )}
          </div>

          {/* Bottom controls / manual fallback */}
          <div className="shrink-0 border-t border-white/15 bg-bg-elevated p-4 text-text-primary">
            {showManual ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault()
                  submitManual()
                }}
                className="mx-auto flex max-w-lg items-end gap-2"
              >
                <CustomInput
                  label="Kode QR / String Kartu"
                  placeholder="Tempel NIS, URL, atau teks kartu pelajar"
                  value={manual}
                  onChange={setManual}
                  mono
                  className="flex-1"
                  autoFocus
                />
                <Button type="submit" variant="primary">
                  Gunakan
                </Button>
              </form>
            ) : (
              <div className="flex justify-center gap-2">
                <Button variant="secondary" icon={Keyboard} onClick={() => setShowManual(true)}>
                  Input Manual
                </Button>
                <Button variant="ghost" onClick={() => finish(null)}>
                  Batal
                </Button>
              </div>
            )}
          </div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  )
}
