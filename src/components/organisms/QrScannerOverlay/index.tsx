import { BrowserMultiFormatReader, type IScannerControls } from '@zxing/browser'
import { cancel, checkPermissions, Format, requestPermissions, scan as nativeScan } from '@tauri-apps/plugin-barcode-scanner'
import { AnimatePresence, motion } from 'framer-motion'
import { CameraOff, Keyboard, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Button } from '@/components/atoms/Button'
import { CustomInput } from '@/components/atoms/CustomInput'
import { Icon } from '@/components/atoms/Icon'
import { ease } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { useLayer } from '@/lib/hooks'
import { isAndroid } from '@/services/platform'
import { useUi } from '@/stores/ui'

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
        setTimeout(() => req.done(value), 160)
      } else {
        req.done(null)
      }
    },
    [req, play],
  )

  useLayer(!!req, () => finish(null))

  // Reset state whenever a new scan starts
  useEffect(() => {
    if (!req) return
    doneRef.current = false
    setManual('')
    setShowManual(false)
    setCamError(null)
    setFlash(false)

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
          let perm = await checkPermissions()
          if (perm !== 'granted') perm = await requestPermissions()
          if (perm !== 'granted') {
            if (active) {
              setCamError('Izin kamera ditolak. Aktifkan lewat Pengaturan Android, atau pakai input manual.')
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
            const detail = err instanceof Error ? err.message : String(err)
            console.error('[QR] pemindai native gagal:', detail)
            setCamError(`Kamera gagal dibuka (${detail}). Gunakan input manual.`)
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
  }, [req, finish])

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
            'fixed inset-0 z-[90] flex flex-col text-white pt-safe pb-safe',
            isAndroid ? 'bg-transparent' : 'bg-text-primary/95',
          )}
        >
          {/* Top bar */}
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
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
          <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-6">
            {!isAndroid && !camError && (
              <video ref={videoRef} muted playsInline className="absolute inset-0 size-full object-cover opacity-80" />
            )}
            {isAndroid && !camError && (
              <span aria-hidden className="pointer-events-none absolute inset-0 bg-text-primary/25" />
            )}

            <div className="relative z-10 flex flex-col items-center gap-4">
              {camError ? (
                <div className="grid max-w-sm justify-items-center gap-2 rounded-xl bg-white/10 p-6 text-center backdrop-blur-md">
                  <Icon as={CameraOff} size={32} className="text-white/80" />
                  <p className="text-body text-white/90">{camError}</p>
                </div>
              ) : (
                <motion.div
                  animate={flash ? { scale: [1, 1.06, 1] } : undefined}
                  transition={{ duration: 0.18 }}
                  className="relative size-64 sm:size-72"
                >
                  {/* 4 corners */}
                  {[
                    'top-0 left-0 border-t-4 border-l-4 rounded-tl-lg',
                    'top-0 right-0 border-t-4 border-r-4 rounded-tr-lg',
                    'bottom-0 left-0 border-b-4 border-l-4 rounded-bl-lg',
                    'bottom-0 right-0 border-b-4 border-r-4 rounded-br-lg',
                  ].map((pos) => (
                    <span
                      key={pos}
                      className={cx(
                        'absolute size-10 transition-colors',
                        pos,
                        flash ? 'border-success' : 'border-pmi-600',
                      )}
                    />
                  ))}
                  {/* Laser line */}
                  <motion.span
                    aria-hidden
                    initial={{ y: 12 }}
                    animate={{ y: 240 }}
                    transition={{ repeat: Infinity, repeatType: 'reverse', duration: 1.8, ease: 'easeInOut' }}
                    className={cx(
                      'absolute inset-x-4 top-0 h-0.5 rounded-full',
                      flash ? 'bg-success' : 'bg-pmi-500 shadow-pmi',
                    )}
                  />
                </motion.div>
              )}
              <p className="rounded-full bg-text-primary/70 px-4 py-1.5 text-caption text-white/90 backdrop-blur-sm">
                Arahkan QR ke bingkai atau tempel dengan USB Scanner
              </p>
            </div>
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
