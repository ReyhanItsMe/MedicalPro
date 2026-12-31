import { FileText, LoaderCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { CustomModal } from '@/components/organisms/CustomModal'
import { errorMessage } from '@/lib/error'
import { call, saveB64 } from '@/services/api'
import { toast } from '@/stores/ui'
import type { LetterDraft } from '@/types'

const JENIS = [
  { value: 'IZIN_PULANG', label: 'Surat Izin Pulang' },
  { value: 'RUJUKAN', label: 'Surat Rujukan' },
] as const

/**
 * Buat surat izin pulang / rujukan dari satu kunjungan: isi kunjungan diambil
 * otomatis (nama, kelas, keluhan, tindakan, jam masuk/keluar), bisa disunting,
 * lalu PDF siap cetak dibangun di perangkat (kop sekolah + kolom tanda tangan).
 */
export function LetterModal({ treatmentId, onClose }: { treatmentId: number; onClose: () => void }) {
  const [draf, setDraf] = useState<LetterDraft | null>(null)
  const [kind, setKind] = useState<'IZIN_PULANG' | 'RUJUKAN'>('IZIN_PULANG')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    call<LetterDraft>('letters.compose', { treatment_id: treatmentId, kind }).then(
      (d) => live && setDraf(d),
      (e) => {
        toast('error', 'Gagal menyiapkan surat', errorMessage(e))
        onClose()
      },
    )
    return () => {
      live = false
    }
  }, [treatmentId, kind, onClose])

  const set = (k: keyof LetterDraft) => (v: string) => setDraf((d) => (d ? { ...d, [k]: v } : d))

  const buat = async () => {
    if (!draf) return
    setBusy(true)
    try {
      const simpan = await call<{ id: number }>('letters.save', { ...draf, kind })
      const pdf = await call<{ name: string; data: string }>('letters.pdf', { id: simpan.id })
      const ok = await saveB64(pdf.name, pdf.data)
      if (ok) toast('success', 'Surat siap', `${pdf.name} tersimpan & riwayat surat tercatat.`)
    } catch (e) {
      toast('error', 'Gagal membuat PDF', errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  return (
    <CustomModal
      open={!!treatmentId}
      onClose={onClose}
      title="Buat Surat UKS"
      description="Data kunjungan diisi otomatis — periksa lalu simpan sebagai PDF."
      size="lg"
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Batal
          </Button>
          <Button variant="primary" icon={FileText} loading={busy} onClick={() => void buat()} disabled={!draf}>
            Simpan &amp; Unduh PDF
          </Button>
        </>
      }
    >
      {!draf ? (
        <div className="flex items-center justify-center gap-2 p-8 text-caption text-text-muted">
          <LoaderCircle size={16} className="animate-spin" /> Menyiapkan draf surat…
        </div>
      ) : (
        <div className="grid gap-3">
          <CustomSelect
            label="Jenis Surat"
            value={kind}
            onChange={(v) => setKind(v)}
            options={JENIS.map((j) => ({ value: j.value, label: j.label }))}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomInput label="Nama Siswa" value={draf.student_name} onChange={set('student_name')} />
            <CustomInput label="Kelas" value={draf.class_name} onChange={set('class_name')} />
            <CustomInput label="Jam Masuk UKS" value={draf.entered_at} onChange={set('entered_at')} />
            <CustomInput
              label={kind === 'RUJUKAN' ? 'Jam Dirujuk' : 'Jam Keluar / Dijemput'}
              value={draf.exited_at}
              onChange={set('exited_at')}
            />
          </div>
          <CustomTextarea label="Keluhan" value={draf.complaint} onChange={set('complaint')} rows={2} />
          <CustomTextarea label="Tindakan UKS" value={draf.action_note} onChange={set('action_note')} rows={2} />
          {kind === 'RUJUKAN' && (
            <CustomInput
              label="Dirujuk Ke"
              placeholder="Contoh: Puskesmas Pamengpeuk / RSUD"
              value={draf.destination}
              onChange={set('destination')}
            />
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <CustomInput label="Petugas / Pembina UKS" value={draf.officer_name} onChange={set('officer_name')} />
            <CustomInput label="Mengetahui Pembina / Kepala Sekolah" value={draf.advisor_name} onChange={set('advisor_name')} />
          </div>
          <CustomTextarea label="Catatan tambahan (opsional)" value={draf.notes} onChange={set('notes')} rows={2} />
        </div>
      )}
    </CustomModal>
  )
}
