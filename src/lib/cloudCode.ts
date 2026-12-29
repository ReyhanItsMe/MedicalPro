/**
 * Format **token Cloud** mengikuti sumber aslinya, bukan tebakan UI.
 *
 * Token diterbitkan oleh RPC `public.admin_grant_cloud_license` (migrasi
 * `supabase/migrations/013_token_cloud.sql`) lewat `cloud_token_baru()`:
 *
 *   `'CLOUD-' || 4 hex kapital || '-' || 4 hex || '-' || 4 hex`
 *
 * Jadi bentuknya selalu `CLOUD-XXXX-XXXX-XXXX` dengan 12 karakter heksadesimal
 * kapital. Aplikasi hanya boleh menerima bentuk itu, karena Server Pusat
 * mencocokkan `upper(trim(code))` pada kolom `cloud_licenses.code`.
 */
export const CLOUD_CODE_RE = /^CLOUD-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/

/** Contoh bentuk yang benar, dipakai sebagai petunjuk di kolom isian. */
export const CLOUD_CODE_HINT = 'CLOUD-XXXX-XXXX-XXXX'

/**
 * Merapikan ketikan pengguna tanpa mengubah artinya: huruf kecil dijadikan
 * kapital, spasi/garis bawah dibuang, dan token yang ditempel tanpa tanda hubung
 * (`CLOUDFC39AEBF85F1`) diberi tanda hubung sesuai format resmi.
 */
export function normalizeCloudCode(raw: string | null | undefined): string {
  const flat = String(raw ?? '')
    .toUpperCase()
    .replace(/[\s_]+/g, '')
    .replace(/[^A-Z0-9-]/g, '')
  // Tanpa tanda hubung: `CLOUD` + 12 karakter hex.
  const noDash = /^CLOUD([0-9A-F]{12})$/.exec(flat.replace(/-/g, ''))
  if (noDash) return `CLOUD-${noDash[1].slice(0, 4)}-${noDash[1].slice(4, 8)}-${noDash[1].slice(8, 12)}`
  return flat
}

/** `true` hanya bila kode sudah berbentuk token Cloud resmi. */
export const isCloudCode = (raw: string | null | undefined): boolean => CLOUD_CODE_RE.test(normalizeCloudCode(raw))
