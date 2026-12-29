import { useEffect, useMemo, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea, NumberInput } from '@/components/atoms/CustomInput'
import { CustomDatePicker, EXPIRY_PRESETS } from '@/components/molecules/CustomDatePicker'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { unitOptions } from '@/lib/units'
import { loadPhoto } from '@/components/molecules/ItemPhoto'
import { PhotoUpload } from '@/components/molecules/PhotoUpload'
import { Shake } from '@/design-system/motion'
import { useSfx } from '@/design-system/sound/useSfx'
import { run } from '@/services/query'
import { useApp } from '@/stores/app'
import type { Item } from '@/types'
import { CustomModal } from '../CustomModal'

interface Props {
  open: boolean
  item?: Item | null
  onClose: () => void
  onSaved?: () => void
}

export function InventoryForm({ open, item, onClose, onSaved }: Props) {
  const bootCats = useApp((s) => s.boot?.categories)
  const categories = useMemo(() => bootCats ?? [], [bootCats])
  const play = useSfx()

  const [name, setName] = useState('')
  const [category, setCategory] = useState('Obat Minum')
  const [customCats, setCustomCats] = useState<string[]>([])
  const [unit, setUnit] = useState('strip')
  const [extraUnits, setExtraUnits] = useState<string[]>([])
  const [conversion, setConversion] = useState('')
  const [price, setPrice] = useState<number | null>(0)
  const [minStock, setMinStock] = useState<number | null>(5)
  const [notes, setNotes] = useState('')
  const [photoData, setPhotoData] = useState<string | null>(null)
  const [photoDirty, setPhotoDirty] = useState(false)
  const [initialStock, setInitialStock] = useState<number | null>(0)
  const [batchCode, setBatchCode] = useState('')
  const [expiredDate, setExpiredDate] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [shake, setShake] = useState(0)
  const [errors, setErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    if (!open) return
    setErrors({})
    setPhotoDirty(false)
    setCustomCats([])
    if (item) {
      setName(item.name)
      setCategory(item.category)
      setUnit(item.unit)
      setConversion(item.conversion_note ?? '')
      setPrice(item.unit_price)
      setMinStock(item.min_stock)
      setNotes(item.notes ?? '')
      setInitialStock(null)
      setBatchCode('')
      setExpiredDate(null)
      setPhotoData(null)
      if (item.photo_path) {
        void loadPhoto(item.photo_path).then(setPhotoData, () => setPhotoData(null))
      }
    } else {
      setName('')
      setCategory(categories[0] ?? 'Obat Minum')
      setUnit('strip')
      setConversion('')
      setPrice(0)
      setMinStock(5)
      setNotes('')
      setPhotoData(null)
      setInitialStock(0)
      setBatchCode('')
      setExpiredDate(null)
    }
  }, [open, item, categories])

  const allCats = [...new Set([...categories, ...customCats, category].filter(Boolean))]

  const submit = async () => {
    const err: Record<string, string> = {}
    if (!name.trim()) err.name = 'Nama barang wajib diisi'
    if (!category.trim()) err.category = 'Kategori wajib dipilih'
    if (!unit.trim()) err.unit = 'Satuan dasar wajib diisi'
    setErrors(err)
    if (Object.keys(err).length) {
      play('error')
      setShake((n) => n + 1)
      return
    }
    setBusy(true)
    const payload: Record<string, unknown> = {
      id: item?.id ?? null,
      name: name.trim(),
      category: category.trim(),
      unit: unit.trim(),
      conversion_note: conversion.trim() || null,
      unit_price: price ?? 0,
      min_stock: minStock ?? 0,
      notes: notes.trim() || null,
    }
    if (photoDirty) {
      if (photoData) payload.photo_data = photoData
      else payload.remove_photo = true
    }
    if (!item && (initialStock ?? 0) > 0) {
      payload.initial_stock = initialStock
      payload.batch_code = batchCode.trim() || null
      payload.expired_date = expiredDate
    }
    const res = await run('item.save', payload, item ? 'Barang diperbarui' : 'Barang ditambahkan')
    setBusy(false)
    if (res) {
      onSaved?.()
      onClose()
    }
  }

  return (
    <CustomModal
      open={open}
      onClose={onClose}
      title={item ? 'Edit Barang Inventaris' : 'Tambah Barang Baru'}
      description="Foto akan dikompresi otomatis (maks lebar 1024px) agar penyimpanan tetap ringan."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" loading={busy} onClick={() => void submit()}>
            {item ? 'Simpan Perubahan' : 'Simpan Barang'}
          </Button>
        </>
      }
    >
      <Shake trigger={shake} className="grid gap-4">
        <div className="grid gap-1.5">
          <span className="text-caption font-semibold text-text-secondary">Foto Barang (opsional)</span>
          <PhotoUpload
            value={photoData}
            onChange={(v) => {
              setPhotoData(v)
              setPhotoDirty(true)
            }}
          />
        </div>

        <CustomInput
          label="Nama Barang"
          required
          placeholder="Contoh: Paracetamol 500mg"
          value={name}
          onChange={setName}
          error={errors.name}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <CustomSelect
            label="Kategori"
            required
            value={category}
            onChange={setCategory}
            options={allCats.map((c) => ({ value: c, label: c }))}
            search
            onCreate={(label) => {
              setCustomCats((prev) => [...prev, label])
              setCategory(label)
            }}
            error={errors.category}
          />
          <CustomSelect<string>
            label="Satuan Dasar"
            required
            search
            placeholder="Pilih satuan"
            value={unit}
            onChange={setUnit}
            error={errors.unit}
            options={[
              ...unitOptions(),
              ...extraUnits.map((u) => ({ value: u, label: u, hint: 'Satuan khusus' })),
            ]}
            onCreate={(label) => {
              setExtraUnits((prev) => [...prev, label])
              setUnit(label)
            }}
          />
        </div>

        <CustomInput
          label="Catatan Konversi (opsional)"
          placeholder="Contoh: 1 box = 10 strip = 100 tablet"
          value={conversion}
          onChange={setConversion}
        />

        <div className="grid gap-4 sm:grid-cols-2">
          <NumberInput label="Harga Satuan" prefix="Rp" value={price} onChange={setPrice} />
          <NumberInput
            label="Ambang Stok Menipis"
            hint="Peringatan muncul saat stok <= angka ini"
            value={minStock}
            onChange={setMinStock}
          />
        </div>

        {!item && (
          <div className="grid gap-4 rounded-lg border border-border-subtle bg-bg-subtle p-4">
            <p className="text-h3">Stok Awal (opsional)</p>
            <div className="grid gap-4 sm:grid-cols-2">
              <NumberInput label="Jumlah Stok Awal" value={initialStock} onChange={setInitialStock} />
              <CustomInput
                label="Kode Batch"
                placeholder="Contoh: PCT-26A"
                value={batchCode}
                onChange={setBatchCode}
                mono
              />
            </div>
            <CustomDatePicker
              label="Tanggal Kedaluwarsa"
              value={expiredDate}
              onChange={setExpiredDate}
              presets={EXPIRY_PRESETS}
              clearable
            />
          </div>
        )}

        <CustomTextarea
          label="Dosis / Catatan Pemakaian (opsional)"
          placeholder="Contoh: 3×1 tablet sesudah makan, untuk demam & nyeri ringan."
          value={notes}
          onChange={setNotes}
        />
      </Shake>
    </CustomModal>
  )
}
