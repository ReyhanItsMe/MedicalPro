import {
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  ClipboardList,
  Edit3,
  Plus,
  Rocket,
  Trash2,
  Wallet,
} from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, NumberInput } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { CustomDatePicker, EXPIRY_PRESETS } from '@/components/molecules/CustomDatePicker'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { EmptyState } from '@/components/molecules/EmptyState'
import { SegmentedTabs } from '@/components/molecules/SegmentedTabs'
import { StatCard } from '@/components/molecules/StatCard'
import { CustomModal } from '@/components/organisms/CustomModal'
import { DataTable } from '@/components/organisms/DataTable'
import { RabBuilderList } from '@/components/organisms/RabBuilderList'
import { date, lookup, RAB_STATUS, rupiah, today } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { ask, toast } from '@/stores/ui'
import type { CashBook, CashTx, Item, Rab, RabItem } from '@/types'

type Tab = 'cash' | 'rab'

export function CashRabPage() {
  const [tab, setTab] = useState<Tab>('cash')
  const [from, setFrom] = useState<string | null>(null)
  const [to, setTo] = useState<string | null>(null)

  const cash = useQuery<CashBook>('cash.list', { from: from ?? undefined, to: to ?? undefined })
  const rabs = useQuery<Rab[]>('rab.list', {}, tab === 'rab')
  const inventory = useQuery<Item[]>('item.list', {}, tab === 'rab')

  // Cash form
  const [txModal, setTxModal] = useState<{
    id?: number
    type: 'INCOME' | 'EXPENSE'
    category: string
    amount: number | null
    date: string
    description: string
  } | null>(null)

  // RAB editor modal
  const [rabModal, setRabModal] = useState<{ id?: number; title: string; items: RabItem[]; readOnly?: boolean } | null>(null)

  // Realize modal
  const [realizeRab, setRealizeRab] = useState<Rab | null>(null)
  const [batches, setBatches] = useState<Record<number, { batch_code: string; expired_date: string | null }>>({})

  const openNewTx = (type: 'INCOME' | 'EXPENSE') =>
    setTxModal({
      type,
      category: type === 'INCOME' ? 'Dana Sekolah' : 'Belanja Perlengkapan',
      amount: null,
      date: today(),
      description: '',
    })

  const saveTx = async () => {
    if (!txModal || !txModal.category.trim() || txModal.amount === null) {
      toast('error', 'Kategori dan nominal wajib diisi')
      return
    }
    // Nominal harus angka nyata: Infinity/NaN dari kotak isian tidak boleh masuk kas.
    if (!Number.isFinite(txModal.amount) || txModal.amount < 1) {
      toast('error', 'Nominal wajib berupa angka lebih dari 0')
      return
    }
    const res = await run(
      'cash.save',
      {
        id: txModal.id ?? null,
        type: txModal.type,
        category: txModal.category.trim(),
        amount: txModal.amount,
        date: txModal.date,
        description: txModal.description.trim() || null,
      },
      'Transaksi kas disimpan',
    )
    if (res) setTxModal(null)
  }

  const deleteTx = async (tx: CashTx) => {
    const ok = await ask({
      title: 'Hapus transaksi kas?',
      text: `${tx.category} sebesar ${rupiah(tx.amount)} akan dihapus dari Buku Kas.`,
      action: 'Hapus',
      danger: true,
    })
    if (ok) await run('cash.delete', { id: tx.id }, 'Transaksi dihapus')
  }

  const saveRab = async () => {
    if (!rabModal || !rabModal.title.trim() || !rabModal.items.length) {
      toast('error', 'Judul dan minimal 1 item RAB wajib diisi')
      return
    }
    const res = await run(
      'rab.save',
      {
        id: rabModal.id ?? null,
        title: rabModal.title.trim(),
        items: rabModal.items,
      },
      'RAB disimpan',
    )
    if (res) setRabModal(null)
  }

  const deleteRab = async (r: Rab) => {
    const ok = await ask({
      title: `Hapus RAB "${r.title}"?`,
      text: 'Daftar rencana anggaran ini akan dihapus permanen.',
      action: 'Hapus',
      danger: true,
    })
    if (ok) await run('rab.delete', { id: r.id }, 'RAB dihapus')
  }

  const openRealize = (r: Rab) => {
    const init: Record<number, { batch_code: string; expired_date: string | null }> = {}
    r.items.forEach((it) => {
      init[it.id] = { batch_code: '', expired_date: null }
    })
    setBatches(init)
    setRealizeRab(r)
  }

  const doRealize = async () => {
    if (!realizeRab) return
    const res = await run(
      'rab.realize',
      {
        id: realizeRab.id,
        batches: realizeRab.items.map((it) => ({
          rab_item_id: it.id,
          batch_code: batches[it.id]?.batch_code.trim() || null,
          expired_date: batches[it.id]?.expired_date ?? null,
        })),
      },
      'RAB direalisasi ke Buku Kas & Inventaris',
    )
    if (res) setRealizeRab(null)
  }

  return (
    <div className="grid gap-5">
      {cash.data && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:gap-4">
          <StatCard label="Saldo Kas Saat Ini" value={rupiah(cash.data.balance)} icon={Wallet} tone="pmi" />
          <StatCard label="Total Pemasukan" value={rupiah(cash.data.income)} icon={ArrowDownLeft} tone="success" />
          <StatCard label="Total Pengeluaran" value={rupiah(cash.data.expense)} icon={ArrowUpRight} tone="warning" />
        </div>
      )}

      <SegmentedTabs<Tab>
        label="Keuangan UKS"
        value={tab}
        onChange={setTab}
        tabs={[
          { value: 'cash', label: 'Buku Kas' },
          { value: 'rab', label: 'Pembuat RAB' },
        ]}
      />

      {tab === 'cash' && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex flex-wrap items-end gap-3">
              <CustomDatePicker label="Dari" value={from} onChange={setFrom} clearable />
              <CustomDatePicker label="Sampai" value={to} onChange={setTo} clearable />
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="primary" icon={Plus} onClick={() => openNewTx('INCOME')}>
                Pemasukan
              </Button>
              <Button variant="secondary" icon={Plus} onClick={() => openNewTx('EXPENSE')}>
                Pengeluaran
              </Button>
            </div>
          </div>

          {cash.loading ? (
            <SkeletonList rows={4} />
          ) : (
            <DataTable<CashTx>
              rows={cash.data?.transactions ?? []}
              rowKey={(t) => t.id}
              empty={<EmptyState icon={Wallet} title="Belum ada transaksi kas" />}
              columns={[
                { key: 'date', header: 'Tanggal', sortBy: (t) => t.date, render: (t) => <span className="tnum text-caption">{date(t.date)}</span> },
                {
                  key: 'type',
                  header: 'Jenis',
                  render: (t) => (
                    <Badge tone={t.type === 'INCOME' ? 'success' : 'warning'}>
                      {t.type === 'INCOME' ? 'Masuk' : 'Keluar'}
                    </Badge>
                  ),
                },
                {
                  key: 'cat',
                  header: 'Kategori & Keterangan',
                  render: (t) => (
                    <div>
                      <p className="font-semibold">
                        {t.category} {t.ref_rab_id && <Badge tone="info" className="ml-1">RAB</Badge>}
                      </p>
                      {t.description && <p className="text-caption text-text-secondary">{t.description}</p>}
                    </div>
                  ),
                },
                {
                  key: 'amt',
                  header: 'Nominal',
                  align: 'right',
                  render: (t) => (
                    <span className={t.type === 'INCOME' ? 'font-semibold text-success' : 'font-semibold text-danger'}>
                      {t.type === 'INCOME' ? '+' : '-'}{rupiah(t.amount)}
                    </span>
                  ),
                },
                { key: 'bal', header: 'Saldo', align: 'right', hideMobile: true, render: (t) => <span className="tnum">{rupiah(t.balance)}</span> },
                {
                  key: 'act',
                  header: '',
                  align: 'right',
                  render: (t) =>
                    !t.ref_rab_id && (
                      <div className="flex justify-end gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          icon={Edit3}
                          label="Edit"
                          onClick={() =>
                            setTxModal({
                              id: t.id,
                              type: t.type,
                              category: t.category,
                              amount: t.amount,
                              date: t.date,
                              description: t.description ?? '',
                            })
                          }
                        />
                        <Button size="sm" variant="ghost" icon={Trash2} label="Hapus" onClick={() => void deleteTx(t)} />
                      </div>
                    ),
                },
              ]}
              mobileCard={(t) => (
                <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <p className="font-semibold">{t.category}</p>
                      <p className="tnum text-caption text-text-secondary">{date(t.date)}</p>
                    </div>
                    <span className={t.type === 'INCOME' ? 'tnum font-bold text-success' : 'tnum font-bold text-danger'}>
                      {t.type === 'INCOME' ? '+' : '-'}{rupiah(t.amount)}
                    </span>
                  </div>
                  {t.description && <p className="text-caption text-text-secondary">{t.description}</p>}
                  <p className="tnum text-caption text-text-muted">Saldo: {rupiah(t.balance)}</p>
                </div>
              )}
            />
          )}
        </div>
      )}

      {tab === 'rab' && (
        <div className="grid gap-4">
          <div className="flex justify-end">
            <Button variant="primary" icon={Plus} onClick={() => setRabModal({ title: '', items: [] })}>
              Buat RAB Baru
            </Button>
          </div>

          {rabs.data?.length ? (
            <div className="grid gap-4">
              {rabs.data.map((r) => {
                const [label, tone] = lookup(RAB_STATUS, r.status)
                return (
                  <div
                    key={r.id}
                    className="grid gap-3 rounded-lg border border-border-subtle bg-bg-elevated p-4 shadow-xs"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-h2">{r.title}</h3>
                          <Badge tone={tone}>{label}</Badge>
                        </div>
                        <p className="tnum mt-0.5 text-caption text-text-secondary">
                          {r.items.length} item · Dibuat {date(r.created_at)}
                          {r.realized_at ? ` · Direalisasi ${date(r.realized_at)}` : ''}
                        </p>
                      </div>
                      <p className="tnum text-h1 text-pmi-700">{rupiah(r.total_amount)}</p>
                    </div>

                    <div className="flex flex-wrap gap-2 border-t border-border-subtle pt-3">
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() =>
                          setRabModal({
                            id: r.id,
                            title: r.title,
                            items: r.items,
                            readOnly: r.status !== 'DRAFT',
                          })
                        }
                      >
                        {r.status === 'DRAFT' ? 'Edit Item' : 'Lihat Detail'}
                      </Button>

                      {r.status === 'DRAFT' && (
                        <>
                          <Button
                            size="sm"
                            variant="soft"
                            icon={CheckCircle2}
                            onClick={() => void run('rab.status', { id: r.id, status: 'APPROVED' }, 'RAB disetujui')}
                          >
                            Setujui
                          </Button>
                          <Button size="sm" variant="danger" icon={Trash2} onClick={() => void deleteRab(r)}>
                            Hapus
                          </Button>
                        </>
                      )}

                      {r.status === 'APPROVED' && (
                        <>
                          <Button size="sm" variant="primary" icon={Rocket} onClick={() => openRealize(r)}>
                            Realisasi ke Stok &amp; Kas
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void run('rab.status', { id: r.id, status: 'DRAFT' }, 'RAB kembali ke draft')}
                          >
                            Kembalikan Draft
                          </Button>
                        </>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>
          ) : (
            <EmptyState
              icon={ClipboardList}
              title="Belum ada rencana anggaran (RAB)"
              text="Susun daftar belanja obat/alat dengan kalkulasi otomatis, lalu realisasikan sekali klik ke Buku Kas & Inventaris."
              action={
                <Button variant="primary" icon={Plus} onClick={() => setRabModal({ title: '', items: [] })}>
                  Buat RAB Baru
                </Button>
              }
            />
          )}
        </div>
      )}

      {/* Cash Transaction Modal */}
      <CustomModal
        open={!!txModal}
        onClose={() => setTxModal(null)}
        title={txModal?.id ? 'Edit Transaksi Kas' : txModal?.type === 'INCOME' ? 'Catat Pemasukan' : 'Catat Pengeluaran'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setTxModal(null)}>Batal</Button>
            <Button variant="primary" onClick={() => void saveTx()}>Simpan</Button>
          </>
        }
      >
        {txModal && (
          <div className="grid gap-4">
            <CustomSelect<'INCOME' | 'EXPENSE'>
              label="Jenis Transaksi"
              value={txModal.type}
              onChange={(type) => setTxModal({ ...txModal, type })}
              options={[
                { value: 'INCOME', label: 'Pemasukan' },
                { value: 'EXPENSE', label: 'Pengeluaran' },
              ]}
            />
            <CustomInput
              label="Kategori"
              required
              placeholder="Contoh: Dana Sekolah, Iuran, Belanja P3K"
              value={txModal.category}
              onChange={(category) => setTxModal({ ...txModal, category })}
            />
            <NumberInput
              label="Nominal"
              prefix="Rp"
              required
              value={txModal.amount}
              onChange={(amount) => setTxModal({ ...txModal, amount })}
            />
            <CustomDatePicker
              label="Tanggal"
              value={txModal.date}
              onChange={(d) => d && setTxModal({ ...txModal, date: d })}
            />
            <CustomInput
              label="Keterangan (opsional)"
              value={txModal.description}
              onChange={(description) => setTxModal({ ...txModal, description })}
            />
          </div>
        )}
      </CustomModal>

      {/* RAB Editor Modal */}
      <CustomModal
        open={!!rabModal}
        onClose={() => setRabModal(null)}
        title={rabModal?.readOnly ? 'Detail RAB' : rabModal?.id ? 'Edit RAB' : 'Buat RAB Baru'}
        size="lg"
        footer={
          rabModal?.readOnly ? (
            <Button variant="secondary" onClick={() => setRabModal(null)}>Tutup</Button>
          ) : (
            <>
              <Button variant="secondary" onClick={() => setRabModal(null)}>Batal</Button>
              <Button variant="primary" onClick={() => void saveRab()}>Simpan RAB</Button>
            </>
          )
        }
      >
        {rabModal && (
          <div className="grid gap-4">
            {rabModal.readOnly ? (
              <p className="text-h2">{rabModal.title}</p>
            ) : (
              <CustomInput
                label="Judul RAB"
                required
                placeholder="Contoh: Restok Obat Semester Genap 2027"
                value={rabModal.title}
                onChange={(title) => setRabModal({ ...rabModal, title })}
              />
            )}
            <RabBuilderList
              items={rabModal.items}
              onChange={(items) => setRabModal({ ...rabModal, items })}
              inventory={inventory.data ?? []}
              readOnly={rabModal.readOnly}
            />
          </div>
        )}
      </CustomModal>

      {/* Realize RAB Modal */}
      <CustomModal
        open={!!realizeRab}
        onClose={() => setRealizeRab(null)}
        title="Realisasi RAB ke Stok & Kas"
        description="Stok inventaris akan bertambah dan pengeluaran kas akan tercatat secara atomik."
        size="md"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRealizeRab(null)}>Batal</Button>
            <Button variant="primary" icon={Rocket} onClick={() => void doRealize()}>
              Konfirmasi Realisasi ({rupiah(realizeRab?.total_amount ?? 0)})
            </Button>
          </>
        }
      >
        {realizeRab && (
          <div className="grid gap-3">
            {realizeRab.items.map((it) => (
              <div key={it.id} className="grid gap-3 rounded-md border border-border-subtle bg-bg-subtle p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">{it.item_name}</p>
                  <Badge tone="success">+{it.qty} {it.unit}</Badge>
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <CustomInput
                    label="Kode Batch (opsional)"
                    value={batches[it.id]?.batch_code ?? ''}
                    onChange={(v) =>
                      setBatches((prev) => ({ ...prev, [it.id]: { ...prev[it.id], batch_code: v } }))
                    }
                    mono
                  />
                  <CustomDatePicker
                    label="Tanggal Kedaluwarsa"
                    value={batches[it.id]?.expired_date ?? null}
                    onChange={(d) =>
                      setBatches((prev) => ({ ...prev, [it.id]: { ...prev[it.id], expired_date: d } }))
                    }
                    presets={EXPIRY_PRESETS}
                    clearable
                  />
                </div>
              </div>
            ))}
          </div>
        )}
      </CustomModal>
    </div>
  )
}
