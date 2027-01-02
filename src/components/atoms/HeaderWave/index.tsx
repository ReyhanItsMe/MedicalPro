/**
 * Gelombang merah dua lapis di puncak layar (Modern Floating Soft UI).
 * Lapis belakang merah terang semi-transparan, lapis depan merah MedicalPro —
 * tepi bawah berlengkung organik. Dipasang di atas header aplikasi (mobile).
 */
export function HeaderWave({ className = 'h-12 w-full' }: { className?: string }) {
  return (
    <svg viewBox="0 0 400 96" preserveAspectRatio="none" aria-hidden className={`pointer-events-none block ${className}`}>
      <path d="M0 0h400v48c-64 26-132-8-208 10-68 16-134 4-192 18Z" fill="var(--color-pmi-500)" opacity="0.45" />
      <path d="M0 0h400v28c-60 30-140-2-216 16-64 15-128 8-184 24Z" fill="var(--color-pmi-600)" />
    </svg>
  )
}
