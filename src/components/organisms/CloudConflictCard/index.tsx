import { AlertTriangle, Check } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { dateTime } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import type { CloudConflicts } from '@/types'

/** Nama bagian yang ramah dibaca, bukan nama tabel di balik layar. */
const BAGIAN: Record<string, string> = {
  patients: 'Data pasien',
  volunteers: 'Data relawan',
  patient_flags: 'Catatan pasien',
  treatments: 'Kunjungan',
  treatment_items: 'Tindakan kunjungan',
  inventory_items: 'Barang inventaris',
  inventory_batches: 'Batch barang',
  stock_mutations: 'Keluar-masuk barang',
  classes: 'Daftar kelas',
  emergency_contacts: 'Kontak darurat',
  duty_schedules: 'Jadwal jaga',
  duty_attendances: 'Presensi jaga',
  sanction_logs: 'Catatan sanksi',
  cash_transactions: 'Kas',
  rab_plans: 'Rencana anggaran',
  rab_items: 'Rincian anggaran',
  medical_assets: 'Aset medis',
  calendar_events: 'Agenda',
  notifications: 'Notifikasi',
  audit_logs: 'Riwayat aktivitas',
}

/**
 * Pemberitahuan sederhana saat dua perangkat mengubah data yang sama.
 *
 * Yang tersimpan selalu versi yang paling baru, sehingga perubahan dari perangkat
 * lain bisa menimpa perubahan di perangkat ini. Kartu ini memberi tahu **apa** yang
 * tertimpa dan **kapan**, lalu bisa ditutup setelah dibaca.
 */
export function CloudConflictCard() {
  const { data } = useQuery<CloudConflicts>('cloud.conflicts')
  const [busy, setBusy] = useState(false)
  const items = data?.items ?? []
  const total = data?.count ?? 0
  if (total === 0) return null

  const tutup = async () => {
    setBusy(true)
    try {
      await run('cloud.conflicts_clear', {}, 'Pemberitahuan dibersihkan')
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <AlertBanner tone="warning" icon={AlertTriangle} title={`${total} data diubah dua perangkat`}>
        Data berikut diubah dari dua perangkat hampir bersamaan. Yang tersimpan adalah versi paling baru, jadi perubahan
        lain bisa tertimpa. Periksa kembali datanya bila terasa tidak sesuai.
      </AlertBanner>
      <ul className="grid gap-2">
        {items.slice(0, 5).map((c, i) => (
          <li
            key={`${c.tabel}-${i}`}
            className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle px-3 py-2"
          >
            <span className="min-w-0 truncate font-semibold">
              {BAGIAN[c.tabel] ?? 'Data'}
              {c.label ? `: ${c.label}` : ''}
            </span>
            <span className="tnum shrink-0 text-caption text-text-secondary">
              {c.server_at ? `Versi terbaru ${dateTime(c.server_at)}` : 'Versi terbaru tersimpan'}
            </span>
          </li>
        ))}
      </ul>
      {items.length > 5 && (
        <p className="text-caption text-text-secondary">Dan {items.length - 5} data lain yang juga tertimpa.</p>
      )}
      <div className="flex justify-end">
        <Button variant="secondary" icon={Check} loading={busy} onClick={() => void tutup()}>
          Mengerti &amp; Tutup
        </Button>
      </div>
    </section>
  )
}
