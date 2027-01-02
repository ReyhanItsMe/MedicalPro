import {
  AlertTriangle,
  Clock,
  Edit3,
  FileText,
  MessageCircle,
  HeartPulse,
  LogOut,
  Plus,
  QrCode,
  Trash2,
  UserPlus,
} from 'lucide-react'
import { useState } from 'react'
import { Avatar } from '@/components/atoms/Avatar'
import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { SoftBlob } from '@/components/atoms/SoftBlob'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea, NumberInput } from '@/components/atoms/CustomInput'
import { QrImage } from '@/components/atoms/QrImage'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { CustomTimePicker } from '@/components/molecules/CustomTimePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { VitalsChips } from '@/components/molecules/VitalsChips'
import { SearchBar } from '@/components/molecules/SearchBar'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { CustomModal } from '@/components/organisms/CustomModal'
import { DataTable } from '@/components/organisms/DataTable'
import { clock, dateTime, duration, isoTime, parseDate } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { useDebounced, useNow } from '@/lib/hooks'
import { call } from '@/services/api'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, openTreatment, scanQr, toast } from '@/stores/ui'
import { KabarWaModal } from '@/components/organisms/KabarWaModal'
import { LetterModal } from '@/components/organisms/LetterModal'
import type { Patient, PatientDetail, SchoolClass, Treatment, VolunteerLink } from '@/types'

type Tab = 'resting' | 'history' | 'patients'
const EMPTY_CLASSES: SchoolClass[] = []

export function PatientsPage() {
  const restLimit = useApp((s) => s.boot?.settings?.rest_limit_minutes ?? 120)
  const bootClasses = useApp((s) => s.boot?.classes)
  const classes = bootClasses ?? EMPTY_CLASSES
  const now = useNow(1000)

  const [tab, setTab] = useState<Tab>('resting')
  const [search, setSearch] = useState('')
  const qSearch = useDebounced(search, 180)
  const [filterClass, setFilterClass] = useState<number>(0)

  // Modals
  const [checkoutTarget, setCheckoutTarget] = useState<Treatment | null>(null)
  const [letterTarget, setLetterTarget] = useState<Treatment | null>(null)
  const [waTarget, setWaTarget] = useState<Treatment | null>(null)
  const [coMode, setCoMode] = useState<'now' | 'time' | 'duration'>('now')
  const [coTime, setCoTime] = useState(() => isoTime(new Date()))
  const [coDuration, setCoDuration] = useState<number | null>(30)

  const [patientModal, setPatientModal] = useState<Partial<Patient> | null>(null)
  const [detailId, setDetailId] = useState<number | null>(null)
  const [qrView, setQrView] = useState<Patient | null>(null)

  const resting = useQuery<Treatment[]>('treatment.list', { status: 'RESTING' })
  const history = useQuery<Treatment[]>('treatment.list', { search: qSearch, limit: 200 }, tab === 'history')
  const patients = useQuery<Patient[]>(
    'patient.list',
    { search: qSearch, class_id: filterClass || null },
    tab === 'patients',
  )
  const detail = useQuery<PatientDetail>('patient.detail', { id: detailId }, detailId !== null)
  // Data siswa dipakai ulang untuk pendaftaran relawan (tanpa input ulang dari nol).
  const volunteers = useQuery<VolunteerLink[]>('volunteer.list', {}, detailId !== null)

  const scanPatient = async () => {
    const found = await scanQr('Scan QR Kartu Pelajar', 'Jika belum terdaftar, profil pasien akan dibuka otomatis.')
    const code = found?.qr
    if (!code) return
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

  const doCheckout = async () => {
    if (!checkoutTarget) return
    const payload: Record<string, unknown> = { id: checkoutTarget.id }
    if (coMode === 'duration') payload.duration_minutes = coDuration ?? 0
    else if (coMode === 'time') {
      const day = checkoutTarget.check_in_at.slice(0, 10)
      payload.check_out_at = `${day}T${coTime}:00`
    }
    const res = await run('treatment.checkout', payload, `Pasien ${checkoutTarget.full_name} selesai istirahat`)
    if (res) setCheckoutTarget(null)
  }

  const removeTreatment = async (t: Treatment) => {
    const ok = await ask({
      title: 'Hapus kunjungan ini?',
      text: `Kunjungan ${t.full_name} akan dihapus dan stok obat yang terpakai akan dikembalikan ke batch asal.`,
      action: 'Hapus',
      danger: true,
    })
    if (ok) await run('treatment.delete', { id: t.id }, 'Kunjungan dihapus & stok dikembalikan')
  }

  const volunteerOf = (patientId: number) => (volunteers.data ?? []).find((v) => v.patient_id === patientId)

  /** Daftarkan siswa ini sebagai relawan memakai data yang sudah ada (nama & QR). */
  const addAsVolunteer = async () => {
    const p = detail.data?.patient
    if (!p) return
    const ok = await ask({
      title: `Daftarkan ${p.full_name} sebagai relawan?`,
      text: 'Nama dan QR kartu pelajar langsung dipakai. Kontak WhatsApp, jabatan, dan jadwal jaga bisa dilengkapi di halaman Jaga & Presensi.',
      action: 'Daftarkan',
    })
    if (!ok) return
    await run('volunteer.save', { patient_id: p.id }, `${p.full_name} terdaftar sebagai relawan`)
  }

  const savePatient = async () => {
    if (!patientModal?.full_name?.trim() || !patientModal.class_id) {
      toast('error', 'Nama lengkap dan kelas wajib diisi')
      return
    }
    const res = await run(
      'patient.save',
      {
        id: patientModal.id ?? null,
        full_name: patientModal.full_name.trim(),
        class_id: patientModal.class_id,
        qr_code: patientModal.qr_code?.trim() || null,
        allergies: patientModal.allergies?.trim() || null,
        emergency_contact: patientModal.emergency_contact?.trim() || null,
        wali_phone: patientModal.wali_phone?.trim() || null,
        blood_type: patientModal.blood_type?.trim() || null,
        medical_notes: patientModal.medical_notes?.trim() || null,
      },
      'Data siswa disimpan',
    )
    if (res) setPatientModal(null)
  }

  // Scan QR di dalam formulir: kalau kartu itu sudah terdaftar, langsung buka
  // profilnya untuk diedit; kalau belum, string QR dipakai untuk siswa baru.
  const scanIntoForm = async () => {
    const scanned = await scanQr('Scan QR Kartu Pelajar', 'Arahkan kamera ke QR pada kartu pelajar')
    const code = scanned?.qr
    if (!code) return
    const found = await call<Patient | null>('patient.by_qr', { qr: code })
    if (found) {
      setPatientModal({
        ...found,
        blood_type: found.blood_type ?? '',
        medical_notes: found.medical_notes ?? '',
        allergies: found.allergies ?? '',
        emergency_contact: found.emergency_contact ?? '',
      })
      toast('info', 'Siswa sudah terdaftar', `${found.full_name} · ${found.class_name} — data dibuka untuk diedit`)
      return
    }
    setPatientModal((p) => ({ ...p, qr_code: code }))
    toast('success', 'QR terpasang', 'Lengkapi nama dan kelas untuk menyimpan siswa baru')
  }

  const deletePatient = async (p: Patient) => {
    const ok = await ask({
      title: `Hapus ${p.full_name}?`,
      text: 'Data profil akan dinonaktifkan dan kode QR dilepas agar bisa dipakai ulang.',
      action: 'Hapus',
      danger: true,
    })
    if (ok) {
      const res = await run('patient.delete', { id: p.id }, 'Pasien dihapus')
      if (res && detailId === p.id) setDetailId(null)
    }
  }

  return (
    <div className="grid gap-5">
      {/* Aksi utama dalam banner kaca berdekor (Modern Floating Soft UI) */}
      <div className="mp-glass relative overflow-hidden rounded-2xl p-4">
        <CardTexture i={0} opacity="opacity-[0.14]" />
        <SoftBlob className="absolute -top-12 -right-10 size-36" />
        <CardDecor variant={5} className="absolute -right-4 -bottom-6 h-20 w-20 opacity-60 text-pmi-600" />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={QrCode} onClick={() => void scanPatient()}>
              Scan QR Kartu Pelajar
            </Button>
            <Button variant="secondary" icon={Plus} onClick={() => openTreatment({})}>
              Input Manual
            </Button>
          </div>
          <Button
            variant="soft"
            icon={UserPlus}
            onClick={() => setPatientModal({ full_name: '', class_id: classes[0]?.id ?? undefined })}
          >
            Tambah Siswa
          </Button>
        </div>
      </div>

      {/* Live resting alert banner at top */}
      {resting.data && resting.data.length > 0 && tab !== 'resting' && (
        <AlertBanner
          tone="pmi"
          icon={HeartPulse}
          title={`${resting.data.length} pasien sedang istirahat di UKS`}
          action={
            <Button size="sm" variant="secondary" onClick={() => setTab('resting')}>
              Lihat Timer
            </Button>
          }
        />
      )}

      <SegmentedTabs<Tab>
        label="Tampilan pasien"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'resting', label: `Sedang Istirahat (${resting.data?.length ?? 0})` },
          { value: 'history', label: 'Riwayat Kunjungan' },
          { value: 'patients', label: 'Data Pasien' },
        ]}
      />

      {tab === 'resting' && (
        <>
          {resting.loading ? (
            <SkeletonList rows={3} />
          ) : resting.data && resting.data.length > 0 ? (
            <div className="grid gap-4 md:grid-cols-2">
              {resting.data.map((t) => {
                // Jam masuk bisa saja tidak terbaca (data lama/Cloud): jangan sampai
                // timer menampilkan NaN dan peringatan durasi menyala palsu.
                const masuk = parseDate(t.check_in_at).getTime()
                const sec = Number.isFinite(masuk) ? Math.max(0, Math.floor((now - masuk) / 1000)) : 0
                const over = Number.isFinite(masuk) && sec / 60 > restLimit
                return (
                  <div
                    key={t.id}
                    className="mp-glass relative grid gap-3 overflow-hidden rounded-2xl p-4"
                  >
                    <CardTexture i={1} opacity="opacity-[0.12]" />
                    <SoftBlob tint={over ? 'bg-gradient-to-br from-warning-soft via-bg-subtle to-transparent' : 'bg-gradient-to-br from-pmi-100 via-pmi-50 to-transparent'} className="absolute -top-12 -right-8 size-28" />
                    <CardDecor variant={5} className="absolute -right-4 -bottom-6 h-20 w-20 opacity-60 text-pmi-600" />
                    <div className="relative flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <Avatar name={t.full_name} />
                        <div className="min-w-0">
                          <p className="truncate text-h3">{t.full_name}</p>
                          <p className="text-caption font-normal text-text-secondary">
                            {t.class_name} · Masuk {dateTime(t.check_in_at)}
                          </p>
                        </div>
                      </div>
                      <Badge tone={over ? 'warning' : 'pmi'} icon={Clock} className="tnum relative font-mono">
                        {clock(sec)}
                      </Badge>
                    </div>

                    {t.allergies && (
                      <div className="relative flex items-center gap-2 rounded-sm bg-danger-soft px-3 py-1.5 text-caption font-semibold text-danger">
                        <AlertTriangle size={14} />
                        Alergi: {t.allergies}
                      </div>
                    )}

                    {over && (
                      <div className="relative flex items-center gap-2 rounded-sm bg-warning-soft px-3 py-1.5 text-caption font-semibold text-warning">
                        <AlertTriangle size={14} />
                        Durasi melebihi batas {duration(restLimit)}! Periksa kondisi pasien.
                      </div>
                    )}

                    <div className="relative text-body">
                      <p className="font-semibold text-text-primary">{t.complaint}</p>
                      {t.action_note && <p className="text-caption font-normal text-text-secondary">{t.action_note}</p>}
                      {t.items_text && <p className="mt-1 text-caption text-info">Obat/alat: {t.items_text}</p>}
                      <VitalsChips t={t} className="mt-1.5" />
                    </div>

                    <div className="relative flex flex-wrap items-center gap-2 border-t border-border-subtle pt-3">
                      <Button
                        variant="primary"
                        size="sm"
                        icon={LogOut}
                        onClick={() => {
                          setCheckoutTarget(t)
                          setCoMode('now')
                          setCoTime(isoTime(new Date()))
                          setCoDuration(Math.max(1, Math.round(sec / 60)))
                        }}
                      >
                        Check-out
                      </Button>
                      <Button size="sm" variant="secondary" icon={Edit3} onClick={() => openTreatment({ edit: t })}>
                        Edit
                      </Button>
                      <Button size="sm" variant="secondary" icon={FileText} label="Buat Surat" onClick={() => setLetterTarget(t)}>
                        Surat
                      </Button>
                      <Button size="sm" variant="secondary" icon={MessageCircle} label="Kabar WA" onClick={() => setWaTarget(t)}>
                        Kabar WA
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        label="Hapus kunjungan"
                        onClick={() => void removeTreatment(t)}
                      />
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <EmptyState
              icon={HeartPulse}
              title="Ruang UKS sedang kosong"
              text="Scan QR kartu pelajar atau input manual untuk mencatat pasien yang masuk."
              action={
                <Button variant="primary" icon={QrCode} onClick={() => void scanPatient()}>
                  Scan QR Sekarang
                </Button>
              }
            />
          )}
        </>
      )}

      {(tab === 'history' || tab === 'patients') && (
        <div className="flex flex-wrap items-center gap-3">
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder={tab === 'history' ? 'Cari nama atau keluhan...' : 'Cari nama, kelas, atau kode QR...'}
            className="min-w-60 flex-1"
          />
          {tab === 'patients' && (
            <CustomSelect
              value={filterClass}
              onChange={setFilterClass}
              options={[{ value: 0, label: 'Semua Kelas' }, ...classes.map((c) => ({ value: c.id, label: c.name }))]}
              className="w-48"
            />
          )}
        </div>
      )}

      {tab === 'history' && history.loading && <SkeletonList rows={6} />}
      {tab === 'history' && !history.loading && (
        <DataTable<Treatment>
          rows={history.data ?? []}
          rowKey={(t) => t.id}
          empty={<EmptyState icon={Clock} title="Belum ada riwayat kunjungan" />}
          columns={[
            { key: 'time', header: 'Waktu Masuk', sortBy: (t) => t.check_in_at, render: (t) => <span className="tnum text-caption">{dateTime(t.check_in_at)}</span> },
            {
              key: 'name',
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
              header: 'Keluhan',
              render: (t) => (
                <div className="grid gap-1">
                  <span>{t.complaint}</span>
                  <VitalsChips t={t} />
                </div>
              ),
            },
            { key: 'items', header: 'Obat/Alat', hideMobile: true, render: (t) => <span className="text-caption text-text-secondary">{t.items_text ?? '-'}</span> },
            {
              key: 'dur',
              header: 'Durasi',
              align: 'right',
              render: (t) =>
                t.status === 'RESTING' ? (
                  <Badge tone="pmi">Istirahat</Badge>
                ) : (
                  <span className="tnum">{t.duration_minutes != null ? duration(t.duration_minutes) : '-'}</span>
                ),
            },
            {
              key: 'act',
              header: '',
              align: 'right',
              render: (t) => (
                <div className="flex justify-end gap-1">
                  <Button size="sm" variant="ghost" icon={FileText} label="Buat Surat" onClick={() => setLetterTarget(t)} />
                  <Button size="sm" variant="ghost" icon={MessageCircle} label="Kabar WA" onClick={() => setWaTarget(t)} />
                  <Button size="sm" variant="ghost" icon={Edit3} label="Edit" onClick={() => openTreatment({ edit: t })} />
                  <Button size="sm" variant="ghost" icon={Trash2} label="Hapus" onClick={() => void removeTreatment(t)} />
                </div>
              ),
            },
          ]}
          mobileCard={(t) => (
            <div className="mp-glass relative grid gap-2 overflow-hidden rounded-2xl p-4">
              <CardTexture i={2} opacity="opacity-[0.16]" />
              <CardDecor variant={1} className="absolute -right-3 -bottom-6 h-16 w-16 opacity-50 text-pmi-600" />
              <div className="relative">
                <VitalsChips t={t} />
              </div>
              <div className="relative flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold">{t.full_name}</p>
                  <p className="text-caption font-normal text-text-secondary">
                    {t.class_name} · {dateTime(t.check_in_at)}
                  </p>
                </div>
                <Badge tone={t.status === 'RESTING' ? 'pmi' : 'neutral'}>
                  {t.status === 'RESTING' ? 'Istirahat' : duration(t.duration_minutes ?? 0)}
                </Badge>
              </div>
              <p className="relative">{t.complaint}</p>
              {t.items_text && <p className="relative text-caption text-info">{t.items_text}</p>}
            </div>
          )}
        />
      )}

      {tab === 'patients' && patients.loading && <SkeletonList rows={6} />}
      {tab === 'patients' && !patients.loading && (
        <DataTable<Patient>
          rows={patients.data ?? []}
          rowKey={(p) => p.id}
          onRowClick={(p) => setDetailId(p.id)}
          empty={<EmptyState icon={UserPlus} title="Belum ada data pasien" />}
          columns={[
            {
              key: 'name',
              header: 'Nama Lengkap',
              sortBy: (p) => p.full_name,
              render: (p) => (
                <div className="flex items-center gap-3">
                  <Avatar name={p.full_name} className="size-8 text-caption" />
                  <span className="font-semibold">{p.full_name}</span>
                </div>
              ),
            },
            { key: 'class', header: 'Kelas', sortBy: (p) => p.class_name, render: (p) => <Badge tone="neutral">{p.class_name}</Badge> },
            {
              key: 'allergy',
              header: 'Alergi',
              render: (p) => (p.allergies ? <Badge tone="danger">{p.allergies}</Badge> : <span className="text-text-muted">-</span>),
            },
            {
              key: 'qr',
              header: 'QR Kartu',
              hideMobile: true,
              render: (p) => (p.qr_code ? <code className="font-mono text-caption">{p.qr_code}</code> : <span className="text-text-muted">-</span>),
            },
            {
              key: 'act',
              header: '',
              align: 'right',
              render: (p) => (
                <div className="flex justify-end gap-1" onClick={(e) => e.stopPropagation()}>
                  <Button size="sm" variant="soft" onClick={() => openTreatment({ patient: p })}>
                    Berobat
                  </Button>
                  <Button size="sm" variant="ghost" icon={QrCode} label="Tampilkan QR" onClick={() => setQrView(p)} />
                  <Button size="sm" variant="ghost" icon={Edit3} label="Edit pasien" onClick={() => setPatientModal(p)} />
                </div>
              ),
            },
          ]}
          mobileCard={(p) => (
            <div
              onClick={() => setDetailId(p.id)}
              className="mp-glass relative grid gap-2 overflow-hidden rounded-2xl p-4"
            >
              <CardTexture i={0} opacity="opacity-[0.16]" />
              <SoftBlob className="absolute -top-10 -right-8 size-24" />
              <CardDecor variant={0} className="absolute -right-3 -bottom-6 h-16 w-16 opacity-50 text-pmi-600" />
              <div className="relative flex items-center justify-between gap-2">
                <div className="flex min-w-0 items-center gap-3">
                  <Avatar name={p.full_name} />
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{p.full_name}</p>
                    <p className="text-caption font-normal text-text-secondary">{p.class_name}</p>
                  </div>
                </div>
                <div className="flex items-center gap-1">
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Edit3}
                    label="Edit"
                    onClick={(e) => {
                      e.stopPropagation()
                      setPatientModal(p)
                    }}
                  />
                  <Button
                    size="sm"
                    variant="soft"
                    onClick={(e) => {
                      e.stopPropagation()
                      openTreatment({ patient: p })
                    }}
                  >
                    Berobat
                  </Button>
                </div>
              </div>
              {p.allergies && <Badge tone="danger">Alergi: {p.allergies}</Badge>}
            </div>
          )}
        />
      )}

      {/* Checkout modal */}
      <CustomModal
        open={!!checkoutTarget}
        onClose={() => setCheckoutTarget(null)}
        title="Check-out Pasien"
        description={checkoutTarget ? `${checkoutTarget.full_name} · Masuk ${dateTime(checkoutTarget.check_in_at)}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCheckoutTarget(null)}>
              Batal
            </Button>
            <Button variant="primary" onClick={() => void doCheckout()}>
              Konfirmasi Keluar
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <div className="flex flex-wrap gap-2">
            {[
              { id: 'now', label: 'Sekarang' },
              { id: 'time', label: 'Koreksi Jam' },
              { id: 'duration', label: 'Koreksi Durasi' },
            ].map((m) => (
              <Button
                key={m.id}
                size="sm"
                variant={coMode === m.id ? 'soft' : 'secondary'}
                onClick={() => setCoMode(m.id as 'now' | 'time' | 'duration')}
              >
                {m.label}
              </Button>
            ))}
          </div>
          {coMode === 'time' && <CustomTimePicker label="Jam Keluar" value={coTime} onChange={setCoTime} step={1} />}
          {coMode === 'duration' && (
            <NumberInput label="Total Durasi Istirahat (menit)" value={coDuration} onChange={setCoDuration} />
          )}
        </div>
      </CustomModal>

      {/* Patient Add/Edit Modal */}
      <CustomModal
        open={!!patientModal}
        onClose={() => setPatientModal(null)}
        title={patientModal?.id ? 'Edit Data Siswa' : 'Tambah Siswa'}
        size="md"
        footer={
          <>
            {patientModal?.id && (
              <Button variant="danger" icon={Trash2} onClick={() => void deletePatient(patientModal as Patient)}>
                Hapus
              </Button>
            )}
            <Button variant="secondary" onClick={() => setPatientModal(null)}>
              Batal
            </Button>
            <Button variant="primary" onClick={() => void savePatient()}>
              Simpan
            </Button>
          </>
        }
      >
        {patientModal && (
          <div className="grid gap-4">
            <CustomInput
              label="Nama Lengkap"
              required
              value={patientModal.full_name ?? ''}
              onChange={(v) => setPatientModal((p) => ({ ...p, full_name: v }))}
            />
            <CustomSelect
              label="Kelas"
              required
              search
              value={patientModal.class_id ?? null}
              onChange={(v) => setPatientModal((p) => ({ ...p, class_id: v }))}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
            />
            <div className="flex items-end gap-2">
              <CustomInput
                label="Kode QR Kartu Pelajar (opsional)"
                value={patientModal.qr_code ?? ''}
                onChange={(v) => setPatientModal((p) => ({ ...p, qr_code: v }))}
                mono
                className="min-w-0 flex-1"
              />
              <Button variant="secondary" icon={QrCode} onClick={() => void scanIntoForm()}>
                Scan
              </Button>
            </div>
            <CustomInput
              label="Riwayat Alergi Obat"
              value={patientModal.allergies ?? ''}
              onChange={(v) => setPatientModal((p) => ({ ...p, allergies: v }))}
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomSelect
                label="Golongan Darah (opsional)"
                value={patientModal.blood_type ?? ''}
                onChange={(v) => setPatientModal((p) => ({ ...p, blood_type: v }))}
                options={[
                  { value: '', label: 'Belum diketahui' },
                  { value: 'A', label: 'A' },
                  { value: 'B', label: 'B' },
                  { value: 'AB', label: 'AB' },
                  { value: 'O', label: 'O' },
                ]}
              />
              <CustomInput
                label="Kontak Darurat / Wali Kelas"
                value={patientModal.emergency_contact ?? ''}
                onChange={(v) => setPatientModal((p) => ({ ...p, emergency_contact: v }))}
              />

            <CustomInput
              label="WhatsApp Orang Tua / Wali (opsional)"
              placeholder="Contoh: 0812xxxx — dipakai fitur Kabar Cepat"
              value={patientModal.wali_phone ?? ''}
              onChange={(v) => setPatientModal((d) => ({ ...d, wali_phone: v }))}
              inputMode="tel"
            />
            </div>
            <CustomTextarea
              label="Catatan Medis"
              hint="Riwayat penyakit, kondisi khusus, atau catatan lain yang perlu diketahui petugas UKS."
              value={patientModal.medical_notes ?? ''}
              onChange={(v) => setPatientModal((p) => ({ ...p, medical_notes: v }))}
            />
          </div>
        )}
      </CustomModal>

      {/* Patient Detail */}
      <CustomModal
        open={detailId !== null}
        onClose={() => setDetailId(null)}
        title={detail.data?.patient.full_name ?? 'Detail Pasien'}
        description={detail.data ? `${detail.data.patient.class_name}` : ''}
        size="md"
        footer={
          detail.data && (
            <>
              {volunteerOf(detail.data.patient.id) ? (
                <Badge tone="success">Relawan aktif</Badge>
              ) : (
                <Button variant="secondary" icon={UserPlus} onClick={() => void addAsVolunteer()}>
                  Jadi Relawan
                </Button>
              )}
              <Button
                variant="secondary"
                icon={Edit3}
                onClick={() => {
                  setPatientModal(detail.data!.patient)
                  setDetailId(null)
                }}
              >
                Edit Siswa
              </Button>
              <Button variant="secondary" icon={QrCode} onClick={() => setQrView(detail.data!.patient)}>
                QR Sementara
              </Button>
              <Button variant="primary" icon={Plus} onClick={() => openTreatment({ patient: detail.data!.patient })}>
                Catat Berobat
              </Button>
            </>
          )
        }
      >
        {detail.data && (
          <div className="grid gap-4">
            {detail.data.patient.allergies && (
              <AlertBanner tone="danger" icon={AlertTriangle} title="Alergi Obat">
                {detail.data.patient.allergies}
              </AlertBanner>
            )}
            <div className="grid gap-1 text-caption">
              <p>
                <span className="text-text-secondary">Kontak darurat:</span>{' '}
                <strong>{detail.data.patient.emergency_contact || '-'}</strong>
              </p>
              <p>
                <span className="text-text-secondary">Kode QR:</span>{' '}
                <code className="font-mono select-all">{detail.data.patient.qr_code || '-'}</code>
              </p>
            </div>
            <div className="grid gap-2">
              <p className="text-h3">Riwayat Kunjungan ({detail.data.treatments.length})</p>
              {detail.data.treatments.length ? (
                <ul className="grid gap-2">
                  {detail.data.treatments.map((t) => (
                    <li key={t.id} className="rounded-md border border-border-subtle bg-bg-subtle p-3">
                      <div className="flex items-center justify-between gap-2">
                        <p className="font-semibold">{t.complaint}</p>
                        <span className="tnum text-caption text-text-secondary">{dateTime(t.check_in_at)}</span>
                      </div>
                      {t.action_note && <p className="text-caption text-text-secondary">{t.action_note}</p>}
                      {t.items_text && <p className="mt-1 text-caption text-info">{t.items_text}</p>}
                      <VitalsChips t={t} className="mt-1.5" />
                      <div className="mt-2 flex justify-end">
                        <Button size="sm" variant="ghost" icon={Edit3} label="Edit riwayat" onClick={() => openTreatment({ edit: t })} />
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-caption text-text-muted">Belum pernah berobat di UKS.</p>
              )}
            </div>
          </div>
        )}
      </CustomModal>

      {/* Temp QR card viewer */}
      <CustomModal
        open={!!qrView}
        onClose={() => setQrView(null)}
        title="QR Kartu Pasien"
        description={qrView ? `${qrView.full_name} · ${qrView.class_name}` : ''}
        size="sm"
      >
        {qrView && (
          <div className="grid justify-items-center gap-3 py-2">
            <div className="rounded-xl border border-border-subtle bg-white p-4">
              <QrImage value={qrView.qr_code || `MEDPRO-PATIENT-${qrView.id}`} className="size-48" />
            </div>
            <code className="font-mono text-caption select-all text-text-secondary">
              {qrView.qr_code || `MEDPRO-PATIENT-${qrView.id}`}
            </code>
          </div>
        )}
      </CustomModal>
      {letterTarget && (
        <LetterModal
          treatmentId={letterTarget.id}
          onClose={() => {
            setLetterTarget(null)
          }}
        />
      )}

      {waTarget && (
        <KabarWaModal
          treatment={waTarget}
          onClose={() => {
            setWaTarget(null)
          }}
        />
      )}
    </div>
  )
}
