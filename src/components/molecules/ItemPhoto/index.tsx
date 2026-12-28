import { motion } from 'framer-motion'
import { Pill } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Icon } from '@/components/atoms/Icon'
import { cx } from '@/lib/format'
import { call } from '@/services/api'

const cache = new Map<string, Promise<string>>()
/** Nama foto unik per isi, jadi aman disimpan di memori selama aplikasi terbuka. */
export const loadPhoto = (name: string) => {
  let p = cache.get(name)
  if (!p) {
    p = call<string>('photo.get', { name })
    p.catch(() => cache.delete(name))
    cache.set(name, p)
  }
  return p
}

export function ItemPhoto({ name, className }: { name: string | null; className?: string }) {
  const [src, set] = useState<string | null>(null)
  useEffect(() => {
    let live = true
    if (name) loadPhoto(name).then((s) => live && set(s), () => live && set(null))
    return () => {
      live = false
    }
  }, [name])
  return (
    <div className={cx('grid shrink-0 place-items-center overflow-hidden bg-bg-subtle text-text-muted', className)}>
      {name && src ? <motion.img initial={{ opacity: 0 }} animate={{ opacity: 1 }} src={src} alt="" className="size-full object-cover" /> : <Icon as={Pill} size={24} />}
    </div>
  )
}
