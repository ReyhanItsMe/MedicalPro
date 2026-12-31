import {
  Activity,
  AlertTriangle,
  AreaChart as AreaChartIcon,
  Clock,
  HeartPulse,
  Stethoscope,
  Syringe,
  Thermometer,
  UserCheck,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { StatCard } from '@/components/molecules/StatCard'
import { LpjSection } from '@/components/organisms/LpjSection'
import { VitalsChips } from '@/components/molecules/VitalsChips'
import { DataTable } from '@/components/organisms/DataTable'
import { ATTENDANCE, addDays, date, dateTime, duration, lookup, number, shortDate, today } from '@/lib/format'
import { formatQty } from '@/lib/units'
import { useWidth } from '@/lib/hooks'
import { run, useQuery } from '@/services/query'
import { go, toast } from '@/stores/ui'
import type { StatsFull, Treatment, Triage } from '@/types'

const TRIAGE_TONE: Record<Triage | 'BELUM', 'success' | 'warning' | 'danger' | 'neutral'> = {
  RINGAN: 'success',
  SEDANG: 'warning',
  BERAT: 'danger',
  BELUM: 'neutral',
}
const TRIAGE_LABEL: Record<Triage | 'BELUM', string> = {
  RINGAN: 'Ringan',
  SEDANG: 'Sedang',
  BERAT: 'Berat',
  BELUM: 'Belum dinilai',
}
const DOW = ['Ahad', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu']

/**
 * Jarak label sumbu X agar tidak saling menimpa: label `29/12` butuh ~34 px,
 * jadi bila ruang per titik lebih sempit dari itu, sebagian label dilewati.
 */
const xInterval = (points: number, width: number) => {
  if (!Number.isFinite(points) || !Number.isFinite(width) || points <= 1 || width <= 0) return 0
  const perPoint = width / points
  // `perPoint` 0 (lebar belum terukur) akan menghasilkan Infinity → label sumbu hilang.
  if (!Number.isFinite(perPoint) || perPoint <= 0) return 0
  return Math.max(0, Math.ceil(34 / perPoint) - 1)
}

/** Wadah grafik yang bisa digeser ke samping bila datanya benar-benar tak muat. */
function HScroll({ children, hint }: { children: React.ReactNode; hint: string }) {
  return (
    <div className="grid gap-1">
      <div className="overflow-x-auto pb-1">{children}</div>
      <p className="text-caption text-text-muted">{hint}</p>
    </div>
  )
}

/**
 * Grafik batang **adaptif**: lebar mengikuti wadah (jadi tetap penuh saat layar
 * melebar), dan jarak/tebal batang dihitung proporsional. Bila layar cukup untuk
 * satu grafik penuh tetapi belum bisa dua berdampingan, grafik memakai seluruh
 * lebar dan batangnya melebar — bukan menyisakan ruang kosong. Baru ketika data
 * terlalu padat, grafik bisa digeser ke samping.
 */
function Bars({
  data,
  tone = 'pmi',
  height = 200,
  minPerBar = 34,
}: {
  data: { label: string; count: number }[]
  tone?: 'pmi' | 'info' | 'warning'
  height?: number
  minPerBar?: number
}) {
  const [boxRef, boxWidth] = useWidth<HTMLDivElement>()
  const color = tone === 'info' ? 'var(--color-info)' : tone === 'warning' ? 'var(--color-warning)' : 'var(--color-pmi-600)'

  // Lebar minimal agar label tidak bertumpuk; sisanya grafik mengisi wadah.
  const minWidth = Math.max(240, data.length * minPerBar)
  const available = Math.max(240, boxWidth || minWidth)
  const width = Math.max(minWidth, available)
  const perBar = width / Math.max(1, data.length)
  const barSize = Math.max(10, Math.min(48, Math.round(perBar * 0.58)))
  const angled = perBar < 44 || data.length > 10
  const interval = Math.max(0, Math.ceil(34 / perBar) - 1)
  const scrolls = width > available

  return (
    <div ref={boxRef} className="grid gap-1">
      <div className={scrolls ? 'overflow-x-auto pb-1' : 'pb-1'}>
        <BarChart width={width} height={height} data={data} margin={{ top: 6, right: 8, bottom: 0, left: -18 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-subtle)" vertical={false} />
          <XAxis
            dataKey="label"
            tickLine={false}
            axisLine={false}
            fontSize={11}
            interval={interval}
            minTickGap={8}
            angle={angled ? -35 : 0}
            height={angled ? 54 : 24}
            textAnchor={angled ? 'end' : 'middle'}
          />
          <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} width={34} />
          <Tooltip
            cursor={{ fill: 'var(--color-bg-subtle)' }}
            contentStyle={{ borderRadius: 10, border: '1px solid var(--color-border-subtle)', fontSize: 12 }}
          />
          <Bar dataKey="count" name="Kunjungan" radius={[4, 4, 0, 0]} fill={color} barSize={barSize} />
        </BarChart>
      </div>
      <p className="text-caption text-text-muted">
        {scrolls ? 'Geser grafik ke samping untuk melihat semua' : 'Semua data sudah tampil'}
      </p>
    </div>
  )
}

export function StatsPage() {
  const [from, setFrom] = useState<string | null>(() => addDays(today(), -29))
  const [to, setTo] = useState<string | null>(() => today())
  const [tab, setTab] = useState<'ringkasan' | 'tindak' | 'transparan'>('ringkasan')

  const q = useQuery<StatsFull>('stats.full', { from: from ?? undefined, to: to ?? undefined })
  const s = q.data

  const perDay = useMemo(
    () => (s?.treatments ?? []).reduce<Record<string, number>>((acc, t) => {
      const d = t.check_in_at.slice(0, 10)
      acc[d] = (acc[d] ?? 0) + 1
      return acc
    }, {}),
    [s?.treatments],
  )
  const daySeries = useMemo(
    () =>
      Object.entries(perDay)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([d, count]) => ({ label: shortDate(d), full: date(d), count })),
    [perDay],
  )

  // Lebar chart harian mengikuti wadah nyata; di-scroll hanya bila titik hari
  // benar-benar tidak muat (>= 26 px per hari).
  const [dayBoxRef, dayBoxWidth] = useWidth<HTMLDivElement>()
  const dayChartWidth = Math.max(dayBoxWidth || 0, 320, daySeries.length * 26)

  const markDoctor = async (patientId: number, name: string, note?: string) => {
    const res = await run('flag.save', { patient_id: patientId, kind: 'DOCTOR', note: note ?? 'Sering kembali ke UKS — sarankan periksa ke dokter' }, `Tanda periksa dokter dipasang: ${name}`)
    if (res) toast('info', 'Tindak lanjut dicatat', 'Tanda bisa dihapus setelah siswa berobat ke dokter.')
  }

  const clearFlag = async (flagId: number) => {
    await run('flag.clear', { id: flagId, by: 'uks' }, 'Tanda tindak lanjut dihapus')
  }

  if (q.loading) return <SkeletonList rows={6} />

  const capacity = s?.capacity
  const empty = !s || s.totals.visits === 0

  return (
    <div className="grid gap-5">
      {/* Rentang tanggal + kapasitas UKS */}
      <div className="flex flex-wrap items-end gap-3">
        <CustomDatePicker label="Dari Tanggal" value={from} onChange={(v) => setFrom(v)} className="w-40" />
        <CustomDatePicker label="Sampai Tanggal" value={to} onChange={(v) => setTo(v)} className="w-40" />
        <div className="flex gap-2 pb-0.5">
          <Button size="sm" variant="secondary" onClick={() => { setFrom(today()); setTo(today()) }}>
            Hari ini
          </Button>
          <Button size="sm" variant="secondary" onClick={() => { setFrom(addDays(today(), -6)); setTo(today()) }}>
            7 hari
          </Button>
          <Button size="sm" variant="secondary" onClick={() => { setFrom(addDays(today(), -29)); setTo(today()) }}>
            30 hari
          </Button>
        </div>
      </div>

      {capacity && capacity.level !== 'OK' && (
        <AlertBanner
          tone={capacity.level === 'HIGH' ? 'danger' : 'warning'}
          icon={AlertTriangle}
          title={
            capacity.level === 'HIGH'
              ? `Kapasitas UKS terlampaui (${capacity.occupied}/${capacity.limit})`
              : `Ruang UKS hampir penuh (${capacity.occupied}/${capacity.limit})`
          }
        >
          {capacity.level === 'HIGH'
            ? 'Pasien tetap boleh dicatat. Segera hubungi kontak darurat / siapkan rujukan bila kondisi memburuk.'
            : 'Pertimbangkan memulangkan pasien yang sudah membaik agar ruang tetap tersedia.'}
        </AlertBanner>
      )}

      {s && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          <StatCard
            label="Total Kunjungan"
            value={number(s.totals.visits)}
            note={`${date(s.from)} – ${date(s.to)}`}
            icon={HeartPulse}
            tone="pmi"
            actionLabel="Lihat Kunjungan"
            onClick={() => go('patients')}
          />
          <StatCard
            label="Siswa Dilayani"
            value={number(s.totals.patients_served)}
            note={`dari ${number(s.totals.patients_total)} siswa terdaftar`}
            icon={Users}
            tone="info"
            actionLabel="Buka Data Pasien"
            onClick={() => go('patients')}
          />
          <StatCard
            label="Sedang Istirahat"
            value={number(s.totals.resting)}
            note={`kapasitas ${capacity?.limit ?? '-'} orang`}
            icon={Clock}
            tone={capacity?.level === 'HIGH' ? 'danger' : 'warning'}
            actionLabel="Pantau Ruang UKS"
            onClick={() => go('patients')}
          />
          <StatCard
            label="Rata-rata Durasi"
            value={duration(s.totals.avg_rest_minutes)}
            note={`terlama ${duration(s.totals.longest_rest)}`}
            icon={Activity}
            tone="neutral"
            actionLabel="Data Transparan"
            onClick={() => setTab('transparan')}
          />
        </div>
      )}

      <div className="no-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1">
        {([
          ['ringkasan', 'Ringkasan & Grafik'],
          ['tindak', 'Tanda Vital & Tindak Lanjut'],
          ['transparan', 'Data Transparan'],
        ] as const).map(([id, label]) => (
          <Button key={id} size="sm" variant={tab === id ? 'soft' : 'secondary'} onClick={() => setTab(id)} className="shrink-0">
            {label}
          </Button>
        ))}
      </div>

      {empty && <EmptyState icon={AreaChartIcon} title="Belum ada kunjungan pada rentang ini" text="Ubah rentang tanggal atau catat kunjungan baru." />}

      {s && !empty && tab === 'ringkasan' && (
        <div className="grid gap-5">
          <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
            <p className="mb-2 text-h3">Kunjungan per Hari</p>
            <div ref={dayBoxRef} className="w-full">
              <HScroll
                hint={dayBoxWidth > 0 && dayChartWidth > dayBoxWidth ? 'Geser ke samping untuk melihat hari lain' : 'Seluruh rentang tampil'}
              >
                <div style={{ width: dayChartWidth }}>
                  <AreaChart width={dayChartWidth} height={230} data={daySeries} margin={{ top: 6, right: 12, bottom: 4, left: -20 }}>
                    <defs>
                      <linearGradient id="visitFill" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="0%" stopColor="var(--color-pmi-600)" stopOpacity={0.35} />
                        <stop offset="100%" stopColor="var(--color-pmi-600)" stopOpacity={0.02} />
                      </linearGradient>
                    </defs>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border-subtle)" vertical={false} />
                    <XAxis
                      dataKey="label"
                      tickLine={false}
                      axisLine={false}
                      fontSize={11}
                      minTickGap={12}
                      interval={xInterval(daySeries.length, dayChartWidth)}
                      angle={daySeries.length > 14 ? -35 : 0}
                      height={daySeries.length > 14 ? 44 : 24}
                      textAnchor={daySeries.length > 14 ? 'end' : 'middle'}
                    />
                    <YAxis tickLine={false} axisLine={false} fontSize={11} allowDecimals={false} />
                    <Tooltip
                      labelFormatter={(_v, payload) => (payload?.[0]?.payload as { full?: string })?.full ?? ''}
                      contentStyle={{ borderRadius: 10, border: '1px solid var(--color-border-subtle)', fontSize: 12 }}
                    />
                    <Area type="monotone" dataKey="count" name="Kunjungan" stroke="var(--color-pmi-600)" strokeWidth={2} fill="url(#visitFill)" />
                  </AreaChart>
                </div>
              </HScroll>
            </div>
          </section>

          <div className="grid gap-4 lg:grid-cols-2 2xl:grid-cols-3">
            <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
              <p className="mb-2 text-h3">Kunjungan per Kelas</p>
              <Bars data={s.by_class.map((c) => ({ label: c.name, count: c.count }))} />
            </section>
            <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
              <p className="mb-2 text-h3">Kunjungan per Jam</p>
              <Bars data={s.by_hour.map((h) => ({ label: `${h.hour}:00`, count: h.count }))} tone="info" />
            </section>
            <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
              <p className="mb-2 text-h3">Kunjungan per Hari dalam Pekan</p>
              <Bars data={s.by_weekday.map((d) => ({ label: DOW[Number(d.dow)] ?? d.dow, count: d.count }))} tone="warning" />
            </section>
            <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
              <p className="mb-2 text-h3">Tingkat Kegawatan</p>
              <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
                {s.by_triage.map((t) => (
                  <div key={t.triage} className="flex shrink-0 items-center gap-2 rounded-md border border-border-subtle bg-bg-subtle px-3 py-2">
                    <Badge tone={TRIAGE_TONE[t.triage]}>{TRIAGE_LABEL[t.triage]}</Badge>
                    <span className="tnum font-semibold">{number(t.count)}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
              <p className="mb-2 text-h3">Semua Keluhan ({s.by_complaint.length})</p>
              <ul className="grid max-h-72 gap-1.5 overflow-y-auto pr-1">
                {s.by_complaint.map((c) => (
                  <li key={c.name} className="flex items-center justify-between gap-3 border-b border-border-subtle/60 py-1.5 last:border-b-0">
                    <span className="min-w-0 truncate text-body">{c.name}</span>
                    <span className="tnum shrink-0 text-caption font-semibold text-text-secondary">{number(c.count)}×</span>
                  </li>
                ))}
              </ul>
            </section>
            <section className="grid gap-4">
              <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-h3">Relawan Penanganan</p>
                  <Button size="sm" variant="ghost" onClick={() => go('duty')}>
                    Buka Relawan
                  </Button>
                </div>
                {s.handlers.length ? (
                  <ul className="grid gap-1.5">
                    {s.handlers.map((h) => (
                      <li key={h.full_name} className="flex items-center justify-between gap-3 border-b border-border-subtle/60 py-1.5 last:border-b-0">
                        <span className="min-w-0 truncate text-body">
                          {h.full_name} <span className="text-caption text-text-muted">· {h.role_title}</span>
                        </span>
                        <span className="tnum shrink-0 text-caption font-semibold text-text-secondary">{number(h.count)}×</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-caption text-text-muted">Belum ada kunjungan yang mencantumkan relawan penangan.</p>
                )}
              </div>
              <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-h3">Pemakaian Obat / Alat</p>
                  <Button size="sm" variant="ghost" onClick={() => go('inventory')}>
                    Buka Inventaris
                  </Button>
                </div>
                {s.medicines.length ? (
                  <ul className="grid gap-1.5">
                    {s.medicines.slice(0, 12).map((m) => (
                      <li key={m.name} className="flex items-center justify-between gap-3 border-b border-border-subtle/60 py-1.5 last:border-b-0">
                        <span className="min-w-0 truncate text-body">{m.name}</span>
                        <span className="tnum shrink-0 text-caption font-semibold text-text-secondary">
                          {m.unit ? formatQty(m.count, m.unit) : number(m.count)}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-caption text-text-muted">Belum ada pemakaian obat pada rentang ini.</p>
                )}
              </div>
            </section>
          </div>

          <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
            <div className="mb-2 flex items-center justify-between gap-2">
              <p className="text-h3">Presensi Relawan</p>
              <Button size="sm" variant="ghost" onClick={() => go('duty')}>
                Buka Relawan
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              {s.duty.by_status.length ? (
                s.duty.by_status.map((d) => (
                  <button
                    key={d.status}
                    type="button"
                    onClick={() => go('duty')}
                    className="min-h-11 rounded-md border border-border-subtle bg-bg-subtle px-3 py-2 text-left transition-colors select-none hover:border-border-strong hover:bg-bg-elevated focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-pmi-600"
                  >
                    <p className="text-caption text-text-secondary">{lookup(ATTENDANCE, d.status)[0]}</p>
                    <p className="tnum text-h2">{number(d.count)}</p>
                  </button>
                ))
              ) : (
                <p className="col-span-full text-caption text-text-muted">Belum ada data presensi.</p>
              )}
            </div>
          </section>
        </div>
      )}

      {s && !empty && tab === 'tindak' && (
        <div className="grid gap-5">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard
              label="SpO₂ Rendah (<94%)"
              value={number(s.vitals.spo2_low)}
              note="indikasi kekurangan oksigen"
              icon={Stethoscope}
              tone={s.vitals.spo2_low ? 'danger' : 'neutral'}
              actionLabel="Lihat Data Mentah"
              onClick={() => setTab('transparan')}
            />
            <StatCard
              label="Demam (≥37,5°C)"
              value={number(s.vitals.fever)}
              note="perlu pemantauan"
              icon={Thermometer}
              tone={s.vitals.fever ? 'warning' : 'neutral'}
              actionLabel="Lihat Data Mentah"
              onClick={() => setTab('transparan')}
            />
            <StatCard
              label="Tekanan Darah Tinggi"
              value={number(s.vitals.hypertension)}
              note="sistolik ≥140"
              icon={Activity}
              tone={s.vitals.hypertension ? 'warning' : 'neutral'}
              actionLabel="Lihat Data Mentah"
              onClick={() => setTab('transparan')}
            />
            <StatCard
              label="Tanda Vital Terukur"
              value={number(s.vitals.measured)}
              note={`dari ${number(s.totals.visits)} kunjungan`}
              icon={Syringe}
              tone="info"
              actionLabel="Lihat Data Mentah"
              onClick={() => setTab('transparan')}
            />
          </div>

          <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
            <p className="mb-2 text-h3">Siswa yang Sering Kembali ke UKS</p>
            <p className="mb-3 text-caption text-text-secondary">
              Diurutkan dari kunjungan terbanyak. Tandai <strong>Periksa Dokter</strong> agar ditindaklanjuti, lalu hapus tanda setelah berobat.
            </p>
            {s.frequent.length ? (
              <DataTable
                rows={s.frequent}
                rowKey={(r) => r.patient_id}
                columns={[
                  {
                    key: 'name',
                    header: 'Siswa',
                    sortBy: (r) => r.full_name,
                    render: (r) => (
                      <div>
                        <p className="font-semibold">{r.full_name}</p>
                        <p className="text-caption font-normal text-text-secondary">{r.class_name}</p>
                      </div>
                    ),
                  },
                  { key: 'visits', header: 'Kunjungan', align: 'right', sortBy: (r) => r.visits, render: (r) => <span className="tnum font-semibold">{number(r.visits)}×</span> },
                  { key: 'complaints', header: 'Keluhan', hideMobile: true, render: (r) => <span className="text-caption text-text-secondary">{r.complaints ?? '-'}</span> },
                  { key: 'last', header: 'Terakhir', hideMobile: true, sortBy: (r) => r.last_visit, render: (r) => <span className="text-caption">{date(r.last_visit)}</span> },
                  {
                    key: 'act',
                    header: 'Tindak Lanjut',
                    align: 'right',
                    render: (r) =>
                      r.flag_id ? (
                        <Button size="sm" variant="secondary" icon={UserCheck} onClick={() => void clearFlag(r.flag_id!)}>
                          Hapus Tanda
                        </Button>
                      ) : (
                        <Button size="sm" variant="primary" icon={UserCheck} onClick={() => void markDoctor(r.patient_id, r.full_name)}>
                          Periksa Dokter
                        </Button>
                      ),
                  },
                ]}
                mobileCard={(r) => (
                  <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-semibold">{r.full_name}</p>
                        <p className="text-caption text-text-secondary">{r.class_name} · terakhir {date(r.last_visit)}</p>
                      </div>
                      <Badge tone="pmi">{number(r.visits)}×</Badge>
                    </div>
                    {r.complaints && <p className="text-caption text-text-secondary">Keluhan: {r.complaints}</p>}
                    {r.flag_id ? (
                      <Button size="sm" variant="secondary" icon={UserCheck} onClick={() => void clearFlag(r.flag_id!)}>
                        Hapus Tanda
                      </Button>
                    ) : (
                      <Button size="sm" variant="primary" icon={UserCheck} onClick={() => void markDoctor(r.patient_id, r.full_name)}>
                        Tandai Periksa Dokter
                      </Button>
                    )}
                  </div>
                )}
              />
            ) : (
              <p className="text-caption text-text-muted">Belum ada siswa dengan 2 kunjungan atau lebih pada rentang ini.</p>
            )}
          </section>

          <section className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
            <p className="mb-2 text-h3">Rujukan / Tindak Lanjut Tercatat ({s.referrals.length})</p>
            {s.referrals.length ? (
              <ul className="grid gap-2">
                {s.referrals.map((r) => (
                  <li key={r.id} className="rounded-md border border-border-subtle bg-bg-subtle px-3 py-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="font-semibold">
                        {r.full_name} <span className="text-caption font-normal text-text-secondary">· {r.class_name}</span>
                      </p>
                      <span className="tnum text-caption text-text-secondary">{date(r.date)}</span>
                    </div>
                    <p className="text-caption text-text-secondary">Keluhan: {r.complaint}</p>
                    <p className="text-body text-text-primary">Rujukan: {r.referral}</p>
                    {r.triage && <Badge tone={TRIAGE_TONE[r.triage]}>Kegawatan {TRIAGE_LABEL[r.triage]}</Badge>}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-caption text-text-muted">Belum ada rujukan tercatat.</p>
            )}
          </section>
        </div>
      )}

      {s && !empty && tab === 'transparan' && (
        <section className="grid gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-h3">Semua Kunjungan ({s.treatments.length} baris)</p>
              <p className="text-caption text-text-secondary">
                Data mentah apa adanya: keluhan, tanda vital, penanganan, obat, relawan, dan rujukan.
              </p>
            </div>
          </div>
          <DataTable<Treatment>
            rows={s.treatments}
            rowKey={(t) => t.id}
            columns={[
              { key: 'time', header: 'Waktu', sortBy: (t) => t.check_in_at, render: (t) => <span className="text-caption">{dateTime(t.check_in_at)}</span> },
              {
                key: 'patient',
                header: 'Pasien',
                sortBy: (t) => t.full_name,
                render: (t) => (
                  <div>
                    <p className="font-semibold">{t.full_name}</p>
                    <p className="text-caption font-normal text-text-secondary">{t.class_name}</p>
                  </div>
                ),
              },
              {
                key: 'complaint',
                header: 'Keluhan & Tanda Vital',
                render: (t) => (
                  <div className="grid gap-1">
                    <span>{t.complaint}</span>
                    <VitalsChips t={t} />
                  </div>
                ),
              },
              { key: 'items', header: 'Obat/Alat', hideMobile: true, render: (t) => <span className="text-caption text-text-secondary">{t.items_text ?? '-'}</span> },
              { key: 'dur', header: 'Durasi', align: 'right', hideMobile: true, render: (t) => (t.status === 'RESTING' ? <Badge tone="pmi">Istirahat</Badge> : <span className="tnum">{t.duration_minutes != null ? duration(t.duration_minutes) : '-'}</span>) },
            ]}
            mobileCard={(t) => (
              <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-4">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{t.full_name}</p>
                    <p className="text-caption text-text-secondary">{t.class_name} · {dateTime(t.check_in_at)}</p>
                  </div>
                  <Badge tone={t.status === 'RESTING' ? 'pmi' : 'neutral'}>{t.status === 'RESTING' ? 'Istirahat' : 'Selesai'}</Badge>
                </div>
                <p className="text-body">{t.complaint}</p>
                <VitalsChips t={t} />
                {t.items_text && <p className="text-caption text-info">Obat/alat: {t.items_text}</p>}
              </div>
            )}
          />
        </section>
      )}
    <LpjSection />
    </div>
  )
}
