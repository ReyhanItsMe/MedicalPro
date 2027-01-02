import {
  Activity,
  AlertTriangle,
  CalendarDays,
  DatabaseBackup,
  FileSpreadsheet,
  FileText,
  HeartPulse,
  Package,
  ShieldAlert,
  Wallet,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Badge } from '@/components/atoms/Badge'
import { Icon } from '@/components/atoms/Icon'
import { CardDecor } from '@/components/atoms/CardDecor'
import { BannerDecor } from '@/components/atoms/BannerDecor'
import { Button } from '@/components/atoms/Button'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { StatCard } from '@/components/molecules/StatCard'
import CountUp from '@/components/bits/CountUp'
import Particles from '@/components/bits/Particles'
import { ChecklistCard } from '@/components/organisms/ChecklistCard'
import { addDays, ATTENDANCE, date, daysUntil, lookup, number, rupiah, shortDate, today } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { formatQty } from '@/lib/units'
import { call } from '@/services/api'
import { exportCsv, exportExcel, exportJson, exportPdf } from '@/services/export'
import { useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { usePrefs } from '@/stores/prefs'
import { go, toast } from '@/stores/ui'
import type { Report, Stats } from '@/types'

export function DashboardPage() {
  const boot = useApp((s) => s.boot)
  const status = useApp((s) => s.status)
  const [from, setFrom] = useState<string | null>(() => addDays(today(), -29))
  const [to, setTo] = useState<string | null>(() => today())
  const [exporting, setExporting] = useState<string | null>(null)

  const q = useQuery<Stats>('stats.summary', { from: from ?? undefined, to: to ?? undefined })
  // Toggle animasi per perangkat (Pengaturan > Tampilan & Efek): angka KPI
  // bergerak naik bila aktif; HP lemah langsung mendapat angka statis.
  const anim = usePrefs((s) => s.animations)
  const angka = (n: number, denganRp = false) =>
    anim ? (
      <CountUp to={n} duration={1.1} separator="." {...(denganRp ? { prefix: 'Rp' } : {})} />
    ) : denganRp ? (
      rupiah(n)
    ) : (
      number(n)
    )
  const stats = q.data

  // Normalisasi: Server Pusat bisa menjawab sebagian (mis. Client Cloud yang baru
  // gabung dan tarikan data belum lengkap/gagal). Tanpa ini satu sub-bidang yang
  // hilang membuat seluruh halaman gagal dirender (layar putih).
  const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : [])
  const visits = { today: 0, week: 0, month: 0, resting: 0, ...(stats?.visits ?? {}) }
  const inv = {
    total: 0,
    asset_value: 0,
    expired: [] as Stats['inventory']['expired'],
    expiring: [] as Stats['inventory']['expiring'],
    low: [] as Stats['inventory']['low'],
    ...(stats?.inventory ?? {}),
  }
  const expired = list(inv.expired)
  const expiring = list(inv.expiring)
  const low = list(inv.low)
  const cash = { balance: 0, income: 0, expense: 0, ...(stats?.cash ?? {}) }
  const duty = { active_sanctions: 0, by_status: [] as Stats['duty']['by_status'], ...(stats?.duty ?? {}) }
  const byStatus = list(duty.by_status)
  const topComplaints = list(stats?.top_complaints)
  const topClasses = list(stats?.top_classes)
  const topItems = list(stats?.top_items)
  const capacity = stats?.capacity

  const lastBackup = boot?.settings?.last_backup_at
  const backupInterval = boot?.settings?.backup_interval_days ?? 7
  const backupDue = status?.mode === 'host' && (!lastBackup || -daysUntil(lastBackup) >= backupInterval)

  const chartData = useMemo(
    () =>
      list(stats?.visit_series).map((d) => ({
        // `29/12` lebih ringkas dari `29 Des` sehingga label tidak bertumpuk
        // saat grafik menyempit di HP.
        label: shortDate(d.date),
        full: date(d.date),
        count: d.count,
      })),
    [stats?.visit_series],
  )

  const doExport = async (kind: 'xlsx' | 'pdf' | 'csv' | 'json') => {
    setExporting(kind)
    try {
      const report = await call<Report>('stats.report', { from: from ?? undefined, to: to ?? undefined })
      const license = boot?.license ?? status?.license
      const ok =
        kind === 'xlsx'
          ? await exportExcel(report, license)
          : kind === 'pdf'
            ? await exportPdf(report, license)
            : kind === 'csv'
              ? await exportCsv(report)
              : await exportJson(report)
      if (ok) toast('success', 'Berkas Data berhasil disimpan')
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setExporting(null)
    }
  }

  if (q.loading) return <SkeletonList rows={5} />

  return (
    <div className="grid gap-5">
      {/* Banner utama: gradien merah tua→terang + ilustrasi medis transparan di kanan */}
      <div className="mp-gradient-red mp-rise relative overflow-hidden rounded-xl shadow-pmi-soft">
        <BannerDecor className="absolute inset-y-0 right-0 w-3/5 text-white sm:w-1/2" />
        {anim && (
          <div aria-hidden className="pointer-events-none absolute inset-y-0 right-0 w-2/3">
            <Particles
              className="absolute inset-0"
              particleCount={40}
              speed={0.35}
              particleColors={['rgb(255 255 255)', 'rgb(255 210 210)']}
              opacity={0.5}
              alphaParticles
              shape="circle"
              particleBaseSize={1.6}
            />
          </div>
        )}
        <div className="relative flex items-center gap-3 px-4 py-5">
          <span className="h-11 w-1.5 shrink-0 rounded-full bg-white/85" aria-hidden />
          <div className="min-w-0 flex-1">
            <p className="text-h2 leading-tight text-white drop-shadow-xs">Ringkasan UKS</p>
            <p className="flex items-center gap-1.5 text-caption font-normal text-white/85">
              <Icon as={CalendarDays} size={12} />
              {date(today())}
            </p>
          </div>
          <span className="grid size-12 shrink-0 place-items-center rounded-full bg-white/15 ring-1 ring-white/30">
            <HeartPulse className="text-white/90" size={26} aria-hidden />
          </span>
        </div>
      </div>

      {/* Backup & Alerts */}
      {backupDue && (
        <AlertBanner
          tone="warning"
          icon={DatabaseBackup}
          title="Waktunya backup data UKS"
          action={
            <Button size="sm" variant="secondary" onClick={() => go('settings', 'backup')}>
              Buka Backup
            </Button>
          }
        >
          {lastBackup
            ? `Backup terakhir ${date(lastBackup)}. Disarankan minimal setiap ${backupInterval} hari.`
            : 'Belum ada backup yang tercatat di perangkat ini.'}
        </AlertBanner>
      )}

      {stats && (expired.length > 0 || expiring.length > 0 || low.length > 0) && (
        <div className="grid gap-2 md:grid-cols-2">
          {expired.length > 0 && (
            <AlertBanner
              tone="danger"
              icon={AlertTriangle}
              title={`${expired.length} barang memiliki stok kedaluwarsa`}
              action={
                <Button size="sm" variant="secondary" onClick={() => go('inventory', 'expired')}>
                  Periksa
                </Button>
              }
            >
              Segera pisahkan atau buang batch kedaluwarsa agar tidak terpakai.
            </AlertBanner>
          )}
          {low.length > 0 && (
            <AlertBanner
              tone="warning"
              icon={Package}
              title={`${low.length} barang stok menipis`}
              action={
                <Button size="sm" variant="secondary" onClick={() => go('inventory', 'low')}>
                  Lihat
                </Button>
              }
            >
              {low
                .slice(0, 3)
                .map((i) => i.name)
                .join(', ')}
              {low.length > 3 ? ` +${low.length - 3} lainnya` : ''}
            </AlertBanner>
          )}
        </div>
      )}

      {capacity && capacity.level !== 'OK' && (
        <AlertBanner
          tone={capacity.level === 'HIGH' ? 'danger' : 'warning'}
          icon={AlertTriangle}
          title={
            capacity.level === 'HIGH'
              ? `Kapasitas UKS terlampaui (${capacity.occupied}/${capacity.limit})`
              : `Ruang UKS hampir penuh (${capacity.occupied}/${capacity.limit})`
          }
          action={
            <Button size="sm" variant="secondary" onClick={() => go('patients')}>
              Buka Pasien
            </Button>
          }
        >
          {capacity.level === 'HIGH'
            ? 'Pasien baru tetap boleh dicatat. Siapkan rujukan dan hubungi kontak darurat bila perlu.'
            : 'Pulangkan pasien yang sudah membaik agar ruang tetap tersedia untuk kasus baru.'}
        </AlertBanner>
      )}

      {/* KPI 2x2 mobile / 4 col desktop */}
      {stats && (
        <div className="mp-rise grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatCard
            label="Kunjungan Hari Ini"
            value={angka(visits.today)}
            note={`${visits.resting} sedang istirahat · ${visits.month} bulan ini`}
            icon={HeartPulse}
            tone="pmi"
            actionLabel="Buka Data Pasien"
            onClick={() => go('patients')}
          />
          <StatCard
            label="Total Inventaris"
            value={angka(inv.total)}
            note={`Nilai aset ${rupiah(inv.asset_value)}`}
            icon={Package}
            tone="info"
            actionLabel="Buka Inventaris"
            onClick={() => go('inventory')}
          />
          <StatCard
            label="Saldo Kas UKS"
            value={angka(cash.balance, true)}
            note={`+${rupiah(cash.income)} / -${rupiah(cash.expense)}`}
            icon={Wallet}
            tone="success"
            actionLabel="Buka Kas UKS"
            onClick={() => go('cash')}
          />
          <StatCard
            label="Sanksi Jaga Aktif"
            value={angka(duty.active_sanctions)}
            note={`${expiring.length} mendekati kedaluwarsa`}
            icon={ShieldAlert}
            tone={duty.active_sanctions > 0 ? 'warning' : 'neutral'}
            actionLabel="Buka Relawan & Jaga"
            onClick={() => go('duty')}
          />
        </div>
      )}

      {/* Filter & Export toolbar */}
      <div className="mp-glass relative overflow-hidden rounded-xl p-4">
        <CardDecor variant={3} className="absolute -top-6 -bottom-6 -right-8 h-32 w-32 text-pmi-600/10" />
        <div className="relative flex flex-wrap items-end gap-3">
          <CustomDatePicker label="Dari Tanggal" value={from} onChange={setFrom} max={to ?? undefined} />
          <CustomDatePicker label="Sampai Tanggal" value={to} onChange={setTo} min={from ?? undefined} />
        </div>
        <div className="relative flex flex-wrap gap-2">
          <Button
            size="sm"
            variant="soft"
            icon={FileSpreadsheet}
            loading={exporting === 'xlsx'}
            onClick={() => void doExport('xlsx')}
          >
            Excel (.xlsx)
          </Button>
          <Button
            size="sm"
            variant="primary"
            icon={FileText}
            loading={exporting === 'pdf'}
            onClick={() => void doExport('pdf')}
          >
            PDF Cetak
          </Button>
          <Button size="sm" variant="secondary" loading={exporting === 'csv'} onClick={() => void doExport('csv')}>
            CSV
          </Button>
          <Button size="sm" variant="secondary" loading={exporting === 'json'} onClick={() => void doExport('json')}>
            Berkas Data
          </Button>
        </div>
      </div>

      {/* Visit Chart */}
      <section className="mp-glass relative overflow-hidden rounded-xl p-4 lg:p-5">
        <CardDecor variant={1} className="absolute -top-6 -right-8 h-28 w-28 rotate-12 text-pmi-600/12" />
        <div className="relative mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-h2">Tren Kunjungan Pasien</h2>
            <p className="text-caption font-normal text-text-secondary">
              {stats ? `${date(stats.from)} – ${date(stats.to)}` : 'Memuat periode'}
            </p>
          </div>
          <Badge tone="pmi">{visits.week} minggu ini</Badge>
        </div>

        {chartData.length > 0 ? (
          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <defs>
                  <linearGradient id="pmiArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="var(--color-pmi-600)" stopOpacity={0.22} />
                    <stop offset="95%" stopColor="var(--color-pmi-600)" stopOpacity={0.01} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-subtle)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 12, fill: 'var(--color-text-secondary)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={14}
                />
                <YAxis allowDecimals={false} tick={{ fontSize: 12, fill: 'var(--color-text-secondary)' }} tickLine={false} axisLine={false} />
                <Tooltip
                  labelFormatter={(_v, payload) => (payload?.[0]?.payload as { full?: string })?.full ?? ''}
                  contentStyle={{
                    borderRadius: 12,
                    border: '1px solid var(--color-border-subtle)',
                    background: 'var(--color-bg-elevated)',
                    fontSize: 13,
                  }}
                />
                <Area
                  type="monotone"
                  dataKey="count"
                  name="Kunjungan"
                  stroke="var(--color-pmi-600)"
                  strokeWidth={2.5}
                  fill="url(#pmiArea)"
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <EmptyState
            icon={Activity}
            title="Belum ada data kunjungan"
            text="Grafik akan otomatis terisi setelah Anda mencatat kunjungan pasien."
          />
        )}
      </section>

      {/* Breakdown lists */}
      {stats && (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
          <RankCard title="Keluhan Terbanyak" rows={topComplaints.map((c) => [c.name, `${c.count}×`])} decor={0} />
          <RankCard title="Kelas Terbanyak" rows={topClasses.map((c) => [c.name, `${c.count}×`])} decor={2} />
          <RankCard title="Obat / Alat Sering Dipakai" rows={topItems.map((c) => [c.name, c.unit ? formatQty(c.count, c.unit) : `${c.count}`])} decor={1} />
          <RankCard
            title="Rekap Presensi Jaga"
            rows={byStatus.map((d) => [lookup(ATTENDANCE, d.status)[0], `${d.count}×`])}
            decor={3}
          />
        </div>
      )}
      <ChecklistCard />
    </div>
  )
}

function RankCard({ title, rows, decor = 0 }: { title: string; rows: [string, string][]; decor?: number }) {
  return (
    <div className="mp-glass relative overflow-hidden rounded-xl p-4">
      <CardDecor variant={decor} className="absolute -right-3 -bottom-4 h-20 w-20 text-pmi-600/12" />
      <h3 className="relative mb-3 text-h3">{title}</h3>
      {rows.length ? (
        <ul className="grid gap-2">
          {rows.map(([label, val]) => (
            <li key={label} className="flex items-center justify-between gap-2 text-body">
              <span className="truncate text-text-secondary">{label}</span>
              <span className="tnum shrink-0 font-semibold text-text-primary">{val}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption font-normal text-text-muted">Belum ada data pada periode ini.</p>
      )}
    </div>
  )
}
