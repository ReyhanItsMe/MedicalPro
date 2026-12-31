import { Cloud, QrCode, RefreshCw, UserX } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { QrImage } from '@/components/atoms/QrImage'
import { AlertBanner } from '@/components/molecules/AlertBanner'
import { dateTime } from '@/lib/format'
import { errorMessage } from '@/lib/error'

import { call } from '@/services/api'
import { ask, toast } from '@/stores/ui'

interface Device {
  id: string
  device_name: string
  platform: string
  role: string
  is_revoked: boolean
  last_seen_at: string | null
  user_email: string | null
}

const cloudUri = (token: string) => `medpro://cloud?t=${encodeURIComponent(token)}`

/**
 * QR Pairing **mode Cloud** di halaman Jaringan & Audit.
 * Alurnya sama dengan QR lokal: Client memindai, lalu masuk ke sekolah yang sama.
 * Bedanya token membawa undangan cloud (bukan IP 192.168.x.x), jadi bisa dari mana saja.
 */
export function CloudPairingCard() {
  const [token, setToken] = useState<string | null>(null)
  const [expires, setExpires] = useState<string | null>(null)
  const [devices, setDevices] = useState<Device[]>([])
  const [busy, setBusy] = useState<string | null>(null)

  const loadDevices = () =>
    call<Device[]>('cloud.devices').then(
      (d) => setDevices(Array.isArray(d) ? d : []),
      () => setDevices([]),
    )

  useEffect(() => {
    void loadDevices()
  }, [])

  const pair = async (rotate: boolean) => {
    setBusy('pair')
    try {
      const v = await call<{ token: string; expires_at: string }>('cloud.pair', { rotate, hours: 24 })
      setToken(v.token)
      setExpires(v.expires_at)
      toast('success', rotate ? 'QR cloud dirotasi' : 'QR cloud dibuat', 'Berlaku 24 jam')
      await loadDevices()
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const revoke = async (d: Device) => {
    const ok = await ask({
      title: `Cabut akses ${d.device_name}?`,
      text: 'Perangkat tersebut langsung keluar dan harus memindai QR baru untuk masuk lagi.',
      action: 'Cabut',
      danger: true,
    })
    if (!ok) return
    setBusy(d.id)
    try {
      await call('cloud.revoke', { device_id: d.id })
      toast('success', 'Perangkat dicabut', d.device_name)
      await loadDevices()
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <AlertBanner tone="info" icon={Cloud} title="Mode Cloud aktif">
        Perangkat relawan bisa terhubung dari mana saja memakai QR di bawah. Alur pindai tetap sama seperti LAN.
      </AlertBanner>

      {token ? (
        <div className="grid min-w-0 gap-4 rounded-lg border border-border-subtle bg-bg-elevated p-4 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center">
          <div className="mx-auto rounded-lg border border-border-subtle bg-white p-3">
            <QrImage value={cloudUri(token)} className="size-40" />
          </div>
          <div className="grid gap-2">
            <Badge tone="success">Siap dipindai (24 jam)</Badge>
            <p className="min-w-0 overflow-x-auto whitespace-nowrap rounded-md bg-bg-subtle px-3 py-2 font-mono text-caption select-all">{token}</p>
            {expires && <p className="tnum text-caption text-text-muted">Berlaku sampai {dateTime(expires.replace('T', ' ').slice(0, 19))}</p>}
            <Button variant="secondary" size="sm" icon={RefreshCw} loading={busy === 'pair'} onClick={() => void pair(true)} className="w-fit">
              Rotasi QR (HP hilang / anggota keluar)
            </Button>
          </div>
        </div>
      ) : (
        <Button variant="primary" icon={QrCode} loading={busy === 'pair'} onClick={() => void pair(false)} className="w-fit">
          Tampilkan QR Pairing Cloud
        </Button>
      )}

      <div className="rounded-lg border border-border-subtle bg-bg-elevated">
        <div className="bg-bg-subtle px-3 py-2 text-caption font-semibold text-text-secondary">
          Perangkat sekolah ({devices.length})
        </div>
        {devices.length === 0 ? (
          <p className="px-3 py-4 text-caption font-normal text-text-secondary">Belum ada perangkat terdaftar di cloud.</p>
        ) : (
          <ul>
            {devices.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle px-3 py-2">
                <div className="min-w-0">
                  <p className="truncate font-semibold">{d.device_name}</p>
                  <p className="break-all text-caption font-normal text-text-muted">
                    {d.platform} · {d.role} {d.user_email ? `· ${d.user_email}` : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {d.is_revoked ? (
                    <Badge tone="neutral">Dicabut</Badge>
                  ) : (
                    <Button size="sm" variant="danger" icon={UserX} loading={busy === d.id} onClick={() => void revoke(d)}>
                      Cabut
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}
