import { Logo } from '@/components/atoms/Logo'
import { LoadingBar } from '@/components/atoms/LoadingBar'

/**
 * Splash layar penuh saat aplikasi belum siap dipakai.
 *
 * Menggantikan layar kosong (putih) yang dulu muncul ketika status aplikasi sudah
 * ada tetapi data awal belum termuat, misalnya tepat setelah "Gabung lewat
 * Cloud". Selalu memberi tahu sedang apa, jadi pengguna bisa membedakan
 * "sedang memuat" dari "gagal".
 */
export const SplashScreen = ({ title, note }: { title: string; note?: string }) => (
  <div className="mp-fade-in grid min-h-dvh place-items-center bg-bg-canvas px-6 py-10">
    <div className="grid w-full max-w-xs justify-items-center gap-5 text-center" role="status" aria-live="polite">
      <Logo className="size-14" />
      <div className="grid gap-1">
        <p className="text-h2 font-bold text-text-primary">MedicalPro</p>
        {note && <p className="text-caption font-normal text-text-muted">{note}</p>}
      </div>
      <LoadingBar label={title} className="w-full" />
    </div>
  </div>
)
