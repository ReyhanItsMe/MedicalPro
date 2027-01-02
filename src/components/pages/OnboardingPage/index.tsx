import {
  ArrowLeft,
  Cloud,
  DatabaseBackup,
  ExternalLink,
  KeyRound,
  Laptop,
  QrCode,
  Server,
  ShieldCheck,
  Wifi,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { BannerDecor } from '@/components/atoms/BannerDecor'
import { Button } from '@/components/atoms/Button'
import { CustomCheckbox } from '@/components/atoms/CustomCheckbox'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { LoadingBar } from '@/components/atoms/LoadingBar'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { AuthTemplate } from '@/components/templates/AuthTemplate'
import { Shake } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { parseCloudPairing, parsePairing, SITE_URL } from '@/lib/format'
import { errorMessage } from '@/lib/error'
import { openExternal } from '@/services/links'

import { call, restoreBackup } from '@/services/api'
import { useApp } from '@/stores/app'
import { scanQr, toast } from '@/stores/ui'
import type { AppStatus, LicenseStatus, SchoolLevel } from '@/types'

type Step = 'choice' | 'login' | 'register' | 'connect'

const LEVELS: SchoolLevel[] = ['SD', 'SMP', 'SMA', 'SMK', 'KULIAH']
const DEFAULT_CLASSES = 'X RPL 1\nX RPL 2\nXI RPL 1\nXI RPL 2\nXII RPL 1\nXII RPL 2'

import GradientText from '@/components/bits/GradientText'
import { usePrefs } from '@/stores/prefs'

export function OnboardingPage() {
  const animations = usePrefs((s) => s.animations)
  const status = useApp((s) => s.status)
  const setStatus = useApp((s) => s.setStatus)
  const refresh = useApp((s) => s.refresh)
  const play = useSfx()

  const hasLocal = !!status?.local_account
  const [step, setStep] = useState<Step>(hasLocal ? 'login' : 'choice')
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const [error, setError] = useState<string | null>(null)
  // Gerbang legal (sekali per instalasi): backend menyimpan persetujuan di state
  // perangkat saat masuk mode berhasil, sehingga logout tidak menanyakan ulang —
  // hanya install ulang/pembersihan data yang mengulanginya.
  const [setuju, setSetuju] = useState(false)
  const perluCeklis = status?.terms_ok !== true && !setuju
  const renderPersetujuan = () => (
    <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-subtle p-3">
      <CustomCheckbox
        checked={setuju}
        onChange={setSetuju}
        label="Saya telah membaca dan menyetujui Ketentuan Layanan & Kebijakan Privasi MedicalPro"
      />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        <button
          type="button"
          className="text-caption font-semibold text-pmi-600 underline underline-offset-2"
          onClick={() => void openExternal(`${SITE_URL}/terms`)}
        >
          Ketentuan Layanan
        </button>
        <button
          type="button"
          className="text-caption font-semibold text-pmi-600 underline underline-offset-2"
          onClick={() => void openExternal(`${SITE_URL}/privacy`)}
        >
          Kebijakan Privasi
        </button>
      </div>
      <p className="text-caption font-normal text-text-muted">
        Dokumen terbuka di browser. Persetujuan cukup sekali per instalasi — logout tidak mengulanginya.
      </p>
    </div>
  )

  // License
  const [licenseKey, setLicenseKey] = useState('')
  const [licenseBusy, setLicenseBusy] = useState(false)
  const [editingLicense, setEditingLicense] = useState(false)

  // Login
  const [loginUser, setLoginUser] = useState(status?.local_account?.username ?? '')
  const [loginPw, setLoginPw] = useState('')

  // Register Host
  const [schoolName, setSchoolName] = useState(status?.license?.school ?? '')
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel>('SMK')
  const [regUser, setRegUser] = useState('')
  const [regPw, setRegPw] = useState('')
  const [academicYear, setAcademicYear] = useState('2026/2027')
  const [advisor, setAdvisor] = useState('')
  const [classesText, setClassesText] = useState(DEFAULT_CLASSES)

  // Connect Client
  const [deviceName, setDeviceName] = useState(status?.device_name ?? 'Perangkat Anggota')
  const [address, setAddress] = useState('')
  const [connPw, setConnPw] = useState('')

  // Gabung lewat QR Cloud: token dari Host + akun cloud milik perangkat ini.
  const [cloudToken, setCloudToken] = useState<string | null>(null)
  /** Fase nyata saat "Gabung lewat Cloud": klaim ke server, lalu memuat data. */
  const [joinStep, setJoinStep] = useState<string | null>(null)

  // Onboarding memakai kamera (pindai QR). Kalau layar ini ditinggalkan saat
  // kelas `scanning` masih aktif, `#root` tetap tersembunyi sehingga aplikasi
  // tampak putih. Selalu bersihkan saat unmount.
  useEffect(() => () => document.documentElement.classList.remove('scanning'), [])

  const fail = (msg: string) => {
    setError(msg)
    play('error')
    setShake((n) => n + 1)
  }

  const doActivateLicense = async () => {
    if (perluCeklis) return fail('Centang persetujuan Ketentuan & Kebijakan Privasi dulu')
    if (!licenseKey.trim()) return fail('Kode lisensi MEDPRO.... wajib diisi')
    setError(null)
    setLicenseBusy(true)
    try {
      const lic = await call<LicenseStatus>('license.activate', { key: licenseKey.trim() })
      await refresh()
      if (!schoolName.trim() && lic.school) setSchoolName(lic.school)
      setLicenseKey('')
      setEditingLicense(false)
      play('success')
      toast('success', `Lisensi ${lic.tier} aktif`, lic.school ?? undefined)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setLicenseBusy(false)
    }
  }

  const doLogin = async () => {
    if (!loginUser.trim() || !loginPw) return fail('Username dan password wajib diisi')
    setError(null)
    setBusy(true)
    try {
      const next = await call<AppStatus>('app.login', { username: loginUser.trim(), password: loginPw })
      play('success')
      await setStatus(next)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const doRegister = async () => {
    if (!status?.license?.active) return fail('Aktivasi kode lisensi MedicalPro terlebih dahulu untuk membuat Akun Pusat (Host).')
    if (!schoolName.trim()) return fail('Nama sekolah wajib diisi')
    if (!regUser.trim()) return fail('Username akun wajib diisi')
    // Batas minimal disamakan dengan backend (hash_password): 6 karakter.
    if (regPw.length < 6) return fail('Password minimal 6 karakter')
    if (regPw.length > 128) return fail('Password maksimal 128 karakter')
    if (!academicYear.trim()) return fail('Tahun ajaran wajib diisi')
    setError(null)
    setBusy(true)
    try {
      const classes = classesText
        .split(/[\n,]/)
        .map((s) => s.trim())
        .filter(Boolean)
      const next = await call<AppStatus>('app.register', {
        school_name: schoolName.trim(),
        school_level: schoolLevel,
        username: regUser.trim(),
        password: regPw,
        academic_year: academicYear.trim(),
        advisor_name: advisor.trim() || null,
        classes,
      })
      play('success')
      toast('success', 'Akun Pusat berhasil dibuat')
      await setStatus(next)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const doConnect = async () => {
    if (perluCeklis) return fail('Centang persetujuan Ketentuan & Kebijakan Privasi dulu')
    if (!deviceName.trim()) return fail('Nama perangkat wajib diisi')
    if (!address.trim()) return fail('Alamat Akun Pusat wajib diisi')
    if (!connPw) return fail('Password akun wajib diisi')
    setError(null)
    setBusy(true)
    try {
      const next = await call<AppStatus>('app.connect', {
        device_name: deviceName.trim(),
        address: address.trim(),
        password: connPw,
      })
      play('success')
      toast('success', 'Terhubung ke Akun Pusat')
      await setStatus(next)
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const scanPairing = async () => {
    const scanned = await scanQr('Scan QR Pairing Akun Pusat', 'Tersedia di panel Jaringan pada perangkat Host.')
    const raw = scanned?.qr
    if (!raw) return
    const cloudTok = parseCloudPairing(raw)
    if (cloudTok) {
      setCloudToken(cloudTok)
      setError(null)
      toast('success', 'QR Cloud terbaca', 'Tekan "Gabung lewat Cloud" — status langganan sekolah akan diperiksa otomatis.')
      return
    }
    const parsed = parsePairing(raw)
    if (parsed) {
      setAddress(parsed)
      toast('success', 'QR Pairing terbaca', 'Masukkan password akun untuk terhubung.')
    } else {
      fail('Kode QR bukan QR Pairing MedicalPro yang valid')
    }
  }

  const doCloudJoin = async () => {
    if (perluCeklis) return fail('Centang persetujuan Ketentuan & Kebijakan Privasi dulu')
    if (!cloudToken) return
    setError(null)
    setBusy(true)
    try {
      // Tanpa login email: identitas cloud diturunkan dari token QR, lalu
      // Rust memverifikasi keanggotaan, mengubah perangkat menjadi Client Cloud,
      // dan menarik data sekolah. Balasannya sudah berupa status aplikasi penuh,
      // jadi layar langsung berpindah ke aplikasi tanpa memanggil `app.status`.
      setJoinStep('Memverifikasi token QR ke Server Pusat…')
      const next = await call<
        AppStatus & { claimed?: { school_name?: string }; pulled?: number; pull_error?: string | null }
      >('cloud.claim', {
        token: cloudToken,
        device_name: deviceName.trim() || 'Perangkat Client',
      })
      setJoinStep('Menyiapkan data sekolah di perangkat ini…')
      await setStatus(next)
      play('success')
      toast('success', 'Terhubung lewat Cloud', next?.claimed?.school_name ?? undefined)
      // Tarikan awal boleh gagal (jaringan lambat): aplikasi tetap terbuka, dan
      // pengguna diberi tahu datanya menyusul otomatis.
      if (next?.pull_error) {
        toast('warning', 'Data sekolah belum lengkap', 'Sebagian data belum terunduh. Aplikasi akan menariknya otomatis.')
      }
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      // Klaim selesai (berhasil atau gagal) tidak boleh menyisakan kelas pindai.
      document.documentElement.classList.remove('scanning')
      setJoinStep(null)
      setBusy(false)
    }
  }

  const doRestore = async () => {
    setBusy(true)
    try {
      const ok = await restoreBackup()
      if (ok) {
        toast('success', 'Backup dipulihkan', 'Silakan masuk dengan akun sekolah dari file backup.')
        const next = await call<AppStatus>('app.status')
        await setStatus(next)
        if (next.local_account) {
          setLoginUser(next.local_account.username)
          setStep('login')
        }
      }
    } catch (e) {
      fail(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const backHeader = (title: string, subtitle: string) => (
    <div className="mb-5 flex items-start gap-3">
      <Button
        variant="ghost"
        size="sm"
        icon={ArrowLeft}
        label="Kembali"
        onClick={() => {
          setError(null)
          setStep('choice')
        }}
        className="-ml-2"
      />
      <div>
        <h2 className="text-h1">{title}</h2>
        <p className="mt-0.5 text-caption font-normal text-text-secondary">{subtitle}</p>
      </div>
    </div>
  )

  return (
    <AuthTemplate>
      <Shake trigger={shake}>
        {step === 'choice' && (
          <div className="grid gap-4">
            <div className="mp-gradient-red mp-rise relative h-28 w-full overflow-hidden rounded-xl shadow-pmi-soft">
              <BannerDecor className="absolute inset-y-0 right-0 w-3/5 text-white" />
              <div className="absolute inset-0 flex items-center justify-between px-4">
                <div>
                  <p className="text-h2 leading-tight text-white">MedicalPro</p>
                  <p className="text-caption font-normal text-white/85">Manajemen UKS Mandiri</p>
                </div>
              </div>
            </div>
            <div>
              <h2 className="text-h1">
                Selamat datang di{' '}
                {animations ? (
                  <GradientText colors={['rgb(198 40 40)', 'rgb(239 83 80)', 'rgb(2 111 172)']} animationSpeed={9}>
                    MedicalPro
                  </GradientText>
                ) : (
                  'MedicalPro'
                )}
              </h2>
              <p className="mt-1 text-text-secondary">
                Pilih mode perangkat ini untuk mulai mengelola UKS sekolah secara lokal.
              </p>
            </div>

            {hasLocal && status?.local_account && (
              <button
                type="button"
                onClick={() => setStep('login')}
                className="flex items-start gap-3 rounded-lg border border-pmi-600 bg-pmi-50 p-4 text-left transition-colors hover:bg-pmi-100"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-pmi-600 text-white">
                  <Server size={20} />
                </span>
                <div>
                  <p className="font-bold text-pmi-800">Masuk ke {status.local_account.school_name}</p>
                  <p className="text-caption font-normal text-text-secondary">
                    Akun lokal tersimpan (@{status.local_account.username})
                  </p>
                </div>
              </button>
            )}

            {!hasLocal && (
              <button
                type="button"
                onClick={() => setStep('register')}
                className="flex items-start gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 text-left transition-colors hover:border-pmi-600 hover:bg-pmi-50/40"
              >
                <span className="grid size-10 shrink-0 place-items-center rounded-md bg-pmi-600 text-white">
                  <Server size={20} />
                </span>
                <div>
                  <p className="font-bold text-text-primary">Buat Akun Pusat Baru (Host)</p>
                  <p className="text-caption font-normal text-text-secondary">
                    Perangkat utama tempat data sekolah disimpan dan dibagikan ke HP relawan lewat jaringan lokal.
                  </p>
                </div>
              </button>
            )}

            <button
              type="button"
              onClick={() => setStep('connect')}
              className="flex items-start gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 text-left transition-colors hover:border-pmi-600 hover:bg-pmi-50/40"
            >
              <span className="grid size-10 shrink-0 place-items-center rounded-md bg-info-soft text-info">
                <Wifi size={20} />
              </span>
              <div>
                <p className="font-bold text-text-primary">Hubungkan ke Akun Pusat (Client)</p>
                <p className="text-caption font-normal text-text-secondary">
                  Client HP relawan tidak perlu lisensi, cukup Scan QR dari Host lewat LAN, Hotspot, atau WiFi Router.
                </p>
              </div>
            </button>


            {!hasLocal && (
              <div className="border-t border-border-subtle pt-4">
                <Button variant="ghost" icon={DatabaseBackup} loading={busy} onClick={() => void doRestore()} className="w-full">
                  Pulihkan dari File Backup (.zip)
                </Button>
              </div>
            )}
          </div>
        )}

        {step === 'login' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void doLogin()
            }}
            className="grid gap-4"
          >
            {backHeader('Masuk Akun Pusat', status?.local_account?.school_name ?? 'Gunakan akun lokal perangkat ini.')}
            <CustomInput label="Username Akun" value={loginUser} onChange={setLoginUser} mono required />
            <CustomInput label="Password" type="password" value={loginPw} onChange={setLoginPw} required />
            {error && <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{error}</p>}
            <Button type="submit" variant="primary" loading={busy} className="w-full">
              Masuk sebagai Host
            </Button>
          </form>
        )}

        {step === 'register' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void doRegister()
            }}
            className="grid gap-4"
          >
            {backHeader('Buat Akun Pusat', 'Siapkan data sekolah di perangkat ini untuk UKS Anda.')}

            <div className="grid gap-3 rounded-lg border border-border-subtle bg-bg-subtle p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <KeyRound size={16} className="text-pmi-600" />
                  <p className="text-caption font-bold text-text-primary">Lisensi Offline MedicalPro</p>
                </div>
                {status?.license?.active ? (
                  <Badge tone="success" icon={ShieldCheck}>
                    Aktif · {status.license.tier}
                  </Badge>
                ) : (
                  <Badge tone="warning">Belum Aktif</Badge>
                )}
              </div>

              {!status?.license?.active && status?.license?.reason && (
                <p className="rounded-md bg-warning-soft px-3 py-2 text-caption font-semibold text-warning">
                  {status.license.reason}
                </p>
              )}

              {status?.license?.active && !editingLicense ? (
                <div className="flex flex-wrap items-center justify-between gap-2 text-caption">
                  <div>
                    <p className="font-semibold text-text-primary">{status.license.school}</p>
                    {status.license.tier === 'PMR' && (
                      <p className="text-text-secondary">Edisi Komunitas — MedicalPro</p>
                    )}
                  </div>
                  <Button type="button" size="sm" variant="secondary" onClick={() => setEditingLicense(true)}>
                    Ganti Kode
                  </Button>
                </div>
              ) : (
                <div className="grid gap-2">
                  <p className="text-caption font-normal text-text-secondary">
                    Masukkan kode lisensi <code className="font-mono">MEDPRO....</code> untuk mengaktifkan Host. Client HP relawan tidak perlu lisensi, cukup Scan QR dari Host.
                  </p>
                  <Button
                    size="sm"
                    variant="secondary"
                    icon={ExternalLink}
                    className="w-fit"
                    onClick={() => window.open(SITE_URL, '_blank', 'noopener,noreferrer')}
                  >
                    Belum punya lisensi? Buka situs resmi
                  </Button>
                  {renderPersetujuan()}
                  <div className="flex flex-col gap-2 sm:flex-row">
                    <CustomInput
                      placeholder="MEDPRO.eyJzY2hvb2wi..."
                      value={licenseKey}
                      onChange={setLicenseKey}
                      mono
                      className="min-w-0 flex-1"
                    />
                    <div className="flex gap-2">
                      <Button
                        type="button"
                        variant="primary"
                        loading={licenseBusy}
                        disabled={perluCeklis}
                        onClick={() => void doActivateLicense()}
                      >
                        Aktivasi
                      </Button>
                      {status?.license?.active && (
                        <Button type="button" variant="ghost" onClick={() => setEditingLicense(false)}>
                          Batal
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
              <CustomInput
                label="Nama Sekolah"
                placeholder="Contoh: SMK Contoh A"
                value={schoolName}
                onChange={setSchoolName}
                disabled={!!status?.license?.active}
                required
              />
              <CustomSelect
                label="Tingkat"
                value={schoolLevel}
                onChange={setSchoolLevel}
                options={LEVELS.map((l) => ({ value: l, label: l }))}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomInput
                label="Username Akun"
                placeholder="ukssekolahA"
                value={regUser}
                onChange={setRegUser}
                mono
                required
              />
              <CustomInput
                label="Password Akun"
                type="password"
                placeholder="Minimal 6 karakter"
                value={regPw}
                onChange={setRegPw}
                required
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <CustomInput
                label="Tahun Ajaran"
                placeholder="2026/2027"
                value={academicYear}
                onChange={setAcademicYear}
                required
              />
              <CustomInput
                label="Nama Pembina (opsional)"
                placeholder="Contoh: Bu Rina, S.Kep"
                value={advisor}
                onChange={setAdvisor}
              />
            </div>
            <CustomTextarea
              label="Daftar Kelas Awal"
              hint="Pisahkan per baris atau koma. Bisa ditambah lagi di Pengaturan."
              value={classesText}
              onChange={setClassesText}
              rows={3}
            />
            {error && <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{error}</p>}
            <Button type="submit" variant="primary" loading={busy} disabled={!status?.license?.active} className="w-full">
              Buat Data &amp; Mulai
            </Button>
          </form>
        )}

        {step === 'connect' && (
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void doConnect()
            }}
            className="grid gap-4"
          >
            {backHeader('Hubungkan ke Host', 'Scan QR Host — bisa QR lokal (satu jaringan) atau QR Cloud (dari mana saja).')}
            <Button variant="soft" icon={QrCode} onClick={() => void scanPairing()} className="w-full">
              Scan QR Pairing dari Host
            </Button>
            {cloudToken && (
              <div className="grid gap-3 rounded-lg border border-border-subtle bg-bg-subtle p-4">
                <div className="flex items-center gap-2">
                  <Cloud size={16} className="text-pmi-600" />
                  <p className="text-caption font-bold text-text-primary">QR Cloud terbaca</p>
                </div>
                <p className="text-caption font-normal text-text-secondary">
                  Tidak perlu email atau password tambahan. Aplikasi memakai token QR ini sebagai kredensial perangkat dan
                  memeriksa status langganan sekolah langsung ke server MedicalPro.
                </p>
                {joinStep ? (
                  <div className="grid gap-2 rounded-md bg-bg-elevated p-3">
                    <LoadingBar label={joinStep} />
                    <p className="text-caption font-normal text-text-muted">
                      Jangan tutup aplikasi. Proses ini biasanya hanya beberapa detik.
                    </p>
                  </div>
                ) : (
                  <>
                    {renderPersetujuan()}
                    <Button
                      variant="primary"
                      icon={Cloud}
                      loading={busy}
                      disabled={perluCeklis}
                      onClick={() => void doCloudJoin()}
                      className="w-full"
                    >
                      Gabung lewat Cloud
                    </Button>
                  </>
                )}
              </div>
            )}
            <CustomInput
              label="Nama Perangkat Ini"
              icon={Laptop}
              placeholder="Contoh: HP Meja Piket"
              value={deviceName}
              onChange={setDeviceName}
              required
            />
            <CustomInput
              label="Alamat Akun Pusat"
              placeholder="192.168.43.1:4127@ukssekolahA"
              hint="Format: IP[:PORT]@username_akun"
              value={address}
              onChange={setAddress}
              mono
              required
            />
            <CustomInput
              label="Password Akun Sekolah"
              type="password"
              value={connPw}
              onChange={setConnPw}
              required
            />
            {renderPersetujuan()}
            {error && <p className="rounded-md bg-danger-soft px-3 py-2 text-caption font-semibold text-danger">{error}</p>}
            <Button type="submit" variant="primary" loading={busy} disabled={perluCeklis} className="w-full">
              Hubungkan Sekarang
            </Button>
          </form>
        )}
      </Shake>
    </AuthTemplate>
  )
}
