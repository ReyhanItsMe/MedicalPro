import { motion } from 'framer-motion'
import { Camera, ImagePlus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { Icon } from '@/components/atoms/Icon'
import { Skeleton } from '@/components/atoms/Skeleton'
import { useSfx } from '@/design-system/sound/useSfx'
import { cx } from '@/lib/format'
import { compressPhoto } from '@/services/photo'
import { toast } from '@/stores/ui'

export function PhotoUpload({ value, onChange }: { value: string | null; onChange: (v: string | null) => void }) {
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const play = useSfx()
  const take = async (f?: File | null) => {
    if (!f) return
    setBusy(true)
    try {
      onChange(await compressPhoto(f))
      play('success')
    } catch {
      toast('error', 'Foto tidak bisa dibaca', 'Gunakan file JPG, PNG, atau WebP.')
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
  if (busy) return <Skeleton className="h-36" />
  if (value)
    return (
      <div className="flex items-center gap-4">
        <motion.img initial={{ opacity: 0 }} animate={{ opacity: 1 }} src={value} alt="Foto barang" className="size-28 rounded-md border border-border-subtle object-cover" />
        <Button variant="danger" size="sm" icon={Trash2} onClick={() => onChange(null)}>Hapus foto</Button>
      </div>
    )
  return (
    <div className="grid gap-2">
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
