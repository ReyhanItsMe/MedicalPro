import { ClipboardCheck, Save } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { cx } from '@/lib/format'
import { errorMessage } from '@/lib/error'
import { call } from '@/services/api'
import { toast } from '@/stores/ui'
import type { ChecklistToday } from '@/types'

/** Butir ceklis harian — kunci harus sama dengan `db::checklist::ITEMS` di Rust. */
const ITEMS: [string, string][] = [
  ['sprei', 'Kebersihan sprei & kasur perawatan'],
  ['p3k_kelas', 'Kotak P3K di kelas terisi lengkap'],
  ['tandu', 'Tandu & ruang perawatan siap pakai'],
  ['termometer', 'Termometer berfungsi normal'],
  ['tensi', 'Alat tensi darah berfungsi normal'],
  ['air_hangat', 'Air hangat & gelas tersedia'],
  ['obat', 'Obat esensial cukup & tidak kedaluwarsa'],
  ['bersih', 'Lantai, meja & tempat sampah UKS bersih'],
]

/**
 * Ceklis harian kesiapan UKS & P3K di Beranda: form centang cepat untuk
 * petugas pagi, satu baris per tanggal, ikut tersinkron ke semua perangkat.
 */
export function ChecklistCard() {
  const [data, setData] = useState<ChecklistToday | null>(null)
  const [items, setItems] = useState<Record<string, boolean>>({})
  const [notes, setNotes] = useState('')
  const [checkedBy, setCheckedBy] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    call<ChecklistToday>('checklist.today').then(
      (d) => {
        if (!live) return
        setData(d)
        setItems({ ...(d.items as Record<string, boolean>) })
        setNotes(d.notes ?? '')
        setCheckedBy(d.checked_by ?? '')
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])

  const terisi = ITEMS.filter(([k]) => items[k]).length

  const simpan = async () => {
    setBusy(true)
    try {
      await call('checklist.save', { items, notes, checked_by: checkedBy })
      toast('success', `Ceklis tersimpan (${terisi}/${ITEMS.length} siap)`)
    } catch (e) {
      toast('error', 'Gagal menyimpan ceklis', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="grid gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-5 shadow-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ClipboardCheck size={22} className="text-pmi-600" />
          <div>
            <h2 className="text-h2">Ceklis Kesiapan Harian</h2>
            <p className="text-caption text-text-secondary">
              {data?.date
                ? data.created_at
                  ? `Terakhir diperbarui oleh ${data.checked_by || '—'}`
                  : 'Belum diisi hari ini'
                : 'Memuat…'}
            </p>
          </div>
        </div>
        <span className="tnum rounded-full bg-bg-subtle px-3 py-1 text-caption font-bold text-text-secondary">
          {terisi}/{ITEMS.length} siap
        </span>
      </div>

      <div className="grid gap-1.5 sm:grid-cols-2">
        {ITEMS.map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setItems((s) => ({ ...s, [k]: !s[k] }))}
            className={cx(
              'flex items-center gap-2 rounded-md border p-2 text-left text-caption transition-colors',
              items[k] ? 'border-success/40 bg-success-soft text-text-primary' : 'border-border-subtle bg-bg-subtle text-text-secondary',
            )}
          >
            <span
              className={cx(
                'grid size-5 shrink-0 place-items-center rounded-sm border text-white',
                items[k] ? 'border-success bg-success' : 'border-border-strong',
              )}
            >
              {items[k] ? '✓' : ''}
            </span>
            {label}
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <CustomInput label="Petugas Pagi" placeholder="Nama pemeriksa" value={checkedBy} onChange={setCheckedBy} />
        <CustomTextarea label="Catatan (opsional)" value={notes} onChange={setNotes} rows={1} placeholder="Misal: termometer rusak" />
        <Button variant="primary" icon={Save} loading={busy} onClick={() => void simpan()}>
          Simpan
        </Button>
      </div>
    </section>
  )
}
