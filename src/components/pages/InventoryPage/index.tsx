import {
  AlertTriangle,
  ArrowDownToLine,
  Edit3,
  Package,
  PackagePlus,
  Plus,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, NumberInput } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { Chip } from '@/components/molecules/Chip'
import { CustomDatePicker, EXPIRY_PRESETS } from '@/components/molecules/CustomDatePicker'
import { EmptyState } from '@/components/molecules/EmptyState'
import { ItemPhoto } from '@/components/molecules/ItemPhoto'
import { SearchBar } from '@/components/molecules/SearchBar'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { CustomModal } from '@/components/organisms/CustomModal'
import { InventoryForm } from '@/components/organisms/InventoryForm'
import { date, dateTime, daysUntil, MUTATION, number, rupiah } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, useUi } from '@/stores/ui'
import type { Batch, Item, ItemDetail } from '@/types'

type FlagFilter = 'all' | 'low' | 'expiring' | 'expired'

export function InventoryPage() {
  const section = useUi((s) => s.section)
  const bootCats = useApp((s) => s.boot?.categories)
  const categories = useMemo(() => bootCats ?? [], [bootCats])
  const [search, setSearch] = useState('')
  const [cat, setCat] = useState<string>('ALL')
  const [flag, setFlag] = useState<FlagFilter>('all')

  useEffect(() => {
    if (section === 'low' || section === 'expiring' || section === 'expired') {
      setFlag(section)
    }
  }, [section])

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

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase()
    return (q.data ?? []).filter((i) => {
      if (cat !== 'ALL' && i.category !== cat) return false
      if (flag === 'low' && !i.is_low) return false
      if (flag === 'expiring' && i.expiring_qty <= 0) return false
      if (flag === 'expired' && i.expired_qty <= 0) return false
      if (s && !i.name.toLowerCase().includes(s) && !i.category.toLowerCase().includes(s)) return false
      return true
    })
  }, [q.data, search, cat, flag])

  const activeDetail = useMemo(
    () => (detailItem ? q.data?.find((i) => i.id === detailItem.id) ?? detailItem : null),
    [q.data, detailItem],
  )

  const doStockIn = async () => {
    if (!stockInItem || !inQty || inQty < 1) return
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
    if (!adjBatch || adjQty === null) return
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

      {/* Category & Flag chips */}
      <div className="grid gap-2">
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          <Chip on={cat === 'ALL'} onClick={() => setCat('ALL')}>Semua Kategori</Chip>
          {categories.map((c) => (
            <Chip key={c} on={cat === c} onClick={() => setCat(c)}>{c}</Chip>
          ))}
        </div>
        <div className="no-scrollbar flex gap-2 overflow-x-auto pb-1">
          <Chip on={flag === 'all'} onClick={() => setFlag('all')}>Semua Status</Chip>
          <Chip on={flag === 'low'} onClick={() => setFlag('low')}>Hampir Habis</Chip>
          <Chip on={flag === 'expiring'} onClick={() => setFlag('expiring')}>Mendekati Expired</Chip>
          <Chip on={flag === 'expired'} onClick={() => setFlag('expired')}>Sudah Kedaluwarsa</Chip>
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
                  {item.is_low && <Badge tone="warning">Menipis</Badge>}
                  {!item.is_low && item.expired_qty === 0 && item.expiring_qty === 0 && (
                    <Badge tone="success">Aman</Badge>
                  )}
                </div>

                <div className="mt-auto flex items-baseline justify-between gap-2 pt-1">
                  <p className="tnum text-h2 text-text-primary">
                    {number(item.usable)}{' '}
                    <span className="text-caption font-normal text-text-secondary">{item.unit}</span>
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
                  Stok siap pakai: <strong>{number(activeDetail.usable)} {activeDetail.unit}</strong>
                  {activeDetail.expired_qty > 0 && (
                    <span className="text-danger"> ({activeDetail.expired_qty} kedaluwarsa)</span>
                  )}
                </p>
                <p className="tnum text-caption text-text-secondary">
                  Stok minimum: {activeDetail.min_stock} {activeDetail.unit}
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
                            Sisa <strong>{number(b.qty_remaining)} {activeDetail.unit}</strong> · Masuk {dateTime(b.received_at)}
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
                    const [label, tone] = MUTATION[m.type]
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
                          {m.qty > 0 ? `+${m.qty}` : m.qty} {activeDetail.unit}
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
          <NumberInput label={`Jumlah (${stockInItem?.unit ?? ''})`} value={inQty} onChange={setInQty} required />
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
            value={adjQty}
            onChange={setAdjQty}
            required
          />
          <CustomInput label="Catatan" value={adjNote} onChange={setAdjNote} placeholder="Alasan penyesuaian" />
        </div>
      </CustomModal>
    </div>
  )
}
