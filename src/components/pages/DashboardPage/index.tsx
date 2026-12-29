import {
  Activity,
  AlertTriangle,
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
import { Button } from '@/components/atoms/Button'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { StatCard } from '@/components/molecules/StatCard'
import { addDays, ATTENDANCE, date, daysUntil, lookup, number, rupiah, shortDate, today } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { formatQty } from '@/lib/units'
import { call } from '@/services/api'
import { exportCsv, exportExcel, exportJson, exportPdf } from '@/services/export'
import { useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { go, toast } from '@/stores/ui'
import type { Report, Stats } from '@/types'

export function DashboardPage() {
  const boot = useApp((s) => s.boot)
  const status = useApp((s) => s.status)
  const [from, setFrom] = useState<string | null>(() => addDays(today(), -29))
  const [to, setTo] = useState<string | null>(() => today())
  const [exporting, setExporting] = useState<string | null>(null)

  const q = useQuery<Stats>('stats.summary', { from: from ?? undefined, to: to ?? undefined })
  const stats = q.data

  const lastBackup = boot?.settings?.last_backup_at
  const backupInterval = boot?.settings?.backup_interval_days ?? 7
  const backupDue = status?.mode === 'host' && (!lastBackup || -daysUntil(lastBackup) >= backupInterval)

  const chartData = useMemo(
    () =>
      (stats?.visit_series ?? []).map((d) => ({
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

      {stats && (stats.inventory.expired.length > 0 || stats.inventory.expiring.length > 0 || stats.inventory.low.length > 0) && (
        <div className="grid gap-2 md:grid-cols-2">
          {stats.inventory.expired.length > 0 && (
            <AlertBanner
              tone="danger"
              icon={AlertTriangle}
              title={`${stats.inventory.expired.length} barang memiliki stok kedaluwarsa`}
              action={
                <Button size="sm" variant="secondary" onClick={() => go('inventory', 'expired')}>
                  Periksa
                </Button>
              }
            >
              Segera pisahkan atau buang batch kedaluwarsa agar tidak terpakai.
            </AlertBanner>
          )}
          {stats.inventory.low.length > 0 && (
            <AlertBanner
              tone="warning"
              icon={Package}
              title={`${stats.inventory.low.length} barang stok menipis`}
              action={
                <Button size="sm" variant="secondary" onClick={() => go('inventory', 'low')}>
                  Lihat
                </Button>
              }
            >
              {stats.inventory.low
                .slice(0, 3)
                .map((i) => i.name)
                .join(', ')}
              {stats.inventory.low.length > 3 ? ` +${stats.inventory.low.length - 3} lainnya` : ''}
            </AlertBanner>
          )}
        </div>
      )}

      {stats && stats.capacity && stats.capacity.level !== 'OK' && (
        <AlertBanner
          tone={stats.capacity.level === 'HIGH' ? 'danger' : 'warning'}
          icon={AlertTriangle}
          title={
            stats.capacity.level === 'HIGH'
              ? `Kapasitas UKS terlampaui (${stats.capacity.occupied}/${stats.capacity.limit})`
              : `Ruang UKS hampir penuh (${stats.capacity.occupied}/${stats.capacity.limit})`
          }
          action={
            <Button size="sm" variant="secondary" onClick={() => go('patients')}>
              Buka Pasien
            </Button>
          }
        >
          {stats.capacity.level === 'HIGH'
            ? 'Pasien baru tetap boleh dicatat. Siapkan rujukan dan hubungi kontak darurat bila perlu.'
            : 'Pulangkan pasien yang sudah membaik agar ruang tetap tersedia untuk kasus baru.'}
        </AlertBanner>
      )}

      {/* KPI 2x2 mobile / 4 col desktop */}
      {stats && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatCard
            label="Kunjungan Hari Ini"
            value={number(stats.visits.today)}
            note={`${stats.visits.resting} sedang istirahat · ${stats.visits.month} bulan ini`}
            icon={HeartPulse}
            tone="pmi"
            actionLabel="Buka Data Pasien"
            onClick={() => go('patients')}
          />
          <StatCard
            label="Total Inventaris"
            value={number(stats.inventory.total)}
            note={`Nilai aset ${rupiah(stats.inventory.asset_value)}`}
            icon={Package}
            tone="info"
            actionLabel="Buka Inventaris"
            onClick={() => go('inventory')}
          />
          <StatCard
            label="Saldo Kas UKS"
            value={rupiah(stats.cash.balance)}
            note={`+${rupiah(stats.cash.income)} / -${rupiah(stats.cash.expense)}`}
            icon={Wallet}
            tone="success"
            actionLabel="Buka Kas UKS"
            onClick={() => go('cash')}
          />
          <StatCard
            label="Sanksi Jaga Aktif"
            value={number(stats.duty.active_sanctions)}
            note={`${stats.inventory.expiring.length} mendekati kedaluwarsa`}
            icon={ShieldAlert}
            tone={stats.duty.active_sanctions > 0 ? 'warning' : 'neutral'}
            actionLabel="Buka Relawan & Jaga"
            onClick={() => go('duty')}
          />
        </div>
      )}

      {/* Filter & Export toolbar */}
      <div className="flex flex-wrap items-end justify-between gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
        <div className="flex flex-wrap items-end gap-3">
          <CustomDatePicker label="Dari Tanggal" value={from} onChange={setFrom} max={to ?? undefined} />
          <CustomDatePicker label="Sampai Tanggal" value={to} onChange={setTo} min={from ?? undefined} />
        </div>
        <div className="flex flex-wrap gap-2">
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
      <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs lg:p-5">
        <div className="mb-4 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-h2">Tren Kunjungan Pasien</h2>
            <p className="text-caption font-normal text-text-secondary">
              {stats ? `${date(stats.from)} – ${date(stats.to)}` : 'Memuat periode'}
            </p>
          </div>
          <Badge tone="pmi">{stats?.visits.week ?? 0} minggu ini</Badge>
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
          <RankCard title="Keluhan Terbanyak" rows={stats.top_complaints.map((c) => [c.name, `${c.count}×`])} />
          <RankCard title="Kelas Terbanyak" rows={stats.top_classes.map((c) => [c.name, `${c.count}×`])} />
          <RankCard title="Obat / Alat Sering Dipakai" rows={stats.top_items.map((c) => [c.name, c.unit ? formatQty(c.count, c.unit) : `${c.count}`])} />
          <RankCard
            title="Rekap Presensi Jaga"
            rows={stats.duty.by_status.map((d) => [lookup(ATTENDANCE, d.status)[0], `${d.count}×`])}
          />
        </div>
      )}
    </div>
  )
}

function RankCard({ title, rows }: { title: string; rows: [string, string][] }) {
  return (
    <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
      <h3 className="mb-3 text-h3">{title}</h3>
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
