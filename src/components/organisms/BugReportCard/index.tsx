import { Bug, Copy, MessageCircle, School } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { SUPPORT_WA } from '@/lib/format'
import { openExternal, openWhatsApp } from '@/services/links'
import { SITE_URL } from '@/lib/format'
import { toast } from '@/stores/ui'
import { useApp } from '@/stores/app'

/**
 * Kartu **Lapor Masalah** di halaman Setelan.
 *
 * Tujuannya satu: pengguna bisa melapor tanpa harus menjelaskan versi aplikasi
 * secara manual. Isi laporan sudah disiapkan (versi, mode perangkat, nama
 * perangkat) dan tinggal dikirim lewat WhatsApp atau disalin ke pesan lain.
 */
export function BugReportCard({ version }: { version: string }) {
  const status = useApp((s) => s.status)
  const [busy, setBusy] = useState(false)
  const mode =
    status?.mode === 'host'
      ? 'Akun Pusat'
      : status?.mode === 'client'
        ? 'Perangkat Terhubung'
        : 'Belum masuk'
  const perangkat = status?.device_name?.trim() || 'Tanpa nama'

  const laporan = [
    'Halo, saya ingin melaporkan masalah di aplikasi MedicalPro.',
    `Versi aplikasi: ${version}`,
    `Peran perangkat: ${mode}`,
    `Nama perangkat: ${perangkat}`,
    '',
    'Masalah yang saya alami:',
    '1. ',
    '',
    'Sejak kapan terjadi:',
    'Langkah sebelum masalah muncul:',
  ].join('\n')

  const salin = async () => {
    setBusy(true)
    try {
      await navigator.clipboard.writeText(laporan)
      toast('success', 'Laporan disalin', 'Tempelkan di pesan WhatsApp atau email ke pengembang.')
    } catch {
      toast('error', 'Tidak bisa menyalin', 'Kirim lewat WhatsApp saja, lalu sebutkan versi aplikasi dan nama perangkat seperti pada kartu di atas.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <div className="flex items-start gap-3">
        <Bug size={22} className="mt-0.5 shrink-0 text-pmi-600" />
        <div>
          <h2 className="text-h2">Lapor Masalah</h2>
          <p className="text-caption text-text-secondary">
            Aplikasi berhenti sendiri, data tidak muncul, atau ada tampilan yang aneh? Kirim laporan ke pengembang.
            Sertakan keterangan singkat tentang apa yang sedang dilakukan sebelum masalah muncul.
          </p>
        </div>
      </div>

      <div className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle px-4 py-3 text-caption">
        <div className="flex justify-between gap-3">
          <span className="text-text-secondary">Versi aplikasi</span>
          <span className="tnum font-semibold">{version}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-text-secondary">Peran perangkat</span>
          <span className="font-semibold">{mode}</span>
        </div>
        <div className="flex justify-between gap-3">
          <span className="text-text-secondary">Nama perangkat</span>
          <span className="min-w-0 truncate font-semibold">{perangkat}</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button
          variant="primary"
          icon={MessageCircle}
          onClick={() =>
            void openWhatsApp(
              SUPPORT_WA,
              `${laporan}\n\nMohon dibantu, terima kasih.`,
            )
          }
        >
          Kirim Laporan
        </Button>
        <Button variant="secondary" icon={Copy} loading={busy} onClick={() => void salin()}>
          Salin Laporan
        </Button>
        <Button variant="ghost" icon={School} onClick={() => void openExternal(SITE_URL)}>
          Buka Situs Bantuan
        </Button>
      </div>

      <p className="text-caption text-text-muted">
        Laporan dikirim lewat WhatsApp ke nomor dukungan resmi MedicalPro. Tidak ada data pasien yang dikirim otomatis,
        jadi jangan menyertakan nama siswa di dalam laporan.
      </p>
    </section>
  )
}
