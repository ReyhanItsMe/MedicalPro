import type { LucideIcon } from 'lucide-react'

/** Seluruh ikon dari satu keluarga (lucide) dengan ketebalan garis seragam. */
export const Icon = ({ as: I, size = 18, className }: { as: LucideIcon; size?: number; className?: string }) => (
  <I size={size} strokeWidth={1.9} className={className} aria-hidden />
)
