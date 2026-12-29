import {
  ArrowLeft,
  Building2,
  CalendarClock,
  Cloud,
  CloudOff,
  Hourglass,
  KeyRound,
  LogIn,
  LogOut,
  MonitorSmartphone,
  RefreshCw,
  Search,
  Stethoscope,
  UserPlus,
  Users,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { EmptyState } from '@/components/molecules/EmptyState'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { StatCard } from '@/components/molecules/StatCard'
import { AuthTemplate } from '@/components/templates/AuthTemplate'
import { currentPlatform, deviceName } from '@/services/cloud'
import type { CloudPlatform, CloudTier } from '@/services/cloud'
import {
  aktifkanLisensi,
  buatSekolah,
  daftar,
  daftarkanPerangkat,
  gabungSekolah,
  keluar,
  loadCloud,
  masuk,
  startCloud,
  tambahKelas,
  tambahKunjungan,
  tambahPasien,
  useCloud,
} from '@/stores/cloud'
import { closeCloud, toast } from '@/stores/ui'

type Tab = 'ringkasan' | 'pasien' | 'kunjungan' | 'perangkat' | 'akun'

const LEVELS = ['SD', 'SMP', 'SMA', 'SMK', 'KULIAH'] as const
const PLATFORMS: CloudPlatform[] = ['ANDROID', 'WINDOWS', 'LINUX', 'MACOS', 'WEB']
const TRIAGE = ['RINGAN', 'SEDANG', 'BERAT'] as const

const TABS: { value: Tab; label: string }[] = [
  { value: 'ringkasan', label: 'Ringkasan' },
  { value: 'pasien', label: 'Pasien' },
  { value: 'kunjungan', label: 'Kunjungan' },
  { value: 'perangkat', label: 'Perangkat' },
  { value: 'akun', label: 'Akun' },
]

const waktu = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) : '—'

const hariIni = (iso: string) => new Date(iso).toDateString() === new Date().toDateString()

const ErrorBanner = () => {
  const error = useCloud((s) => s.error)
  if (!error) return null
  return (
    <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger" role="alert">
      {error}
    </p>
  )
}

const InfoBanner = ({ text }: { text: string }) => (
  <p className="rounded-md bg-info-soft px-3 py-2 text-caption font-medium text-info">{text}</p>
)

/* ------------------------------------------------------------ gerbang login */

function LoginGate({ onBack }: { onBack: () => void }) {
  const loading = useCloud((s) => s.loading)
  const [mode, setMode] = useState<'masuk' | 'daftar'>('masuk')
  const [email, setEmail] = useState('')
  const [pw, setPw] = useState('')
  const [pw2, setPw2] = useState('')
  const [localErr, setLocalErr] = useState<string | null>(null)

  const submit = async () => {
    setLocalErr(null)
    if (!email.includes('@')) return setLocalErr('Email tidak valid.')
    if (pw.length < 6) return setLocalErr('Password minimal 6 karakter.')
    if (mode === 'daftar' && pw !== pw2) return setLocalErr('Ulangi password belum sama.')
    try {
      if (mode === 'masuk') await masuk(email, pw)
      else await daftar(email, pw)
      toast('success', mode === 'masuk' ? 'Masuk cloud berhasil' : 'Akun cloud dibuat')
    } catch {
      /* pesan sudah masuk store */
    }
  }

  return (
    <AuthTemplate>
      <div className="grid gap-4">
        <button
          type="button"
          onClick={onBack}
          className="flex w-fit items-center gap-1 text-caption font-semibold text-text-secondary"
        >
          <ArrowLeft size={16} /> Kembali
        </button>

        <div>
          <h2 className="text-h1">Akses Online MedicalPro</h2>
          <p className="mt-1 text-text-secondary">
            Masuk dengan akun sekolah (email) agar perangkat ini bisa membuka data UKS lewat internet —
            tanpa Akun Pusat dan tanpa harus satu WiFi.
          </p>
        </div>

        <SegmentedTabs
          label="Mode akun cloud"
          value={mode}
          onChange={(v) => {
            setMode(v)
            setLocalErr(null)
          }}
          tabs={[
            { value: 'masuk', label: 'Masuk' },
            { value: 'daftar', label: 'Daftar akun' },
          ]}
        />

        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <CustomInput
            label="Email"
            type="email"
            placeholder="namasekolah@sch.id"
            value={email}
            onChange={setEmail}
            required
          />
          <CustomInput label="Password" type="password" value={pw} onChange={setPw} required />
          {mode === 'daftar' && (
            <CustomInput label="Ulangi Password" type="password" value={pw2} onChange={setPw2} required />
          )}
          <ErrorBanner />
          {localErr && (
            <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
          )}
          <Button type="submit" variant="primary" icon={LogIn} loading={loading} className="w-full">
            {mode === 'masuk' ? 'Masuk ke Cloud' : 'Buat Akun Cloud'}
          </Button>
        </form>

        <InfoBanner text="Akses Online memakai internet. Data lokal di perangkat ini tidak terpengaruh." />
      </div>
    </AuthTemplate>
  )
}

/* --------------------------------------------------- gerbang sekolah cloud */

function SchoolGate() {
  const loading = useCloud((s) => s.loading)
  const [mode, setMode] = useState<'gabung' | 'baru'>('gabung')
  const [code, setCode] = useState('')
  const [name, setName] = useState('')
  const [level, setLevel] = useState<string>('SMK')
  const [city, setCity] = useState('')
  const [advisor, setAdvisor] = useState('')
  const [year, setYear] = useState('2026/2027')
  const [localErr, setLocalErr] = useState<string | null>(null)

  const gabung = async () => {
    setLocalErr(null)
    if (code.trim().length < 4) return setLocalErr('Kode lisensi belum diisi lengkap.')
    try {
      await gabungSekolah(code)
      toast('success', 'Berhasil gabung sekolah', 'Perangkat ini masuk sebagai VOLUNTEER.')
    } catch {
      /* store sudah mengisi error */
    }
  }

  const buat = async () => {
    setLocalErr(null)
    if (!name.trim()) return setLocalErr('Nama sekolah wajib diisi.')
    if (!year.trim()) return setLocalErr('Tahun ajaran wajib diisi.')
    try {
      await buatSekolah(name, level, city, advisor, year)
      toast('success', 'Sekolah terdaftar', 'Perangkat ini menjadi OWNER sekolah tersebut.')
    } catch {
      /* store sudah mengisi error */
    }
  }

  return (
    <AuthTemplate>
      <div className="grid gap-4">
        <div>
          <h2 className="text-h1">Hubungkan sekolah</h2>
          <p className="mt-1 text-text-secondary">
            Akun cloud ini belum terhubung ke sekolah mana pun. Pilih salah satu di bawah.
          </p>
        </div>

        <SegmentedTabs
          label="Cara menghubungkan sekolah"
          value={mode}
          onChange={(v) => {
            setMode(v)
            setLocalErr(null)
          }}
          tabs={[
            { value: 'gabung', label: 'Gabung pakai kode' },
            { value: 'baru', label: 'Daftarkan sekolah' },
          ]}
        />

        {mode === 'gabung' ? (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void gabung()
            }}
          >
            <CustomInput
              label="Kode lisensi sekolah"
              hint="Minta kode ini ke OWNER sekolah yang sudah aktif."
              placeholder="MEDPRO.xxxxx.yyyyy"
              value={code}
              onChange={setCode}
              mono
              icon={KeyRound}
              required
            />
            <ErrorBanner />
            {localErr && (
              <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
            )}
            <Button type="submit" variant="primary" icon={UserPlus} loading={loading} className="w-full">
              Gabung ke sekolah
            </Button>
            <InfoBanner text="Kode harus sudah diaktifkan OWNER lewat Aktifkan kode lisensi. Setelah gabung, perangkat ini bisa mencatat pasien dan kunjungan dari mana saja." />
          </form>
        ) : (
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault()
              void buat()
            }}
          >
            <CustomInput label="Nama sekolah" placeholder="SMK Contoh A" value={name} onChange={setName} required />
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomSelect
                label="Tingkat"
                value={level}
                onChange={setLevel}
                options={LEVELS.map((l) => ({ value: l, label: l }))}
                required
              />
              <CustomInput label="Kota" placeholder="Bandung" value={city} onChange={setCity} />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomInput label="Pembina UKS" placeholder="Nama guru pembina" value={advisor} onChange={setAdvisor} />
              <CustomInput label="Tahun ajaran" value={year} onChange={setYear} mono required />
            </div>
            <ErrorBanner />
            {localErr && (
              <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
            )}
            <Button type="submit" variant="primary" icon={Building2} loading={loading} className="w-full">
              Daftarkan sekolah baru
            </Button>
            <InfoBanner text="Akun ini akan menjadi OWNER: boleh mengaktifkan lisensi dan mengelola perangkat sekolah." />
          </form>
        )}
      </div>
    </AuthTemplate>
  )
}

/* ------------------------------------------------------------- isi sekolah */

function Ringkasan() {
  const boot = useCloud((s) => s.boot)
  const patients = useCloud((s) => s.patients)
  const treatments = useCloud((s) => s.treatments)
  const devices = useCloud((s) => s.devices)
  const volunteers = useCloud((s) => s.volunteers)
  if (!boot) return null
  const aktif = treatments.filter((t) => t.status !== 'DONE' && !t.check_out_at).length
  const hariIniCount = treatments.filter((t) => hariIni(t.check_in_at)).length
  return (
    <div className="grid gap-3">
      <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
        <div className="flex flex-wrap items-center gap-2">
          <p className="text-h2">{boot.school_name}</p>
          <Badge tone={boot.role === 'VOLUNTEER' ? 'info' : 'pmi'}>{boot.role}</Badge>
        </div>
        <p className="mt-1 text-caption font-normal text-text-secondary">
          {boot.level} · paket {boot.cloud_plan} · lisensi {boot.license_tier}
        </p>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
        <StatCard label="Pasien" value={patients.length} icon={Users} tone="pmi" />
        <StatCard label="Kunjungan hari ini" value={hariIniCount} icon={CalendarClock} tone="info" />
        <StatCard label="Sedang istirahat" value={aktif} icon={Hourglass} tone="warning" />
        <StatCard label="Relawan" value={volunteers} icon={Stethoscope} tone="success" />
        <StatCard label="Perangkat terdaftar" value={devices.length} icon={MonitorSmartphone} tone="neutral" />
      </div>

      <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4">
        <p className="text-h3">Kunjungan terbaru</p>
        {treatments.length === 0 ? (
          <p className="mt-1 text-caption font-normal text-text-secondary">Belum ada kunjungan di cloud.</p>
        ) : (
          <ul className="mt-2 grid gap-2">
            {treatments.slice(0, 5).map((t) => (
              <li key={t.id} className="flex items-start justify-between gap-3 border-b border-border-subtle pb-2 last:border-0 last:pb-0">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{t.full_name}</p>
                  <p className="truncate text-caption font-normal text-text-secondary">{t.complaint}</p>
                </div>
                <span className="tnum shrink-0 text-caption font-normal text-text-muted">{waktu(t.check_in_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function PasienTab() {
  const boot = useCloud((s) => s.boot)
  const patients = useCloud((s) => s.patients)
  const classes = useCloud((s) => s.classes)
  const loading = useCloud((s) => s.loading)
  const [q, setQ] = useState('')
  const [open, setOpen] = useState(false)
  const [nama, setNama] = useState('')
  const [kelas, setKelas] = useState<string | null>(null)
  const [gol, setGol] = useState('')
  const [alergi, setAlergi] = useState('')
  const [kontak, setKontak] = useState('')
  const [catatan, setCatatan] = useState('')
  const [localErr, setLocalErr] = useState<string | null>(null)
  const [kelasBaru, setKelasBaru] = useState('')

  const simpanKelas = async () => {
    if (!kelasBaru.trim()) return
    try {
      await tambahKelas(kelasBaru)
      toast('success', 'Kelas ditambahkan', kelasBaru.trim())
      setKelasBaru('')
    } catch {
      /* store sudah mengisi error */
    }
  }

  const rows = useMemo(() => {
    const key = q.trim().toLowerCase()
    if (!key) return patients
    return patients.filter(
      (p) => p.full_name.toLowerCase().includes(key) || (p.class_name ?? '').toLowerCase().includes(key),
    )
  }, [patients, q])

  const simpan = async () => {
    setLocalErr(null)
    if (!nama.trim()) return setLocalErr('Nama pasien wajib diisi.')
    try {
      await tambahPasien({
        full_name: nama,
        class_id: kelas,
        qr_code: null,
        blood_type: gol,
        allergies: alergi,
        emergency_contact: kontak,
        medical_notes: catatan,
      })
      toast('success', 'Pasien tersimpan di cloud', nama.trim())
      setNama('')
      setGol('')
      setAlergi('')
      setKontak('')
      setCatatan('')
      setOpen(false)
    } catch {
      /* store sudah mengisi error */
    }
  }

  if (!boot) return null

  return (
    <div className="grid gap-3">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
        <CustomInput
          label="Cari pasien"
          placeholder="Nama atau kelas"
          value={q}
          onChange={setQ}
          icon={Search}
          className="flex-1"
        />
        <Button variant="primary" icon={UserPlus} onClick={() => setOpen((v) => !v)} className="h-11">
          {open ? 'Tutup form' : 'Pasien baru'}
        </Button>
      </div>

      {classes.length === 0 && (
        <div className="flex flex-col gap-2 rounded-lg border border-dashed border-border-strong bg-bg-elevated p-3 sm:flex-row sm:items-end">
          <CustomInput
            label="Belum ada kelas di cloud"
            hint="Tambahkan kelas dulu agar pasien bisa dikelompokkan."
            placeholder="X RPL 1"
            value={kelasBaru}
            onChange={setKelasBaru}
            className="flex-1"
          />
          <Button variant="secondary" loading={loading} onClick={() => void simpanKelas()} className="h-11">
            Tambah kelas
          </Button>
        </div>
      )}

      {open && (
        <form
          className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4"
          onSubmit={(e) => {
            e.preventDefault()
            void simpan()
          }}
        >
          <p className="text-h3">Tambah pasien (tersimpan langsung ke cloud)</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomInput label="Nama lengkap" value={nama} onChange={setNama} required />
            <CustomSelect
              label="Kelas"
              value={kelas}
              onChange={setKelas}
              options={classes.map((c) => ({ value: c.id, label: c.name }))}
              placeholder={classes.length ? 'Pilih kelas' : 'Belum ada kelas di cloud'}
              search
            />
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomInput label="Golongan darah" placeholder="O / A / B / AB" value={gol} onChange={setGol} />
            <CustomInput label="Kontak darurat" placeholder="08xx (orang tua)" value={kontak} onChange={setKontak} mono />
          </div>
          <CustomInput label="Alergi" placeholder="Debu, udang, penisilin…" value={alergi} onChange={setAlergi} />
          <CustomTextarea label="Catatan medis" value={catatan} onChange={setCatatan} rows={2} />
          <ErrorBanner />
          {localErr && (
            <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
          )}
          <Button type="submit" variant="primary" loading={loading}>
            Simpan pasien
          </Button>
        </form>
      )}

      {rows.length === 0 ? (
        <EmptyState
          icon={Users}
          title="Belum ada pasien"
          text="Pasien yang ditambahkan di perangkat mana pun akan muncul di sini."
        />
      ) : (
        <div className="overflow-hidden rounded-lg border border-border-subtle bg-bg-elevated">
          <table className="w-full text-left">
            <thead className="bg-bg-subtle text-caption text-text-secondary">
              <tr>
                <th className="px-3 py-2 font-semibold">Nama</th>
                <th className="px-3 py-2 font-semibold">Kelas</th>
                <th className="px-3 py-2 font-semibold">Gol</th>
                <th className="px-3 py-2 font-semibold">Alergi</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, 200).map((p) => (
                <tr key={p.id} className="border-t border-border-subtle">
                  <td className="px-3 py-2 font-semibold">{p.full_name}</td>
                  <td className="px-3 py-2 text-text-secondary">{p.class_name || '—'}</td>
                  <td className="px-3 py-2 tnum text-text-secondary">{p.blood_type || '—'}</td>
                  <td className="px-3 py-2 text-text-secondary">{p.allergies || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-caption font-normal text-text-muted">Menampilkan {rows.length} pasien dari cloud.</p>
    </div>
  )
}

function KunjunganTab() {
  const boot = useCloud((s) => s.boot)
  const patients = useCloud((s) => s.patients)
  const treatments = useCloud((s) => s.treatments)
  const devices = useCloud((s) => s.devices)
  const loading = useCloud((s) => s.loading)
  const [open, setOpen] = useState(false)
  const [pasien, setPasien] = useState<string | null>(null)
  const [keluhan, setKeluhan] = useState('')
  const [tindakan, setTindakan] = useState('')
  const [triage, setTriage] = useState<string | null>(null)
  const [localErr, setLocalErr] = useState<string | null>(null)

  if (!boot) return null

  const simpan = async () => {
    setLocalErr(null)
    if (!pasien) return setLocalErr('Pilih pasien dulu.')
    if (!keluhan.trim()) return setLocalErr('Keluhan wajib diisi.')
    try {
      await tambahKunjungan({
        patient_id: pasien,
        complaint: keluhan,
        action_note: tindakan,
        triage,
        device: devices.find((d) => d.role === 'CLIENT')?.name ?? deviceName(),
      })
      toast('success', 'Kunjungan tercatat di cloud')
      setPasien(null)
      setKeluhan('')
      setTindakan('')
      setTriage(null)
      setOpen(false)
    } catch {
      /* store sudah mengisi error */
    }
  }

  return (
    <div className="grid gap-3">
      <Button variant="primary" icon={Stethoscope} onClick={() => setOpen((v) => !v)} className="h-11 w-full sm:w-fit">
        {open ? 'Tutup form' : 'Catat kunjungan baru'}
      </Button>

      {open && (
        <form
          className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4"
          onSubmit={(e) => {
            e.preventDefault()
            void simpan()
          }}
        >
          <CustomSelect
            label="Pasien"
            value={pasien}
            onChange={setPasien}
            options={patients.map((p) => ({ value: p.id, label: `${p.full_name}${p.class_name ? ` · ${p.class_name}` : ''}` }))}
            placeholder={patients.length ? 'Pilih pasien' : 'Belum ada pasien di cloud'}
            search
          />
          <CustomInput label="Keluhan" placeholder="Pusing, demam sejak pagi…" value={keluhan} onChange={setKeluhan} required />
          <CustomTextarea label="Tindakan / obat" value={tindakan} onChange={setTindakan} rows={2} />
          <CustomSelect
            label="Tingkat (triage)"
            value={triage}
            onChange={setTriage}
            options={TRIAGE.map((t) => ({ value: t as string, label: t }))}
            placeholder="Opsional"
          />
          <ErrorBanner />
          {localErr && (
            <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
          )}
          <Button type="submit" variant="primary" loading={loading}>
            Simpan kunjungan
          </Button>
        </form>
      )}

      {treatments.length === 0 ? (
        <EmptyState icon={CalendarClock} title="Belum ada kunjungan" text="Kunjungan dari semua perangkat sekolah tampil di sini." />
      ) : (
        <ul className="grid gap-2">
          {treatments.map((t) => (
            <li key={t.id} className="rounded-lg border border-border-subtle bg-bg-elevated p-3">
              <div className="flex flex-wrap items-center gap-2">
                <p className="font-semibold">{t.full_name}</p>
                {t.triage && <Badge tone={t.triage === 'BERAT' ? 'danger' : t.triage === 'SEDANG' ? 'warning' : 'success'}>{t.triage}</Badge>}
                <Badge tone={t.check_out_at ? 'neutral' : 'info'}>{t.check_out_at ? 'Selesai' : 'Istirahat'}</Badge>
              </div>
              <p className="mt-1 text-caption font-normal text-text-secondary">{t.complaint}</p>
              {t.action_note && <p className="text-caption font-normal text-text-muted">{t.action_note}</p>}
              <p className="tnum mt-1 text-caption font-normal text-text-muted">
                {waktu(t.check_in_at)} · {t.created_by_device ?? 'perangkat'}
              </p>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

function PerangkatTab() {
  const devices = useCloud((s) => s.devices)
  const loading = useCloud((s) => s.loading)
  const [nama, setNama] = useState(deviceName())
  const [platform, setPlatform] = useState<CloudPlatform>(currentPlatform())

  const simpan = async () => {
    if (!nama.trim()) return
    try {
      await daftarkanPerangkat(nama, platform)
      toast('success', 'Perangkat terdaftar di cloud', nama.trim())
    } catch {
      /* store sudah mengisi error */
    }
  }

  return (
    <div className="grid gap-3">
      <form
        className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4"
        onSubmit={(e) => {
          e.preventDefault()
          void simpan()
        }}
      >
        <p className="text-h3">Perangkat ini</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
          <CustomInput label="Nama perangkat" value={nama} onChange={setNama} required />
          <CustomSelect
            label="Platform"
            value={platform}
            onChange={setPlatform}
            options={PLATFORMS.map((p) => ({ value: p, label: p }))}
            required
          />
        </div>
        <ErrorBanner />
        <Button type="submit" variant="primary" icon={MonitorSmartphone} loading={loading} className="w-fit">
          Daftarkan / perbarui perangkat
        </Button>
      </form>

      <div className="overflow-hidden rounded-lg border border-border-subtle bg-bg-elevated">
        <div className="bg-bg-subtle px-3 py-2 text-caption font-semibold text-text-secondary">
          Perangkat di sekolah ini ({devices.length})
        </div>
        {devices.length === 0 ? (
          <p className="px-3 py-4 text-caption font-normal text-text-secondary">Belum ada perangkat terdaftar.</p>
        ) : (
          <ul>
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{d.name}</p>
                  <p className="text-caption font-normal text-text-muted">
                    {d.platform} · {d.role}
                  </p>
                </div>
                <span className="tnum text-caption font-normal text-text-secondary">{waktu(d.last_seen_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function AkunTab({ onExit }: { onExit: () => void }) {
  const session = useCloud((s) => s.session)
  const boot = useCloud((s) => s.boot)
  const loading = useCloud((s) => s.loading)
  const [code, setCode] = useState('')
  const [tier, setTier] = useState<CloudTier>('SCHOOL')
  const [localErr, setLocalErr] = useState<string | null>(null)
  const admin = boot?.role === 'OWNER' || boot?.role === 'ADVISOR'

  const aktifkan = async () => {
    setLocalErr(null)
    if (code.trim().length < 4) return setLocalErr('Kode lisensi belum diisi.')
    try {
      await aktifkanLisensi(code, tier)
      toast('success', 'Lisensi aktif', 'Perangkat lain bisa gabung memakai kode ini.')
      setCode('')
    } catch {
      /* store sudah mengisi error */
    }
  }

  return (
    <div className="grid gap-3">
      <div className="rounded-lg border border-border-subtle bg-bg-elevated p-4">
        <p className="text-h3">Akun cloud</p>
        <dl className="mt-2 grid gap-1 text-caption">
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Email</dt>
            <dd className="truncate font-semibold">{session?.email ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Peran</dt>
            <dd className="font-semibold">{boot?.role ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Sekolah</dt>
            <dd className="truncate font-semibold">{boot?.school_name ?? '—'}</dd>
          </div>
          <div className="flex justify-between gap-3">
            <dt className="text-text-secondary">Paket / lisensi</dt>
            <dd className="font-semibold">
              {boot?.cloud_plan ?? '—'} · {boot?.license_tier ?? '—'}
            </dd>
          </div>
        </dl>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" icon={RefreshCw} onClick={() => void loadCloud()} loading={loading}>
            Muat ulang data
          </Button>
          <Button variant="danger" icon={LogOut} onClick={onExit}>
            Keluar akun
          </Button>
        </div>
      </div>

      {admin ? (
        <form
          className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4"
          onSubmit={(e) => {
            e.preventDefault()
            void aktifkan()
          }}
        >
          <p className="text-h3">Aktifkan kode lisensi (OWNER/ADVISOR)</p>
          <CustomInput label="Kode lisensi" placeholder="MEDPRO.xxxxx.yyyyy" value={code} onChange={setCode} mono icon={KeyRound} />
          <CustomSelect
            label="Tier"
            value={tier}
            onChange={setTier}
            options={[
              { value: 'SCHOOL', label: 'SCHOOL' },
              { value: 'PMR', label: 'PMR' },
            ]}
          />
          <ErrorBanner />
          {localErr && (
            <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{localErr}</p>
          )}
          <Button type="submit" variant="primary" loading={loading} className="w-fit">
            Aktifkan
          </Button>
          <InfoBanner text="Setelah aktif, kode ini dipakai perangkat lain untuk Gabung pakai kode." />
        </form>
      ) : (
        <InfoBanner text="Hanya OWNER/ADVISOR yang bisa mengaktifkan lisensi sekolah." />
      )}
    </div>
  )
}

/* ------------------------------------------------------------------- halaman */

export function CloudPage() {
  const session = useCloud((s) => s.session)
  const boot = useCloud((s) => s.boot)
  const ready = useCloud((s) => s.ready)
  const loading = useCloud((s) => s.loading)
  const [tab, setTab] = useState<Tab>('ringkasan')

  useEffect(() => {
    void startCloud()
  }, [])

  if (!ready && loading) {
    return (
      <div className="grid min-h-dvh place-items-center bg-bg-canvas">
        <p className="flex items-center gap-2 text-caption font-semibold text-text-secondary">
          <Cloud size={18} className="animate-pulse" /> Menghubungkan ke cloud…
        </p>
      </div>
    )
  }

  if (!session) return <LoginGate onBack={closeCloud} />
  if (!boot) return <SchoolGate />

  return (
    <div className="min-h-dvh bg-bg-canvas pb-6">
      <header className="sticky top-0 z-10 border-b border-border-subtle bg-bg-elevated/95 backdrop-blur">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-3 py-2">
          <Button variant="ghost" size="sm" icon={ArrowLeft} label="Keluar mode cloud" onClick={closeCloud} />
          <span className="grid size-9 shrink-0 place-items-center rounded-md bg-pmi-600 text-white">
            <Cloud size={18} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="truncate text-h3 leading-tight">Akses Online</p>
            <p className="truncate text-caption font-normal text-text-secondary">
              {boot.school_name} · {boot.level} · {boot.license_tier}
            </p>
          </div>
          <Badge tone={boot.role === 'VOLUNTEER' ? 'info' : 'pmi'}>{boot.role}</Badge>
        </div>
        <div className="mx-auto max-w-3xl px-3">
          <SegmentedTabs label="Bagian akses online" value={tab} onChange={setTab} tabs={TABS} />
        </div>
      </header>

      <main className="mx-auto grid max-w-3xl gap-3 px-3 py-4">
        {!navigator.onLine && (
          <p className="flex items-center gap-2 rounded-md bg-warning-soft px-3 py-2 text-caption font-semibold text-warning">
            <CloudOff size={16} /> Tidak ada internet. Akses Online butuh jaringan.
          </p>
        )}
        {tab === 'ringkasan' && <Ringkasan />}
        {tab === 'pasien' && <PasienTab />}
        {tab === 'kunjungan' && <KunjunganTab />}
        {tab === 'perangkat' && <PerangkatTab />}
        {tab === 'akun' && (
          <AkunTab
            onExit={() => {
              void keluar()
              closeCloud()
            }}
          />
        )}
      </main>
    </div>
  )
}
