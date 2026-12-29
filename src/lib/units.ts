/**
 * Sistem satuan MedicalPro.
 *
 * Setiap satuan punya keluarga (volume, massa, jumlah) dan faktor konversi ke
 * satuan dasar keluarga itu (ml / g / pcs). Dengan begitu angka bisa dihitung
 * benar antar satuan: 1.600 ml = 1,6 L, 2.500 g = 2,5 kg, dan tampilan memilih
 * satuan terbesar yang masih ≥ 1 agar tidak menulis "2000" untuk 2 liter.
 */
export type UnitFamily = 'VOLUME' | 'MASS' | 'COUNT'

export interface UnitDef {
  id: string
  label: string
  short: string
  family: UnitFamily
  /** Faktor ke satuan dasar: ml untuk VOLUME, g untuk MASS, pcs untuk COUNT. */
  factor: number
  /** Langkah wajar untuk tombol + / − pada satuan ini. */
  step: number
}

export const UNITS: UnitDef[] = [
  { id: 'ml', label: 'Mililiter', short: 'ml', family: 'VOLUME', factor: 1, step: 100 },
  { id: 'l', label: 'Liter', short: 'L', family: 'VOLUME', factor: 1000, step: 0.5 },
  { id: 'g', label: 'Gram', short: 'g', family: 'MASS', factor: 1, step: 10 },
  { id: 'kg', label: 'Kilogram', short: 'kg', family: 'MASS', factor: 1000, step: 0.5 },
  { id: 'pcs', label: 'Pcs / Buah', short: 'pcs', family: 'COUNT', factor: 1, step: 1 },
  { id: 'unit', label: 'Unit', short: 'unit', family: 'COUNT', factor: 1, step: 1 },
  { id: 'tablet', label: 'Tablet', short: 'tablet', family: 'COUNT', factor: 1, step: 1 },
  { id: 'kapsul', label: 'Kapsul', short: 'kapsul', family: 'COUNT', factor: 1, step: 1 },
  { id: 'strip', label: 'Strip', short: 'strip', family: 'COUNT', factor: 1, step: 1 },
  { id: 'botol', label: 'Botol', short: 'botol', family: 'COUNT', factor: 1, step: 1 },
  { id: 'ampul', label: 'Ampul', short: 'ampul', family: 'COUNT', factor: 1, step: 1 },
  { id: 'sachet', label: 'Sachet', short: 'sachet', family: 'COUNT', factor: 1, step: 1 },
  { id: 'kotak', label: 'Kotak', short: 'kotak', family: 'COUNT', factor: 1, step: 1 },
  { id: 'box', label: 'Box / Dus', short: 'box', family: 'COUNT', factor: 1, step: 1 },
  { id: 'lembar', label: 'Lembar', short: 'lembar', family: 'COUNT', factor: 1, step: 1 },
  { id: 'roll', label: 'Roll', short: 'roll', family: 'COUNT', factor: 1, step: 1 },
]

export const FAMILY_LABEL: Record<UnitFamily, string> = {
  VOLUME: 'Cairan (volume)',
  MASS: 'Padat (massa)',
  COUNT: 'Jumlah / bungkus',
}

const BY_ID = new Map(UNITS.map((u) => [u.id.toLowerCase(), u]))

/** Mencari satuan dari id, label, atau singkatan (tidak peka huruf besar/kecil). */
export function unitById(raw?: string | null): UnitDef | undefined {
  if (!raw) return undefined
  const key = raw.trim().toLowerCase()
  const direct = BY_ID.get(key)
  if (direct) return direct
  return UNITS.find((u) => u.short.toLowerCase() === key || u.label.toLowerCase() === key)
}

/** Label tampilan untuk satuan apa pun (termasuk satuan bebas di luar daftar). */
export function unitLabel(raw?: string | null): string {
  const def = unitById(raw)
  if (def) return def.short
  return (raw ?? '').trim() || 'unit'
}

const fmtNum = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 })
const fmtInt = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 0 })

/** 1.600,5 → "1.600,5" · 1.6 → "1,6" */
export const formatNum = (n: number) => fmtNum.format(Number.isFinite(n) ? n : 0)

/**
 * Membaca angka yang diketik pengguna: menerima "1,6", "1.6", "2.000",
 * "1.600,5", dan membulatkan ke 3 desimal agar tidak ada galat pecahan biner.
 */
export function parseQty(text: string): number | null {
  const clean = text.replace(/\s|_/g, '').replace(/(ml|l|g|kg|pcs|unit|tablet|kapsul|strip|botol|ampul|sachet|kotak|box|lembar|roll)$/i, '')
  if (!clean) return null
  const hasComma = clean.includes(',')
  const hasDot = clean.includes('.')
  let normalized = clean
  if (hasComma && hasDot) {
    // Pemisah desimal = tanda yang muncul paling akhir.
    const decimal = clean.lastIndexOf(',') > clean.lastIndexOf('.') ? ',' : '.'
    const thousand = decimal === ',' ? '.' : ','
    normalized = clean.split(thousand).join('').replace(decimal, '.')
  } else if (hasComma) {
    normalized = clean.replace(',', '.')
  } else if (hasDot) {
    const parts = clean.split('.')
    const last = parts[parts.length - 1]
    // Gaya Indonesia: titik = pemisah ribuan bila tepat 3 digit di belakangnya
    // ("2.000" = 2000, "1.500.000" = 1500000); selain itu dianggap desimal.
    normalized = parts.length > 1 && last.length === 3 && parts[0] !== '' ? parts.join('') : clean
  }
  const n = Number(normalized)
  if (!Number.isFinite(n)) return null
  return Math.round(n * 1000) / 1000
}

/** Konversi jumlah antar satuan. `null` bila keluarganya berbeda (mis. L → kg). */
export function convertQty(qty: number, from?: string | null, to?: string | null): number | null {
  const a = unitById(from)
  const b = unitById(to)
  if (!a || !b) return null
  if (a.family !== b.family) return null
  return Math.round(((qty * a.factor) / b.factor) * 1000) / 1000
}

/**
 * Memilih satuan tampilan terbaik: 1.600 ml → 1,6 L · 900 g → 900 g · 2.500 g → 2,5 kg.
 * Satuan non-konversi (tablet, strip, pcs) dibiarkan apa adanya.
 */
export function displayQty(qty: number, unit?: string | null): { value: number; unit: string } {
  const def = unitById(unit)
  const label = unitLabel(unit)
  if (!def) return { value: qty, unit: label }
  if (def.family === 'COUNT') return { value: qty, unit: def.short }

  const base = qty * def.factor
  const big = def.family === 'VOLUME' ? unitById('l')! : unitById('kg')!
  const small = def.family === 'VOLUME' ? unitById('ml')! : unitById('g')!
  if (Math.abs(base) >= big.factor) {
    return { value: Math.round((base / big.factor) * 100) / 100, unit: big.short }
  }
  return { value: Math.round((base / small.factor) * 100) / 100, unit: small.short }
}

/** Teks siap tampil, mis. "1,6 L", "320 ml", "2.000 pcs". */
export function formatQty(qty: number, unit?: string | null): string {
  const d = displayQty(qty, unit)
  const def = unitById(d.unit)
  const text = def?.family === 'COUNT' || !def ? `${fmtInt.format(d.value)}` : formatNum(d.value)
  return `${text} ${d.unit}`
}

/** Pilihan untuk CustomSelect, dikelompokkan lewat `hint` keluarga satuan. */
export const unitOptions = () =>
  UNITS.map((u) => ({ value: u.id, label: `${u.label} (${u.short})`, hint: FAMILY_LABEL[u.family] }))

/** Langkah tombol + / − sesuai satuan (default 1). */
export const unitStep = (unit?: string | null) => unitById(unit)?.step ?? 1
