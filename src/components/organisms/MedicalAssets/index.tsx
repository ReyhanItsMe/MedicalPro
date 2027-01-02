import { AlertTriangle, Check, Minus, Pencil, Plus, Stethoscope, Trash2, Wind } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { PanelDecor } from '@/components/atoms/PanelDecor'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { date, lookup } from '@/lib/format'
import { convertQty, displayQty, formatNum, formatQty, parseQty, unitById, unitLabel, unitOptions, unitStep } from '@/lib/units'
import { run, useQuery } from '@/services/query'
import { ask, toast } from '@/stores/ui'
import type { MedicalAsset } from '@/types'
import { CustomModal } from '../CustomModal'

const KIND: Record<MedicalAsset['kind'], string> = { OKSIGEN: 'Oksigen', ALAT: 'Alat medis', LAIN: 'Lainnya' }

interface Draft {
  id?: number
  name: string
  kind: MedicalAsset['kind']
  qtyText: string
  unit: string
  minText: string
  capacity_note: string
  location: string
  note: string
}

/**
 * Ketersediaan alat medis & isi tabung oksigen.
 *
 * Satuan bisa dipilih (ml/L/g/kg/pcs/tablet/…) sehingga perhitungannya benar:
 * 1.600 ml ditampilkan "1,6 L". Angka bisa diketuk untuk mengetik jumlah persis
 * (mis. 2000 ml) tanpa harus menekan tombol + ratusan kali.
 */
export function MedicalAssets() {
  const list = useQuery<MedicalAsset[]>('asset.list')
  const [form, setForm] = useState<Draft | null>(null)
  const [editing, setEditing] = useState<{ id: number; text: string; unit: string } | null>(null)

  const low = (list.data ?? []).filter((a) => a.status > 0)

  const openForm = (a?: MedicalAsset) =>
    setForm(
      a
        ? {
            id: a.id,
            name: a.name,
            kind: a.kind,
            qtyText: formatNum(a.qty),
            unit: unitById(a.unit)?.id ?? a.unit,
            minText: formatNum(a.min_qty),
            capacity_note: a.capacity_note ?? '',
            location: a.location ?? '',
            note: a.note ?? '',
          }
        : {
            name: '',
            kind: 'OKSIGEN',
            qtyText: '',
            unit: 'ml',
            minText: '500',
            capacity_note: '',
            location: '',
            note: '',
          },
    )

  const save = async () => {
    if (!form) return
    if (!form.name.trim()) {
      toast('error', 'Nama alat wajib diisi')
      return
    }
    const qty = parseQty(form.qtyText) ?? 0
    const min = parseQty(form.minText) ?? 0
    const res = await run(
      'asset.save',
      {
        id: form.id ?? null,
        name: form.name.trim(),
        kind: form.kind,
        qty,
        unit: form.unit.trim() || 'unit',
        min_qty: min,
        capacity_note: form.capacity_note.trim() || null,
        location: form.location.trim() || null,
        note: form.note.trim() || null,
      },
      'Alat medis disimpan',
    )
    if (res) setForm(null)
  }

  /** Mengubah satuan pada form; angka ikut dikonversi bila keluarganya sama. */
  const changeUnit = (next: string) => {
    if (!form) return
    const qty = parseQty(form.qtyText)
    const min = parseQty(form.minText)
    const newQty = qty === null ? null : convertQty(qty, form.unit, next)
    const newMin = min === null ? null : convertQty(min, form.unit, next)
    setForm({
      ...form,
      unit: next,
      qtyText: newQty === null ? form.qtyText : formatNum(newQty),
      minText: newMin === null ? form.minText : formatNum(newMin),
    })
  }

  const adjust = async (a: MedicalAsset, delta: number) => {
    const next = Math.max(0, Math.round((a.qty + delta) * 1000) / 1000)
    await run('asset.adjust', { id: a.id, qty: next }, delta > 0 ? `Isi ${a.name} ditambah` : `Pemakaian ${a.name} dicatat`)
  }

  const saveTyped = async () => {
    if (!editing) return
    const value = parseQty(editing.text)
    if (value === null || value < 0) {
      toast('error', 'Jumlah belum valid', 'Contoh yang benar: 2000, 1,6, atau 1.600')
      return
    }
    await run('asset.adjust', { id: editing.id, qty: value }, `Jumlah diperbarui: ${formatQty(value, editing.unit)}`)
    setEditing(null)
  }

  const remove = async (a: MedicalAsset) => {
    const ok = await ask({ title: `Hapus ${a.name}?`, text: 'Alat tidak lagi dipantau ketersediaannya.', action: 'Hapus', danger: true })
    if (ok) await run('asset.delete', { id: a.id }, 'Alat medis dihapus')
  }

  return (
    <section className="grid gap-3 mp-panel p-4">
      <PanelDecor i={2} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-h3">Alat Medis &amp; Oksigen</p>
          <p className="text-caption font-normal text-text-secondary">
            Satuan bisa dipilih (ml, L, g, kg, pcs, tablet, …). Ketuk angka untuk mengetik jumlah persis — tidak perlu menekan + ratusan kali.
          </p>
        </div>
        <Button size="sm" variant="primary" icon={Plus} onClick={() => openForm()}>
          Tambah Alat
        </Button>
      </div>

      {low.length > 0 && (
        <AlertBanner tone={low.some((a) => a.status === 2) ? 'danger' : 'warning'} icon={AlertTriangle} title={`${low.length} alat perlu diisi / diperiksa`}>
          {low.map((a) => `${a.name} (${formatQty(a.qty, a.unit)})`).join(', ')}
        </AlertBanner>
      )}

      {list.loading ? (
        <SkeletonList rows={2} />
      ) : list.data?.length ? (
        <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
          {list.data.map((a) => {
            const shown = displayQty(a.qty, a.unit)
            const step = unitStep(a.unit)
            const typing = editing?.id === a.id
            return (
              <div key={a.id} className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="grid size-9 shrink-0 place-items-center rounded-sm bg-pmi-50 text-pmi-700">
                      {a.kind === 'OKSIGEN' ? <Wind size={18} /> : <Stethoscope size={18} />}
                    </span>
                    <div className="min-w-0">
                      <p className="truncate font-semibold">{a.name}</p>
                      <p className="truncate text-caption font-normal text-text-secondary">
                        {lookup(KIND, a.kind, 'Lainnya')}
                        {a.location ? ` · ${a.location}` : ''}
                        {a.capacity_note ? ` · ${a.capacity_note}` : ''}
                      </p>
                    </div>
                  </div>
                  <Badge tone={a.status === 2 ? 'danger' : a.status === 1 ? 'warning' : 'success'}>
                    {a.status === 2 ? 'Habis' : a.status === 1 ? 'Menipis' : 'Aman'}
                  </Badge>
                </div>

                {typing ? (
                  <div className="grid gap-2">
                    <div className="flex items-end gap-2">
                      <CustomInput
                        label={`Jumlah (${unitLabel(a.unit)})`}
                        inputMode="decimal"
                        value={editing.text}
                        onChange={(v) => setEditing({ ...editing, text: v })}
                        placeholder="Contoh: 2000 atau 1,6"
                        className="min-w-0 flex-1"
                      />
                      <Button size="sm" variant="primary" icon={Check} label="Simpan jumlah" onClick={() => void saveTyped()} />
                      <Button size="sm" variant="ghost" label="Batal" onClick={() => setEditing(null)}>
                        Batal
                      </Button>
                    </div>
                    <p className="text-caption text-text-secondary">
                      Ketik angka dalam {unitLabel(a.unit)}. Contoh:{' '}
                      {unitById(a.unit)?.family === 'VOLUME' ? '2000 ml = 2 L' : unitById(a.unit)?.family === 'MASS' ? '2500 g = 2,5 kg' : '12 strip'}
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => setEditing({ id: a.id, text: formatNum(a.qty), unit: a.unit })}
                      aria-label={`Ubah jumlah ${a.name}`}
                      className="tnum -mx-1 flex items-baseline gap-1 rounded-md px-1 text-left transition-colors hover:bg-bg-elevated"
                    >
                      <span className="text-h1 font-bold">{formatNum(shown.value)}</span>
                      <span className="text-caption font-normal text-text-secondary">{shown.unit}</span>
                      <Pencil size={13} className="mb-0.5 shrink-0 text-text-muted" />
                      {shown.unit !== unitLabel(a.unit) && (
                        <span className="text-caption font-normal text-text-muted">
                          = {formatNum(a.qty)} {unitLabel(a.unit)}
                        </span>
                      )}
                    </button>
                    <div className="flex gap-1">
                      <Button size="sm" variant="secondary" icon={Minus} label={`Kurangi ${formatQty(step, a.unit)}`} onClick={() => void adjust(a, -step)} />
                      <Button size="sm" variant="soft" icon={Plus} label={`Tambah ${formatQty(step, a.unit)}`} onClick={() => void adjust(a, step)} />
                      <Button size="sm" variant="ghost" icon={Pencil} label={`Ubah ${a.name}`} onClick={() => openForm(a)} />
                      <Button size="sm" variant="ghost" icon={Trash2} label={`Hapus ${a.name}`} onClick={() => void remove(a)} />
                    </div>
                  </div>
                )}

                <p className="text-caption font-normal text-text-secondary">
                  Minimal {formatQty(a.min_qty, a.unit)}
                  {a.last_checked_at ? ` · diperiksa ${date(a.last_checked_at)}` : ''}
                  {a.note ? ` · ${a.note}` : ''}
                </p>
              </div>
            )
          })}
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
        description="Pilih satuan yang dipakai di lapangan; angka otomatis dikonversi bila satuan diganti."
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
              <CustomInput
                label="Jumlah Tersedia"
                inputMode="decimal"
                value={form.qtyText}
                onChange={(v) => setForm({ ...form, qtyText: v })}
                placeholder="2000"
                hint="Boleh ketik 2000 atau 1,6"
              />
              <CustomSelect<string>
                label="Satuan"
                search
                value={unitById(form.unit)?.id ?? form.unit}
                onChange={changeUnit}
                options={unitOptions()}
              />
              <CustomInput
                label="Batas Minimal"
                inputMode="decimal"
                value={form.minText}
                onChange={(v) => setForm({ ...form, minText: v })}
              />
              <CustomInput label="Kapasitas / Keterangan" value={form.capacity_note} onChange={(v) => setForm({ ...form, capacity_note: v })} placeholder="2 liter, 680L, dll" />
            </div>
            {parseQty(form.qtyText) !== null && (
              <p className="rounded-md bg-bg-subtle px-3 py-2 text-caption text-text-secondary">
                Setara <strong>{formatQty(parseQty(form.qtyText) ?? 0, form.unit)}</strong>
                {unitById(form.unit)?.family === 'VOLUME' && (
                  <> · dalam mililiter: {formatNum((parseQty(form.qtyText) ?? 0) * (unitById(form.unit)?.factor ?? 1))} ml</>
                )}
              </p>
            )}
            <CustomInput label="Lokasi Penyimpanan" value={form.location} onChange={(v) => setForm({ ...form, location: v })} placeholder="Contoh: Lemari UKS rak 2" />
            <CustomTextarea label="Catatan (opsional)" value={form.note} onChange={(v) => setForm({ ...form, note: v })} rows={2} />
          </div>
        )}
      </CustomModal>
    </section>
  )
}
