import { MessageCircle, Pencil, Phone, Plus, Trash2, Users } from 'lucide-react'
import { useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { PanelDecor } from '@/components/atoms/PanelDecor'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { EmptyState } from '@/components/molecules/EmptyState'
import { callNumber, openWhatsApp, prettyPhone } from '@/services/links'
import { run, useQuery } from '@/services/query'
import { ask, toast } from '@/stores/ui'
import type { ContactChannel, EmergencyContact } from '@/types'
import { CustomModal } from '../CustomModal'

interface Draft {
  id?: number
  name: string
  role: string
  channel: ContactChannel
  phone: string
  note: string
  sort_order: number
}

const ROLES = ['Guru', 'Kepala Sekolah', 'Pembimbing UKS', 'Wali Kelas', 'Ambulans', 'Puskesmas', 'Polisi', 'Lainnya']

/**
 * Kontak darurat sekolah: guru, kepala sekolah, pembimbing, ambulans, dsb.
 * Setiap kontak punya jalur bawaan (WhatsApp atau telepon) agar satu ketukan
 * langsung menyambung.
 */
export function EmergencyContactList() {
  const list = useQuery<EmergencyContact[]>('contact.list')
  const [form, setForm] = useState<Draft | null>(null)

  const save = async () => {
    if (!form) return
    if (!form.name.trim()) {
      toast('error', 'Nama kontak wajib diisi')
      return
    }
    if (form.phone.replace(/\D/g, '').length < 6) {
      toast('error', 'Nomor telepon belum valid', 'Gunakan 6–18 angka, mis. 081234567890.')
      return
    }
    const res = await run(
      'contact.save',
      {
        id: form.id ?? null,
        name: form.name.trim(),
        role: form.role.trim() || null,
        channel: form.channel,
        phone: form.phone.trim(),
        note: form.note.trim() || null,
        sort_order: form.sort_order,
      },
      'Kontak darurat disimpan',
    )
    if (res) setForm(null)
  }

  const remove = async (c: EmergencyContact) => {
    const ok = await ask({
      title: `Hapus kontak ${c.name}?`,
      text: 'Kontak tidak akan muncul lagi di daftar darurat.',
      action: 'Hapus',
      danger: true,
    })
    if (ok) await run('contact.delete', { id: c.id }, 'Kontak darurat dihapus')
  }

  return (
    <section className="grid gap-4 mp-panel p-5">
      <PanelDecor i={4} />
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-h3">Kontak Darurat</p>
          <p className="text-caption font-normal text-text-secondary">
            Dipakai saat memanggil guru, kepala sekolah, pembimbing, atau ambulans. Pilih jalur WhatsApp atau telepon.
          </p>
        </div>
        <Button
          variant="primary"
          size="sm"
          icon={Plus}
          onClick={() =>
            setForm({
              name: '',
              role: 'Guru',
              channel: 'CALL',
              phone: '',
              note: '',
              sort_order: (list.data?.length ?? 0) + 1,
            })
          }
        >
          Tambah Kontak
        </Button>
      </div>

      {list.loading ? (
        <SkeletonList rows={3} />
      ) : list.data?.length ? (
        <ul className="grid gap-2">
          {list.data.map((c) => (
            <li
              key={c.id}
              className="grid gap-2 rounded-lg border border-border-subtle bg-bg-subtle px-3 py-2.5 sm:grid-cols-[1fr_auto] sm:items-center sm:gap-3"
            >
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="truncate font-semibold text-text-primary">{c.name}</p>
                  {c.role && <Badge tone="neutral">{c.role}</Badge>}
                  <Badge tone={c.channel === 'WA' ? 'success' : 'info'}>
                    {c.channel === 'WA' ? 'WhatsApp' : 'Telepon'}
                  </Badge>
                </div>
                <p className="tnum text-caption font-normal text-text-secondary">
                  {prettyPhone(c.phone)}
                  {c.note ? ` · ${c.note}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Button
                  size="sm"
                  variant="soft"
                  icon={MessageCircle}
                  onClick={() => void openWhatsApp(c.phone, `Assalamualaikum, mohon bantuan UKS. (${c.name})`)}
                >
                  WhatsApp
                </Button>
                <Button size="sm" variant="secondary" icon={Phone} onClick={() => void callNumber(c.phone)}>
                  Telepon
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  icon={Pencil}
                  label={`Ubah kontak ${c.name}`}
                  onClick={() =>
                    setForm({
                      id: c.id,
                      name: c.name,
                      role: c.role ?? '',
                      channel: c.channel,
                      phone: c.phone,
                      note: c.note ?? '',
                      sort_order: c.sort_order,
                    })
                  }
                />
                <Button size="sm" variant="ghost" icon={Trash2} label={`Hapus kontak ${c.name}`} onClick={() => void remove(c)} />
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <EmptyState
          icon={Users}
          title="Belum ada kontak darurat"
          text="Tambahkan nomor guru, kepala sekolah, pembimbing, atau ambulans agar bisa dihubungi cepat."
        />
      )}

      <CustomModal
        open={!!form}
        onClose={() => setForm(null)}
        title={form?.id ? 'Ubah Kontak Darurat' : 'Tambah Kontak Darurat'}
        description="Jalur bawaan menentukan tombol utama yang muncul di daftar."
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setForm(null)}>
              Batal
            </Button>
            <Button variant="primary" onClick={() => void save()}>
              Simpan Kontak
            </Button>
          </>
        }
      >
        {form && (
          <div className="grid gap-4">
            <CustomInput label="Nama Kontak" required value={form.name} onChange={(v) => setForm({ ...form, name: v })} placeholder="Contoh: Bu Sari (Pembimbing UKS)" />
            <CustomSelect<string>
              label="Peran"
              search
              value={ROLES.includes(form.role) ? form.role : ROLES[ROLES.length - 1]}
              onChange={(v) => setForm({ ...form, role: v })}
              options={ROLES.map((r) => ({ value: r, label: r }))}
              onCreate={(label) => setForm({ ...form, role: label })}
            />
            <CustomInput
              label="Peran khusus (opsional)"
              value={form.role}
              onChange={(v) => setForm({ ...form, role: v })}
              placeholder="Contoh: Ketua PMR, Koordinator UKS"
            />
            <CustomInput
              label="Nomor Telepon / WhatsApp"
              required
              value={form.phone}
              onChange={(v) => setForm({ ...form, phone: v })}
              placeholder="081234567890"
              inputMode="tel"
              hint="Boleh diawali 0, 62, atau +62."
            />
            <CustomSelect<ContactChannel>
              label="Jalur Bawaan"
              value={form.channel}
              onChange={(v) => setForm({ ...form, channel: v })}
              options={[
                { value: 'CALL', label: 'Telepon biasa' },
                { value: 'WA', label: 'WhatsApp' },
              ]}
            />
            <CustomTextarea
              label="Catatan (opsional)"
              value={form.note}
              onChange={(v) => setForm({ ...form, note: v })}
              placeholder="Contoh: hubungi hanya saat darurat, jam 07.00–16.00"
              rows={2}
            />
          </div>
        )}
      </CustomModal>
    </section>
  )
}
