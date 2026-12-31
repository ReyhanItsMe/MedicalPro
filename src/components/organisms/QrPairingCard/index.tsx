import { Check, Copy, Wifi } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { Icon } from '@/components/atoms/Icon'
import { QrImage } from '@/components/atoms/QrImage'
import { Chip } from '@/components/molecules/Chip'
import { cx, pairingUri } from '@/lib/format'
import { toast } from '@/stores/ui'

interface Props {
  ips: string[]
  port: number
  username: string
  schoolName: string
}

export function QrPairingCard({ ips, port, username, schoolName }: Props) {
  const [selected, setSelected] = useState(0)
  const [copied, setCopied] = useState(false)
  const ip = ips[selected] ?? ips[0] ?? ''
  const address = ip ? `${ip}:${port}@${username}` : ''
  const uri = ip ? pairingUri(ip, port, username) : ''

  const copy = async () => {
    if (!address) return
    try {
      await navigator.clipboard.writeText(address)
      setCopied(true)
      toast('success', 'Alamat koneksi disalin')
      setTimeout(() => setCopied(false), 1800)
    } catch {
      toast('error', 'Tidak bisa menyalin alamat')
    }
  }

  if (!ip) {
    return (
      <div className="rounded-lg border border-dashed border-border-strong bg-bg-subtle p-5 text-center">
        <Icon as={Wifi} size={24} className="mx-auto text-text-muted" />
        <p className="mt-2 font-semibold">IP jaringan lokal belum terdeteksi</p>
        <p className="mt-1 text-caption font-normal text-text-secondary">
          Sambungkan perangkat ke WiFi Router, LAN, atau aktifkan Hotspot terlebih dahulu.
        </p>
      </div>
    )
  }

  return (
    <div className="grid min-w-0 gap-4 rounded-xl border border-border-subtle bg-bg-elevated p-5 shadow-xs sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
      <div className="mx-auto rounded-lg border border-border-subtle bg-white p-3">
        <QrImage value={uri} className="size-40" />
      </div>
      <div className="grid min-w-0 gap-3">
        <div>
          <Badge tone="success">Siap dipindai</Badge>
          <p className="mt-1.5 text-h3">{schoolName}</p>
          <p className="text-caption font-normal text-text-secondary">
            Pindai QR ini dari perangkat anggota di jaringan yang sama, lalu masukkan password sekolah.
          </p>
        </div>

        {ips.length > 1 && (
          <div className="flex flex-wrap gap-2">
            {ips.map((item, idx) => (
              <Chip key={item} on={idx === selected} onClick={() => setSelected(idx)}>
                <span className="font-mono text-caption">{item}</span>
              </Chip>
            ))}
          </div>
        )}

        <div className="flex min-w-0 items-center gap-2 overflow-hidden rounded-md border border-border-subtle bg-bg-subtle px-3 py-2">
          <code className={cx('tnum w-0 min-w-0 flex-1 truncate font-mono text-mono select-all text-text-primary')}>
            {address}
          </code>
          <Button size="sm" variant="secondary" icon={copied ? Check : Copy} onClick={copy}>
            {copied ? 'Disalin' : 'Salin'}
          </Button>
        </div>
      </div>
    </div>
  )
}
