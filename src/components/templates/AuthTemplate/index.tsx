import { HeartHandshake, ShieldCheck, Wifi } from 'lucide-react'
import type { ReactNode } from 'react'
import { Icon } from '@/components/atoms/Icon'
import { Logo } from '@/components/atoms/Logo'
import Particles from '@/components/bits/Particles'
import ShinyText from '@/components/bits/ShinyText'
import { usePrefs } from '@/stores/prefs'

export function AuthTemplate({ children }: { children: ReactNode }) {
  const animations = usePrefs((s) => s.animations)
  return (
    <div className="grid min-h-dvh bg-bg-canvas lg:grid-cols-[1.05fr_1fr]">
      {/* Brand Panel (Desktop) */}
      <div className="mp-gradient-red relative hidden flex-col justify-between overflow-hidden p-10 text-white shadow-pmi-soft lg:flex">
        <div
          aria-hidden
          className="pointer-events-none absolute -right-24 -bottom-24 size-96 rounded-full bg-white/10"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute top-24 -left-20 size-64 rounded-full bg-pmi-700/60"
        />
        {/* Tekstur kertas + partikel halus (aset terkompresi; bisa mati di Pengaturan) */}
        <img
          src="/assets/bg-paper.webp"
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-0 size-full object-cover opacity-10 mix-blend-overlay"
        />
        {animations && (
          <Particles
            className="absolute inset-0"
            particleCount={70}
            speed={0.3}
            particleColors={['rgb(255 255 255)', 'rgb(255 215 215)']}
            opacity={0.5}
            alphaParticles
            shape="circle"
            particleBaseSize={1.5}
          />
        )}

        <div className="relative flex items-center gap-3">
          <Logo inverse className="size-11" />
          <div>
            <p className="text-h2 leading-tight text-white">MedicalPro</p>
            <p className="text-caption font-normal text-white/80">Manajemen UKS Mandiri</p>
          </div>
        </div>

        <div className="relative my-10 grid max-w-md gap-6">
          <h1 className="text-display text-white">
            Pelayanan UKS cepat dan rapi. Data tetap di perangkat sekolah, cloud hanya bila dibutuhkan.
          </h1>
          <ShinyText
            text="Data tetap lokal · Sinkron tanpa kuota"
            color="white"
            shineColor="rgb(255 215 215)"
            speed={4}
            className="text-sm font-semibold"
          />
          <div className="grid gap-4 text-white/90">
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-white/15">
                <Icon as={ShieldCheck} size={18} />
              </span>
              <div>
                <p className="font-semibold text-white">Local-First, cloud opsional</p>
                <p className="text-caption font-normal text-white/80">Data kesehatan siswa &amp; stok tersimpan aman di perangkat sekolah; Akses Online dipakai bila perlu.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-white/15">
                <Icon as={Wifi} size={18} />
              </span>
              <div>
                <p className="font-semibold text-white">Sinkronisasi LAN / Hotspot</p>
                <p className="text-caption font-normal text-white/80">Hubungkan banyak perangkat lewat QR Pairing tanpa kuota internet.</p>
              </div>
            </div>
            <div className="flex items-start gap-3">
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-white/15">
                <Icon as={HeartHandshake} size={18} />
              </span>
              <div>
                <p className="font-semibold text-white">Terintegrasi FEFO, Jaga &amp; RAB</p>
                <p className="text-caption font-normal text-white/80">Dari scan kartu pelajar, presensi relawan, hingga laporan Excel &amp; PDF.</p>
              </div>
            </div>
          </div>
        </div>

        <p className="relative text-caption font-normal text-white/75">
          MedicalPro v1.0 · Windows, Linux &amp; Android
        </p>
      </div>

      {/* Form Panel */}
      <div className="relative flex flex-col items-center justify-center px-4 py-8 pt-safe pb-safe sm:px-8">
        <img
          src="/assets/bg-stripes.webp"
          alt=""
          aria-hidden
          className="pointer-events-none absolute inset-x-0 top-0 h-24 w-full object-cover opacity-[0.16]"
        />
        <div className="relative mb-6 flex items-center gap-3 overflow-hidden rounded-lg border border-border-subtle bg-bg-elevated p-3 shadow-xs lg:hidden">
          <img
            src="/assets/bg-waves.webp"
            alt=""
            aria-hidden
            className="pointer-events-none absolute inset-0 size-full object-cover opacity-30"
          />
          <Logo className="relative size-10" />
          <div className="relative">
            <p className="text-h2 leading-tight">MedicalPro</p>
            <p className="text-caption font-normal text-text-secondary">Manajemen UKS Mandiri</p>
          </div>
        </div>
        <div className="w-full max-w-lg rounded-xl border border-border-subtle bg-bg-elevated p-6 shadow-xs sm:p-8">
          {children}
        </div>
      </div>
    </div>
  )
}
