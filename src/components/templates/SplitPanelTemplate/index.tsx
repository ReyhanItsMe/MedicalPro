import type { ReactNode } from 'react'

export function SplitPanelTemplate({ side, main }: { side: ReactNode; main: ReactNode }) {
  return (
    <div className="grid gap-5 lg:grid-cols-[260px_1fr] lg:items-start">
      <div className="min-w-0 lg:sticky lg:top-[84px]">{side}</div>
      <div className="min-w-0">{main}</div>
    </div>
  )
}
