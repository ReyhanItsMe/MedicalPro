import { CalendarDays, Check, ChevronLeft, ChevronRight, Plus, Trash2 } from 'lucide-react'
import { useMemo, useState } from 'react'
import { Badge } from '@/components/atoms/Badge'
import { Button } from '@/components/atoms/Button'
import { CustomInput, CustomTextarea } from '@/components/atoms/CustomInput'
import { Icon } from '@/components/atoms/Icon'
import { SkeletonList } from '@/components/atoms/Skeleton'
import { CustomSelect } from '@/components/molecules/CustomSelect'
import { addMonths, cx, date, isoDate, MONTHS, parseDate, today } from '@/lib/format'
import { run, useQuery } from '@/services/query'
import { openCalendar, toast, useUi } from '@/stores/ui'
import type { CalendarMonth } from '@/types'
import { CustomModal } from '../CustomModal'

const DOW = ['Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab', 'Min']

/** Senin sebagai awal pekan; 42 sel agar tinggi kalender stabil. */
function monthGrid(cursor: string) {
  const first = parseDate(cursor)
  const offset = (first.getDay() + 6) % 7
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset)
  return Array.from({ length: 42 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i)
    return isoDate(d)
  })
}

export function CalendarSheet() {
  const open = useUi((s) => s.calendar)
  const [cursor, setCursor] = useState(() => `${today().slice(0, 8)}01`)
  const [selected, setSelected] = useState(() => today())
  const [form, setForm] = useState<{ title: string; kind: 'REMINDER' | 'HOLIDAY'; note: string } | null>(null)

  const grid = useMemo(() => monthGrid(cursor), [cursor])
  const q = useQuery<CalendarMonth>('calendar.list', { from: grid[0], to: grid[grid.length - 1] }, open)

  const byDate = useMemo(() => {
    const map = new Map<string, { holiday: boolean; reminders: number; done: number }>()
    for (const ev of q.data?.events ?? []) {
      const cur = map.get(ev.date) ?? { holiday: false, reminders: 0, done: 0 }
      if (ev.kind === 'HOLIDAY') cur.holiday = true
      else if (ev.done) cur.done += 1
      else cur.reminders += 1
      map.set(ev.date, cur)
    }
    return map
  }, [q.data?.events])

  const dayEvents = (q.data?.events ?? []).filter((e) => e.date === selected)

  const save = async () => {
    if (!form?.title.trim()) {
      toast('error', 'Judul pengingat wajib diisi')
      return
    }
    const res = await run(
      'calendar.save',
      { date: selected, title: form.title.trim(), kind: form.kind, note: form.note.trim() || null },
      form.kind === 'HOLIDAY' ? 'Hari libur ditandai' : 'Pengingat disimpan',
    )
    if (res) setForm(null)
  }

  const cursorDate = parseDate(cursor)
  const monthLabel = `${MONTHS[cursorDate.getMonth()]} ${cursorDate.getFullYear()}`

  return (
    <CustomModal
      open={open}
      onClose={() => openCalendar(false)}
      title="Kalender UKS"
      description="Pengingat kedaluwarsa, cek alat, kegiatan, dan penanda hari libur (presensi jaga otomatis libur)."
      size="md"
      footer={
        <Button variant="secondary" onClick={() => openCalendar(false)}>
          Tutup
        </Button>
      }
    >
      <div className="grid gap-4">
        <div className="flex items-center justify-between gap-2">
          <Button size="sm" variant="ghost" icon={ChevronLeft} label="Bulan sebelumnya" onClick={() => setCursor(addMonths(cursor, -1))} />
          <p className="text-h3">{monthLabel}</p>
          <Button size="sm" variant="ghost" icon={ChevronRight} label="Bulan berikutnya" onClick={() => setCursor(addMonths(cursor, 1))} />
        </div>

        <div className="grid grid-cols-7 gap-1 text-center">
          {DOW.map((d) => (
            <span key={d} className="text-caption font-semibold text-text-secondary">
              {d}
            </span>
          ))}
          {grid.map((d) => {
            const inMonth = d.slice(0, 7) === cursor.slice(0, 7)
            const mark = byDate.get(d)
            const isToday = d === today()
            const isSel = d === selected
            return (
              <button
                key={d}
                type="button"
                onClick={() => setSelected(d)}
                aria-pressed={isSel}
                aria-label={date(d)}
                className={cx(
                  'relative grid h-11 place-items-center rounded-md border text-caption transition-colors',
                  isSel ? 'border-pmi-600 bg-pmi-50 font-bold text-pmi-700' : 'border-transparent hover:bg-bg-subtle',
                  !inMonth && 'opacity-40',
                  isToday && !isSel && 'border-pmi-200',
                  mark?.holiday && 'bg-danger-soft text-danger',
                )}
              >
                {Number(d.slice(8, 10))}
                {mark && (
                  <span className="absolute bottom-1 flex gap-0.5">
                    {mark.holiday && <span className="size-1.5 rounded-full bg-danger" />}
                    {mark.reminders > 0 && <span className="size-1.5 rounded-full bg-warning" />}
                    {mark.done > 0 && <span className="size-1.5 rounded-full bg-success" />}
                  </span>
                )}
              </button>
            )
          })}
        </div>

        <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-subtle p-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">{date(selected)}</p>
            <Button size="sm" variant="primary" icon={Plus} onClick={() => setForm({ title: '', kind: 'REMINDER', note: '' })}>
              Tambah
            </Button>
          </div>

          {q.loading ? (
            <SkeletonList rows={2} />
          ) : dayEvents.length ? (
            <ul className="grid gap-2">
              {dayEvents.map((ev) => (
                <li
                  key={ev.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-subtle bg-bg-elevated px-3 py-2"
                >
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className={cx('truncate font-semibold', ev.done === 1 && 'line-through opacity-60')}>{ev.title}</p>
                      <Badge tone={ev.kind === 'HOLIDAY' ? 'danger' : 'warning'}>
                        {ev.kind === 'HOLIDAY' ? 'Hari libur' : 'Pengingat'}
                      </Badge>
                    </div>
                    {ev.note && <p className="text-caption font-normal text-text-secondary">{ev.note}</p>}
                  </div>
                  <div className="flex gap-1">
                    {ev.kind === 'REMINDER' && (
                      <Button
                        size="sm"
                        variant="ghost"
                        icon={Check}
                        label={ev.done ? 'Tandai belum selesai' : 'Tandai selesai'}
                        onClick={() => void run('calendar.toggle', { id: ev.id }, ev.done ? 'Ditandai belum selesai' : 'Pengingat selesai')}
                      />
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      label="Hapus agenda"
                      onClick={() => void run('calendar.delete', { id: ev.id }, 'Agenda dihapus')}
                    />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-caption text-text-muted">Belum ada agenda pada tanggal ini.</p>
          )}

          {form && (
            <div className="grid gap-3 rounded-md border border-border-subtle bg-bg-elevated p-3">
              <CustomInput
                label="Judul"
                required
                value={form.title}
                onChange={(v) => setForm({ ...form, title: v })}
                placeholder="Contoh: Cek masa berlaku obat / cek tabung oksigen"
              />
              <CustomSelect<'REMINDER' | 'HOLIDAY'>
                label="Jenis"
                value={form.kind}
                onChange={(v) => setForm({ ...form, kind: v })}
                options={[
                  { value: 'REMINDER', label: 'Pengingat' },
                  { value: 'HOLIDAY', label: 'Hari libur (presensi jaga libur)' },
                ]}
              />
              <CustomTextarea label="Catatan (opsional)" value={form.note} onChange={(v) => setForm({ ...form, note: v })} rows={2} />
              <div className="flex justify-end gap-2">
                <Button size="sm" variant="secondary" onClick={() => setForm(null)}>
                  Batal
                </Button>
                <Button size="sm" variant="primary" onClick={() => void save()}>
                  Simpan
                </Button>
              </div>
            </div>
          )}
        </div>

        <div className="grid gap-2 rounded-lg border border-border-subtle bg-bg-elevated p-3">
          <div className="flex items-center gap-2">
            <Icon as={CalendarDays} className="text-warning" />
            <p className="text-h3">Pengingat otomatis: obat mendekati kedaluwarsa</p>
          </div>
          {q.data?.expiring.length ? (
            <ul className="grid gap-1.5">
              {q.data.expiring.map((e) => (
                <li key={`${e.name}-${e.expired_date}`} className="flex items-center justify-between gap-2 text-body">
                  <span className="min-w-0 truncate">{e.name}</span>
                  <span className="tnum shrink-0 text-caption text-text-secondary">
                    {date(e.expired_date)} · {e.qty_remaining} {e.unit}
                  </span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-caption text-text-muted">Tidak ada obat yang mendekati kedaluwarsa.</p>
          )}
        </div>
      </div>
    </CustomModal>
  )
}
