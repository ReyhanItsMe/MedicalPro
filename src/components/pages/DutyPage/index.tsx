import {
  CalendarOff,
  CheckCircle2,
  Edit3,
  Plus,
  QrCode,
  RotateCcw,
  ShieldAlert,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { Avatar } from '@/components/atoms/Avatar'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomCheckbox } from '@/components/atoms/CustomCheckbox'
import { CustomInput } from '@/components/atoms/CustomInput'
import { CustomToggle } from '@/components/atoms/CustomToggle'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { CustomTimePicker } from '@/components/molecules/CustomTimePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { CustomModal } from '@/components/organisms/CustomModal'
import { addDays, ATTENDANCE, date, DAYS, parseDate, SANCTION, today } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { ask, scanQr, toast } from '@/stores/ui'
import type { AttendanceStatus, DutyDay, Patient, RosterEntry, Sanction, Schedule, Volunteer } from '@/types'

type Tab = 'schedule' | 'volunteers' | 'sanctions'

const weekMonday = () => {
  const d = parseDate(today())
  const diff = (d.getDay() + 6) % 7
  return addDays(today(), -diff)
}

export function DutyPage() {
  const monday = useMemo(() => weekMonday(), [])
  const [tab, setTab] = useState<Tab>('schedule')
  const [dayIdx, setDayIdx] = useState(() => (parseDate(today()).getDay() + 6) % 7)
  const selectedDate = addDays(monday, dayIdx)

  const day = useQuery<DutyDay>('duty.day', { date: selectedDate })
  const volunteers = useQuery<Volunteer[]>('volunteer.list')
  const sanctions = useQuery<Sanction[]>('sanction.list', {}, tab === 'sanctions')
  const patients = useQuery<Patient[]>('patient.list', { search: '' }, tab === 'volunteers')

  // Mark modal
  const [markTarget, setMarkTarget] = useState<RosterEntry | null>(null)
  const [markStatus, setMarkStatus] = useState<AttendanceStatus>('EXCUSED')
  const [swapWith, setSwapWith] = useState<number | null>(null)
  const [markNote, setMarkNote] = useState('')

  // Volunteer form modal
  const [volModal, setVolModal] = useState<{
    id?: number
    linkMode: 'patient' | 'manual'
    patient_id: number | null
    full_name: string
    qr_code: string
    schedules: Schedule[]
  } | null>(null)

  const doScanAttendance = async () => {
    const qr = await scanQr('Scan Presensi Jaga', 'Gunakan QR Kartu Pelajar yang sama dengan data pasien.')
    if (!qr) return
    const res = await run<{ full_name: string; status: AttendanceStatus }>('duty.scan', { qr })
    if (res) {
      toast('success', `${res.value.full_name} — ${ATTENDANCE[res.value.status][0]}`)
    }
  }

  const submitMark = async () => {
    if (!markTarget) return
    if (markStatus === 'SWAPPED' && !swapWith) {
      toast('error', 'Pilih relawan pengganti untuk tukar shift')
      return
    }
    const res = await run(
      'duty.mark',
      {
        volunteer_id: markTarget.volunteer_id,
        date: selectedDate,
        status: markStatus,
        swap_with_id: markStatus === 'SWAPPED' ? swapWith : null,
        note: markNote.trim() || null,
      },
      'Status presensi diperbarui',
    )
    if (res) setMarkTarget(null)
  }

  const toggleHoliday = async (on: boolean) => {
    await run('duty.holiday', { date: selectedDate, on, note: on ? 'Hari libur jaga' : null }, on ? 'Ditandai hari libur' : 'Hari libur dibatalkan')
  }

  const openVolForm = (v?: Volunteer) => {
    if (v) {
      setVolModal({
        id: v.id,
        linkMode: v.patient_id ? 'patient' : 'manual',
        patient_id: v.patient_id,
        full_name: v.full_name,
        qr_code: v.qr_code ?? '',
        schedules: v.schedules,
      })
    } else {
      setVolModal({
        linkMode: 'patient',
        patient_id: null,
        full_name: '',
        qr_code: '',
        schedules: [{ day_of_week: dayIdx + 1, start_time: '07:00', end_time: '15:00' }],
      })
    }
  }

  const toggleScheduleDay = (dow: number, on: boolean) => {
    if (!volModal) return
    const next = on
      ? [...volModal.schedules, { day_of_week: dow, start_time: '07:00', end_time: '15:00' }]
      : volModal.schedules.filter((s) => s.day_of_week !== dow)
    setVolModal({ ...volModal, schedules: next.sort((a, b) => a.day_of_week - b.day_of_week) })
  }

  const updateSchedule = (dow: number, patch: Partial<Schedule>) => {
    if (!volModal) return
    setVolModal({
      ...volModal,
      schedules: volModal.schedules.map((s) => (s.day_of_week === dow ? { ...s, ...patch } : s)),
    })
  }

  const saveVolunteer = async () => {
    if (!volModal) return
    if (volModal.linkMode === 'patient' && !volModal.patient_id) {
      toast('error', 'Pilih profil siswa terlebih dahulu')
      return
    }
    if (volModal.linkMode === 'manual' && !volModal.full_name.trim()) {
      toast('error', 'Nama relawan wajib diisi')
      return
    }
    const res = await run(
      'volunteer.save',
      {
        id: volModal.id ?? null,
        patient_id: volModal.linkMode === 'patient' ? volModal.patient_id : null,
        full_name: volModal.full_name.trim(),
        qr_code: volModal.qr_code.trim() || null,
        schedules: volModal.schedules,
      },
      'Data relawan disimpan',
    )
    if (res) setVolModal(null)
  }

  const removeVolunteer = async (v: Volunteer) => {
    const ok = await ask({
      title: `Nonaktifkan ${v.full_name}?`,
      text: 'Jadwal jaga akan dihapus, namun riwayat presensi & sanksi tetap tersimpan.',
      action: 'Nonaktifkan',
      danger: true,
    })
    if (ok) await run('volunteer.delete', { id: v.id }, 'Relawan dinonaktifkan')
  }

  const resetSanctions = async () => {
    const ok = await ask({
      title: 'Reset seluruh pelanggaran?',
      text: 'Hitungan pelanggaran akan kembali ke nol untuk semua relawan (riwayat presensi tetap utuh).',
      action: 'Reset Sekarang',
      danger: true,
    })
    if (ok) await run('sanction.reset', {}, 'Pelanggaran berhasil direset')
  }

  return (
    <div className="grid gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-2">
          <Button variant="primary" icon={QrCode} onClick={() => void doScanAttendance()}>
            Scan Presensi
          </Button>
          <Button variant="secondary" icon={UserPlus} onClick={() => openVolForm()}>
            Tambah Relawan
          </Button>
        </div>
        {tab === 'sanctions' && (
          <Button variant="danger" icon={RotateCcw} onClick={() => void resetSanctions()}>
            Reset Pelanggaran
          </Button>
        )}
      </div>

      <SegmentedTabs<Tab>
        label="Bagian Jaga & Presensi"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'schedule', label: 'Jadwal & Presensi' },
          { value: 'volunteers', label: `Relawan (${volunteers.data?.length ?? 0})` },
          { value: 'sanctions', label: 'Sanksi & Peringatan' },
        ]}
      />

      {tab === 'schedule' && (
        <div className="grid gap-4">
          <SegmentedTabs<number>
            label="Hari Jaga"
            value={dayIdx}
            onChange={setDayIdx}
            tabs={DAYS.map((name, i) => ({ value: i, label: name }))}
          />

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle bg-bg-subtle px-4 py-3">
            <div>
              <p className="font-semibold">
                {DAYS[dayIdx]}, {date(selectedDate)}
              </p>
              <p className="text-caption text-text-secondary">
                Periode pelanggaran: <code className="font-mono">{day.data?.period_key ?? '-'}</code>
              </p>
            </div>
            <CustomToggle
              checked={!!day.data?.is_holiday}
              onChange={(v) => void toggleHoliday(v)}
              label="Tandai Hari Libur"
            />
          </div>

          {day.data?.is_holiday && (
            <AlertBanner tone="info" icon={CalendarOff} title="Hari libur jaga">
              Tidak ada sanksi ketidakhadiran otomatis yang dijatuhkan pada tanggal ini.
            </AlertBanner>
          )}

          {day.loading ? (
            <SkeletonList rows={3} />
          ) : day.data?.roster.length ? (
            <div className="grid gap-3 md:grid-cols-2">
              {day.data.roster.map((r) => {
                const st = r.status ? ATTENDANCE[r.status] : null
                return (
                  <div
                    key={r.volunteer_id}
                    className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={r.full_name} />
                        <div className="min-w-0">
                          <p className="truncate text-h3">{r.full_name}</p>
                          <p className="tnum text-caption text-text-secondary">
                            {r.start_time} – {r.end_time}
                            {r.replaces ? ` · Menggantikan ${r.replaces}` : ''}
                          </p>
                        </div>
                      </div>
                      {st ? (
                        <Badge tone={st[1]}>{st[0]}</Badge>
                      ) : (
                        <Badge tone="neutral">Belum Presensi</Badge>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 text-caption">
                      {r.absence_count > 0 && (
                        <Badge tone={r.absence_count >= 3 ? 'danger' : 'warning'}>
                          Alfa {r.absence_count}×
                        </Badge>
                      )}
                      {r.swap_with_name && (
                        <Badge tone="info">Digantikan: {r.swap_with_name}</Badge>
                      )}
                      {r.note && <span className="text-text-secondary">{r.note}</span>}
                    </div>

                    <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-3">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => {
                          setMarkTarget(r)
                          setMarkStatus(r.status ?? 'EXCUSED')
                          setSwapWith(null)
                          setMarkNote(r.note ?? '')
                        }}
                      >
                        Ubah Status / Izin
                      </Button>
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <EmptyState
              icon={Users}
              title={`Belum ada jadwal hari ${DAYS[dayIdx]}`}
              text="Tambahkan relawan dan centang jadwal hari jaga."
              action={
                <Button variant="primary" icon={Plus} onClick={() => openVolForm()}>
                  Tambah Relawan
                </Button>
              }
            />
          )}
        </div>
      )}

      {tab === 'volunteers' && (
        <div className="grid gap-3 md:grid-cols-2">
          {volunteers.data?.length ? (
            volunteers.data.map((v) => (
              <div
                key={v.id}
                className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="flex min-w-0 items-center gap-3">
                    <Avatar name={v.full_name} />
                    <div className="min-w-0">
                      <p className="truncate text-h3">{v.full_name}</p>
                      <p className="text-caption text-text-secondary">
                        {v.class_name ?? 'Relawan'} {v.qr_code ? `· QR: ${v.qr_code}` : '· Belum ada QR'}
                      </p>
                    </div>
                  </div>
                  <div className="flex gap-1">
                    <Button size="sm" variant="ghost" icon={Edit3} label="Edit relawan" onClick={() => openVolForm(v)} />
                    <Button size="sm" variant="ghost" icon={Trash2} label="Hapus relawan" onClick={() => void removeVolunteer(v)} />
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {v.schedules.length ? (
                    v.schedules.map((s) => (
                      <Badge key={s.day_of_week} tone="neutral">
                        {DAYS[s.day_of_week - 1]} ({s.start_time}–{s.end_time})
                      </Badge>
                    ))
                  ) : (
                    <span className="text-caption text-text-muted">Belum ada jadwal jaga.</span>
                  )}
                </div>
              </div>
            ))
          ) : (
            <EmptyState icon={Users} title="Belum ada relawan terdaftar" />
          )}
        </div>
      )}

      {tab === 'sanctions' && (
        <div className="grid gap-3">
          {sanctions.data?.length ? (
            sanctions.data.map((s) => {
              const [label, tone] = SANCTION[s.level]
              return (
                <div
                  key={s.id}
                  className="flex flex-wrap items-start justify-between gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="text-h3">{s.full_name}</p>
                      <Badge tone={tone}>Sanksi {label} ({s.absence_count}×)</Badge>
                      {s.resolved ? <Badge tone="success">Selesai</Badge> : <Badge tone="danger">Aktif</Badge>}
                    </div>
                    <p className="mt-1 text-body text-text-primary">{s.sanction_text}</p>
                    <p className="mt-1 text-caption text-text-muted">
                      Periode {s.period_key} · {date(s.created_at)}
                    </p>
                  </div>
                  {!s.resolved && (
                    <Button
                      size="sm"
                      variant="secondary"
                      icon={CheckCircle2}
                      onClick={() => void run('sanction.resolve', { id: s.id }, 'Sanksi ditandai selesai')}
                    >
                      Tandai Selesai
                    </Button>
                  )}
                </div>
              )
            })
          ) : (
            <EmptyState
              icon={ShieldAlert}
              title="Tidak ada pelanggaran aktif"
              text="Status Izin dan Tukar Shift tidak memicu sanksi otomatis."
            />
          )}
        </div>
      )}

      {/* Mark Status Modal */}
      <CustomModal
        open={!!markTarget}
        onClose={() => setMarkTarget(null)}
        title={`Status Presensi: ${markTarget?.full_name ?? ''}`}
        description="Status Izin dan Tukar Shift tidak memicu sanksi otomatis."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setMarkTarget(null)}>Batal</Button>
            <Button variant="primary" onClick={() => void submitMark()}>Simpan Status</Button>
          </>
        }
      >
        <div className="grid gap-4">
          <CustomSelect<AttendanceStatus>
            label="Status Kehadiran"
            value={markStatus}
            onChange={setMarkStatus}
            options={[
              { value: 'PRESENT', label: 'Hadir' },
              { value: 'LATE', label: 'Terlambat' },
              { value: 'EXCUSED', label: 'Izin (bebas sanksi)' },
              { value: 'SWAPPED', label: 'Tukar Shift (bebas sanksi)' },
              { value: 'ABSENT', label: 'Tidak Hadir' },
            ]}
          />
          {markStatus === 'SWAPPED' && (
            <CustomSelect
              label="Relawan Pengganti"
              required
              search
              value={swapWith}
              onChange={setSwapWith}
              options={(volunteers.data ?? [])
                .filter((v) => v.id !== markTarget?.volunteer_id)
                .map((v) => ({ value: v.id, label: v.full_name }))}
            />
          )}
          <CustomInput label="Catatan (opsional)" value={markNote} onChange={setMarkNote} placeholder="Alasan izin / keterangan" />
        </div>
      </CustomModal>

      {/* Volunteer Form Modal */}
      <CustomModal
        open={!!volModal}
        onClose={() => setVolModal(null)}
        title={volModal?.id ? 'Edit Relawan Jaga' : 'Tambah Relawan Jaga'}
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setVolModal(null)}>Batal</Button>
            <Button variant="primary" onClick={() => void saveVolunteer()}>Simpan Relawan</Button>
          </>
        }
      >
        {volModal && (
          <div className="grid gap-4">
            <div className="flex gap-2">
              <Button
                size="sm"
                variant={volModal.linkMode === 'patient' ? 'soft' : 'secondary'}
                onClick={() => setVolModal({ ...volModal, linkMode: 'patient' })}
              >
                Tautkan Profil Siswa
              </Button>
              <Button
                size="sm"
                variant={volModal.linkMode === 'manual' ? 'soft' : 'secondary'}
                onClick={() => setVolModal({ ...volModal, linkMode: 'manual' })}
              >
                Input Manual
              </Button>
            </div>

            {volModal.linkMode === 'patient' ? (
              <CustomSelect
                label="Profil Siswa"
                required
                search
                value={volModal.patient_id}
                onChange={(v) => setVolModal({ ...volModal, patient_id: v })}
                options={(patients.data ?? []).map((p) => ({
                  value: p.id,
                  label: p.full_name,
                  hint: p.qr_code ? `${p.class_name} · QR ada` : `${p.class_name} · Belum ada QR`,
                }))}
              />
            ) : (
              <>
                <CustomInput
                  label="Nama Relawan"
                  required
                  value={volModal.full_name}
                  onChange={(v) => setVolModal({ ...volModal, full_name: v })}
                />
                <div className="flex items-end gap-2">
                  <CustomInput
                    label="Kode QR Kartu Pelajar"
                    value={volModal.qr_code}
                    onChange={(v) => setVolModal({ ...volModal, qr_code: v })}
                    mono
                    className="flex-1"
                  />
                  <Button
                    variant="secondary"
                    icon={QrCode}
                    onClick={() =>
                      void scanQr('Scan QR Kartu Relawan').then((c) => c && setVolModal({ ...volModal, qr_code: c }))
                    }
                  >
                    Scan
                  </Button>
                </div>
              </>
            )}

            <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-subtle p-4">
              <p className="text-h3">Jadwal Mingguan</p>
              {DAYS.map((name, i) => {
                const dow = i + 1
                const sch = volModal.schedules.find((s) => s.day_of_week === dow)
                return (
                  <div key={dow} className="grid gap-2 border-b border-border-subtle/70 py-1.5 last:border-b-0 sm:grid-cols-[130px_1fr] sm:items-center">
                    <CustomCheckbox
                      checked={!!sch}
                      label={name}
                      onChange={(on) => toggleScheduleDay(dow, on)}
                    />
                    {sch && (
                      <div className="grid grid-cols-2 gap-2">
                        <CustomTimePicker value={sch.start_time} onChange={(v) => updateSchedule(dow, { start_time: v })} />
                        <CustomTimePicker value={sch.end_time} onChange={(v) => updateSchedule(dow, { end_time: v })} />
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        )}
      </CustomModal>
    </div>
  )
}
