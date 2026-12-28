import {
  Activity,
  ChartColumn,
  ChevronsLeft,
  ChevronsRight,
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
import { Tooltip } from '@/components/molecules/Tooltip'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { useApp } from '@/stores/app'
import { usePrefs } from '@/stores/prefs'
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

export function AdaptiveSidebar({ onQuickScan }: { onQuickScan: () => void }) {
  const page = useUi((s) => s.page)
  const school = useApp((s) => s.boot?.account.school_name ?? 'MedicalPro')
  const collapsed = usePrefs((s) => s.collapsed)
  const setPrefs = usePrefs((s) => s.set)
  const play = useSfx()

  const navBtn = (item: NavItem) => {
    const active = page === item.id
    return (
      <Tooltip key={item.id} text={item.label} enabled={collapsed}>
        <button
          type="button"
          onClick={() => {
            play('tab_switch')
            go(item.id)
          }}
          aria-current={active ? 'page' : undefined}
          className={cx(
            'flex h-11 w-full items-center gap-3 rounded-md px-3 font-semibold transition-colors',
            active ? 'bg-pmi-50 text-pmi-800' : 'text-text-secondary hover:bg-bg-elevated hover:text-text-primary',
            collapsed && 'justify-center px-0',
          )}
        >
          <Icon as={item.icon} size={19} className={active ? 'text-pmi-600' : 'text-text-secondary'} />
          {!collapsed && <span className="truncate">{item.label}</span>}
        </button>
      </Tooltip>
    )
  }

  return (
    <aside
      aria-label="Navigasi utama"
      className={cx(
        'sticky top-0 hidden h-dvh shrink-0 flex-col border-r border-border-subtle bg-bg-subtle lg:flex',
        collapsed ? 'w-[76px]' : 'w-[248px]',
      )}
    >
      <div className={cx('flex h-[60px] items-center gap-3 border-b border-border-subtle px-4', collapsed && 'justify-center px-0')}>
        <Logo className="size-9" />
        {!collapsed && (
          <div className="min-w-0 flex-1">
            <p className="truncate text-h3 leading-tight text-text-primary">MedicalPro</p>
            <p className="truncate text-caption font-normal text-text-secondary">{school}</p>
          </div>
        )}
      </div>

      <nav className="flex flex-1 flex-col gap-1 overflow-y-auto p-3">
        {NAV_ITEMS.map(navBtn)}
      </nav>

      <div className="grid gap-2 border-t border-border-subtle p-3">
        <Tooltip text="Scan QR Cepat" enabled={collapsed}>
          <Button
            variant="primary"
            icon={QrCode}
            onClick={onQuickScan}
            label={collapsed ? 'Scan QR Cepat' : undefined}
            className={cx('w-full', collapsed && 'px-0')}
          >
            {!collapsed && 'Scan QR Cepat'}
          </Button>
        </Tooltip>

        <Tooltip text="Pengaturan" enabled={collapsed}>
          <button
            type="button"
            onClick={() => {
              play('tab_switch')
              go('settings')
            }}
            aria-current={page === 'settings' ? 'page' : undefined}
            className={cx(
              'flex h-11 w-full items-center gap-3 rounded-md px-3 font-semibold transition-colors',
              page === 'settings' ? 'bg-pmi-50 text-pmi-800' : 'text-text-secondary hover:bg-bg-elevated hover:text-text-primary',
              collapsed && 'justify-center px-0',
            )}
          >
            <Icon as={Settings} size={19} className={page === 'settings' ? 'text-pmi-600' : 'text-text-secondary'} />
            {!collapsed && <span className="truncate">Pengaturan</span>}
          </button>
        </Tooltip>

        <div className={cx('flex items-center gap-1', collapsed ? 'flex-col' : 'justify-between')}>
          <ConnectionPill compact={collapsed} />
          <button
            type="button"
            aria-label={collapsed ? 'Perluas sidebar' : 'Ringkas sidebar'}
            onClick={() => {
              play('tap')
              setPrefs({ collapsed: !collapsed })
            }}
            className="grid size-11 shrink-0 place-items-center rounded-md text-text-secondary transition-colors hover:bg-bg-elevated hover:text-text-primary"
          >
            <Icon as={collapsed ? ChevronsRight : ChevronsLeft} size={18} />
          </button>
        </div>
      </div>
    </aside>
  )
}
