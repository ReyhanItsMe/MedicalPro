import { Download, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { call } from '@/services/api'
import { openExternal } from '@/services/links'

interface Info {
  version: string
  current: string
  download_url: string
  changelog: string
}

/**
 * Info "Versi baru tersedia" dari `latest.json` (GitHub, bukan Supabase).
 * Ringan: paling sering dicek ulang tiap 12 jam, dan kegagalan jaringan hanya
 * didiamkan supaya tidak mengganggu pemakaian.
 */
export function UpdateBanner() {
  const [info, setInfo] = useState<Info | null>(null)

  useEffect(() => {
    let alive = true
    call<Info | null>('app.update')
      .then((v) => {
        if (alive && v && typeof v === 'object') setInfo(v)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  if (!info) return null
  return (
    <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border-subtle bg-bg-subtle p-4">
      <div className="flex items-start gap-3">
        <Sparkles size={18} className="mt-0.5 text-pmi-600" />
        <div>
          <p className="text-caption font-bold text-text-primary">Versi baru tersedia: {info.version}</p>
          <p className="text-caption font-normal text-text-secondary">{info.changelog || 'Perbaikan dan fitur baru MedicalPro.'}</p>
          <p className="tnum text-caption font-normal text-text-muted">Versi terpasang {info.current}</p>
        </div>
      </div>
      <Button variant="primary" icon={Download} onClick={() => void openExternal(info.download_url)}>
        Buka Halaman Unduh
      </Button>
    </section>
  )
}
