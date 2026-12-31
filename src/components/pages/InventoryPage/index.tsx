import {
  AlertTriangle,
  ArrowDownToLine,
  Edit3,
  Package,
  PackagePlus,
  PackageX,
  Plus,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { Icon } from '@/components/atoms/Icon'
import { CustomInput, NumberInput } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { Chip } from '@/components/molecules/Chip'
import { CustomDatePicker, EXPIRY_PRESETS } from '@/components/molecules/CustomDatePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { ItemPhoto } from '@/components/molecules/ItemPhoto'
import { CustomSelect, type Option } from '@/components/molecules/CustomSelect'
import { SearchBar } from '@/components/molecules/SearchBar'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { CustomModal } from '@/components/organisms/CustomModal'
import { ShoppingCard } from '@/components/organisms/ShoppingCard'
import { InventoryForm } from '@/components/organisms/InventoryForm'
import { MedicalAssets } from '@/components/organisms/MedicalAssets'
import { date, dateTime, daysUntil, lookup, MUTATION, number, rupiah } from '@/lib/format'
import { displayQty, formatQty } from '@/lib/units'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, toast, useUi } from '@/stores/ui'
import type { Batch, Item, ItemDetail } from '@/types'

type FlagFilter = 'low' | 'expiring' | 'expired' | 'out'
type SortKey = 'name' | 'stock_asc' | 'expiry' | 'price_desc'

const FLAGS: { value: FlagFilter; label: string }[] = [
  { value: 'low', label: 'Hampir Habis' },
  { value: 'expiring', label: 'Mendekati Expired' },
  { value: 'expired', label: 'Kedaluwarsa' },
  { value: 'out', label: 'Stok Kosong' },
]

const SORTS: Option<SortKey>[] = [
  { value: 'name', label: 'Nama (A-Z)' },
  { value: 'stock_asc', label: 'Stok tersedikit' },
  { value: 'expiry', label: 'Paling dekat expired' },
  { value: 'price_desc', label: 'Harga tertinggi' },
]

export function InventoryPage() {
  const section = useUi((s) => s.section)
  const bootCats = useApp((s) => s.boot?.categories)
  const categories = useMemo(() => bootCats ?? [], [bootCats])
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState<string>('ALL')
  const [flags, setFlags] = useState<FlagFilter[]>([])
  const [sort, setSort] = useState<SortKey>('name')

  // Pintasan dari halaman statistik: menerapkan filter status terkait.
  useEffect(() => {
    if (section === 'low' || section === 'expiring' || section === 'expired') setFlags([section])
  }, [section])

  const toggleFlag = (value: FlagFilter) =>
    setFlags((prev) => (prev.includes(value) ? prev.filter((f) => f !== value) : [...prev, value]))

  const [formOpen, setFormOpen] = useState(false)
  const [editing, setEditing] = useState<Item | null>(null)
  const [detailItem, setDetailItem] = useState<Item | null>(null)
  const [detailTab, setDetailTab] = useState<'batches' | 'mutations'>('batches')

  const [stockInItem, setStockInItem] = useState<Item | null>(null)
  const [inQty, setInQty] = useState<number | null>(1)
  const [inBatch, setInBatch] = useState('')
  const [inExp, setInExp] = useState<string | null>(null)
  const [inNote, setInNote] = useState('')

  const [adjBatch, setAdjBatch] = useState<{ batch: Batch; mode: 'opname' | 'dispose' } | null>(null)
  const [adjQty, setAdjQty] = useState<number | null>(0)
  const [adjNote, setAdjNote] = useState('')

  const q = useQuery<Item[]>('item.list')
  const detail = useQuery<ItemDetail>('item.detail', { id: detailItem?.id }, !!detailItem)

  const items = useMemo(() => q.data ?? [], [q.data])

  // Kategori fleksibel: gabungan master kategori + kategori yang benar-benar dipakai
  // barang, lengkap dengan jumlah barang per kategori.
  const catOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const item of items) counts.set(item.category, (counts.get(item.category) ?? 0) + 1)
    for (const c of categories) if (!counts.has(c)) counts.set(c, 0)
    return [...counts.entries()].sort((a, b) => a[0].localeCompare(b[0], 'id'))
  }, [items, categories])

  const matchFlag = (item: Item, flag: FlagFilter) => {
    if (flag === 'low') return item.is_low
    if (flag === 'expiring') return item.expiring_qty > 0
    if (flag === 'expired') return item.expired_qty > 0
    return item.usable <= 0
  }

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    const rows = items.filter((i) => {
      if (cat !== 'ALL' && i.category !== cat) return false
      // Status bersifat OR antar pilihan supaya kombinasi tetap fleksibel.
      if (flags.length > 0 && !flags.some((f) => matchFlag(i, f))) return false
      if (s && !i.name.toLowerCase().includes(s) && !i.category.toLowerCase().includes(s)) return false
      return true
    })
    const sorted = [...rows]
    sorted.sort((a, b) => {
      if (sort === 'stock_asc') return a.usable - b.usable || a.name.localeCompare(b.name, 'id')
      if (sort === 'price_desc') return b.unit_price - a.unit_price || a.name.localeCompare(b.name, 'id')
      if (sort === 'expiry') {
        // Barang tanpa tanggal expired diletakkan paling akhir.
        if (!a.nearest_expiry && !b.nearest_expiry) return a.name.localeCompare(b.name, 'id')
        if (!a.nearest_expiry) return 1
        if (!b.nearest_expiry) return -1
        return a.nearest_expiry.localeCompare(b.nearest_expiry) || a.name.localeCompare(b.name, 'id')
      }
      return a.name.localeCompare(b.name, 'id')
    })
    return sorted
  }, [items, search, cat, flags, sort])

  const filterActive = search.trim() !== '' || cat !== 'ALL' || flags.length > 0 || sort !== 'name'
  const resetFilters = () => {
    setSearch('')
    setCat('ALL')
    setFlags([])
    setSort('name')
  }

  const activeDetail = useMemo(
    () => (detailItem ? q.data?.find((i) => i.id === detailItem.id) ?? detailItem : null),
    [q.data, detailItem],
  )

  const doStockIn = async () => {
    if (!stockInItem) return
    // Jumlah boleh pecahan (mis. 2,5 botol), tetapi harus angka yang masuk akal.
    if (inQty === null || !Number.isFinite(inQty) || inQty <= 0) {
      toast('error', 'Jumlah stok masuk wajib diisi lebih dari 0')
      return
    }
    const res = await run(
      'stock.in',
      {
        item_id: stockInItem.id,
        qty: inQty,
        batch_code: inBatch.trim() || null,
        expired_date: inExp,
        note: inNote.trim() || null,
      },
      'Stok masuk berhasil dicatat',
    )
    if (res) {
      setStockInItem(null)
      setInQty(1)
      setInBatch('')
      setInExp(null)
      setInNote('')
    }
  }

  const doAdjust = async () => {
    if (!adjBatch) return
    if (adjQty === null || !Number.isFinite(adjQty) || adjQty < 0) {
      toast('error', 'Jumlah wajib diisi angka 0 atau lebih')
      return
    }
    const sisa = Number(adjBatch.batch.qty_remaining)
    if (adjBatch.mode === 'dispose') {
      if (adjQty <= 0) {
        toast('error', 'Jumlah yang dibuang harus lebih dari 0')
        return
      }
      if (Number.isFinite(sisa) && adjQty > sisa) {
        toast('error', `Jumlah dibuang tidak boleh melebihi sisa batch (${formatQty(sisa, activeDetail?.unit ?? '')})`)
        return
      }
    }
    const payload: Record<string, unknown> = {
      batch_id: adjBatch.batch.id,
      note: adjNote.trim() || null,
    }
    if (adjBatch.mode === 'dispose') payload.dispose_qty = adjQty
    else payload.new_qty = adjQty
    const res = await run(
      'stock.adjust',
      payload,
      adjBatch.mode === 'dispose' ? 'Batch dibuang' : 'Opname stok disimpan',
    )
    if (res) {
      setAdjBatch(null)
      setAdjNote('')
    }
  }

  const removeItem = async (item: Item) => {
    const ok = await ask({
      title: `Hapus ${item.name}?`,
      text: 'Barang akan disembunyikan dari daftar aktif namun riwayat kunjungan lama tetap aman.',
      action: 'Hapus',
      danger: true,
    })
    if (ok) {
      const res = await run('item.delete', { id: item.id }, 'Barang dihapus')
      if (res && detailItem?.id === item.id) setDetailItem(null)
    }
  }

  return (
    <div className="grid gap-5">
      {/* Alat medis & oksigen: ketersediaan dipantau terpisah dari obat habis pakai */}
      <MedicalAssets />

      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SearchBar value={search} onChange={setSearch} placeholder="Cari nama obat atau alat..." className="min-w-60 flex-1" />
        <Button
          variant="primary"
          icon={Plus}
          onClick={() => {
            setEditing(null)
            setFormOpen(true)
          }}
        >
          Tambah Barang
        </Button>
      </div>

      {/* Panel filter fleksibel: kategori dinamis, status (bisa dikombinasi), urutan */}
      <div className="grid gap-3 rounded-lg border border-border-subtle bg-bg-subtle/60 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-caption font-semibold text-text-secondary">
            <Icon as={SlidersHorizontal} size={16} />
            Filter
            <span className="tnum rounded-full bg-bg-elevated px-2 py-0.5 text-text-primary">
              {number(filtered.length)}/{number(items.length)} barang
            </span>
          </div>
          <div className="flex items-center gap-2">
            <div className="w-44">
              <CustomSelect<SortKey>
                value={sort}
                onChange={setSort}
                options={SORTS}
                placeholder="Urutkan"
                aria-label="Urutkan barang"
              />
            </div>
            {filterActive && (
              <Button variant="ghost" icon={RotateCcw} onClick={resetFilters}>
                Reset
              </Button>
            )}
          </div>
        </div>

        <div className="grid gap-2">
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            <Chip on={cat === 'ALL'} onClick={() => setCat('ALL')}>Semua Kategori</Chip>
            {catOptions.map(([c, total]) => (
              <Chip key={c} on={cat === c} onClick={() => setCat(c)}>
                {c} <span className="tnum ml-1 font-normal opacity-70">{total}</span>
              </Chip>
            ))}
          </div>
          <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
            <Chip on={flags.length === 0} onClick={() => setFlags([])}>Semua Status</Chip>
            {FLAGS.map((f) => (
              <Chip key={f.value} on={flags.includes(f.value)} onClick={() => toggleFlag(f.value)}>
                {f.label}
              </Chip>
            ))}
          </div>
        </div>
      </div>

      {q.loading ? (
        <SkeletonList rows={4} />
      ) : filtered.length > 0 ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filtered.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => {
                setDetailItem(item)
                setDetailTab('batches')
              }}
              className="group flex flex-row gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-3 text-left shadow-xs transition-colors hover:border-border-strong sm:flex-col sm:p-4"
            >
              <ItemPhoto name={item.photo_path} className="size-20 rounded-md sm:h-36 sm:w-full" />
              <div className="flex min-w-0 flex-1 flex-col gap-2">
                <div className="min-w-0">
                  <p className="truncate text-h3 text-text-primary">{item.name}</p>
                  <p className="text-caption font-normal text-text-secondary">{item.category}</p>
                </div>

                <div className="flex flex-wrap gap-1.5">
                  {item.expired_qty > 0 && (
                    <Badge tone="danger" icon={AlertTriangle}>Exp {item.expired_qty}</Badge>
                  )}
                  {item.expiring_qty > 0 && (
                    <Badge tone="warning">H-{item.nearest_expiry ? Math.max(0, daysUntil(item.nearest_expiry)) : ''}</Badge>
                  )}
                  {item.usable <= 0 && <Badge tone="danger" icon={PackageX}>Kosong</Badge>}
                  {item.usable > 0 && item.is_low && <Badge tone="warning">Menipis</Badge>}
                  {!item.is_low && item.usable > 0 && item.expired_qty === 0 && item.expiring_qty === 0 && (
                    <Badge tone="success">Aman</Badge>
                  )}
                </div>

                <div className="mt-auto flex items-baseline justify-between gap-2 pt-1">
                  <p className="tnum text-h2 text-text-primary">
                    {displayQty(item.usable, item.unit).value.toLocaleString('id-ID')}{' '}
                    <span className="text-caption font-normal text-text-secondary">{displayQty(item.usable, item.unit).unit}</span>
                  </p>
                  <p className="tnum text-caption text-text-secondary">{rupiah(item.unit_price)}</p>
                </div>
              </div>
            </button>
          ))}
        </div>
      ) : (
        <EmptyState
          icon={Package}
          title="Tidak ada barang ditemukan"
          text="Tambahkan obat, alat P3K, atau bahan habis pakai untuk mulai melacak stok FEFO."
          action={
            <Button
              variant="primary"
              icon={Plus}
              onClick={() => {
                setEditing(null)
                setFormOpen(true)
              }}
            >
              Tambah Barang
            </Button>
          }
        />
      )}

      {/* Item Add/Edit Form */}
      <InventoryForm open={formOpen} item={editing} onClose={() => setFormOpen(false)} />

      {/* Item Detail Modal */}
      <CustomModal
        open={!!activeDetail}
        onClose={() => setDetailItem(null)}
        title={activeDetail?.name ?? ''}
        description={activeDetail ? `${activeDetail.category} · ${rupiah(activeDetail.unit_price)} / ${activeDetail.unit}` : ''}
        size="lg"
        footer={
          activeDetail && (
            <>
              <Button variant="danger" icon={Trash2} onClick={() => void removeItem(activeDetail)}>
                Hapus
              </Button>
              <Button
                variant="secondary"
                icon={Edit3}
                onClick={() => {
                  setEditing(activeDetail)
                  setFormOpen(true)
                }}
              >
                Edit
              </Button>
              <Button
                variant="primary"
                icon={PackagePlus}
                onClick={() => {
                  setStockInItem(activeDetail)
                  setInQty(1)
                  setInBatch('')
                  setInExp(null)
                  setInNote('')
                }}
              >
                Stok Masuk
              </Button>
            </>
          )
        }
      >
        {activeDetail && (
          <div className="grid gap-4">
            <div className="flex flex-wrap gap-4">
              <ItemPhoto name={activeDetail.photo_path} className="size-24 rounded-lg" />
              <div className="grid flex-1 content-start gap-1 text-body">
                <p className="tnum">
                  Stok siap pakai: <strong>{formatQty(activeDetail.usable, activeDetail.unit)}</strong>
                  {activeDetail.expired_qty > 0 && (
                    <span className="text-danger"> ({activeDetail.expired_qty} kedaluwarsa)</span>
                  )}
                </p>
                <p className="tnum text-caption text-text-secondary">
                  Stok minimum: {formatQty(activeDetail.min_stock, activeDetail.unit)}
                  {activeDetail.conversion_note ? ` · ${activeDetail.conversion_note}` : ''}
                </p>
                {activeDetail.notes && (
                  <p className="mt-1 rounded-md bg-bg-subtle px-3 py-2 text-caption text-text-primary">
                    {activeDetail.notes}
                  </p>
                )}
              </div>
            </div>

            <SegmentedTabs
              label="Detail inventaris"
              value={detailTab}
              onChange={setDetailTab}
              tabs={[
                { value: 'batches', label: `Batch Aktif (${detail.data?.batches.length ?? 0})` },
                { value: 'mutations', label: 'Riwayat Mutasi' },
              ]}
            />

            {detailTab === 'batches' && (
              <div className="grid gap-2">
                {detail.data?.batches.length ? (
                  detail.data.batches.map((b) => {
                    const left = b.expired_date ? daysUntil(b.expired_date) : null
                    const isExp = left !== null && left < 0
                    return (
                      <div
                        key={b.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border-subtle bg-bg-elevated p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <code className="font-mono text-caption font-semibold">
                              {b.batch_code || `Batch #${b.id}`}
                            </code>
                            {b.expired_date ? (
                              <Badge tone={isExp ? 'danger' : left !== null && left <= 30 ? 'warning' : 'neutral'}>
                                Exp: {date(b.expired_date)}
                              </Badge>
                            ) : (
                              <Badge tone="neutral">Tanpa expired</Badge>
                            )}
                          </div>
                          <p className="tnum mt-1 text-caption text-text-secondary">
                            Sisa <strong>{formatQty(b.qty_remaining, activeDetail.unit)}</strong> · Masuk {dateTime(b.received_at)}
                          </p>
                        </div>
                        <div className="flex gap-1">
                          <Button
                            size="sm"
                            variant="secondary"
                            icon={SlidersHorizontal}
                            onClick={() => {
                              setAdjBatch({ batch: b, mode: 'opname' })
                              setAdjQty(b.qty_remaining)
                              setAdjNote('')
                            }}
                          >
                            Opname
                          </Button>
                          <Button
                            size="sm"
                            variant="danger"
                            icon={ArrowDownToLine}
                            onClick={() => {
                              setAdjBatch({ batch: b, mode: 'dispose' })
                              setAdjQty(b.qty_remaining)
                              setAdjNote(isExp ? 'Kedaluwarsa' : '')
                            }}
                          >
                            Buang
                          </Button>
                        </div>
                      </div>
                    )
                  })
                ) : (
                  <p className="text-caption text-text-muted">Belum ada batch stok tersisa.</p>
                )}
              </div>
            )}

            {detailTab === 'mutations' && (
              <div className="grid gap-2">
                {detail.data?.mutations.length ? (
                  detail.data.mutations.map((m) => {
                    const [label, tone] = lookup(MUTATION, m.type)
                    return (
                      <div
                        key={m.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3"
                      >
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <Badge tone={tone}>{label}</Badge>
                            {m.batch_code && <code className="font-mono text-caption">{m.batch_code}</code>}
                          </div>
                          {m.note && <p className="mt-1 text-caption text-text-secondary">{m.note}</p>}
                          <p className="tnum text-caption text-text-muted">{dateTime(m.created_at)}</p>
                        </div>
                        <span className="tnum text-h3 text-text-primary">
                          {m.qty > 0 ? '+' : '−'}
                          {formatQty(Math.abs(m.qty), activeDetail.unit)}
                        </span>
                      </div>
                    )
                  })
                ) : (
                  <p className="text-caption text-text-muted">Belum ada riwayat mutasi.</p>
                )}
              </div>
            )}
          </div>
        )}
      </CustomModal>

      {/* Stock In Modal */}
      <CustomModal
        open={!!stockInItem}
        onClose={() => setStockInItem(null)}
        title={`Stok Masuk: ${stockInItem?.name ?? ''}`}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setStockInItem(null)}>Batal</Button>
            <Button variant="primary" onClick={() => void doStockIn()}>Simpan Stok</Button>
          </>
        }
      >
        <div className="grid gap-4">
          <NumberInput
            label={`Jumlah (${stockInItem?.unit ?? ''})`}
            value={inQty}
            onChange={setInQty}
            decimal
            placeholder="Contoh: 2,5"
            required
          />
          <CustomInput label="Nomor Batch (opsional)" value={inBatch} onChange={setInBatch} mono />
          <CustomDatePicker label="Tanggal Kedaluwarsa" value={inExp} onChange={setInExp} presets={EXPIRY_PRESETS} clearable />
          <CustomInput label="Catatan (opsional)" value={inNote} onChange={setInNote} placeholder="Contoh: Pembelian apotek" />
        </div>
      </CustomModal>

      {/* Adjust / Dispose Modal */}
      <CustomModal
        open={!!adjBatch}
        onClose={() => setAdjBatch(null)}
        title={adjBatch?.mode === 'dispose' ? 'Buang Batch Stok' : 'Opname / Penyesuaian Stok'}
        description={adjBatch ? `Sisa saat ini: ${adjBatch.batch.qty_remaining}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjBatch(null)}>Batal</Button>
            <Button variant={adjBatch?.mode === 'dispose' ? 'danger' : 'primary'} onClick={() => void doAdjust()}>
              Simpan
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <NumberInput
            label={adjBatch?.mode === 'dispose' ? 'Jumlah Dibuang' : 'Jumlah Hasil Hitung Fisik'}
            hint={adjBatch?.mode === 'dispose' ? `Maksimal ${formatQty(adjBatch.batch.qty_remaining, activeDetail?.unit ?? '')}` : undefined}
            value={adjQty}
            onChange={setAdjQty}
            decimal
            required
          />
          <CustomInput label="Catatan" value={adjNote} onChange={setAdjNote} placeholder="Alasan penyesuaian" />
        </div>
      </CustomModal>
    <ShoppingCard />
    </div>
  )
}
