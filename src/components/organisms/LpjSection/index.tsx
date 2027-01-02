import { Download, FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { PanelDecor } from '@/components/atoms/PanelDecor'
import { CustomDatePicker } from '@/components/molecules/CustomDatePicker'
import { errorMessage } from '@/lib/error'
import { call, saveB64 } from '@/services/api'
import { toast } from '@/stores/ui'

const bulanLalu = () => {
  const d = new Date()
  return new Date(d.getFullYear(), d.getMonth() - 1, 1).toISOString().slice(0, 10)
}

/**
 * Laporan LPJ & rekap semesteran sekali klik: PDF siap cetak (kop sekolah,
 * kunjungan, obat, kas, keaktifan relawan) dan Excel (.xlsx) untuk lampiran.
 */
export function LpjSection() {
  const [from, setFrom] = useState(bulanLalu())
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10))
  const [busy, setBusy] = useState<'pdf' | 'xlsx' | null>(null)

  const unduh = async (jenis: 'lpj_pdf' | 'lpj_xlsx') => {
    setBusy(jenis === 'lpj_pdf' ? 'pdf' : 'xlsx')
    try {
      const res = await call<{ name: string; data: string }>(jenis, { from, to })
      const ok = await saveB64(res.name, res.data)
      if (ok) toast('success', 'Laporan siap', `${res.name} tersimpan.`)
    } catch (e) {
      toast('error', 'Gagal membuat laporan', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <section className="grid gap-4 mp-panel p-5">
      <PanelDecor i={5} />
      <div>
        <h2 className="text-h2">Laporan LPJ &amp; Rekap Semesteran</h2>
        <p className="text-caption text-text-secondary">
          Total kunjungan, obat terpakai, kas UKS, dan keaktifan relawan — siap cetak untuk kepala sekolah.
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <CustomDatePicker label="Dari Tanggal" value={from} onChange={(v) => setFrom(v ?? '')} className="w-40" />
        <CustomDatePicker label="Sampai Tanggal" value={to} onChange={(v) => setTo(v ?? '')} className="w-40" />
        <Button variant="primary" icon={Download} loading={busy === 'pdf'} onClick={() => void unduh('lpj_pdf')}>
          Unduh PDF
        </Button>
        <Button variant="secondary" icon={FileSpreadsheet} loading={busy === 'xlsx'} onClick={() => void unduh('lpj_xlsx')}>
          Unduh Excel
        </Button>
      </div>
    </section>
  )
}
