import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, RefreshCw } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/atoms/Button'
import { Logo } from '@/components/atoms/Logo'
import { ConfirmDialog } from '@/components/organisms/ConfirmDialog'
import { CustomToast } from '@/components/organisms/CustomToast'
import { CalendarSheet } from '@/components/organisms/CalendarSheet'
import { NetworkPanel } from '@/components/organisms/NetworkPanel'
import { QrScannerOverlay } from '@/components/organisms/QrScannerOverlay'
import { TreatmentForm } from '@/components/organisms/TreatmentForm'
import { CashRabPage } from '@/components/pages/CashRabPage'
import { CloudPage } from '@/components/pages/CloudPage'
import { DashboardPage } from '@/components/pages/DashboardPage'
import { DutyPage } from '@/components/pages/DutyPage'
import { InventoryPage } from '@/components/pages/InventoryPage'
import { NotificationsPage } from '@/components/pages/NotificationsPage'
import { OnboardingPage } from '@/components/pages/OnboardingPage'
import { PatientsPage } from '@/components/pages/PatientsPage'
import { SettingsPage } from '@/components/pages/SettingsPage'
import { StatsPage } from '@/components/pages/StatsPage'
import { AppShellTemplate } from '@/components/templates/AppShellTemplate'
import { ease, ReducedMotion } from '@/design-system/motion'
import { ATTENDANCE, parsePairing } from '@/lib/format'
import { closeTopLayer } from '@/lib/hooks'
import { call } from '@/services/api'
import { run } from '@/services/query'
import { startApp, useApp } from '@/stores/app'
import { useCloud } from '@/stores/cloud'
import { openTreatment, scanQr, toast, useUi, type Page } from '@/stores/ui'
import type { AttendanceStatus, Patient } from '@/types'

function ActivePage({ page }: { page: Page }) {
  switch (page) {
    case 'dashboard':
      return <DashboardPage />
    case 'patients':
      return <PatientsPage />
    case 'stats':
      return <StatsPage />
    case 'notify':
      return <NotificationsPage />
    case 'inventory':
      return <InventoryPage />
    case 'duty':
      return <DutyPage />
    case 'cash':
      return <CashRabPage />
    case 'settings':
      return <SettingsPage />
  }
}

export function App() {
  const status = useApp((s) => s.status)
  const boot = useApp((s) => s.boot)
  const fatal = useApp((s) => s.fatal)
  const refresh = useApp((s) => s.refresh)
  const page = useUi((s) => s.page)
  const cloudOpen = useUi((s) => s.cloud)
  const cloudSession = useCloud((s) => s.session)
  // Perangkat client boleh memakai Akses Online tanpa Akun Pusat lokal sama sekali.
  const showCloud = cloudOpen || (!!status && status.mode === 'none' && !!cloudSession)

  useEffect(() => startApp(), [])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (closeTopLayer()) return
      const next = e.state?.page as Page | undefined
      if (next) useUi.setState({ page: next })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  const onQuickScan = async () => {
    const picked = await scanQr(
      'Pindai QR',
      'Pilih mode di atas kamera: catat pasien sakit (bawaan) atau absensi relawan jaga.',
      { mode: page === 'duty' ? 'duty' : 'patient', allowMode: true },
    )
    if (!picked) return
    const code = picked.qr
    if (parsePairing(code)) {
      toast('info', 'Ini adalah QR Pairing', 'Gunakan di layar Hubungkan ke Akun Pusat.')
      return
    }
    if (picked.mode === 'duty') {
      const res = await run<{ full_name: string; status: AttendanceStatus }>('duty.scan', { qr: code })
      if (res) toast('success', `${res.value.full_name} — ${ATTENDANCE[res.value.status][0]}`)
      return
    }
    try {
      const found = await call<Patient | null>('patient.by_qr', { qr: code })
      if (found) openTreatment({ patient: found })
      else {
        toast('info', 'QR belum terdaftar', 'Lengkapi profil pasien satu kali saja.')
        openTreatment({ qr: code })
      }
    } catch (e) {
      toast('error', (e as { message: string }).message)
    }
  }

  return (
    <ReducedMotion>
      {!status && !fatal && (
        <div className="grid min-h-dvh place-items-center bg-bg-canvas">
          <div className="grid justify-items-center gap-3">
            <Logo className="size-12 animate-pulse" />
            <p className="text-caption font-semibold text-text-secondary">Memuat MedicalPro...</p>
          </div>
        </div>
      )}

      {fatal && (
        <div className="grid min-h-dvh place-items-center bg-bg-canvas p-6">
          <div className="grid max-w-md justify-items-center gap-3 rounded-xl border border-border-subtle bg-bg-elevated p-6 text-center shadow-xs">
            <AlertTriangle size={32} className="text-danger" />
            <h1 className="text-h2">Gagal Memuat Aplikasi</h1>
            <p className="text-body text-text-secondary">{fatal}</p>
            <Button variant="primary" icon={RefreshCw} onClick={() => void refresh()}>
              Coba Lagi
            </Button>
          </div>
        </div>
      )}

      {status && !fatal && showCloud && <CloudPage />}

      {status && !fatal && !showCloud && status.mode === 'none' && <OnboardingPage />}

      {status && !fatal && !showCloud && status.mode !== 'none' && boot && (
        <AppShellTemplate onQuickScan={() => void onQuickScan()}>
          <AnimatePresence mode="wait">
            <motion.div
              key={page}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: ease.exit }}
              transition={ease.standard}
            >
              <ActivePage page={page} />
            </motion.div>
          </AnimatePresence>
        </AppShellTemplate>
      )}

      {/* Overlays global */}
      <TreatmentForm />
      <NetworkPanel />
      <QrScannerOverlay />
      <CalendarSheet />
      <ConfirmDialog />
      <CustomToast />
    </ReducedMotion>
  )
}
