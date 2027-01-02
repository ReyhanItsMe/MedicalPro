import {
  AlertTriangle,
  Activity,
  CalendarDays,
  ClipboardList,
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
import { Icon } from '@/components/atoms/Icon'
import { BannerDecor } from '@/components/atoms/BannerDecor'
import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { SoftBlob } from '@/components/atoms/SoftBlob'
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
      <div className="mp-gradient-red mp-rise relative overflow-hidden rounded-[34px] shadow-pmi-soft ring-1 ring-inset ring-white/25">
        <CardTexture i={1} opacity="opacity-25 mix-blend-soft-light" />
        <SoftBlob tint="bg-gradient-to-br from-white/35 via-white/10 to-transparent" className="absolute -top-14 -right-10 size-56" />
        <div aria-hidden className="absolute -bottom-8 -left-10 size-28 rounded-full border-[10px] border-white/15" />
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
        <div className="relative flex items-center gap-3 px-4 py-4 sm:px-5 sm:py-5">
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-white/15 ring-1 ring-white/25">
            <HeartPulse className="text-white" size={23} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-h2 leading-tight font-bold text-white">Ringkasan UKS</p>
            <p className="mt-0.5 flex items-center gap-1.5 text-caption font-medium text-white/85">
              <Icon as={CalendarDays} size={13} />
              {date(today())}
            </p>
          </div>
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

      {/* Periode & ekspor laporan */}
      <section className="mp-glass relative overflow-hidden rounded-2xl p-4 sm:p-5">
        {/* Hiasan: texture + dokumen bergradasi kanan-atas + bola lembut merah muda kiri-bawah */}
        <CardTexture i={0} opacity="opacity-[0.10]" />
        <div aria-hidden className="absolute -bottom-14 -left-14 size-40 rounded-full bg-pmi-100 opacity-70 blur-2xl" />
        <CardDecor variant={4} className="absolute -top-5 -right-7 h-32 w-32 text-pmi-600" />
        <div className="relative mb-3 flex items-center gap-2">
          <span className="grid size-9 place-items-center rounded-xl bg-pmi-50 text-pmi-700">
            <FileSpreadsheet size={18} aria-hidden />
          </span>
          <div>
            <h2 className="text-h3">Periode & Ekspor</h2>
            <p className="text-caption font-normal text-text-secondary">Pilih rentang data untuk laporan UKS</p>
          </div>
        </div>
        <div className="relative mb-3 grid gap-2 sm:grid-cols-2 sm:gap-3">
          <CustomDatePicker label="Dari Tanggal" value={from} onChange={setFrom} max={to ?? undefined} />
          <CustomDatePicker label="Sampai Tanggal" value={to} onChange={setTo} min={from ?? undefined} />
        </div>
        <div className="relative flex flex-wrap gap-2">
          <Button size="sm" variant="soft" icon={FileSpreadsheet} loading={exporting === 'xlsx'} onClick={() => void doExport('xlsx')}>
            Excel (.xlsx)
          </Button>
          <Button size="sm" variant="primary" icon={FileText} loading={exporting === 'pdf'} onClick={() => void doExport('pdf')}>
            PDF Cetak
          </Button>
          <Button size="sm" variant="secondary" loading={exporting === 'csv'} onClick={() => void doExport('csv')}>
            CSV
          </Button>
          <Button size="sm" variant="secondary" loading={exporting === 'json'} onClick={() => void doExport('json')}>
            Berkas Data
          </Button>
        </div>
      </section>

      {/* Tren kunjungan dengan grafik area ringan dan pilihan rentang */}
      <section className="mp-glass relative overflow-hidden rounded-2xl p-4 sm:p-5">
        <CardTexture i={1} opacity="opacity-[0.10]" />
        <SoftBlob className="absolute -bottom-14 -left-12 size-48" />
        <CardDecor variant={5} className="absolute -top-5 -right-8 h-28 w-28 opacity-60 text-pmi-600" />
        <div className="relative mb-3 flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2.5">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl mp-gradient-red text-white shadow-pmi-soft">
              <Activity size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="text-h3">Tren Kunjungan Pasien</h2>
              <p className="text-caption font-normal text-text-secondary">
                {stats ? `${date(stats.from)} – ${date(stats.to)}` : 'Memuat periode'}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 rounded-full bg-pmi-50 px-2.5 py-1.5 text-[11px] font-semibold text-pmi-800">
            {visits.week} minggu ini
          </div>
        </div>

        {chartData.length > 0 ? (
          <div className="h-44 w-full sm:h-56">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={chartData} margin={{ top: 10, right: 8, left: -22, bottom: 0 }}>
                <defs>
                  <linearGradient id="pmiArea" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="var(--color-pmi-500)" stopOpacity={0.22} />
                    <stop offset="100%" stopColor="var(--color-pmi-500)" stopOpacity={0.015} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 4" stroke="var(--color-border-subtle)" vertical={false} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 10, fill: 'var(--color-text-secondary)' }}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={18}
                  tickMargin={8}
                />
                <YAxis
                  allowDecimals={false}
                  width={28}
                  tick={{ fontSize: 10, fill: 'var(--color-text-secondary)' }}
                  tickLine={false}
                  axisLine={false}
                  tickMargin={4}
                />
                <Tooltip
                  labelFormatter={(_v, payload) => (payload?.[0]?.payload as { full?: string })?.full ?? ''}
                  contentStyle={{
                    borderRadius: 14,
                    border: '1px solid var(--color-border-subtle)',
                    background: 'var(--color-bg-elevated)',
                    boxShadow: 'var(--shadow-md)',
                    fontSize: 12,
                  }}
                  cursor={{ stroke: 'var(--color-pmi-600)', strokeDasharray: '3 3', strokeOpacity: 0.3 }}
                />
                <Area
                  type="monotone"
                  dataKey="count"
                  name="Kunjungan"
                  stroke="var(--color-pmi-600)"
                  strokeWidth={2.5}
                  activeDot={{ r: 4, strokeWidth: 2, stroke: '#fff', fill: 'var(--color-pmi-600)' }}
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

      {/* Daftar ringkasan berperingkat */}
      {stats && (
        <section className="grid gap-3 md:grid-cols-2 lg:grid-cols-4">
          <RankCard title="Keluhan Terbanyak" rows={topComplaints.map((c) => [c.name, `${c.count}×`])} icon={ClipboardList} i={0} />
          <RankCard title="Kelas Terbanyak" rows={topClasses.map((c) => [c.name, `${c.count}×`])} icon={Package} i={1} />
          <RankCard title="Obat / Alat Sering Dipakai" rows={topItems.map((c) => [c.name, c.unit ? formatQty(c.count, c.unit) : `${c.count}`])} icon={HeartPulse} i={2} />
          <RankCard
            title="Rekap Presensi Jaga"
            rows={byStatus.map((d) => [lookup(ATTENDANCE, d.status)[0], `${d.count}×`])}
            icon={ShieldAlert}
            i={3}
          />
        </section>
      )}
      <ChecklistCard />
    </div>
  )
}

/** Gradasi bola per kartu agar keempat kartu punya aksen warna berbeda. */
const RANK_BLOBS = [
  'bg-gradient-to-br from-pmi-100 via-pmi-50 to-transparent',
  'bg-gradient-to-br from-info-soft via-bg-subtle to-transparent',
  'bg-gradient-to-br from-success-soft via-bg-subtle to-transparent',
  'bg-gradient-to-br from-warning-soft via-bg-subtle to-transparent',
]

function RankCard({ title, rows, icon, i = 0 }: { title: string; rows: [string, string][]; icon: typeof ClipboardList; i?: number }) {
  return (
    <section className="mp-glass relative overflow-hidden rounded-2xl p-4">
      {/* Texture foto lebih terlihat + bola gradasi per kartu + shape gelombang */}
      <CardTexture i={i % 3} opacity="opacity-[0.22]" />
      <SoftBlob tint={RANK_BLOBS[i % 4]} className="absolute -top-14 -right-10 size-40" />
      <CardDecor variant={1} className="absolute -right-4 -bottom-7 h-24 w-24 opacity-70 text-pmi-600" />
      <div className="relative mb-3 flex items-center gap-2.5">
        <span className="grid size-9 shrink-0 place-items-center rounded-xl mp-gradient-red text-white shadow-pmi-soft">
          <Icon as={icon} size={18} />
        </span>
        <h3 className="text-h3">{title}</h3>
      </div>
      {rows.length ? (
        <ul className="relative grid gap-2">
          {rows.map(([label, val]) => (
            <li key={label} className="flex min-h-7 items-center justify-between gap-3 text-body">
              <span className="min-w-0 truncate text-text-secondary">{label}</span>
              <span className="tnum shrink-0 rounded-full bg-pmi-50 px-2.5 py-0.5 text-caption font-bold text-pmi-800">{val}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption font-normal text-text-muted">Belum ada data pada periode ini.</p>
      )}
    </section>
  )
}
