import {
  Activity,
  ChartColumn,
  HeartPulse,
  Package,
  QrCode,
  Settings,
  Users,
  Wallet,
  type LucideIcon,
} from 'lucide-react'
import { Button } from '@/components/atoms/Button'
import { Icon } from '@/components/atoms/Icon'
import { Logo } from '@/components/atoms/Logo'
import { ConnectionPill } from '@/components/molecules/ConnectionPill'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { useApp } from '@/stores/app'
import { go, useUi, type Page } from '@/stores/ui'

export interface NavItem {
  id: Page
  label: string
  short: string
  icon: LucideIcon
}

export const NAV_ITEMS: NavItem[] = [
  { id: 'dashboard', label: 'Beranda & Statistik', short: 'Beranda', icon: Activity },
  { id: 'patients', label: 'Pasien & Berobat', short: 'Pasien', icon: HeartPulse },
  { id: 'stats', label: 'Statistik Lengkap', short: 'Statistik', icon: ChartColumn },
  { id: 'inventory', label: 'Inventaris', short: 'Stok', icon: Package },
  { id: 'duty', label: 'Jaga & Presensi', short: 'Jaga', icon: Users },
  { id: 'cash', label: 'Kas & RAB', short: 'Kas & RAB', icon: Wallet },
]

/**
 * Sidebar desktop. Di layar lebar sidebar **selalu terbuka** (tidak bisa
 * diciutkan) supaya label menu dan nama sekolah selalu terbaca; tidak ada lagi
 * tombol collapse. Di HP sidebar tidak dipakai sama sekali — navigasi memakai
 * `BottomNavBar` sehingga tampilan tetap menyesuaikan layar kecil.
 */
export function AdaptiveSidebar({ onQuickScan }: { onQuickScan: () => void }) {
  const page = useUi((s) => s.page)
  const boot = useApp((s) => s.boot)
  const status = useApp((s) => s.status)
  // Nama sekolah diambil dari lisensi bila aktif (sumber kebenaran resmi).
  const school = boot?.license?.school ?? boot?.account?.school_name ?? status?.local_account?.school_name ?? 'MedicalPro'
  const play = useSfx()

  const rowClass = (active: boolean) =>
    cx(
      'flex h-11 w-full items-center gap-3 rounded-md px-3 font-semibold transition-colors',
      active ? 'bg-pmi-50 text-pmi-800' : 'text-text-secondary hover:bg-bg-elevated hover:text-text-primary',
    )

  return (
    <aside
      aria-label="Navigasi utama"
      className="mp-glass sticky top-3 my-3 ml-3 hidden h-[calc(100dvh-24px)] w-[240px] shrink-0 flex-col overflow-hidden rounded-xl lg:flex 2xl:w-[264px]"
    >
      <div className="flex h-[60px] items-center gap-3 border-b border-border-subtle px-4">
        <Logo className="size-9" />
        <div className="min-w-0 flex-1">
          <p className="truncate text-h3 leading-tight text-text-primary">MedicalPro</p>
          <p className="truncate text-caption font-normal text-text-secondary">{school}</p>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
        {NAV_ITEMS.map((item) => {
          const active = page === item.id
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                play('tab_switch')
                go(item.id)
              }}
              aria-current={active ? 'page' : undefined}
              className={rowClass(active)}
            >
              <Icon as={item.icon} size={19} className={active ? 'text-pmi-600' : 'text-text-secondary'} />
              <span className="truncate">{item.label}</span>
            </button>
          )
        })}
      </nav>

      <div className="grid gap-2 border-t border-border-subtle p-3">
        <Button variant="primary" icon={QrCode} onClick={onQuickScan} className="w-full">
          Scan QR Cepat
        </Button>

        <button
          type="button"
          onClick={() => {
            play('tab_switch')
            go('settings')
          }}
          aria-current={page === 'settings' ? 'page' : undefined}
          className={rowClass(page === 'settings')}
        >
          <Icon as={Settings} size={19} className={page === 'settings' ? 'text-pmi-600' : 'text-text-secondary'} />
          <span className="truncate">Pengaturan</span>
        </button>

        <div className="flex items-center justify-between gap-1">
          <ConnectionPill />
        </div>
      </div>
    </aside>
  )
}
