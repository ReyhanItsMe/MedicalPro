import { useEffect, type ReactNode } from 'react'
import { AdaptiveSidebar } from '@/components/organisms/AdaptiveSidebar'
import { BottomNavBar } from '@/components/organisms/BottomNavBar'
import { TopHeader } from '@/components/organisms/TopHeader'
import { requestCamera } from '@/services/permissions'
import { isAndroid } from '@/services/platform'

interface Props {
  onQuickScan: () => void
  children: ReactNode
}

export function AppShellTemplate({ onQuickScan, children }: Props) {
  // Izin kamera diminta sekali di awal (Android) agar pemindai QR tidak gagal
  // saat dibuka pertama kali. Bila ditolak, pengguna bisa mengaktifkannya di
  // Pengaturan > Perangkat.
  useEffect(() => {
    if (isAndroid) void requestCamera()
  }, [])

  return (
    <div className="flex min-h-dvh bg-bg-canvas">
      {/* Latar abstrak putih lembut (lengkungan & bidang transparan besar) +
          aurora samar yang mati via toggle Animasi & Efek */}
      <div aria-hidden className="mp-bg-soft pointer-events-none fixed inset-0 -z-10" />
      <div aria-hidden className="mp-page-aurora pointer-events-none fixed inset-0 -z-10" />
      <AdaptiveSidebar onQuickScan={onQuickScan} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopHeader onQuickScan={onQuickScan} />
        <main className="mx-auto w-full max-w-7xl flex-1 px-4 pt-4 pb-[calc(124px+env(safe-area-inset-bottom))] lg:px-6 lg:py-6 2xl:max-w-[1500px]">
          {children}
        </main>
      </div>
      <BottomNavBar onQuickScan={onQuickScan} />
    </div>
  )
}
