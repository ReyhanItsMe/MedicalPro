import { Check, Download, FileSpreadsheet, Plus, RefreshCw, Send, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomInput } from '@/components/atoms/CustomInput'
import { Badge } from '@/components/atoms/Badge'
import { PanelDecor } from '@/components/atoms/PanelDecor'
import { cx, rupiah } from '@/lib/format'
import { openWhatsApp } from '@/services/links'
import { saveB64 } from '@/services/api'
import { run, useQuery } from '@/services/query'
import { useApp } from '@/stores/app'
import { ask, toast } from '@/stores/ui'
import type { ShoppingList } from '@/types'

/**
 * Draf belanja otomatis dari stok menipis & kedaluwarsa (Buat Draf), bisa
 * ditambah manual, dicoret selesai, dijadikan RAB, diunduh CSV, atau dikirim
 * ke toko lewat WhatsApp. Penghapusan hanya di Akun Pusat (Host).
 */
export function ShoppingCard() {
  const isHost = useApp((s) => s.status?.mode === 'host')
  const q = useQuery<ShoppingList>('shopping.list')
  const [tambah, setTambah] = useState({ name: '', qty: '1', unit: '', est_price: '' })
  const [formOpen, setFormOpen] = useState(false)

  const items = q.data?.items ?? []
  const total = q.data?.est_total ?? 0

  const generate = async () => {
    const res = await run<{ added: number }>('shopping.generate', {})
    if (res) {
      const n = res.value.added
      toast('success', n > 0 ? `${n} barang masuk draf belanja` : 'Draf sudah lengkap', n > 0 ? undefined : 'Tidak ada barang stok menipis/kedaluwarsa yang baru.')
    }
  }

  const keRab = async () => {
    const ok = await ask({
      title: 'Jadikan RAB?',
      text: `${items.filter((i) => !i.done).length} barang draf (estimasi ${rupiah(total)}) menjadi RAB baru berstatus draft. Barang draf ditandai selesai.`,
      action: 'Jadikan RAB',
    })
    if (ok) await run('shopping.to_rab', {}, 'Draf belanja menjadi RAB')
  }

  const unduhCsv = () => {
    const rows: (string | number)[][] = [['Nama', 'Jumlah', 'Satuan', 'Estimasi Harga', 'Catatan', 'Sumber']]
    for (const i of items) rows.push([i.name, i.qty, i.unit, i.est_price, i.note, i.source])
    void saveB64(`draf-belanja-uks-${new Date().toISOString().slice(0, 10)}.csv`, csvB64(rows))
  }

  /** CSV kecil dibangun di sini; backend tidak perlu ikut. */
  const csvB64 = (rows: (string | number)[][]): string => {
    const csv = rows
      .map((r) => r.map((c) => (/[",;\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(';'))
      .join('\n')
    return btoa(unescape(encodeURIComponent(csv)))
  }

  const waToko = () => {
    const teks =
      'Daftar belanja UKS:\n' +
      items
        .filter((i) => !i.done)
        .map((i) => `• ${i.name} — ${i.qty} ${i.unit}${i.est_price ? ` (${rupiah(i.est_price * i.qty)})` : ''}`)
        .join('\n') +
      `\nTotal estimasi: ${rupiah(total)}`
    openWhatsApp('', teks)
  }

  return (
    <section className="grid gap-4 mp-panel p-5">
      <PanelDecor i={1} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-h2">Draf Belanja UKS</h2>
          <p className="text-caption text-text-secondary">Stok menipis &amp; mendekati kedaluwarsa langsung jadi daftar belanja/RAB.</p>
        </div>
        <Button variant="secondary" size="sm" icon={RefreshCw} onClick={() => void generate()}>
          Buat Draf dari Stok
        </Button>
      </div>

      {formOpen && (
        <div className="grid gap-2 rounded-md border border-border-subtle bg-bg-subtle p-3 sm:grid-cols-[2fr_1fr_1fr_1fr_auto] sm:items-end">
          <CustomInput label="Nama barang" value={tambah.name} onChange={(v) => setTambah({ ...tambah, name: v })} />
          <CustomInput label="Jumlah" value={tambah.qty} onChange={(v) => setTambah({ ...tambah, qty: v })} inputMode="decimal" />
          <CustomInput label="Satuan" value={tambah.unit} onChange={(v) => setTambah({ ...tambah, unit: v })} />
          <CustomInput label="Est. harga satuan" value={tambah.est_price} onChange={(v) => setTambah({ ...tambah, est_price: v })} inputMode="numeric" />
          <Button
            variant="primary"
            icon={Plus}
            onClick={() => {
              if (!tambah.name.trim()) return
              void run('shopping.save', { name: tambah.name.trim(), qty: Number(tambah.qty) || 1, unit: tambah.unit, est_price: Number(tambah.est_price) || 0 }, 'Barang masuk draf').then((res) => {
                if (res) {
                  setTambah({ name: '', qty: '1', unit: '', est_price: '' })
                  setFormOpen(false)
                }
              })
            }}
          >
            Tambah
          </Button>
        </div>
      )}

      {items.length ? (
        <ul className="grid gap-1.5">
          {items.map((i) => (
            <li key={i.id} className={cx('flex items-center gap-2 rounded-md border border-border-subtle p-2', i.done ? 'bg-success-soft/50' : 'bg-bg-subtle')}>
              <Button
                size="sm"
                variant="ghost"
                icon={Check}
                label={i.done ? 'Tandai belum selesai' : 'Tandai selesai'}
                onClick={() => void run('shopping.done', { id: i.id })}
              />
              <div className="min-w-0 flex-1">
                <p className={cx('truncate text-caption font-semibold', !!i.done && 'text-text-muted line-through')}>{i.name}</p>
                <p className="tnum text-caption text-text-secondary">
                  {i.qty} {i.unit} · {rupiah(i.est_price * i.qty)}
                  {i.note ? ` · ${i.note}` : ''}
                </p>
              </div>
              <Badge tone={i.source === 'low_stock' ? 'warning' : i.source === 'expiry' ? 'danger' : 'neutral'}>
                {i.source === 'low_stock' ? 'Stok menipis' : i.source === 'expiry' ? 'Kedaluwarsa' : 'Manual'}
              </Badge>
              {isHost && (
                <Button size="sm" variant="ghost" icon={Trash2} label="Hapus dari draf" onClick={() => void run('shopping.remove', { id: i.id }, 'Barang dihapus')} />
              )}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-caption text-text-muted">Belum ada draf — tekan "Buat Draf dari Stok" atau tambah manual.</p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3">
        <span className="text-caption font-semibold text-text-secondary">
          Estimasi total (belum selesai): <strong className="tnum text-text-primary">{rupiah(total)}</strong>
        </span>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="ghost" icon={Plus} onClick={() => setFormOpen((v) => !v)}>
            Barang Lain
          </Button>
          <Button size="sm" variant="secondary" icon={Download} onClick={unduhCsv} disabled={!items.length}>
            CSV
          </Button>
          <Button size="sm" variant="secondary" icon={Send} onClick={waToko} disabled={!items.length}>
            Kirim WA
          </Button>
          <Button size="sm" variant="primary" icon={FileSpreadsheet} onClick={() => void keRab()} disabled={!items.some((i) => !i.done)}>
            Jadikan RAB
          </Button>
        </div>
      </div>
    </section>
  )
}
