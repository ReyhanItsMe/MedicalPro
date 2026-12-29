import { Badge } from '@/components/atoms/Badge'
import { cx, decimal } from '@/lib/format'
import type { Treatment } from '@/types'

const TRIAGE: Record<NonNullable<Treatment['triage']>, [string, 'success' | 'warning' | 'danger']> = {
  RINGAN: ['Ringan', 'success'],
  SEDANG: ['Sedang', 'warning'],
  BERAT: ['Berat', 'danger'],
}

/**
 * Ringkasan tanda vital, tingkat kegawatan, relawan penanganan, dan rujukan.
 * Dipakai di kartu pasien yang sedang istirahat, riwayat kunjungan, dan profil pasien.
 */
export function VitalsChips({ t, className }: { t: Treatment; className?: string }) {
  const chips: { key: string; text: string; danger?: boolean }[] = []
  if (t.spo2 != null) chips.push({ key: 'spo2', text: `SpO₂ ${t.spo2}%`, danger: t.spo2 < 94 })
  if (t.systolic != null || t.diastolic != null)
    chips.push({ key: 'td', text: `TD ${t.systolic ?? '–'}/${t.diastolic ?? '–'}` })
  if (t.pulse != null) chips.push({ key: 'nadi', text: `Nadi ${t.pulse}` })
  if (t.temperature != null) chips.push({ key: 'suhu', text: `Suhu ${decimal(t.temperature, 1)}°C` })
  if (t.respiration != null) chips.push({ key: 'napas', text: `Napas ${t.respiration}` })

  const triage = t.triage ? TRIAGE[t.triage] : null
  if (!chips.length && !triage && !t.handlers_text && !t.referral && !t.vitals_note) return null

  return (
    <div className={cx('flex flex-wrap items-center gap-1.5', className)}>
      {chips.map((c) => (
        <span
          key={c.key}
          className={cx(
            'tnum rounded-sm px-2 py-0.5 text-caption font-semibold',
            c.danger ? 'bg-danger-soft text-danger' : 'bg-bg-subtle text-text-secondary',
          )}
        >
          {c.text}
        </span>
      ))}
      {triage && <Badge tone={triage[1]}>Kegawatan {triage[0]}</Badge>}
      {t.referral && <Badge tone="info">Rujukan: {t.referral}</Badge>}
      {t.handlers_text && (
        <span className="text-caption font-normal text-text-secondary">Ditangani: {t.handlers_text}</span>
      )}
      {t.vitals_note && (
        <span className="w-full text-caption font-normal text-text-secondary">{t.vitals_note}</span>
      )}
    </div>
  )
}
