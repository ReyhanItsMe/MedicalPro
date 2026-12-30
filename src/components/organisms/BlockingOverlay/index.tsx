import { AnimatePresence, motion } from 'framer-motion'
import { CloudUpload, Loader2, ShieldAlert } from 'lucide-react'
import type { ReactNode } from 'react'
import { LoadingBar } from '@/components/atoms/LoadingBar'
import { ease } from '@/design-system/motion'

/**
 * Layar kunci (blocking overlay) selama proses panjang yang tidak boleh
 * diganggu: pemulihan data, unggah ulang ke Server Pusat, atau menunggu Akun
 * Pusat selesai memulihkan data.
 *
 * Semua interaksi di belakangnya dimatikan (`pointer-events`, `aria-hidden`),
 * karena satu klik di tengah proses bisa membuat data setengah jadi.
 */
export function BlockingOverlay({
  open,
  title,
  note,
  steps,
  action,
  tone = 'info',
}: {
  open: boolean
  title: string
  note?: string
  /** Keterangan tahap yang sedang berjalan (baris kecil di bawah judul). */
  steps?: string[]
  /** Tombol tambahan (mis. Keluar) bila proses tidak bisa dilanjutkan. */
  action?: ReactNode
  tone?: 'info' | 'warning'
}) {
  return (
    <AnimatePresence>
      {open && (
        <motion.div
          key="blocking"
          role="alertdialog"
          aria-modal="true"
          aria-label={title}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={ease.standard}
          className="fixed inset-0 z-[95] grid place-items-center bg-bg-canvas/95 px-6 py-10 backdrop-blur-sm"
        >
          <div className="grid w-full max-w-sm justify-items-center gap-4 rounded-xl border border-border-subtle bg-bg-elevated p-6 text-center shadow-lg">
            {tone === 'warning' ? (
              <ShieldAlert size={30} className="text-warning" />
            ) : (
              <CloudUpload size={30} className="text-pmi-600" />
            )}
            <div className="grid gap-1">
              <h2 className="text-h2">{title}</h2>
              {note && <p className="text-caption text-text-secondary">{note}</p>}
            </div>
            <LoadingBar label="Mohon tunggu sebentar" className="w-full" />
            {steps && steps.length > 0 && (
              <ul className="grid w-full gap-1 text-left text-caption text-text-secondary">
                {steps.map((s, i) => (
                  <li key={`${s}-${i}`} className="flex items-start gap-2">
                    {i === steps.length - 1 ? (
                      <Loader2 size={14} className="mt-0.5 shrink-0 animate-spin text-pmi-600" />
                    ) : (
                      <span className="mt-1.5 size-1.5 shrink-0 rounded-full bg-success" aria-hidden />
                    )}
                    <span className="min-w-0">{s}</span>
                  </li>
                ))}
              </ul>
            )}
            {action}
            <p className="text-caption text-text-muted">Jangan tutup aplikasi sampai proses ini selesai.</p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
