import { Award } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { PanelDecor } from '@/components/atoms/PanelDecor'
import { DataTable } from '@/components/organisms/DataTable'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { number } from '@/lib/format'
import { useQuery } from '@/services/query'
import type { RekapRow } from '@/types'

const awalBulan = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth(), 1).toISOString().slice(0, 10)
}

/**
 * Rekap keaktifan relawan untuk bahan sertifikat PMR akhir semester:
 * hadir, menggantikan, telat, total jam jaga, dan poin (hadir/menggantikan
 * = 2 poin, telat = 1 poin — aturan tetap dihitung server).
 */
export function RekapRelawan() {
  const [from, setFrom] = useState(awalBulan())
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const q = useQuery<RekapRow[]>('duty.rekap', { from, to })

  return (
    <section className="grid gap-4 mp-panel p-5">
      <PanelDecor i={3} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <Award size={22} className="text-pmi-600" />
          <div>
            <h2 className="text-h2">Rekap Keaktifan Relawan</h2>
            <p className="text-caption text-text-secondary">
              Poin = hadir ×2 + menggantikan ×2 + telat ×1 — bahan sertifikat PMR akhir semester.
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <CustomDatePicker label="Dari Tanggal" value={from} onChange={(v) => setFrom(v ?? '')} className="w-40" />
          <CustomDatePicker label="Sampai Tanggal" value={to} onChange={(v) => setTo(v ?? '')} className="w-40" />
        </div>
      </div>

      <DataTable<RekapRow>
        rows={q.data ?? []}
        rowKey={(r) => r.id}
        empty={q.loading ? 'Memuat rekap…' : 'Belum ada aktivitas jaga pada periode ini.'}
        columns={[
          { key: 'full_name', header: 'Nama', render: (r) => r.full_name },
          { key: 'grade_level', header: 'Kelas', render: (r) => r.grade_level || '—' },
          { key: 'hadir', header: 'Hadir', render: (r) => number(r.hadir) },
          { key: 'pengganti', header: 'Ganti', render: (r) => number(r.pengganti) },
          { key: 'digantikan', header: 'Diganti', render: (r) => number(r.digantikan) },
          { key: 'telat', header: 'Telat', render: (r) => number(r.telat) },
          { key: 'jam', header: 'Jam Jaga', render: (r) => `${r.jam} j` },
          { key: 'poin', header: 'Poin', render: (r) => <Badge tone={r.poin >= 10 ? 'success' : r.poin > 0 ? 'warning' : 'neutral'}>{r.poin}</Badge> },
        ]}
      />
    </section>
  )
}
