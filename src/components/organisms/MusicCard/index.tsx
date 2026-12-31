import { Music, Settings2 } from 'lucide-react'
import { useSyncExternalStore } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomSlider } from '@/components/atoms/CustomSlider'
import { CustomToggle } from '@/components/atoms/CustomToggle'
import {
  bgmSetEnabled,
  bgmSetVolume,
  bgmSnapshot,
  previewBgm,
  subscribeBgm,
} from '@/lib/bgm'
import { go } from '@/stores/ui'

/**
 * Kartu ringkas musik latar di Pengaturan: status, aktif/nonaktif, volume, dan
 * pratinjau. Pengelolaan playlist (pilih folder, hapus lagu) pindah ke halaman
 * Musik yang dibuka dari tombol musik di bilah atas.
 */
export function MusicCard() {
  const bgm = useSyncExternalStore(subscribeBgm, bgmSnapshot)

  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border-subtle bg-surface p-4" id="musik">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Music size={18} className="text-pmi-600" />
          <p className="text-h3 font-semibold text-text-primary">Musik Latar</p>
        </div>
        <Button variant="ghost" size="sm" icon={Settings2} onClick={() => go('music')}>
          Halaman Musik
        </Button>
      </div>
      <p className="text-caption text-text-muted">
        {bgm.paths.length
          ? `${bgm.paths.length} lagu di playlist. Kelola daftar & pemutaran di Halaman Musik.`
          : 'Belum ada lagu. Buka Halaman Musik lalu pilih folder berisi mp3.'}
      </p>
      <CustomToggle
        label="Aktifkan Musik Latar"
        checked={bgm.enabled}
        onChange={(v) => void bgmSetEnabled(v)}
      />
      <CustomSlider
        label="Volume Musik"
        value={bgm.volume}
        onChange={(v) => void bgmSetVolume(v)}
        onCommit={previewBgm}
      />
      <Button variant="secondary" size="sm" onClick={previewBgm} disabled={!bgm.enabled || !bgm.paths.length}>
        Pratinjau
      </Button>
    </div>
  )
}
