import {
  BatteryCharging,
  Camera,
  Cloud,
  CloudDownload,
  DatabaseBackup,
  Download,
  ExternalLink,
  GitBranch,
  Info,
  KeyRound,
  LogOut,
  Monitor,
  Plus,
  School,
  ShieldAlert,
  ShieldCheck,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserX,
  Volume2,
  Wifi,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea, NumberInput } from '@/components/atoms/CustomInput'
import { CustomSlider } from '@/components/atoms/CustomSlider'
import { CustomToggle } from '@/components/atoms/CustomToggle'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { AuditLogTimeline } from '@/components/organisms/AuditLogTimeline'
import { EmergencyContactList } from '@/components/organisms/EmergencyContactList'
import { CloudLicenseCard } from '@/components/organisms/CloudLicenseCard'
import { CloudQueueTable } from '@/components/organisms/CloudQueueTable'
import { UpdateBanner } from '@/components/organisms/UpdateBanner'
import { BlockingOverlay } from '@/components/organisms/BlockingOverlay'
import { CloudPairingCard } from '@/components/organisms/CloudPairingCard'
import { CloudPhotoCard } from '@/components/organisms/CloudPhotoCard'
import { CloudConflictCard } from '@/components/organisms/CloudConflictCard'
import { BugReportCard } from '@/components/organisms/BugReportCard'
import { QrPairingCard } from '@/components/organisms/QrPairingCard'
import {
  cameraPermission,
  openCameraSettings,
  openSystemSettings,
  permissionLabel,
  requestCamera,
} from '@/services/permissions'
import { notifyPermission, requestNotify } from '@/services/notify'
import { isAndroid } from '@/services/platform'
import { useSfx } from '@/design-system/sound/useSfx'
import { APP_VERSION, dateTime, GITHUB_PROFILE, GITHUB_REPO, NETWORK_MODES, SITE_URL } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { call, restoreBackup, saveBackup, saveCloudBackup } from '@/services/api'
import { openExternal } from '@/services/links'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { usePrefs } from '@/stores/prefs'
import { ask, openKiosk, toast, useUi } from '@/stores/ui'
import type { PermissionState } from '@tauri-apps/api/core'
import type { AppStatus, AuditLog, LicenseStatus, SchoolLevel, Session, SettingsMap } from '@/types'

type Section = 'profile' | 'classes' | 'rules' | 'contacts' | 'network' | 'audio' | 'backup' | 'device'

const APP_ID = 'com.prixmastudio.medicalpro'

const LEVELS: SchoolLevel[] = ['SD', 'MI', 'SMP', 'MTS', 'SMA', 'SMK', 'MA', 'KULIAH']
/** Kelompok sederajat tampil sebagai hint di pilihan tingkat. */
const LEVEL_HINT: Partial<Record<SchoolLevel, string>> = {
  SD: 'Sederajat MI',
  MI: 'Sederajat SD',
  SMP: 'Sederajat MTs',
  MTS: 'Sederajat SMP',
  SMA: 'Sederajat MA & SMK',
  SMK: 'Sederajat SMA & MA',
  MA: 'Sederajat SMA & SMK',
}

/** Tahun ajaran "2026/2027" dipilih lewat kalender: bulan ≥ Juli → Y/Y+1. */function TahunAjaranPicker({ value, onChange, disabled }: { value: string; onChange: (v: string) => void; disabled?: boolean }) {
  const tanggal = useMemo(() => {
    const a = Number(value.split('/')[0])
    if (!a || a < 2000 || a > 2100) return null
    return `${a}-07-01`
  }, [value])
  return (
    <CustomDatePicker
      label="Tahun Ajaran"
      hint="Pilih tanggal apa pun di dalam tahun ajaran (mulai Juli)."
      value={tanggal}
      disabled={disabled}
      onChange={(v) => {
        if (!v) return
        const y = Number(v.slice(0, 4))
        const m = Number(v.slice(5, 7))
        onChange(m >= 7 ? `${y}/${y + 1}` : `${y - 1}/${y}`)
      }}
    />
  )
}

/** Jenis perangkat untuk kartu identitas (WebView userAgent). */
function deviceKind(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  if (/Android/i.test(ua)) return 'HP Android'
  if (/iPhone|iPad|iPod/i.test(ua)) return 'iPhone/iPad'
  if (/Windows/i.test(ua)) return 'PC Windows'
  if (/Macintosh/i.test(ua)) return 'Mac'
  if (/Linux/i.test(ua)) return 'PC Linux'
  return 'Perangkat'
}

export function SettingsPage() {
  const initialSection = useUi((s) => s.section)
  const status = useApp((s) => s.status)
  const boot = useApp((s) => s.boot)
  const setStatus = useApp((s) => s.setStatus)
  const prefs = usePrefs()
  const play = useSfx()

  const isHost = status?.mode === 'host'
  const [sec, setSec] = useState<Section>(
    (['profile', 'classes', 'rules', 'contacts', 'network', 'audio', 'backup', 'device'].includes(initialSection ?? '')
      ? initialSection
      : 'profile') as Section,
  )

  const [notifyState, setNotifyState] = useState<'granted' | 'denied' | 'prompt' | null>(null)
  const [checking, setChecking] = useState(false)
  const [camState, setCamState] = useState<PermissionState | null>(null)

  // Status izin kamera & notifikasi dibaca ulang setiap tab Perangkat dibuka.
  useEffect(() => {
    void notifyPermission().then(setNotifyState)
    if (!isAndroid) return
    void cameraPermission().then(setCamState)
  }, [sec])

  useEffect(() => {
    if (initialSection && ['profile', 'classes', 'rules', 'contacts', 'network', 'audio', 'backup', 'device'].includes(initialSection)) {
      setSec(initialSection as Section)
    }
  }, [initialSection])

  // Profile state
  const [schoolName, setSchoolName] = useState(boot?.account?.school_name ?? '')
  const [schoolLevel, setSchoolLevel] = useState<SchoolLevel>(boot?.account?.school_level ?? 'SMK')
  const [username, setUsername] = useState(boot?.account?.username ?? '')
  const [year, setYear] = useState(boot?.account?.academic_year ?? '')
  const [advisor, setAdvisor] = useState(boot?.account?.advisor_name ?? '')
  const [oldPw, setOldPw] = useState('')
  const [newPw, setNewPw] = useState('')

  // Classes state
  const [newClass, setNewClass] = useState('')
  const [importText, setImportText] = useState('')
  // Wali kelas & nomor WA per kelas (fitur Kabar Cepat WhatsApp).
  const [homeroom, setHomeroom] = useState<Record<number, { name: string; phone: string }>>({})

  // Operational rules state
  const [rules, setRules] = useState<SettingsMap | null>(boot?.settings ?? null)
  const [deviceName, setDeviceName] = useState(status?.device_name ?? '')
  const [busy, setBusy] = useState(false)
  // Layar kunci selama pemulihan + unggah ulang ke Server Pusat (mode Cloud).

  const [restore, setRestore] = useState<{ open: boolean; tahap: string; catatan?: string }>({
    open: false,
    tahap: '',
  })
  // Periksa update manual (tombol di tab Perangkat). `app.update` memaksa
  // pengecekan ulang ke latest.json GitHub, bukan menunggu cache 12 jam.
  const checkUpdate = async () => {
    setChecking(true)
    try {
      const info = await call<{ version: string; current: string; download_url: string } | null>('app.update')
      if (info && info.version) {
        toast('info', `Versi ${info.version} tersedia`, 'Versi terpasang ' + info.current + '.')
        if (info.download_url) await openExternal(info.download_url)
      } else {
        toast('success', 'Aplikasi sudah terbaru', `Versi terpasang ${APP_VERSION}.`)
      }
    } catch (e) {
      toast('error', 'Gagal memeriksa update', e instanceof Error ? e.message : 'Periksa koneksi internet lalu coba lagi.')
    } finally {
      setChecking(false)
    }
  }

  const [licenseKey, setLicenseKey] = useState('')
  const [showLicenseForm, setShowLicenseForm] = useState(false)
  const license = boot?.license ?? status?.license

  useEffect(() => {
    const acc = boot?.account
    if (acc) {
      setSchoolName(acc.school_name)
      setSchoolLevel(acc.school_level)
      setUsername(acc.username)
      setYear(acc.academic_year)
      setAdvisor(acc.advisor_name ?? '')
      setRules(boot.settings)
    }
  }, [boot])

  const activateLicense = async () => {
    if (!licenseKey.trim()) {
      toast('error', 'Masukkan kode lisensi MEDPRO....')
      return
    }
    setBusy(true)
    try {
      const next = await call<LicenseStatus>('license.activate', { key: licenseKey.trim() })
      await useApp.getState().refresh()
      setLicenseKey('')
      setShowLicenseForm(false)
      play('success')
      toast('success', `Lisensi ${next.tier} aktif`, next.school ?? undefined)
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const sessions = useQuery<Session[]>('session.list', {}, isHost && sec === 'network')
  const audits = useQuery<AuditLog[]>('audit.list', {}, isHost && sec === 'network')

  const saveProfile = async () => {
    await run(
      'account.update',
      {
        school_name: schoolName.trim(),
        school_level: schoolLevel,
        username: username.trim(),
        academic_year: year.trim(),
        advisor_name: advisor.trim() || null,
      },
      'Profil sekolah diperbarui',
    )
  }

  const changePassword = async () => {
    if (!oldPw) {
      toast('error', 'Password lama wajib diisi')
      return
    }
    // Sama dengan aturan backend: minimal 6 karakter, maksimal 128.
    if (newPw.length < 6) {
      toast('error', 'Password baru minimal 6 karakter')
      return
    }
    if (newPw.length > 128) {
      toast('error', 'Password baru maksimal 128 karakter')
      return
    }
    const res = await run('account.change_password', { old_password: oldPw, new_password: newPw }, 'Password berhasil diubah')
    if (res) {
      setOldPw('')
      setNewPw('')
    }
  }

  const addClass = async () => {
    if (!newClass.trim()) return
    const res = await run('class.save', { name: newClass.trim() }, 'Kelas ditambahkan')
    if (res) setNewClass('')
  }

  const importClasses = async () => {
    const names = importText
      .split(/[\n,]/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (!names.length) return
    const res = await run('class.import', { names }, `${names.length} kelas diimpor`)
    if (res) setImportText('')
  }

  const deleteClass = async (id: number, name: string) => {
    const ok = await ask({
      title: `Hapus kelas ${name}?`,
      text: 'Kelas hanya dapat dihapus jika tidak ada pasien yang terdaftar di kelas ini.',
      action: 'Hapus',
      danger: true,
    })
    if (ok) await run('class.delete', { id }, 'Kelas dihapus')
  }

  const saveRules = async () => {
    if (!rules) return
    await run(
      'settings.set',
      {
        values: {
          sanction_light_text: rules.sanction_light_text,
          sanction_medium_text: rules.sanction_medium_text,
          sanction_heavy_text: rules.sanction_heavy_text,
          sanction_reset_period: rules.sanction_reset_period,
          expiry_warning_days: rules.expiry_warning_days,
          rest_limit_minutes: rules.rest_limit_minutes,
          late_after_minutes: rules.late_after_minutes,
          absent_after_minutes: rules.absent_after_minutes,
          backup_interval_days: rules.backup_interval_days,
          host_port: rules.host_port,
        },
      },
      'Pengaturan operasional disimpan',
    )
  }

  const toggleServer = async (on: boolean) => {
    setBusy(true)
    try {
      const next = await call<AppStatus>(on ? 'app.host_start' : 'app.host_stop')
      await setStatus(next)
      toast(on ? 'success' : 'info', on ? 'Server lokal aktif' : 'Server lokal dimatikan')
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  // Ganti mode jaringan (LAN/WiFi Router/Hotspot/Cloud) dengan konfirmasi bila
  // ada perangkat Client yang akan terputus. Satu mode selalu aktif: mematikan
  // mode lokal yang sedang dipakai juga mematikan server, mematikan Cloud
  // mengembalikan pemakaian ke WiFi Router.
  const switchMode = async (m: 'LAN' | 'HOTSPOT' | 'WIFI' | 'CLOUD', on: boolean) => {
    const cur = boot?.settings?.network_mode ?? 'WIFI'
    const n = sessions.data?.length ?? 0
    if (cur === m) {
      if (on) return
      if (m === 'CLOUD') {
        const ok = await ask({
          title: 'Matikan mode Cloud?',
          text: n > 0 ? `${n} perangkat Client akan terputus dari Server Pusat.` : 'Pasangan perangkat kembali memakai QR jaringan lokal.',
          action: 'Matikan',
          danger: n > 0,
        })
        if (!ok) return
        await run('settings.set', { values: { network_mode: 'WIFI' } }, 'Kembali ke WiFi Router')
        return
      }
      const ok = await ask({
        title: `Matikan jaringan ${NETWORK_MODES[m]}?`,
        text: n > 0 ? `${n} perangkat Client akan terputus dan harus masuk ulang.` : 'Perangkat Client tidak akan bisa terhubung ke perangkat ini.',
        action: 'Matikan',
        danger: n > 0,
      })
      if (!ok) return
      if (status?.server.running) await toggleServer(false)
      return
    }
    if (!on) return
    if (n > 0) {
      const ok = await ask({
        title: `Ganti ke ${NETWORK_MODES[m]}?`,
        text: `${n} perangkat Client yang terhubung akan terputus dan harus pasang ulang pada jaringan baru.`,
        action: 'Ganti Jaringan',
        danger: true,
      })
      if (!ok) return
    }
    await run('settings.set', { values: { network_mode: m } }, `Mode jaringan diganti ke ${NETWORK_MODES[m]}`)
    if (m !== 'CLOUD' && !status?.server.running) await toggleServer(true)
  }

  const kickSession = async (s: Session) => {
    const ok = await ask({
      title: `Putus sesi ${s.device_name}?`,
      text: `Perangkat (${s.ip_address}) harus masuk ulang menggunakan password akun sekolah.`,
      action: 'Putus Sesi',
      danger: true,
    })
    if (ok) await run('session.kick', { id: s.id }, `Sesi ${s.device_name} diputus`)
  }

  const doBackup = async () => {
    setBusy(true)
    try {
      const ok = await saveBackup()
      if (ok) {
        toast('success', 'File backup berhasil disimpan')
        await useApp.getState().refresh()
      }
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  /** Opsi kedua: tarik semua data Cloud ke SQLite lalu simpan .medpro-backup. */
  const doCloudBackup = async () => {
    setBusy(true)
    try {
      const ok = await saveCloudBackup()
      if (ok) {
        toast('success', 'Backup Cloud tersimpan', 'Data Cloud sudah ditarik ke perangkat ini lalu dikemas jadi .medpro-backup')
        await useApp.getState().refresh()
      }
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const doRestore = async () => {
    const ok = await ask({
      title: 'Pulihkan dari file backup?',
      text: 'Data saat ini di Akun Pusat akan digantikan oleh isi file backup (.zip).',
      action: 'Pilih File & Pulihkan',
      danger: true,
    })
    if (!ok) return

    const viaCloud = !!status?.cloud_enabled && status.cloud_state === 'ACTIVE'
    setBusy(true)
    let mulaiCloud = false
    try {
      // PILIH FILE DULU: dialog berkas langsung terbuka setelah konfirmasi pertama,
      // sebelum ada penandaan/unggahan apa pun ke Server Pusat. Konfirmasi unggah
      // baru muncul setelah berkas dipilih dan data lokal berhasil dipulihkan.
      setRestore({ open: true, tahap: 'Menunggu pemilihan file backup…' })
      const done = await restoreBackup()
      if (!done) {
        setRestore({ open: false, tahap: '' })
        return
      }
      // Berkas sudah dipilih & data lokal dipulihkan: status loading diganti,
      // tidak lagi "menunggu pemilihan file".
      setRestore({ open: true, tahap: 'Bersiap mengunggah ke Server Pusat…' })
      if (viaCloud) {
        const lanjut = await ask({
          title: 'Unggah hasil pemulihan ke Server Pusat?',
          text:
            'Seluruh data hasil backup akan diunggah otomatis ke Server Pusat, ' +
            'dan perangkat Client perlu mengunduh ulang. Proses ini tidak bisa dibatalkan di tengah jalan.',
          action: 'Konfirmasi',
        })
        if (!lanjut) {
          toast(
            'warning',
            'Backup dipulihkan secara lokal',
            'Data di Server Pusat belum berubah; perangkat lain masih memakai data lama.',
          )
          await useApp.getState().refresh()
          return
        }
        setRestore({ open: true, tahap: 'Menandai pemulihan di Server Pusat…' })
        await call('cloud.restore_begin')
        mulaiCloud = true
        setRestore({ open: true, tahap: 'Mengunggah data ke Server Pusat… 0%' })
        // Dikirim bertahap supaya layar kunci bisa menampilkan kemajuan dan satu
        // permintaan tidak berjalan terlalu lama. Kemajuan dalam persen: sisa
        // antrean dibandingkan total putaran pertama.
        let hasil = { sent: 0, pending: 0 }
        let total0 = 0
        for (let i = 0; i < 80; i++) {
          hasil = await call<{ sent: number; pending: number }>('cloud.restore_push')
          if (total0 === 0) total0 = hasil.sent + hasil.pending
          const pct = total0 > 0 ? Math.max(0, Math.min(100, Math.round(((total0 - hasil.pending) / total0) * 100))) : 0
          if (hasil.pending === 0 || hasil.sent === 0) break
          setRestore({
            open: true,
            tahap: `Mengunggah data ke Server Pusat… ${pct}%`,
          })
        }
        // Sisa antrean (mis. sinyal jelek) tetap dikirim otomatis setelah ini.
        if (hasil.pending > 0) {
          toast('warning', 'Sebagian data masih menunggu', `${hasil.pending} data akan dikirim otomatis saat sambungan stabil.`)
          // Jangan tandai DONE saat masih ada sisa: Server Pusat menganggap
          // pemulihan batal supaya Client tidak menarik data setengah jadi.
          await call('cloud.restore_end', { status: 'CANCELLED' })
        } else {
          await call('cloud.restore_end', { status: 'DONE' })
        }
        setRestore({ open: true, tahap: 'Menyiapkan aplikasi…', catatan: 'Aplikasi akan dimulai ulang otomatis.' })
        setTimeout(() => window.location.reload(), 1200)
        return
      }
      if (status?.cloud_enabled && status.cloud_state !== 'ACTIVE') {
        toast(
          'warning',
          'Backup berhasil dipulihkan',
          'Data di Server Pusat belum diperbarui karena langganan Cloud tidak aktif. Perpanjang lisensi lalu tekan Sinkronkan Sekarang.',
        )
      } else {
        toast('success', 'Backup berhasil dipulihkan')
      }
      await useApp.getState().refresh()
    } catch (e) {
      if (mulaiCloud) await call('cloud.restore_end', { status: 'CANCELLED' }).catch(() => undefined)
      setRestore({ open: false, tahap: '' })
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const logout = async () => {
    const ok = await ask({
      title: 'Keluar dari perangkat ini?',
      text: isHost
        ? 'Pembagian data lokal akan dimatikan. Data sekolah tetap aman di perangkat ini.'
        : 'Perangkat ini akan terputus dari Akun Pusat.',
      action: 'Keluar',
      danger: true,
    })
    if (!ok) return
    const next = await call<AppStatus>('app.logout')
    await setStatus(next)
  }

  return (
    <div className="grid gap-5">
      <SegmentedTabs<Section>
        label="Bagian Pengaturan"
        value={sec}
        onChange={setSec}
        tabs={[
          { value: 'profile', label: 'Profil Sekolah' },
          { value: 'classes', label: 'Daftar Kelas' },
          { value: 'rules', label: 'Operasional & Sanksi' },
          { value: 'contacts', label: 'Kontak Darurat' },
          { value: 'network', label: 'Jaringan & Audit' },
          { value: 'audio', label: 'Tampilan & Efek' },
          { value: 'backup', label: 'Cadangan & Pemulihan' },
          { value: 'device', label: 'Perangkat' },
        ]}
      />

      {sec === 'profile' && (
        <div className="grid gap-5">
          {!isHost && (
            <AlertBanner tone="info" icon={School} title="Mode Perangkat Terhubung">
              Perubahan profil sekolah dan password hanya dapat dilakukan dari Akun Pusat (Host).
            </AlertBanner>
          )}
          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <h2 className="text-h2">Profil Sekolah &amp; Akun</h2>
            <div className="grid gap-4 sm:grid-cols-[1fr_140px]">
              <div className="grid gap-1.5">
                <CustomInput
                  label="Nama Sekolah"
                  value={schoolName}
                  onChange={setSchoolName}
                  disabled={!isHost || !!license?.active}
                />
                {license?.active && (
                  <p className="text-caption text-text-muted">
                    Terkunci lisensi <span className="font-semibold">{license.school}</span>. Ubah nama sekolah berarti
                    mengajukan lisensi baru.
                  </p>
                )}
              </div>
              <CustomSelect
                label="Tingkat"
                value={schoolLevel}
                onChange={setSchoolLevel}
                options={LEVELS.map((l) => ({ value: l, label: l, hint: LEVEL_HINT[l] }))}
                disabled={!isHost || !!license?.active}
              />
            </div>
            <div className="grid gap-4 sm:grid-cols-3">
              <CustomInput label="Username Akun" value={username} onChange={setUsername} mono disabled={!isHost} />
              <TahunAjaranPicker value={year} onChange={setYear} disabled={!isHost} />
              <CustomInput label="Nama Pembina" value={advisor} onChange={setAdvisor} disabled={!isHost} />
            </div>
            {isHost && (
              <div className="flex justify-end">
                <Button variant="primary" onClick={() => void saveProfile()}>Simpan Profil</Button>
              </div>
            )}
          </section>

          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound size={18} className="text-pmi-600" />
                <div>
                  <h2 className="text-h2">Lisensi MedicalPro</h2>
                  <p className="text-caption text-text-secondary">
                    {license?.tier === 'PMR'
                      ? 'Edisi Komunitas — MedicalPro (Tarif Mandiri / Kas PMR)'
                      : license?.tier === 'SCHOOL'
                        ? 'Lisensi Resmi Sekolah / Instansi (Ekspor laporan bersih tanpa label komunitas)'
                        : isHost
                          ? 'Belum ada lisensi aktif di perangkat Host ini.'
                          : 'Perangkat Client Cloud — lisensi diatur di perangkat Akun Pusat (Host).'}
                  </p>
                </div>
              </div>
              {license?.active ? (
                <Badge tone="success" icon={ShieldCheck}>
                  Aktif · {license.tier}
                </Badge>
              ) : isHost ? (
                <Badge tone="warning">Tidak Aktif</Badge>
              ) : (
                <Badge tone="neutral" icon={Cloud}>
                  Client Cloud
                </Badge>
              )}
            </div>

            {isHost && !license?.active && license?.reason && (
              <AlertBanner tone="warning" icon={ShieldAlert} title="Lisensi tidak berlaku di perangkat ini">
                {license.reason}
              </AlertBanner>
            )}

            {license?.active && (
              <dl className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3 text-body sm:grid-cols-3">
                <div>
                  <dt className="text-caption text-text-secondary">Nama Sekolah / Unit</dt>
                  <dd className="font-semibold">{license.school ?? '-'}</dd>
                </div>
                <div>
                  <dt className="text-caption text-text-secondary">Tier Lisensi</dt>
                  <dd className="font-semibold">{license.tier}</dd>
                </div>
                <div>
                  <dt className="text-caption text-text-secondary">ID &amp; Tanggal Terbit</dt>
                  <dd className="tnum min-w-0 overflow-x-auto whitespace-nowrap font-mono text-caption">
                    {license.id ?? '-'} · {license.issued_at ?? '-'}
                  </dd>
                </div>
              </dl>
            )}

            <div className="flex flex-col gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-caption text-text-secondary">
                Belum punya kode lisensi? Minta ke pengelola sekolah lewat situs resmi MedicalPro.
              </p>
              <Button
                size="sm"
                variant="secondary"
                icon={ExternalLink}
                onClick={() => window.open(SITE_URL, '_blank', 'noopener,noreferrer')}
              >
                medicalpro.prixmastudio.web.id
              </Button>
            </div>

            {isHost && (!license?.active || showLicenseForm) && (
              <div className="grid gap-2">
                <div className="flex flex-col gap-2 sm:flex-row">
                  <CustomInput
                    placeholder="Tempel kode lisensi MEDPRO...."
                    value={licenseKey}
                    onChange={setLicenseKey}
                    mono
                    className="min-w-0 flex-1"
                  />
                  <div className="flex gap-2">
                    <Button variant="primary" loading={busy} onClick={() => void activateLicense()}>
                      Aktivasi Kode
                    </Button>
                    {license?.active && (
                      <Button variant="ghost" onClick={() => setShowLicenseForm(false)}>
                        Batal
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {isHost && license?.active && !showLicenseForm && (
              <div className="flex justify-end">
                <Button variant="secondary" onClick={() => setShowLicenseForm(true)}>
                  Ganti / Aktivasi Ulang Kode
                </Button>
              </div>
            )}
          </section>

          <UpdateBanner />

          <CloudLicenseCard />

          {/* Antrean Cloud: rincian per baris + retry + buang (juga ikut gating cloud). */}
          {status?.cloud_enabled && <CloudQueueTable />}

          {/* Dua kartu berikut hanya berguna bila perangkat memakai Cloud. */}
          {status?.cloud_enabled && (
            <>
              <CloudConflictCard />
              <CloudPhotoCard />
            </>
          )}

          {isHost && (
            <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
              <div>
                <h2 className="text-h2">Ganti Password Akun</h2>
                <p className="text-caption text-text-secondary">
                  Mengganti password akan memutus semua sesi perangkat Client yang sedang terhubung.
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <CustomInput label="Password Lama" type="password" value={oldPw} onChange={setOldPw} />
                <CustomInput label="Password Baru" type="password" placeholder="Minimal 6 karakter" value={newPw} onChange={setNewPw} />
              </div>
              <div className="flex justify-end">
                <Button variant="secondary" onClick={() => void changePassword()}>Ubah Password</Button>
              </div>
            </section>
          )}
        </div>
      )}

      {sec === 'classes' && (
        <div className="grid gap-5">
          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <h2 className="text-h2">Daftar Kelas</h2>
            <p className="text-caption text-text-secondary">
              Daftar ini menjadi satu-satunya sumber dropdown Kelas pada form pasien agar statistik tetap rapi.
            </p>
            <div className="flex gap-2">
              <CustomInput
                placeholder="Contoh: X RPL 3"
                value={newClass}
                onChange={setNewClass}
                className="min-w-0 flex-1"
              />
              <Button variant="primary" icon={Plus} onClick={() => void addClass()}>
                Tambah
              </Button>
            </div>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
              {boot?.classes.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle px-3 py-2"
                >
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{c.name}</p>
                    <p className="tnum text-caption text-text-secondary">{c.patient_count} pasien</p>
                  </div>
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    label={`Hapus ${c.name}`}
                    onClick={() => void deleteClass(c.id, c.name)}
                  />
                </div>
              ))}
            </div>
          </section>

          <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <h3 className="text-h3">Wali Kelas &amp; WhatsApp (untuk Kabar Cepat)</h3>
            <p className="text-caption text-text-secondary">
              Nomor ini otomatis terisi saat fitur "Kabar Cepat WhatsApp" dipilih penerima "Wali Kelas".
            </p>
            <div className="grid gap-2">
              {boot?.classes.map((c) => {
                const nilai = homeroom[c.id] ?? { name: c.homeroom_name ?? '', phone: c.homeroom_phone ?? '' }
                return (
                  <div key={c.id} className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3 sm:grid-cols-[10rem_1fr_1fr_auto] sm:items-end">
                    <p className="text-caption font-semibold text-text-primary sm:pb-3">{c.name}</p>
                    <CustomInput
                      label="Nama Wali Kelas"
                      value={nilai.name}
                      onChange={(v) => setHomeroom({ ...homeroom, [c.id]: { ...nilai, name: v } })}
                    />
                    <CustomInput
                      label="Nomor WhatsApp"
                      inputMode="tel"
                      value={nilai.phone}
                      onChange={(v) => setHomeroom({ ...homeroom, [c.id]: { ...nilai, phone: v } })}
                    />
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() =>
                        void run(
                          'class.save',
                          { id: c.id, name: c.name, homeroom_name: nilai.name, homeroom_phone: nilai.phone },
                          `Wali kelas ${c.name} disimpan`,
                        )
                      }
                    >
                      Simpan
                    </Button>
                  </div>
                )
              })}
            </div>
          </section>

          <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <h3 className="text-h3">Impor Cepat Banyak Kelas</h3>
            <CustomTextarea
              placeholder="Pisahkan dengan baris baru atau koma, contoh:&#10;X TKJ 1&#10;X TKJ 2&#10;XI TKJ 1"
              value={importText}
              onChange={setImportText}
              rows={3}
            />
            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => void importClasses()}>Impor Daftar Kelas</Button>
            </div>
          </section>
        </div>
      )}

      {sec === 'rules' && rules && (
        <section className="grid gap-5 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
          <div>
            <h2 className="text-h2">Aturan Sanksi Jaga &amp; Operasional</h2>
            <p className="text-caption text-text-secondary">
              Seluruh batas peringatan dibaca langsung dari pengaturan ini (tanpa hardcode).
            </p>
          </div>

          <div className="grid gap-4">
            <CustomInput
              label="Sanksi 1× Tidak Hadir (Ringan)"
              value={rules.sanction_light_text}
              onChange={(v) => setRules({ ...rules, sanction_light_text: v })}
            />
            <CustomInput
              label="Sanksi 2× Tidak Hadir (Sedang)"
              value={rules.sanction_medium_text}
              onChange={(v) => setRules({ ...rules, sanction_medium_text: v })}
            />
            <CustomInput
              label="Sanksi 3× Tidak Hadir (Berat)"
              value={rules.sanction_heavy_text}
              onChange={(v) => setRules({ ...rules, sanction_heavy_text: v })}
            />
            <CustomSelect<SettingsMap['sanction_reset_period']>
              label="Periode Reset Pelanggaran"
              value={rules.sanction_reset_period}
              onChange={(v) => setRules({ ...rules, sanction_reset_period: v })}
              options={[
                { value: 'monthly', label: 'Per Bulan' },
                { value: 'semester', label: 'Per Semester' },
                { value: 'manual', label: 'Reset Manual' },
              ]}
            />
          </div>

          <div className="grid gap-4 border-t border-border-subtle pt-4 sm:grid-cols-2 lg:grid-cols-3">
            <NumberInput
              label="Kapasitas Maksimal UKS (orang)"
              value={rules.uks_capacity}
              onChange={(v) => setRules({ ...rules, uks_capacity: v ?? 8 })}
              hint="Dipakai untuk peringatan sedang (≥80%) dan tinggi (melebihi kapasitas)."
            />
            <NumberInput
              label="Peringatan Expired (H-hari)"
              value={rules.expiry_warning_days}
              onChange={(v) => setRules({ ...rules, expiry_warning_days: v ?? 30 })}
            />
            <NumberInput
              label="Batas Istirahat UKS (menit)"
              value={rules.rest_limit_minutes}
              onChange={(v) => setRules({ ...rules, rest_limit_minutes: v ?? 120 })}
            />
            <NumberInput
              label="Batas Telat Jaga (menit)"
              value={rules.late_after_minutes}
              onChange={(v) => setRules({ ...rules, late_after_minutes: v ?? 15 })}
            />
            <NumberInput
              label="Batas Alfa Otomatis (menit)"
              value={rules.absent_after_minutes}
              onChange={(v) => setRules({ ...rules, absent_after_minutes: v ?? 60 })}
            />
            <NumberInput
              label="Pengingat Backup (hari)"
              value={rules.backup_interval_days}
              onChange={(v) => setRules({ ...rules, backup_interval_days: v ?? 7 })}
            />
            <NumberInput
              label="Nomor Jaringan Server Lokal"
              value={rules.host_port}
              onChange={(v) => setRules({ ...rules, host_port: v ?? 4127 })}
            />
          </div>

          <div className="flex justify-end">
            <Button variant="primary" onClick={() => void saveRules()}>Simpan Pengaturan</Button>
          </div>
        </section>
      )}

      {sec === 'contacts' && <EmergencyContactList />}

      {sec === 'network' && (
        <div className="grid gap-5">
          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex items-center gap-3">
              <Smartphone size={22} className="text-pmi-600" />
              <div>
                <h2 className="text-h2">Identitas Perangkat</h2>
                <p className="text-caption text-text-secondary">
                  Nama ini tampil pada log audit, daftar sesi Client, dan Server Pusat.
                </p>
              </div>
            </div>
            <dl className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3 text-caption">
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Jenis Perangkat</dt>
                <dd className="font-semibold">{deviceKind()}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Peran</dt>
                <dd className="font-semibold">{isHost ? 'Host (Akun Pusat)' : 'Client'}</dd>
              </div>
              {isHost && status?.server.running && status.server.port && (
                <div className="flex justify-between gap-3">
                  <dt className="text-text-secondary">Server Lokal</dt>
                  <dd className="tnum font-semibold">
                    {status.server.ips[0] ?? '?'}:{status.server.port}
                  </dd>
                </div>
              )}
            </dl>
            <div className="flex gap-2">
              <CustomInput value={deviceName} onChange={setDeviceName} className="min-w-0 flex-1" aria-label="Nama perangkat" />
              <Button
                variant="secondary"
                onClick={() =>
                  void call('app.set_device_name', { device_name: deviceName.trim() }).then(
                    () => toast('success', 'Nama perangkat diperbarui'),
                    (e: { message: string }) => toast('error', e.message),
                  )
                }
              >
                Simpan
              </Button>
            </div>
          </section>

          {isHost && boot && (
            <>
              <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
                <div className="flex items-center gap-3">
                  <Cloud size={22} className="text-pmi-600" />
                  <div>
                    <h2 className="text-h2">Cloud (Server Pusat)</h2>
                    <p className="text-caption text-text-secondary">
                      Sinkronisasi data lewat internet; perangkat Client berpasangan memakai kode MEDPAIR.
                    </p>
                  </div>
                </div>
                {status?.cloud_enabled && status.cloud_state === 'ACTIVE' && (
                  <>
                    <CustomToggle
                      checked={boot.settings?.network_mode === 'CLOUD'}
                      onChange={(v) => void switchMode('CLOUD', v)}
                      label="Gunakan Cloud untuk Pasang Perangkat"
                      hint="Nonaktifkan bila sekolah memasang perangkat lewat QR lokal."
                    />
                    <CloudPairingCard />
                  </>
                )}
                {status?.cloud_enabled && status.cloud_state !== 'ACTIVE' && (
                  <p className="text-caption text-text-muted">
                    Cloud belum aktif. Aktifkan lewat kode lisensi pada tab Akun &amp; Lisensi.
                  </p>
                )}
                {!status?.cloud_enabled && (
                  <p className="text-caption text-text-muted">Fitur Cloud tidak tersedia pada perangkat ini.</p>
                )}
              </section>

              <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
                <div className="flex items-center gap-3">
                  <Wifi size={22} className="text-pmi-600" />
                  <div>
                    <h2 className="text-h2">Jaringan Lokal</h2>
                    <p className="text-caption text-text-secondary">
                      Pilih satu jaringan tempat perangkat Client berpasangan lewat QR.
                    </p>
                  </div>
                </div>
                <CustomToggle
                  checked={!!status?.server.running}
                  onChange={(v) => void toggleServer(v)}
                  disabled={busy}
                  tone="success"
                  label="Server Akun Pusat"
                  hint="Nyalakan agar perangkat anggota dapat terhubung dalam 1 jaringan."
                />
                {(['LAN', 'WIFI', 'HOTSPOT'] as const).map((m) => (
                  <CustomToggle
                    key={m}
                    checked={boot.settings?.network_mode === m}
                    onChange={(v) => void switchMode(m, v)}
                    label={NETWORK_MODES[m]}
                    hint={
                      m === 'LAN'
                        ? 'Kabel/pemancar WiFi sekolah yang sama (DHCP biasa).'
                        : m === 'WIFI'
                          ? 'Router WiFi; mode dasar bila tidak yakin.'
                          : 'Tethering Hotspot dari HP Host; Client menyambung ke Hotspot.'
                    }
                  />
                ))}
                {status?.cloud_state !== 'ACTIVE' && status?.server.running && status.server.port && (
                  <QrPairingCard
                    ips={status.server.ips}
                    port={status.server.port}
                    username={boot.account?.username ?? ''}
                    schoolName={boot.account?.school_name ?? ''}
                  />
                )}
              </section>

              <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
                <h2 className="text-h2">Perangkat Terhubung ({sessions.data?.length ?? 0})</h2>
                {sessions.data?.length ? (
                  <ul className="grid gap-2">
                    {sessions.data.map((s) => (
                      <li
                        key={s.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-bg-subtle p-3"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold">{s.device_name}</p>
                          <p className="tnum overflow-x-auto whitespace-nowrap font-mono text-caption text-text-secondary">
                            {s.ip_address} · Aktif {dateTime(s.last_seen_at)}
                          </p>
                        </div>
                        <Button size="sm" variant="danger" icon={UserX} onClick={() => void kickSession(s)}>
                          Kick
                        </Button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-caption text-text-muted">Belum ada perangkat Client yang aktif.</p>
                )}
              </section>

              <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
                <h2 className="text-h2">Audit Log Aktivitas</h2>
                <AuditLogTimeline logs={audits.data ?? []} />
              </section>
            </>
          )}
        </div>
      )}

      {sec === 'audio' && (
        <>
        <section className="mp-rise grid gap-5 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
          <div className="flex items-center gap-3">
            <Sparkles size={22} className="text-pmi-600" />
            <div>
              <h2 className="text-h2">Animasi & Efek Visual</h2>
              <p className="text-caption text-text-secondary">
                Efek halus: teks gradasi, kartu terangkat, kilau kartu, partikel latar, dan angka bergerak di Dashboard.
              </p>
            </div>
          </div>

          <CustomToggle
            checked={prefs.animations}
            onChange={(animations) => prefs.set({ animations })}
            label="Aktifkan Animasi & Efek"
            hint="Matikan bila perangkat terasa berat — semua efek visual langsung diam tanpa mengubah data apa pun."
          />
        </section>

        <section className="grid gap-5 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
          <div className="flex items-center gap-3">
            <Volume2 size={22} className="text-pmi-600" />
            <div>
              <h2 className="text-h2">Efek Suara Offline</h2>
              <p className="text-caption text-text-secondary">
                Dibuat langsung oleh aplikasi, tanpa file audio tambahan (0 KB).
              </p>
            </div>
          </div>

          <CustomToggle
            checked={prefs.sfx}
            onChange={(sfx) => prefs.set({ sfx })}
            label="Aktifkan Efek Suara"
            hint="Bunyi halus untuk klik, simpan data, peringatan, dan scan QR berhasil."
          />

          <div className="grid gap-2">
            <div className="flex items-center justify-between text-caption">
              <span className="font-semibold text-text-secondary">Volume Efek Suara</span>
              <span className="tnum font-semibold text-text-primary">{prefs.volume}%</span>
            </div>
            <CustomSlider
              label="Volume Efek Suara"
              value={prefs.volume}
              onChange={(volume) => prefs.set({ volume })}
              onCommit={() => play('scan_ok')}
            />
          </div>

          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="secondary" onClick={() => play('tap')}>Tes Klik</Button>
            <Button size="sm" variant="secondary" onClick={() => play('scan_ok')}>Tes Scan QR</Button>
            <Button size="sm" variant="secondary" onClick={() => play('success')}>Tes Sukses</Button>
            <Button size="sm" variant="secondary" onClick={() => play('warning')}>Tes Peringatan</Button>
          </div>
        </section>

        </>
      )}

      {sec === 'backup' && (
        <div className="grid gap-5">
          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-h2">Cadangan &amp; Pemulihan Data</h2>
                <p className="text-caption text-text-secondary">
                  Backup Lokal membungkus data sekolah + seluruh foto ke 1 arsip. Backup Online mengambil data sekolah
                  dari Server Pusat lebih dulu, lalu menyimpannya dalam format `.medpro-backup` yang sama.
                </p>
              </div>
              {boot?.settings?.last_backup_at ? (
                <Badge tone="success" icon={DatabaseBackup}>
                  Terakhir: {dateTime(boot.settings?.last_backup_at)}
                </Badge>
              ) : (
                <Badge tone="warning">Belum pernah backup</Badge>
              )}
            </div>

            {isHost ? (
              <div className="flex flex-wrap gap-3">
                <Button variant="primary" icon={Download} loading={busy} onClick={() => void doBackup()}>
                  Export Backup 1-Klik
                </Button>
                <Button variant="secondary" icon={Upload} loading={busy} onClick={() => void doRestore()}>
                  Restore dari File Backup
                </Button>
                {status?.cloud_enabled && status.cloud_state !== 'EXPIRED' && (
                  <Button variant="secondary" icon={CloudDownload} loading={busy} onClick={() => void doCloudBackup()}>
                    Backup Cloud ke Lokal
                  </Button>
                )}
              </div>
            ) : (
              <AlertBanner tone="info" icon={DatabaseBackup} title="Hanya dari Akun Pusat">
                Backup dan pemulihan data hanya bisa dilakukan dari perangkat Akun Pusat (Host).
              </AlertBanner>
            )}
          </section>

          <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div>
              <h3 className="text-h3">Sesi Perangkat</h3>
              <p className="text-caption text-text-secondary">
                {isHost ? 'Keluar untuk kembali ke layar masuk tanpa menghapus data sekolah di perangkat ini.' : 'Putuskan perangkat ini dari Akun Pusat.'}
              </p>
            </div>
            <Button variant="danger" icon={LogOut} onClick={() => void logout()}>
              Keluar
            </Button>
          </section>
        </div>
      )}

      <BlockingOverlay
        open={restore.open}
        title="Memulihkan data sekolah"
        note="Seluruh interaksi dikunci sampai pemulihan dan unggah data selesai."
        steps={restore.tahap ? [restore.tahap] : undefined}
      />
      {restore.catatan && <span className="sr-only">{restore.catatan}</span>}

      {sec === 'device' && (
        <div className="grid gap-5">
          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-h2">Mode Layar Meja UKS</h2>
                <p className="text-caption text-text-secondary">
                  Tampilan read-only untuk PC/tablet di meja UKS: hanya siswa yang sedang dirawat &amp; petugas yang
                  jaga. Tanpa menu kas, pengaturan, atau data sensitif.
                </p>
              </div>
              <Button variant="primary" icon={Monitor} onClick={() => openKiosk(true)}>
                Buka Layar Meja UKS
              </Button>
            </div>
          </section>

          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-h2">Izin Kamera</h2>
                <p className="text-caption text-text-secondary">
                  Dibutuhkan untuk Scan QR kartu pelajar, presensi jaga, dan pemindaian saat menambah siswa.
                </p>
              </div>
              <Badge tone={camState === 'granted' ? 'success' : camState === 'denied' ? 'danger' : 'warning'}>
                {permissionLabel(camState)}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                icon={Camera}
                onClick={() => void requestCamera().then(setCamState)}
                disabled={!isAndroid}
              >
                Minta Izin Kamera
              </Button>
              <Button variant="secondary" onClick={() => void openCameraSettings()} disabled={!isAndroid}>
                Buka Pengaturan Android
              </Button>
            </div>
            {!isAndroid && (
              <AlertBanner tone="info" icon={Info} title="Hanya di Android">
                Di desktop, pemindaian memakai webcam lewat izin browser dan tidak perlu diatur di sini.
              </AlertBanner>
            )}
          </section>

          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex items-start gap-3">
              <BatteryCharging size={22} className="mt-0.5 shrink-0 text-pmi-600" />
              <div>
                <h2 className="text-h2">Berjalan di Latar Belakang &amp; Baterai</h2>
                <p className="text-caption text-text-secondary">
                  Bila perangkat ini dipakai sebagai Akun Pusat (Host) lokal, sistem Android bisa menghentikan
                  sambungan saat layar mati atau aplikasi lama tidak dibuka. Izinkan aplikasi berjalan di latar
                  belakang dan atur penggunaan baterainya ke <strong className="font-semibold">Tidak dibatasi</strong>{' '}
                  agar Server Akun Pusat tetap hidup.
                </p>
              </div>
            </div>

            <ol className="grid gap-1.5 rounded-md bg-bg-subtle px-4 py-3 text-caption text-text-secondary">
              <li>1. Tekan tombol <strong className="font-semibold text-text-primary">Buka Pengaturan Aplikasi</strong> di bawah.</li>
              <li>2. Pilih <strong className="font-semibold text-text-primary">Baterai</strong> (atau "Baterai dan pengoptimalan").</li>
              <li>3. Pilih <strong className="font-semibold text-text-primary">Tidak dibatasi</strong> / "Tanpa pengoptimalan".</li>
              <li>4. Bila ada pilihan <strong className="font-semibold text-text-primary">Izinkan aktivitas di latar belakang</strong>, nyalakan juga.</li>
            </ol>

            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={BatteryCharging} onClick={() => void openSystemSettings()} disabled={!isAndroid}>
                Buka Pengaturan Aplikasi
              </Button>
            </div>

            {!isAndroid && (
              <AlertBanner tone="info" icon={Info} title="Khusus HP Android">
                Pengaturan baterai ini hanya ada di HP Android. Di komputer, aplikasi berjalan sebagai program biasa
                sehingga tidak perlu pengaturan tambahan.
              </AlertBanner>
            )}
          </section>

          <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-h2">Izin Notifikasi</h2>
                <p className="text-caption text-text-secondary">
                  Dipakai untuk pengingat pasien yang terlalu lama istirahat di UKS (&gt;7 jam), stok menipis, dan
                  pengingat agenda. Tanpa izin ini, pengingat hanya muncul di halaman Notifikasi aplikasi.
                </p>
              </div>
              <Badge
                tone={
                  notifyState === 'granted' ? 'success' : notifyState === 'denied' ? 'danger' : notifyState === null ? 'neutral' : 'warning'
                }
              >
                {notifyState === 'granted'
                  ? 'Diizinkan'
                  : notifyState === 'denied'
                    ? 'Ditolak'
                    : notifyState === null
                      ? 'Tidak tersedia'
                      : 'Belum diminta'}
              </Badge>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="primary"
                icon={Volume2}
                onClick={() => void requestNotify().then((v) => v && setNotifyState(v))}
                disabled={notifyState === null}
              >
                Minta Izin Notifikasi
              </Button>
              <Button variant="secondary" onClick={() => void openSystemSettings()} disabled={!isAndroid}>
                Buka Pengaturan Android
              </Button>
            </div>
            <AlertBanner tone="info" icon={Info} title="Izin runtime lain">
              MedicalPro hanya memakai dua izin runtime: <span className="font-semibold">Kamera</span> (pindai QR) dan{' '}
              <span className="font-semibold">Notifikasi</span>. Berkas foto &amp; cadangan memakai pemilih berkas sistem, jadi
              tidak perlu izin penyimpanan tambahan.
            </AlertBanner>
          </section>

          <BugReportCard version={APP_VERSION} />

          <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
            <h2 className="text-h2">Tentang Aplikasi</h2>
            <dl className="grid gap-2 text-body">
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Versi</dt>
                <dd className="tnum font-semibold">{APP_VERSION}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="shrink-0 text-text-secondary">Application ID</dt>
                <dd className="min-w-0 overflow-x-auto whitespace-nowrap font-mono text-caption select-text">{APP_ID}</dd>
              </div>
              <div className="flex justify-between gap-3">
                <dt className="text-text-secondary">Mode perangkat</dt>
                <dd className="font-semibold">{isHost ? 'Akun Pusat (Host)' : 'Perangkat Terhubung (Client)'}</dd>
              </div>
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" icon={CloudDownload} loading={checking} onClick={() => void checkUpdate()}>
                Periksa Update
              </Button>
              <Button variant="ghost" icon={ExternalLink} onClick={() => void openExternal(`${SITE_URL}#harga`)}>
                Harga &amp; Lisensi Resmi
              </Button>
            </div>
            <div className="grid gap-1 border-t border-border-subtle pt-3">
              <p className="text-body text-text-secondary">Sumber Kode</p>
              <div className="flex flex-wrap items-center gap-2">
                <Button variant="ghost" icon={GitBranch} onClick={() => void openExternal(GITHUB_REPO)}>
                  Repo GitHub
                </Button>
                <Button variant="ghost" icon={ExternalLink} onClick={() => void openExternal(GITHUB_PROFILE)}>
                  Profil @ReyhanItsMe
                </Button>
              </div>
            </div>
            <p className="text-caption text-text-secondary">
              Kode sumber &amp; rilis:{' '}
              <span className="font-mono select-text">github.com/ReyhanItsMe/MedicalPro</span>. Pembaruan diperiksa dari
              halaman rilis resmi di sana (GitHub Releases), bukan dari server lain.
            </p>
          </section>
        </div>
      )}
    </div>
  )
}
