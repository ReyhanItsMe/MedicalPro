import { AnimatePresence, motion } from 'framer-motion'
import { AlertTriangle, Cloud, RefreshCw, ShieldAlert } from 'lucide-react'
import { useEffect } from 'react'
import { Button } from '@/components/atoms/Button'
import { ErrorBoundary } from '@/components/organisms/ErrorBoundary'
import { SplashScreen } from '@/components/organisms/SplashScreen'
import { ConfirmDialog } from '@/components/organisms/ConfirmDialog'
import { CustomToast } from '@/components/organisms/CustomToast'
import { CalendarSheet } from '@/components/organisms/CalendarSheet'
import { CloudRestoreGate } from '@/components/organisms/CloudRestoreGate'
import { OfflineGate } from '@/components/organisms/OfflineGate'
import { NetworkPanel } from '@/components/organisms/NetworkPanel'
import { QrScannerOverlay } from '@/components/organisms/QrScannerOverlay'
import { TreatmentForm } from '@/components/organisms/TreatmentForm'
import { CashRabPage } from '@/components/pages/CashRabPage'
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
import { ATTENDANCE, lookup, parsePairing, SITE_URL } from '@/lib/format'
import { errorMessage } from '@/lib/error'
import { startBgm } from '@/lib/bgm'

import { closeTopLayer } from '@/lib/hooks'
import { call } from '@/services/api'
import { run } from '@/services/query'
import { startApp, useApp } from '@/stores/app'
import { go, openTreatment, scanQr, toast, useUi, type Page } from '@/stores/ui'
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

  useEffect(() => startApp(), [])
  // Musik latar: engine dibangunkan sekali; pemutaran pertama menunggu sentuhan.
  useEffect(() => startBgm(), [])

  // Kelas `scanning` menyembunyikan `#root` (theme.css). Kalau tertinggal setelah
  // pemindaian, seluruh aplikasi tampak putih. Lepaskan setiap kali layar berganti
  // mode (onboarding -> aplikasi) sebagai jaring pengaman terakhir.
  const mode = status?.mode ?? null
  useEffect(() => {
    document.documentElement.classList.remove('scanning')
  }, [mode])

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      if (closeTopLayer()) return
      const next = e.state?.page as Page | undefined
      if (next) useUi.setState({ page: next })
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [])

  // Host/lokal wajib berlisensi; Client (QR Pairing) tetap bebas.
  const licenseLocked = Boolean(status && status.mode === 'host' && !status.license?.active)
  // Client Cloud: masuk lewat QR cloud, tanpa alamat LAN. Tahap ini baca-saja.
  const cloudClient = Boolean(status && status.mode === 'client' && status.cloud_enabled && !status.remote)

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
      if (res) toast('success', `${res.value.full_name} — ${lookup(ATTENDANCE, res.value.status)[0]}`)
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
      toast('error', errorMessage(e))
    }
  }

  return (
    <ReducedMotion>
      {!status && !fatal && <SplashScreen title="Memuat MedicalPro…" note="Menyiapkan data perangkat" />}

      {/* Status sudah ada tetapi data awal belum siap: dulu layar kosong putih. */}
      {status && !fatal && status.mode !== 'none' && !boot && (
        <SplashScreen title="Menyiapkan data sekolah…" note={cloudClient ? 'Menarik data dari Server Pusat' : 'Memuat data lokal'} />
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

      {status && !fatal && status.mode === 'none' && <OnboardingPage />}

      {status && !fatal && status.mode !== 'none' && boot && (
        <AppShellTemplate onQuickScan={() => void onQuickScan()}>
          {cloudClient && (
            <div className="mb-4 flex items-start gap-2 rounded-lg border border-border-subtle bg-bg-subtle p-3 text-body">
              <Cloud size={20} className="mt-0.5 shrink-0 text-pmi-600" />
              <div className="min-w-0">
                <p className="font-semibold text-text-primary">Perangkat Client Cloud</p>
                <p className="text-caption text-text-secondary">
                  Data sekolah ditarik dari Server Pusat. Perangkat ini boleh mencatat data baru; hasilnya dikirim ke
                  Cloud otomatis dan digabung dengan data Akun Pusat.
                </p>
              </div>
            </div>
          )}

          {licenseLocked && (
            <div className="mb-4 flex flex-col gap-3 rounded-lg border border-warning/40 bg-warning-soft p-3 text-body sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-2">
                <ShieldAlert size={20} className="mt-0.5 shrink-0 text-warning" />
                <div className="min-w-0">
                  <p className="font-semibold text-text-primary">Lisensi sekolah belum aktif</p>
                  <p className="text-caption text-text-secondary">
                    Mode Akun Pusat (lokal) terkunci untuk penambahan data sampai lisensi diaktifkan. Perangkat Client
                    tetap bisa memindai QR Pairing ke Host yang berlisensi.
                  </p>
                </div>
              </div>
              <div className="flex shrink-0 flex-wrap gap-2">
                <Button size="sm" variant="primary" onClick={() => go('settings', 'profile')}>
                  Aktifkan Lisensi
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => window.open(SITE_URL, '_blank', 'noopener,noreferrer')}
                >
                  Buka Situs Resmi
                </Button>
              </div>
            </div>
          )}

          <AnimatePresence mode="wait">
            <motion.div
              key={page}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -4, transition: ease.exit }}
              transition={ease.standard}
            >
              <ErrorBoundary scope="halaman ini">
                <ActivePage page={page} />
              </ErrorBoundary>
            </motion.div>
          </AnimatePresence>
        </AppShellTemplate>
      )}

      {/* Overlays global */}
      <TreatmentForm />
      <NetworkPanel />
      <QrScannerOverlay />
      <CalendarSheet />
      {/* Dua penjaga berikut bekerja di level aplikasi agar berlaku di semua halaman. */}
      <CloudRestoreGate />
      <OfflineGate />
      <ConfirmDialog />
      <CustomToast />
    </ReducedMotion>
  )
}
