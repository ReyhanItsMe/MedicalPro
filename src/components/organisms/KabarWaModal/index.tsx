import { MessageCircle, Phone } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { CustomModal } from '@/components/organisms/CustomModal'
import { openWhatsApp, prettyPhone } from '@/services/links'
import { call } from '@/services/api'
import { toast } from '@/stores/ui'
import type { SchoolClass, Treatment } from '@/types'

type Penerima = 'ortu' | 'wali' | 'manual'

const labelJam = (iso?: string | null) => {
  if (!iso) return '-'
  const d = new Date(iso.replace(' ', 'T'))
  if (Number.isNaN(d.getTime())) return iso
  return d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })
}

/**
 * Kabar cepat via WhatsApp ke orang tua / wali kelas: draf pesan dibangun dari
 * data kunjungan (nama, kelas, keluhan, tindakan, jam), nomor diambil dari
 * profil siswa & wali kelas, keduanya bisa disunting sebelum dikirim.
 */
export function KabarWaModal({ treatment, onClose }: { treatment: Treatment; onClose: () => void }) {
  const [penerima, setPenerima] = useState<Penerima>('ortu')
  const [phone, setPhone] = useState('')
  const [pesan, setPesan] = useState('')
  const [kelasWa, setKelasWa] = useState<SchoolClass[]>([])
  const [terkirim, setTerkirim] = useState(false)

  const statusText = treatment.check_out_at
    ? `sudah dipulang dari UKS pukul ${labelJam(treatment.check_out_at)}`
    : 'sedang istirahat di UKS dan akan dijemput bila diperlukan'

  useEffect(() => {
    // Draf pesan awal — bisa disunting bebas sebelum dikirim.
    setPesan(
      `Assalamualaikum Bapak/Ibu, kami informasikan bahwa ananda ${treatment.full_name} (${treatment.class_name}) ` +
        `masuk UKS pukul ${labelJam(treatment.check_in_at)} dengan keluhan ${treatment.complaint}. ` +
        (treatment.action_note ? `Tindakan yang diberikan: ${treatment.action_note}. ` : '') +
        `Saat ini ${statusText}. Terima kasih. — Petugas UKS`,
    )
  }, [treatment, statusText])

  useEffect(() => {
    let live = true
    call<SchoolClass[]>('class.list').then(
      (list) => live && setKelasWa(list),
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [])

  useEffect(() => {
    if (penerima === 'ortu') setPhone(treatment.wali_phone || treatment.emergency_contact || '')
    if (penerima === 'wali') setPhone(kelasWa.find((c) => c.name === treatment.class_name)?.homeroom_phone ?? '')
  }, [penerima, treatment, kelasWa])

  const kirim = () => {
    if (!phone.trim()) {
      toast('warning', 'Nomor belum diisi', 'Lengkapi nomor WhatsApp penerima atau ganti penerima.')
      return
    }
    openWhatsApp(phone, pesan)
    setTerkirim(true)
  }

  return (
    <CustomModal
      open={!!treatment}
      onClose={onClose}
      title="Kabar Cepat WhatsApp"
      description={`${treatment.full_name} · ${treatment.class_name}`}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            Tutup
          </Button>
          <Button variant="primary" icon={MessageCircle} onClick={kirim}>
            {terkirim ? 'Buka WhatsApp Lagi' : 'Buka WhatsApp'}
          </Button>
        </>
      }
    >
      <div className="grid gap-3">
        <CustomSelect
          label="Kirim Kepada"
          value={penerima}
          onChange={(v) => setPenerima(v)}
          options={[
            { value: 'ortu', label: 'Orang Tua / Wali Siswa' },
            { value: 'wali', label: 'Wali Kelas' },
            { value: 'manual', label: 'Nomor Lain' },
          ]}
        />
        <CustomInput
          label="Nomor WhatsApp"
          hint={phone ? prettyPhone(phone) : 'Isi nomor, atau lengkapi WA wali kelas di Pengaturan > Kelas'}
          value={phone}
          onChange={setPhone}
          inputMode="tel"
        />
        <CustomTextarea label="Isi Pesan" value={pesan} onChange={setPesan} rows={6} />
        <Button
          variant="secondary"
          size="sm"
          icon={Phone}
          onClick={() =>
            void navigator.clipboard.writeText(pesan).then(
              () => toast('success', 'Pesan disalin ke papan klip'),
              () => toast('warning', 'Gagal menyalin', 'Salin manual dari kotak pesan.'),
            )
          }
        >
          Salin Pesan
        </Button>
      </div>
    </CustomModal>
  )
}
