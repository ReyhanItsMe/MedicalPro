import { AlertTriangle, Minus, Plus, Stethoscope, Trash2, Wind } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea, NumberInput } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { date } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { ask, toast } from '@/stores/ui'
import type { MedicalAsset } from '@/types'
import { CustomModal } from '../CustomModal'

const KIND: Record<MedicalAsset['kind'], string> = { OKSIGEN: 'Oksigen', ALAT: 'Alat medis', LAIN: 'Lainnya' }

interface Draft {
  id?: number
  name: string
  kind: MedicalAsset['kind']
  qty: number | null
  unit: string
  min_qty: number | null
  capacity_note: string
  location: string
  note: string
}

/**
 * Ketersediaan alat medis & isi tabung oksigen. Berbeda dari inventaris obat:
 * angkanya adalah stok alat yang bisa dipakai berulang (isi oksigen, jumlah oksimeter).
 */
export function MedicalAssets() {
  const list = useQuery<MedicalAsset[]>('asset.list')
  const [form, setForm] = useState<Draft | null>(null)

  const low = (list.data ?? []).filter((a) => a.status > 0)

  const save = async () => {
    if (!form) return
    if (!form.name.trim()) {
      toast('error', 'Nama alat wajib diisi')
      return
    }
    const res = await run(
      'asset.save',
      {
        id: form.id ?? null,
        name: form.name.trim(),
        kind: form.kind,
        qty: form.qty ?? 0,
        unit: form.unit.trim() || 'unit',
        min_qty: form.min_qty ?? 1,
        capacity_note: form.capacity_note.trim() || null,
        location: form.location.trim() || null,
        note: form.note.trim() || null,
      },
      'Alat medis disimpan',
    )
    if (res) setForm(null)
  }

  const adjust = async (a: MedicalAsset, delta: number) => {
    await run('asset.adjust', { id: a.id, delta }, delta > 0 ? `Isi ${a.name} ditambah` : `Pemakaian ${a.name} dicatat`)
  }

  const remove = async (a: MedicalAsset) => {
    const ok = await ask({ title: `Hapus ${a.name}?`, text: 'Alat tidak lagi dipantau ketersediaannya.', action: 'Hapus', danger: true })
    if (ok) await run('asset.delete', { id: a.id }, 'Alat medis dihapus')
  }

  return (
    <section className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-h3">Alat Medis &amp; Oksigen</p>
          <p className="text-caption font-normal text-text-secondary">
            Pantau sisa isi tabung oksigen, jumlah oksimeter, dan alat lain. Angka masuk peringatan stok.
          </p>
        </div>
        <Button
          size="sm"
          variant="primary"
          icon={Plus}
          onClick={() => setForm({ name: '', kind: 'OKSIGEN', qty: 0, unit: 'liter', min_qty: 1, capacity_note: '', location: '', note: '' })}
        >
          Tambah Alat
        </Button>
      </div>

      {low.length > 0 && (
        <AlertBanner tone={low.some((a) => a.status === 2) ? 'danger' : 'warning'} icon={AlertTriangle} title={`${low.length} alat perlu diisi / diperiksa`}>
          {low.map((a) => a.name).join(', ')}
        </AlertBanner>
      )}

      {list.loading ? (
        <SkeletonList rows={2} />
      ) : list.data?.length ? (
        <div className="grid gap-2 md:grid-cols-2">
          {list.data.map((a) => (
            <div key={a.id} className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3">
              <div className="flex items-start justify-between gap-2">
                <div className="flex min-w-0 items-center gap-2">
                  <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-pmi-50 text-pmi-700">
                    {a.kind === 'OKSIGEN' ? <Wind size={18} /> : <Stethoscope size={18} />}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{a.name}</p>
                    <p className="truncate text-caption font-normal text-text-secondary">
                      {KIND[a.kind]}
                      {a.location ? ` · ${a.location}` : ''}
                      {a.capacity_note ? ` · ${a.capacity_note}` : ''}
                    </p>
                  </div>
                </div>
                <Badge tone={a.status === 2 ? 'danger' : a.status === 1 ? 'warning' : 'success'}>
                  {a.status === 2 ? 'Habis' : a.status === 1 ? 'Menipis' : 'Aman'}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="tnum text-h2">
                  {a.qty} <span className="text-caption font-normal text-text-secondary">{a.unit}</span>
                  <span className="ml-2 text-caption font-normal text-text-muted">min {a.min_qty}</span>
                </p>
                <div className="flex gap-1">
                  <Button size="sm" variant="secondary" icon={Minus} label={`Catat pemakaian ${a.name}`} onClick={() => void adjust(a, -1)} />
                  <Button size="sm" variant="soft" icon={Plus} label={`Tambah isi ${a.name}`} onClick={() => void adjust(a, 1)} />
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Stethoscope}
                    label={`Ubah ${a.name}`}
                    onClick={() =>
                      setForm({
                        id: a.id,
                        name: a.name,
                        kind: a.kind,
                        qty: a.qty,
                        unit: a.unit,
                        min_qty: a.min_qty,
                        capacity_note: a.capacity_note ?? '',
                        location: a.location ?? '',
                        note: a.note ?? '',
                      })
                    }
                  />
                  <Button size="sm" variant="ghost" icon={Trash2} label={`Hapus ${a.name}`} onClick={() => void remove(a)} />
                </div>
              </div>

              {(a.note || a.last_checked_at) && (
                <p className="text-caption font-normal text-text-secondary">
                  {a.last_checked_at ? `Diperiksa ${date(a.last_checked_at)}` : ''}
                  {a.note ? ` · ${a.note}` : ''}
                </p>
              )}
            </div>
          ))}
        </div>
      ) : (
        <p className="text-caption text-text-muted">
          Belum ada alat terpantau. Tambahkan tabung oksigen atau oximeter agar sisa isinya bisa dilihat cepat.
        </p>
      )}

      <CustomModal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? 'Ubah Alat Medis' : 'Tambah Alat Medis'}
        description="Isi jumlah yang tersedia sekarang; perubahan bisa dicatat bertahap dengan tombol + / −."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button variant="primary" onClick={() => void save()}>
              Simpan Alat
            </Button>
          </>
        }
      >
        {form && (
          <div className="grid gap-4">
            <CustomInput label="Nama Alat" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="Contoh: Tabung Oksigen 2L" />
            <CustomSelect<MedicalAsset['kind']>
              label="Jenis"
              value={form.kind}
              onChange={(v) => setForm({ ...form, kind: v })}
              options={[
                { value: 'OKSIGEN', label: 'Oksigen' },
                { value: 'ALAT', label: 'Alat medis' },
                { value: 'LAIN', label: 'Lainnya' },
              ]}
            />
            <div className="grid grid-cols-2 gap-3">
              <NumberInput label="Jumlah Tersedia" value={form.qty} onChange={(v) => setForm({ ...form, qty: v })} />
              <CustomInput label="Satuan" value={form.unit} onChange={(v) => setForm({ ...form, unit: v })} placeholder="liter / unit / %" />
              <NumberInput label="Batas Minimal" value={form.min_qty} onChange={(v) => setForm({ ...form, min_qty: v })} />
              <CustomInput label="Kapasitas / Keterangan" value={form.capacity_note} onChange={(v) => setForm({ ...form, capacity_note: v })} placeholder="2 liter, 680L, dll" />
            </div>
            <CustomInput label="Lokasi Penyimpanan" value={form.location} onChange={(v) => setForm({ ...form, location: v })} placeholder="Contoh: Lemari UKS rak 2" />
            <CustomTextarea label="Catatan (opsional)" value={form.note} onChange={(v) => setForm({ ...form, note: v })} rows={2} />
          </div>
        )}
      </CustomModal>
    </section>
  )
}
