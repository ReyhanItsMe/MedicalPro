import { motion } from 'framer-motion'
import {
  Activity,
  Bell,
  CalendarDays,
  ChartColumn,
  DatabaseBackup,
  HeartPulse,
  Menu,
  Package,
  QrCode,
  Settings,
  Users,
  Wallet,
  Wifi,
} from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { CardTexture } from '@/components/atoms/CardTexture'
import { Icon } from '@/components/atoms/Icon'
import { spring } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { go, openCalendar, openNetwork, useUi, type Page } from '@/stores/ui'
import { usePrefs } from '@/stores/prefs'
import { CustomModal } from '../CustomModal'

/**
 * Navigasi bawah HP: 3 kiri + QR di tengah + 3 kanan pada layar yang cukup
 * (≥360dp — hampir semua ponsel modern). Pada layar sangat sempit (<360dp,
 * mis. 320dp) kembali ke 2+2 seperti dulu: Statistik & Presensi masuk ke
 * menu "Lainnya", dan Stok kembali ke kanan.
 */
type TabItem = { id: Page; label: string; icon: typeof Activity; vis?: 'wide' | 'narrow' }

/** True bila layar cukup lebar (>=360dp) untuk navigasi 3+3 — sama ambangnya dengan kelas vis di tab. */
const useWide = () =>
  useSyncExternalStore(
    (f) => {
      const mq = window.matchMedia('(min-width: 360px)')
      mq.addEventListener('change', f)
      return () => mq.removeEventListener('change', f)
    },
    () => window.matchMedia('(min-width: 360px)').matches,
  )
const TAB_ITEMS: TabItem[] = [
  { id: 'dashboard', label: 'Beranda', icon: Activity },
  { id: 'patients', label: 'Pasien', icon: HeartPulse },
  { id: 'inventory', label: 'Stok', icon: Package, vis: 'wide' },
]
const TAB_RIGHT_WIDE: TabItem[] = [
  { id: 'stats', label: 'Statistik', icon: ChartColumn, vis: 'wide' },
  { id: 'duty', label: 'Presensi', icon: Users, vis: 'wide' },
]
const TAB_RIGHT_NARROW: TabItem[] = [{ id: 'inventory', label: 'Stok', icon: Package, vis: 'narrow' }]

export function BottomNavBar({ onQuickScan }: { onQuickScan: () => void }) {
  const page = useUi((s) => s.page)
  const [more, setMore] = useState(false)
  const wide = useWide()
  const play = useSfx()
  // Toggle Animasi & Efek: indikator aktif berpindah halus bila menyala.
  const anim = usePrefs((s) => s.animations)

  const pick = (p: Page, section?: string) => {
    play('tab_switch')
    go(p, section)
    setMore(false)
  }

  const tabBtn = (item: TabItem) => {
    const active = page === item.id
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => pick(item.id)}
        aria-current={active ? 'page' : undefined}
        className={cx(
          'relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 pt-1 text-caption transition-colors',
          item.vis === 'wide' && 'max-[359px]:hidden',
          item.vis === 'narrow' && 'min-[360px]:hidden',
          active ? 'font-bold text-pmi-600' : 'text-text-secondary',
        )}
      >
        <Icon as={item.icon} size={20} />
        <span>{item.label}</span>
        {/* Indikator aktif: garis kecil di bawah label (berpindah halus antar tab) */}
        {active && (
          <motion.span
            layoutId={anim ? 'dock-indicator' : undefined}
            transition={spring.snappy}
            className="mp-dock-indicator"
          />
        )}
      </button>
    )
  }

  const moreActive =
    page === 'cash' || page === 'notify' || page === 'settings' || (!wide && (page === 'stats' || page === 'duty'))

  return (
    <>
      {/* Dock mengambang: kapsul kaca dengan jarak dari tepi layar; tombol QR
          utama menonjol lebih tinggi di tengah (Modern Floating Soft UI). */}
      <nav
        aria-label="Navigasi bawah"
        className="fixed inset-x-3 bottom-[max(12px,env(safe-area-inset-bottom))] z-40 lg:hidden"
      >
        <div className="mp-glass-strong flex h-16 items-center justify-around rounded-full px-1.5">
          {TAB_ITEMS.map(tabBtn)}
          {/* Slot kosong untuk QR menonjol (posisi 50% kapsul; tombol QR absolut di atasnya) */}
          <div className="pointer-events-none flex-1" aria-hidden />
          {TAB_RIGHT_WIDE.map(tabBtn)}
          {TAB_RIGHT_NARROW.map(tabBtn)}
          <button
            type="button"
            onClick={() => {
              play('tap')
              setMore(true)
            }}
            aria-expanded={more}
            className={cx(
              'relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 pt-1 text-caption transition-colors',
              moreActive ? 'font-bold text-pmi-600' : 'text-text-secondary',
            )}
          >
            <Icon as={Menu} size={20} />
            <span>Lainnya</span>
            {moreActive && (
              <motion.span
                layoutId={anim ? 'dock-indicator' : undefined}
                transition={spring.snappy}
                className="mp-dock-indicator"
              />
            )}
          </button>
        </div>
        {/* Tombol QR utama: lingkaran besar gradien merah, lebih tinggi dari kapsul */}
        <motion.button
          type="button"
          whileTap={{ scale: 0.92 }}
          transition={spring.snappy}
          aria-label="Scan QR"
          onClick={() => {
            play('tap')
            onQuickScan()
          }}
          className="mp-gradient-red absolute bottom-[26px] left-1/2 grid size-[64px] -translate-x-1/2 place-items-center rounded-full text-white shadow-pmi-soft ring-[5px] ring-white/85"
        >
          <Icon as={QrCode} size={26} />
        </motion.button>
      </nav>

      <CustomModal open={more} onClose={() => setMore(false)} title="Menu Lainnya" size="sm">
        <div className="grid gap-2">
          {[
            {
              icon: Bell,
              title: 'Notifikasi',
              text: 'Peringatan kapasitas, stok, kedaluwarsa & pengingat',
              onClick: () => pick('notify'),
            },
            // Di layar >=360dp keduanya sudah jadi tab utama (3+3); masuk daftar
            // ini hanya pada layar sempit yang navigasinya kembali ke 2+2.
            ...(wide
              ? []
              : [
                  { icon: ChartColumn, title: 'Statistik Lengkap', text: 'Semua kunjungan, tanda vital, relawan & rujukan', onClick: () => pick('stats') },
                  { icon: Users, title: 'Jaga & Presensi', text: 'Jadwal relawan, scan hadir & sanksi', onClick: () => pick('duty') },
                ]),
            { icon: Wallet, title: 'Kas & RAB', text: 'Buku kas UKS, rencana belanja & realisasi', onClick: () => pick('cash') },
            {
              icon: Wifi,
              title: 'Jaringan & QR Pairing',
              text: 'Akun Pusat, jaringan lokal, status koneksi & data tertunda',
              onClick: () => {
                setMore(false)
                openNetwork(true)
              },
            },
            {
              icon: CalendarDays,
              title: 'Kalender & Pengingat',
              text: 'Agenda, hari libur & pengingat kedaluwarsa',
              onClick: () => {
                setMore(false)
                openCalendar(true)
              },
            },
            { icon: DatabaseBackup, title: 'Cadangan & Pemulihan', text: 'Arsip cadangan data & foto di perangkat ini', onClick: () => pick('settings', 'backup') },
            { icon: Settings, title: 'Pengaturan', text: 'Profil sekolah, kelas, sanksi & efek suara', onClick: () => pick('settings') },
          ].map((m, idx) => (
            <button
              key={m.title}
              type="button"
              onClick={m.onClick}
              className="mp-aurora relative flex min-h-14 items-center gap-3 overflow-hidden rounded-md border border-border-subtle bg-bg-elevated px-4 py-3 text-left transition-colors hover:border-border-strong hover:bg-bg-subtle"
            >
              <CardTexture i={idx} opacity="opacity-20" />
              <span className="relative grid size-10 shrink-0 place-items-center rounded-sm bg-pmi-50 text-pmi-700">
                <Icon as={m.icon} size={20} />
              </span>
              <span className="relative min-w-0 flex-1">
                <span className="block font-semibold text-text-primary">{m.title}</span>
                <span className="block text-caption font-normal text-text-secondary">{m.text}</span>
              </span>
            </button>
          ))}
        </div>
      </CustomModal>
    </>
  )
}
