import { Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, NumberInput } from '@/components/atoms/CustomInput'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { NumericStepper } from '@/components/molecules/NumericStepper'
import { rupiah } from '@/lib/format'
import { useApp } from '@/stores/app'
import type { Item, RabItem } from '@/types'

interface Props {
  items: RabItem[]
  onChange: (items: RabItem[]) => void
  inventory: Item[]
  readOnly?: boolean
}

const EMPTY_CATS: string[] = []

export function RabBuilderList({ items, onChange, inventory, readOnly }: Props) {
  const bootCats = useApp((s) => s.boot?.categories)
  const categories = bootCats ?? EMPTY_CATS
  const [pickId, setPickId] = useState<number | null>(null)
  const [newName, setNewName] = useState('')
  const [newCat, setNewCat] = useState(categories[0] ?? 'Obat Minum')
  const [newUnit, setNewUnit] = useState('pcs')
  const [newPrice, setNewPrice] = useState<number | null>(0)

  const addFromInventory = () => {
    const it = inventory.find((x) => x.id === pickId)
    if (!it) return
    const exists = items.findIndex((x) => x.item_id === it.id)
    if (exists >= 0) {
      onChange(items.map((x, idx) => (idx === exists ? { ...x, qty: x.qty + 1 } : x)))
    } else {
      onChange([
        ...items,
        {
          item_id: it.id,
          item_name: it.name,
          category: it.category,
          unit: it.unit,
          qty: 1,
          unit_price: it.unit_price,
        },
      ])
    }
    setPickId(null)
  }

  const addManual = () => {
    if (!newName.trim() || !newUnit.trim()) return
    onChange([
      ...items,
      {
        item_id: null,
        item_name: newName.trim(),
        category: newCat,
        unit: newUnit.trim(),
        qty: 1,
        unit_price: newPrice ?? 0,
      },
    ])
    setNewName('')
    setNewPrice(0)
  }

  const byCategory = useMemo(() => {
    const map = new Map<string, number>()
    for (const i of items) {
      map.set(i.category, (map.get(i.category) ?? 0) + i.qty * i.unit_price)
    }
    return [...map.entries()]
  }, [items])

  const grandTotal = useMemo(() => items.reduce((sum, i) => sum + i.qty * i.unit_price, 0), [items])

  return (
    <div className="grid gap-4">
      {!readOnly && (
        <div className="grid gap-4 rounded-lg border border-border-subtle bg-bg-subtle p-4">
          <div className="flex flex-wrap items-end gap-2">
            <CustomSelect
              label="Pilih dari Inventaris"
              placeholder="Cari obat / alat..."
              search
              value={pickId}
              onChange={setPickId}
              options={inventory.map((i) => ({
                value: i.id,
                label: i.name,
                hint: `${i.category} · ${rupiah(i.unit_price)}/${i.unit}`,
              }))}
              className="min-w-56 flex-1"
            />
            <Button variant="soft" icon={Plus} disabled={!pickId} onClick={addFromInventory}>
              Tambah
            </Button>
          </div>

          <div className="border-t border-border-subtle pt-3">
            <p className="mb-2 text-caption font-semibold text-text-secondary">Atau Tambah Item Baru</p>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[1fr_160px_100px_140px_auto] lg:items-end">
              <CustomInput placeholder="Nama barang baru" value={newName} onChange={setNewName} />
              <CustomSelect
                value={newCat}
                onChange={setNewCat}
                options={[...new Set([...categories, newCat])].map((c) => ({ value: c, label: c }))}
              />
              <CustomInput placeholder="Satuan" value={newUnit} onChange={setNewUnit} />
              <NumberInput prefix="Rp" placeholder="Harga" value={newPrice} onChange={setNewPrice} />
              <Button variant="secondary" icon={Plus} disabled={!newName.trim() || !newUnit.trim()} onClick={addManual}>
                Tambah
              </Button>
            </div>
          </div>
        </div>
      )}

      {items.length > 0 && (
        <ul className="grid gap-2">
          {items.map((item, idx) => (
            <li
              key={`${item.item_id ?? 'new'}-${idx}`}
              className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-3 sm:grid-cols-[1fr_auto_auto] sm:items-center"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="font-semibold text-text-primary">{item.item_name}</p>
                  <Badge tone="neutral">{item.category}</Badge>
                  {!item.item_id && <Badge tone="info">Baru</Badge>}
                </div>
                {readOnly ? (
                  <p className="tnum mt-1 text-caption font-normal text-text-secondary">
                    {item.qty} {item.unit} × {rupiah(item.unit_price)}
                  </p>
                ) : (
                  <div className="mt-2 max-w-44">
                    <NumberInput
                      prefix="Rp"
                      aria-label={`Harga satuan ${item.item_name}`}
                      value={item.unit_price}
                      onChange={(v) =>
                        onChange(items.map((x, i) => (i === idx ? { ...x, unit_price: v ?? 0 } : x)))
                      }
                    />
                  </div>
                )}
              </div>

              {!readOnly && (
                <NumericStepper
                  label={`Jumlah ${item.item_name}`}
                  value={item.qty}
                  min={1}
                  onChange={(qty) => onChange(items.map((x, i) => (i === idx ? { ...x, qty } : x)))}
                />
              )}

              <div className="flex items-center justify-between gap-3 sm:justify-end">
                <p className="tnum text-h3 text-text-primary">{rupiah(item.qty * item.unit_price)}</p>
                {!readOnly && (
                  <Button
                    size="sm"
                    variant="ghost"
                    icon={Trash2}
                    label={`Hapus ${item.item_name}`}
                    onClick={() => onChange(items.filter((_, i) => i !== idx))}
                  />
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {items.length > 0 && (
        <div className="rounded-lg border border-pmi-100 bg-pmi-50/70 p-4">
          <div className="grid gap-1.5 border-b border-pmi-100 pb-3">
            {byCategory.map(([cat, total]) => (
              <div key={cat} className="flex items-center justify-between text-caption">
                <span className="text-text-secondary">{cat}</span>
                <span className="tnum font-semibold text-text-primary">{rupiah(total)}</span>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-h3 text-pmi-800">Grand Total RAB</span>
            <span className="tnum text-h1 text-pmi-700">{rupiah(grandTotal)}</span>
          </div>
        </div>
      )}
    </div>
  )
}
