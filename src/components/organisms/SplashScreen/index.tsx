import { Check } from 'lucide-react'
import { Logo } from '@/components/atoms/Logo'
import { LoadingBar } from '@/components/atoms/LoadingBar'
import { cx } from '@/lib/format'

/**
 * Splash layar penuh saat aplikasi belum siap dipakai.
 *
 * Menggantikan layar kosong (putih) yang dulu muncul ketika status aplikasi sudah
 * ada tetapi data awal belum termuat, misalnya tepat setelah "Gabung lewat
 * Cloud". Selalu memberi tahu sedang apa, jadi pengguna bisa membedakan
 * "sedang memuat" dari "gagal".
 *
 * `steps` berisi langkah pemuatan yang **benar-benar terjadi** (bukan animasi
 * hiasan): tiap butir bercentang hanya ketika panggilan backend yang sesuai
 * benar-benar selesai — statusnya datang dari store, bukan timer.
 */
export type SplashStep = { label: string; done: boolean }

export const SplashScreen = ({
  title,
  note,
  steps,
  version,
}: {
  title: string
  note?: string
  steps?: SplashStep[]
  version?: string
}) => (
  <div className="mp-fade-in grid min-h-dvh place-items-center bg-bg-canvas px-6 py-10">
    <div className="grid w-full max-w-xs justify-items-center gap-5 text-center" role="status" aria-live="polite">
      <Logo className="size-14" />
      <div className="grid gap-1">
        <p className="text-h2 font-bold text-text-primary">MedicalPro</p>
        {note && <p className="text-caption font-normal text-text-muted">{note}</p>}
      </div>
      <LoadingBar label={title} className="w-full" />
      {steps && (
        <ul className="grid w-full gap-1.5 text-left">
          {steps.map((s) => (
            <li key={s.label} className="flex items-center gap-2 text-caption">
              <span
                className={cx(
                  'grid size-4 shrink-0 place-items-center rounded-full',
                  s.done ? 'bg-pmi-600 text-white' : 'border border-border-strong bg-bg-subtle',
                )}
              >
                {s.done ? <Check size={11} strokeWidth={3} /> : <span className="size-1.5 animate-pulse rounded-full bg-pmi-500" />}
              </span>
              <span className={s.done ? 'text-text-muted' : 'font-semibold text-text-primary'}>{s.label}</span>
            </li>
          ))}
        </ul>
      )}
      {version && <p className="tnum text-caption font-normal text-text-muted">Versi {version}</p>}
    </div>
  </div>
)
