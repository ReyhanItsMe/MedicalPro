import { AlertTriangle, Plus, QrCode, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { CustomToggle } from '@/components/atoms/CustomToggle'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomMultiSelect } from '@/components/molecules/CustomMultiSelect'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { NumericStepper } from '@/components/molecules/NumericStepper'
import { Shake } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { isoNow } from '@/lib/format'
import { formatQty } from '@/lib/units'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { closeTreatment, scanQr, toast, useUi } from '@/stores/ui'
import type { Item, Patient, Stats, Triage, Volunteer } from '@/types'
import { CustomModal } from '../CustomModal'

interface PickedItem {
  item_id: number
  qty: number
}

export function TreatmentForm() {
  const draft = useUi((s) => s.treatment)
  const bootClasses = useApp((s) => s.boot?.classes)
  const classes = useMemo(() => bootClasses ?? [], [bootClasses])
  const play = useSfx()

  const patients = useQuery<Patient[]>('patient.list', { search: '' }, !!draft)
  const inventory = useQuery<Item[]>('item.list', {}, !!draft)
  const volunteers = useQuery<Volunteer[]>('volunteer.list', {}, !!draft)
  // Kapasitas UKS: peringatan sedang/tinggi, tetapi kunjungan tetap boleh dicatat.
  const live = useQuery<Stats>('stats.summary', {}, !!draft)

  const [mode, setMode] = useState<'existing' | 'new'>('existing')
  const [patientId, setPatientId] = useState<number | null>(null)
  const [fullName, setFullName] = useState('')
  const [classId, setClassId] = useState<number | null>(null)
  const [qrCode, setQrCode] = useState('')
  const [allergies, setAllergies] = useState('')
  const [emergency, setEmergency] = useState('')
  const [waliWa, setWaliWa] = useState('')

  const [complaint, setComplaint] = useState('')
  const [actionNote, setActionNote] = useState('')
  const [rest, setRest] = useState(true)
  const [picked, setPicked] = useState<PickedItem[]>([])
  const [addItemId, setAddItemId] = useState<number | null>(null)

  // Tanda vital & relawan penanganan (fitur rekam medis lanjutan)
  const [spo2, setSpo2] = useState('')
  const [bp, setBp] = useState('')
  const [pulse, setPulse] = useState('')
  const [temperature, setTemperature] = useState('')
  const [respiration, setRespiration] = useState('')
  const [triage, setTriage] = useState<Triage | null>(null)
  const [referral, setReferral] = useState('')
  const [vitalsNote, setVitalsNote] = useState('')
  const [handlers, setHandlers] = useState<number[]>([])

  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!draft) return
    setErrors({})
    setPicked([])
    setAddItemId(null)
    if (draft.edit) {
      setMode('existing')
      setPatientId(draft.edit.patient_id)
      setComplaint(draft.edit.complaint)
      setActionNote(draft.edit.action_note ?? '')
      setRest(draft.edit.status === 'RESTING')
      setSpo2(draft.edit.spo2?.toString() ?? '')
      setBp(
        draft.edit.systolic || draft.edit.diastolic
          ? `${draft.edit.systolic ?? ''}/${draft.edit.diastolic ?? ''}`
          : '',
      )
      setPulse(draft.edit.pulse?.toString() ?? '')
      setTemperature(draft.edit.temperature?.toString() ?? '')
      setRespiration(draft.edit.respiration?.toString() ?? '')
      setTriage(draft.edit.triage)
      setReferral(draft.edit.referral ?? '')
      setVitalsNote(draft.edit.vitals_note ?? '')
      setHandlers(
        (draft.edit.handler_ids ?? '')
          .split(',')
          .map((v) => Number(v))
          .filter((v) => Number.isFinite(v) && v > 0),
      )
    } else if (draft.patient) {
      setMode('existing')
      setPatientId(draft.patient.id)
      setComplaint('')
      setActionNote('')
      setRest(true)
    } else if (draft.qr) {
      setMode('new')
      setPatientId(null)
      setFullName('')
      setClassId(classes[0]?.id ?? null)
      setQrCode(draft.qr)
      setAllergies('')
      setEmergency('')
      setComplaint('')
      setActionNote('')
      setRest(true)
    } else {
      setMode('existing')
      setPatientId(null)
      setFullName('')
      setClassId(classes[0]?.id ?? null)
      setQrCode('')
      setAllergies('')
      setEmergency('')
      setComplaint('')
      setActionNote('')
      setRest(true)
    }
    if (!draft.edit) {
      setSpo2('')
      setBp('')
      setPulse('')
      setTemperature('')
      setRespiration('')
      setTriage(null)
      setReferral('')
      setVitalsNote('')
      setHandlers([])
    }
  }, [draft, classes])

  const selectedPatient = useMemo(
    () => patients.data?.find((p) => p.id === patientId) ?? draft?.patient ?? null,
    [patients.data, patientId, draft?.patient],
  )

  const activeAllergy = draft?.edit
    ? draft.edit.allergies
    : mode === 'existing'
      ? selectedPatient?.allergies
      : allergies.trim()

  const usableOptions = useMemo(
    () =>
      (inventory.data ?? [])
        .filter((i) => i.usable > 0 && !picked.some((p) => p.item_id === i.id))
        .map((i) => ({
          value: i.id,
          label: i.name,
          hint: `${formatQty(i.usable, i.unit)} siap pakai`,
        })),
    [inventory.data, picked],
  )

  const addItem = () => {
    if (!addItemId) return
    setPicked((prev) => [...prev, { item_id: addItemId, qty: 1 }])
    setAddItemId(null)
  }

  const scanForNew = async () => {
    const found = await scanQr('Scan QR Kartu Pelajar', 'String QR akan disimpan mentah apa adanya.')
    if (found) setQrCode(found.qr)
  }

  /** Teks dari input diubah menjadi angka (null bila kosong) agar kontrak Rust tetap bersih. */
  const num = (raw: string): number | null => {
    const v = Number(raw.replace(',', '.'))
    return raw.trim() !== '' && Number.isFinite(v) ? v : null
  }

  const vitalsPayload = {
    spo2: num(spo2),
    systolic: num((bp.split('/')[0] ?? '').trim()),
    diastolic: num((bp.split('/')[1] ?? '').trim()),
    pulse: num(pulse),
    temperature: num(temperature),
    respiration: num(respiration),
    triage,
    referral: referral.trim() || null,
    vitals_note: vitalsNote.trim() || null,
    handlers,
  }

  const submit = async () => {
    const err: Record<string, string> = {}
    if (!draft?.edit) {
      if (mode === 'existing' && !patientId) err.patient = 'Pilih pasien terlebih dahulu'
      if (mode === 'new') {
        if (!fullName.trim()) err.fullName = 'Nama lengkap wajib diisi'
        if (!classId) err.classId = 'Kelas wajib dipilih dari daftar kelas'
      }
    }
    if (!complaint.trim()) err.complaint = 'Keluhan pasien wajib diisi'
    setErrors(err)
    if (Object.keys(err).length) {
      play('error')
      setShake((n) => n + 1)
      return
    }

    setBusy(true)
    if (draft?.edit) {
      const res = await run(
        'treatment.update',
        {
          id: draft.edit.id,
          complaint: complaint.trim(),
          action_note: actionNote.trim() || null,
          items: picked,
          ...vitalsPayload,
        },
        'Catatan kunjungan diperbarui',
      )
      setBusy(false)
      if (res) closeTreatment()
      return
    }

    const payload: Record<string, unknown> = {
      complaint: complaint.trim(),
      action_note: actionNote.trim() || null,
      check_in_at: isoNow(),
      rest,
      items: picked,
      ...vitalsPayload,
    }
    if (mode === 'existing') {
      payload.patient_id = patientId
    } else {
      payload.patient = {
        full_name: fullName.trim(),
        class_id: classId,
        qr_code: qrCode.trim() || null,
        allergies: allergies.trim() || null,
        emergency_contact: emergency.trim() || null,
        wali_phone: waliWa.trim() || null,
      }
    }
    if (rest && live.data?.capacity && live.data.capacity.occupied + 1 > live.data.capacity.limit) {
      toast(
        'warning',
        `Kapasitas UKS terlewati (${live.data.capacity.occupied + 1}/${live.data.capacity.limit})`,
        'Kunjungan tetap dicatat. Siapkan rujukan bila kondisi pasien memburuk.',
      )
    }
    const res = await run('treatment.create', payload, rest ? 'Pasien masuk ruang UKS' : 'Kunjungan dicatat')
    setBusy(false)
    if (res) closeTreatment()
  }

  return (
    <CustomModal
      open={!!draft}
      onClose={closeTreatment}
      title={draft?.edit ? 'Edit Kunjungan' : 'Catat Pasien & Berobat'}
      description={
        draft?.edit
          ? `${draft.edit.full_name} · ${draft.edit.class_name}`
          : draft?.qr
            ? 'Kartu QR belum terdaftar — lengkapi profil pasien sekali saja.'
            : 'Pemakaian obat otomatis memotong stok batch terdekat (FEFO).'
      }
      size="lg"
      footer={
        <>
          <Button variant="secondary" onClick={closeTreatment}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {draft?.edit ? 'Simpan Perubahan' : rest ? 'Masuk & Istirahat' : 'Simpan Kunjungan'}
          </Button>
        </>
      }
    >
      <Shake trigger={shake} className="grid gap-4">
        {!draft?.edit && (
          <div className="flex flex-wrap gap-2">
            <Button
              size="sm"
              variant={mode === 'existing' ? 'soft' : 'secondary'}
              onClick={() => setMode('existing')}
            >
              Pasien Terdaftar
            </Button>
            <Button
              size="sm"
              variant={mode === 'new' ? 'soft' : 'secondary'}
              onClick={() => setMode('new')}
            >
              + Pasien Baru
            </Button>
          </div>
        )}

        {!draft?.edit && mode === 'existing' && (
          <CustomSelect
            label="Pilih Pasien"
            required
            search
            placeholder="Cari nama atau kelas pasien..."
            value={patientId}
            onChange={setPatientId}
            error={errors.patient}
            options={(patients.data ?? []).map((p) => ({
              value: p.id,
              label: p.full_name,
              hint: p.allergies ? `${p.class_name} · Alergi: ${p.allergies}` : p.class_name,
            }))}
          />
        )}

        {!draft?.edit && mode === 'new' && (
          <div className="grid gap-4 rounded-lg border border-border-subtle bg-bg-subtle p-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomInput
                label="Nama Lengkap"
                required
                placeholder="Nama siswa / pasien"
                value={fullName}
                onChange={setFullName}
                error={errors.fullName}
              />
              <CustomSelect
                label="Kelas"
                required
                search
                placeholder="Pilih kelas"
                value={classId}
                onChange={setClassId}
                error={errors.classId}
                empty="Tambahkan kelas di Pengaturan terlebih dahulu"
                options={classes.map((c) => ({ value: c.id, label: c.name }))}
              />
            </div>

            <div className="flex items-end gap-2">
              <CustomInput
                label="Kode QR Kartu Pelajar (opsional)"
                placeholder="NIS, URL, angka, atau teks mentah"
                value={qrCode}
                onChange={setQrCode}
                mono
                className="min-w-0 flex-1"
              />
              <Button variant="secondary" icon={QrCode} onClick={() => void scanForNew()}>
                Scan
              </Button>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <CustomInput
                label="Riwayat Alergi Obat (opsional)"
                placeholder="Contoh: Paracetamol, penisilin"
                value={allergies}
                onChange={setAllergies}
              />
              <CustomInput
                label="Kontak Darurat / Wali Kelas"
                placeholder="Contoh: 0812xxxx / Bu Sari"
                value={emergency}
                onChange={setEmergency}
              />
            </div>
            <CustomInput
              label="WhatsApp Orang Tua / Wali (opsional)"
              placeholder="Dipakai fitur Kabar Cepat & surat izin pulang"
              value={waliWa}
              onChange={setWaliWa}
              inputMode="tel"
            />
          </div>
        )}

        {live.data?.capacity && live.data.capacity.level !== 'OK' && (
          <AlertBanner
            tone={live.data.capacity.level === 'HIGH' ? 'danger' : 'warning'}
            icon={AlertTriangle}
            title={
              live.data.capacity.level === 'HIGH'
                ? `Kapasitas UKS terlampaui (${live.data.capacity.occupied}/${live.data.capacity.limit})`
                : `Ruang UKS hampir penuh (${live.data.capacity.occupied}/${live.data.capacity.limit})`
            }
          >
            Pasien tetap bisa dicatat. Pertimbangkan memulangkan pasien yang sudah membaik atau merujuk kasus berat.
          </AlertBanner>
        )}

        {activeAllergy && (
          <AlertBanner tone="danger" icon={AlertTriangle} title="PERINGATAN ALERGI OBAT">
            Pasien memiliki riwayat alergi: <strong>{activeAllergy}</strong>. Periksa kembali sebelum memberikan obat.
          </AlertBanner>
        )}

        <CustomInput
          label="Keluhan Pasien"
          required
          placeholder="Contoh: Pusing, demam, luka gores saat olahraga"
          value={complaint}
          onChange={setComplaint}
          error={errors.complaint}
        />

        <CustomTextarea
          label="Tindakan Petugas / Catatan (opsional)"
          placeholder="Contoh: Kompres hangat, ukur suhu 38°C, beri air mineral."
          value={actionNote}
          onChange={setActionNote}
          rows={2}
        />

        {/* Tanda vital: oximeter, tensimeter, termometer */}
        <div className="grid gap-3 rounded-lg border border-border-subtle p-4">
          <div>
            <p className="text-h3">Tanda Vital (opsional)</p>
            <p className="text-caption font-normal text-text-secondary">
              Isi bila diukur. Angka masuk ke riwayat & statistik sehingga kondisi memburuk bisa ditindak.
            </p>
          </div>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <CustomInput
              label="SpO₂ (%)"
              inputMode="numeric"
              placeholder="98"
              value={spo2}
              onChange={setSpo2}
              hint="Normal 95–100"
            />
            <CustomInput
              label="Tekanan Darah"
              inputMode="numeric"
              placeholder="120/80"
              value={bp}
              onChange={setBp}
              hint="Sistolik/diastolik"
            />
            <CustomInput label="Denyut Nadi" inputMode="numeric" placeholder="88" value={pulse} onChange={setPulse} hint="bpm" />
            <CustomInput
              label="Suhu (°C)"
              inputMode="decimal"
              placeholder="36.8"
              value={temperature}
              onChange={setTemperature}
            />
            <CustomInput label="Laju Napas" inputMode="numeric" placeholder="18" value={respiration} onChange={setRespiration} hint="x/menit" />
            <CustomSelect<Triage>
              label="Tingkat Kegawatan"
              placeholder="Tidak dinilai"
              value={triage}
              onChange={setTriage}
              options={[
                { value: 'RINGAN', label: 'Ringan — cukup ditangani di UKS' },
                { value: 'SEDANG', label: 'Sedang — perlu pemantauan ketat' },
                { value: 'BERAT', label: 'Berat — pertimbangkan rujukan' },
              ]}
            />
          </div>

          {num(spo2) !== null && (num(spo2) as number) < 94 && (
            <AlertBanner tone="danger" icon={AlertTriangle} title="Saturasi oksigen rendah">
              SpO₂ {spo2}% di bawah 94% — beri oksigen, pantau pernapasan, dan siapkan rujukan.
            </AlertBanner>
          )}
          {triage === 'BERAT' && (
            <AlertBanner tone="danger" icon={AlertTriangle} title="Kegawatan berat">
              Hubungi pembimbing / kontak darurat dan siapkan rujukan ke fasilitas kesehatan terdekat.
            </AlertBanner>
          )}

          <CustomTextarea
            label="Catatan Tanda Vital"
            placeholder="Contoh: awalnya hanya pusing, lalu sesak napas; SpO₂ turun ke 91%."
            value={vitalsNote}
            onChange={setVitalsNote}
            rows={2}
          />
          <CustomInput
            label="Rujukan / Tindak Lanjut"
            placeholder="Contoh: dirujuk ke Puskesmas, disarankan periksa dokter"
            value={referral}
            onChange={setReferral}
          />
        </div>

        {/* Relawan penanganan: bisa bergantian shift pagi/siang */}
        <div className="grid gap-3 rounded-lg border border-border-subtle p-4">
          <div>
            <p className="text-h3">Relawan Penanganan</p>
            <p className="text-caption font-normal text-text-secondary">
              Boleh lebih dari satu bila shift bergantian. Kosongkan bila belum ditentukan.
            </p>
          </div>
          <CustomMultiSelect<number>
            label="Pilih Relawan"
            placeholder="Belum ditentukan"
            value={handlers}
            onChange={setHandlers}
            options={(volunteers.data ?? []).map((v) => ({
              value: v.id,
              label: v.full_name,
              hint: [v.role_title, v.grade_level].filter(Boolean).join(' · ') || 'Relawan',
            }))}
          />
        </div>

        {!draft?.edit && (
          <div className="rounded-lg border border-border-subtle bg-bg-subtle px-4 py-2">
            <CustomToggle
              checked={rest}
              onChange={setRest}
              label="Istirahat di UKS (mulai timer)"
              hint="Nonaktifkan jika pasien langsung kembali ke kelas setelah ditangani."
            />
          </div>
        )}

        {/* Inventory usage */}
        <div className="grid gap-3 rounded-lg border border-border-subtle p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-h3">
              {draft?.edit ? 'Tambah Pemakaian Obat / Alat' : 'Pemakaian Obat / Alat'}
            </p>
            {draft?.edit?.items_text && <Badge tone="info">Sebelumnya: {draft.edit.items_text}</Badge>}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <CustomSelect
              label="Pilih dari Inventaris"
              placeholder="Pilih obat / alat P3K..."
              search
              value={addItemId}
              onChange={setAddItemId}
              options={usableOptions}
              empty="Tidak ada stok siap pakai"
              className="min-w-52 flex-1"
            />
            <Button variant="soft" icon={Plus} disabled={!addItemId} onClick={addItem}>
              Tambah
            </Button>
          </div>

          {picked.length > 0 && (
            <ul className="grid gap-2">
              {picked.map((p) => {
                const info = inventory.data?.find((i) => i.id === p.item_id)
                if (!info) return null
                return (
                  <li
                    key={p.item_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-bg-subtle px-3 py-2"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold">{info.name}</p>
                      <p className="tnum text-caption font-normal text-text-secondary">
                        Tersedia {formatQty(info.usable, info.unit)} (FEFO otomatis)
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <NumericStepper
                        label={`Jumlah ${info.name}`}
                        value={p.qty}
                        min={1}
                        max={info.usable}
                        onChange={(qty) =>
                          setPicked((prev) => prev.map((x) => (x.item_id === p.item_id ? { ...x, qty } : x)))
                        }
                      />
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Trash2}
                        label={`Hapus ${info.name}`}
                        onClick={() => setPicked((prev) => prev.filter((x) => x.item_id !== p.item_id))}
                      />
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>
      </Shake>
    </CustomModal>
  )
}
