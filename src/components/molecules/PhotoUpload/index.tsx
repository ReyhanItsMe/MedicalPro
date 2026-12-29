import { motion } from 'framer-motion'
import { Camera, ImagePlus, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { PhotoEditor } from '@/components/organisms/PhotoEditor'
import { Button } from '@/components/atoms/Button'
import { Icon } from '@/components/atoms/Icon'
import { Skeleton } from '@/components/atoms/Skeleton'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { compressDataUrl, readPhoto } from '@/services/photo'
import { toast } from '@/stores/ui'

export function PhotoUpload({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  // Foto mentah yang sedang diedit (putar/potong/balik) sebelum disimpan.
  const [editing, setEditing] = useState<string | null>(null)
  const play = useSfx()

  /** Buka editor dulu; kompresi ≤1 MB dilakukan setelah foto dipakai. */
  const take = async (f?: File | null) => {
    if (!f) return
    setBusy(true)
    try {
      setEditing(await readPhoto(f))
    } catch {
      toast('error', 'Foto tidak bisa dibaca', 'Gunakan file JPG, PNG, atau WebP.')
    } finally {
      setBusy(false)
    }
  }

  const finish = async (dataUrl: string) => {
    setBusy(true)
    try {
      onChange(await compressDataUrl(dataUrl))
      play('success')
      setEditing(null)
    } catch (e) {
      toast('error', 'Foto terlalu besar', (e as Error).message)
    } finally {
      setBusy(false)
    }
  }
  const input = (capture?: 'environment') => (
    <input type="file" accept="image/*" capture={capture} className="sr-only" aria-label={capture ? 'Ambil foto' : 'Pilih foto barang'}
      onChange={(e) => {
        void take(e.target.files?.[0])
        e.target.value = ''
      }} />
  )
  const editor = editing ? <PhotoEditor src={editing} onCancel={() => setEditing(null)} onDone={(v) => void finish(v)} /> : null
  if (busy) return <><Skeleton className="h-36" />{editor}</>
  if (value)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <motion.img initial={{ opacity: 0 }} animate={{ opacity: 1 }} src={value} alt="Foto" className="size-28 rounded-md border border-border-subtle object-cover" />
        <div className="flex flex-wrap gap-2">
          <Button variant="secondary" size="sm" icon={Pencil} onClick={() => setEditing(value)}>Edit Foto</Button>
          <Button variant="danger" size="sm" icon={Trash2} onClick={() => onChange(null)}>Hapus foto</Button>
        </div>
        {editor}
      </div>
    )
  return (
    <div className="grid gap-2">
      {editor}
      <label
        onDragOver={(e) => {
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault()
          setOver(false)
          void take(e.dataTransfer.files[0])
        }}
        className={cx('grid h-28 cursor-pointer place-content-center justify-items-center gap-1 rounded-md border border-dashed text-text-secondary transition-colors focus-within:border-pmi-600', over ? 'border-pmi-600 bg-pmi-50' : 'border-border-strong hover:bg-bg-subtle')}>
        <Icon as={ImagePlus} size={22} />
        <span className="font-semibold">Pilih atau seret foto</span>
        {input()}
      </label>
      <label className="inline-flex h-11 cursor-pointer items-center justify-center gap-2 rounded-md border border-border-subtle font-semibold focus-within:border-pmi-600 lg:hidden">
        <Icon as={Camera} /> Ambil dengan kamera
        {input('environment')}
      </label>
    </div>
  )
}
