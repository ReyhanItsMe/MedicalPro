import {
  FolderOpen,
  ListMusic,
  Music,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
} from 'lucide-react'
import { useState, useSyncExternalStore } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomSlider } from '@/components/atoms/CustomSlider'
import { EmptyState } from '@/components/molecules/EmptyState'
import {
  bgmAddPaths,
  bgmCycleRepeat,
  bgmNext,
  bgmPlayAt,
  bgmPrev,
  bgmRemoveAt,
  bgmSetPaths,
  bgmSetVolume,
  bgmSnapshot,
  bgmToggle,
  bgmToggleShuffle,
  subscribeBgm,
  type RepeatMode,
} from '@/lib/bgm'
import { errorMessage } from '@/lib/error'
import { isAndroid, inTauri } from '@/services/platform'
import { go, toast } from '@/stores/ui'

/** Nama lagu untuk ditampilkan: potong folder/URI, buka %20 pada path Android. */
const namaLagu = (p: string) => {
  const seg = p.split('/').pop() ?? p
  try {
    return decodeURIComponent(seg)
  } catch {
    return seg
  }
}

const ULANG_LABEL: Record<RepeatMode, string> = { off: 'Ulang mati', all: 'Ulang semua', one: 'Ulang satu lagu' }

/**
 * Halaman Musik: satu-satunya tempat mengelola musik latar — dibuka dari
 * tombol musik di bilah atas (bukan dari daftar halaman). Isi: pemutar
 * (play/jeda, sebelumnya/selanjutnya, ulang, acak, volume), pilih folder
 * (seluruh mp3 di folder menjadi playlist), dan daftar lagu dengan opsi
 * hapus dari daftar.
 */
export function MusicPage() {
  const bgm = useSyncExternalStore(subscribeBgm, bgmSnapshot)
  const [busy, setBusy] = useState(false)

  const pilihFolder = async () => {
    if (!inTauri || busy) return
    setBusy(true)
    try {
      if (isAndroid) {
        // Dialog folder tidak ada di Android: pilih beberapa berkas sekaligus.
        const picked = await invoke<string[]>('music_pick_files')
        if (picked.length) await bgmAddPaths(picked)
      } else {
        const files = await invoke<string[]>('music_pick_folder')
        if (files.length) await bgmSetPaths(files)
      }
    } catch (e) {
      toast('error', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const lagu = bgm.paths[bgm.idx]

  return (
    <div className="flex flex-col gap-4 p-4 pb-24">
      <header className="flex items-center justify-between">
        <div>
          <h1 className="text-h1 font-bold text-text-primary">Musik</h1>
          <p className="text-caption text-text-muted">Musik latar ruang UKS — diputar selama aplikasi terbuka.</p>
        </div>
        <Button variant="ghost" size="sm" icon={ListMusic} onClick={() => go('settings', 'musik')}>
          Pengaturan
        </Button>
      </header>

      {/* Pilih sumber lagu */}
      <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border-subtle bg-surface p-3">
        <Button variant="secondary" size="sm" icon={FolderOpen} loading={busy} onClick={() => void pilihFolder()}>
          Pilih Folder Musik
        </Button>
        <span className="text-caption text-text-muted">
          Semua berkas musik di folder masuk playlist. Di Android, pilih beberapa lagu sekaligus.
        </span>
      </div>

      {/* Pemutar */}
      {bgm.paths.length === 0 ? (
        <EmptyState
          icon={Music}
          title="Belum ada lagu"
          text="Pilih folder musik untuk mengisi playlist."
          action={
            <Button variant="primary" size="sm" icon={FolderOpen} loading={busy} onClick={() => void pilihFolder()}>
              Pilih Folder
            </Button>
          }
        />
      ) : (
        <>
          <div className="flex flex-col items-center gap-4 rounded-lg border border-border-subtle bg-surface p-4">
            <div className="flex size-20 items-center justify-center rounded-full bg-pmi-600/10">
              <Music size={34} className="text-pmi-600" />
            </div>
            <div className="text-center">
              <p className="text-h3 max-w-xs truncate font-semibold text-text-primary" title={lagu}>
                {namaLagu(lagu ?? '')}
              </p>
              <Badge tone="neutral" className="mt-1">
                {bgm.idx + 1} / {bgm.paths.length}
              </Badge>
            </div>

            <div className="flex items-center gap-4">
              <Button
                variant="ghost"
                size="sm"
                icon={Shuffle}
                aria-label="Acak"
                className={bgm.shuffle ? 'text-pmi-600' : 'text-text-muted'}
                onClick={bgmToggleShuffle}
              />
              <Button variant="ghost" size="sm" icon={SkipBack} aria-label="Sebelumnya" onClick={bgmPrev} />
              <Button
                variant="primary"
                className="size-12"
                icon={bgm.playing ? Pause : Play}
                aria-label={bgm.playing ? 'Jeda' : 'Putar'}
                onClick={bgmToggle}
              />
              <Button variant="ghost" size="sm" icon={SkipForward} aria-label="Selanjutnya" onClick={bgmNext} />
              <Button
                variant="ghost"
                size="sm"
                icon={bgm.repeat === 'one' ? Repeat1 : Repeat}
                aria-label={ULANG_LABEL[bgm.repeat]}
                title={ULANG_LABEL[bgm.repeat]}
                className={bgm.repeat === 'off' ? 'text-text-muted' : 'text-pmi-600'}
                onClick={bgmCycleRepeat}
              />
            </div>

            <div className="w-full max-w-xs">
              <CustomSlider label="Volume Musik" value={bgm.volume} onChange={(v) => void bgmSetVolume(v)} />
            </div>
          </div>

          {/* Daftar lagu */}
          <div className="rounded-lg border border-border-subtle bg-surface">
            <p className="border-b border-border-subtle p-3 text-caption font-semibold text-text-muted">
              DAFTAR LAGU ({bgm.paths.length})
            </p>
            <ul className="max-h-80 divide-y divide-border-subtle overflow-y-auto">
              {bgm.paths.map((p, i) => (
                <li key={`${p}-${i}`} className="flex items-center gap-2 p-2">
                  <button
                    type="button"
                    onClick={() => bgmPlayAt(i)}
                    className={`flex min-w-0 flex-1 items-center gap-2 rounded-sm p-1 text-left ${i === bgm.idx ? 'text-pmi-600' : 'text-text-primary'}`}
                  >
                    {i === bgm.idx && bgm.playing ? (
                      <Pause size={14} className="shrink-0" />
                    ) : (
                      <Play size={14} className="shrink-0" />
                    )}
                    <span className="truncate text-caption">{namaLagu(p)}</span>
                  </button>
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Trash2}
                    aria-label={`Hapus ${namaLagu(p)} dari daftar`}
                    onClick={() => void bgmRemoveAt(i)}
                  />
                </li>
              ))}
            </ul>
          </div>
        </>
      )}
    </div>
  )
}
