import { AlertTriangle, Home, RotateCcw } from 'lucide-react'
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { Button } from '@/components/atoms/Button'
import { useUi } from '@/stores/ui'

interface Props {
  children: ReactNode
  /** Nama bagian yang dijaga, dipakai di judul kartu galat. */
  scope: string
}

interface State {
  error: Error | null
  stack: string | null
}

/**
 * Pagar galat render: satu komponen yang melempar error tidak boleh membuat
 * seluruh aplikasi menjadi layar putih kosong tanpa penjelasan.
 *
 * Yang ditampilkan: pesan asli, potongan stack, serta dua jalan keluar.
 * `Kembali ke Awal` membersihkan lapisan UI (pindai, formulir, dialog) lalu
 * mencoba merender ulang; `Muat Ulang` memuat ulang WebView sepenuhnya.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null, stack: null }

  static getDerivedStateFromError(error: Error): Partial<State> {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Jejak ringkas: cukup beberapa baris pertama agar bisa dibaca di HP dan
    // disalin ke laporan tanpa membuat kartu galat memanjang.
    const stack = [error.stack ?? '', info.componentStack ?? ''].join('\n').trim()
    this.setState({ stack: stack ? stack.split('\n').slice(0, 8).join('\n') : null })
    // Kelas pindai bisa membuat `#root` tak terlihat; pastikan dilepas juga di sini.
    document.documentElement.classList.remove('scanning')
  }

  private kembaliKeAwal = () => {
    document.documentElement.classList.remove('scanning')
    useUi.setState({ page: 'dashboard', scan: null, treatment: null, network: false, calendar: false })
    try {
      history.replaceState({ page: 'dashboard' }, '', location.pathname)
    } catch {
      // WebView tertentu menolak replaceState; abaikan, bukan hal fatal.
    }
    this.setState({ error: null, stack: null })
  }

  render() {
    const { error, stack } = this.state
    if (!error) return this.props.children

    return (
      <div className="grid min-h-dvh place-items-center bg-bg-canvas p-5">
        <div role="alert" className="grid w-full max-w-lg gap-4 rounded-xl border border-border-subtle bg-bg-elevated p-5 shadow-sm">
          <div className="flex items-start gap-3">
            <AlertTriangle size={24} className="mt-0.5 shrink-0 text-danger" />
            <div className="min-w-0">
              <h1 className="text-h2 font-bold text-text-primary">Terjadi kesalahan pada {this.props.scope}</h1>
              <p className="text-caption font-normal text-text-secondary">
                Aplikasi berhenti di bagian ini, bukan sedang memuat. Data yang sudah tersimpan tetap aman.
              </p>
            </div>
          </div>

          <div className="grid gap-1 rounded-md bg-danger-soft px-3 py-2">
            <p className="text-caption font-bold text-danger">Pesan kesalahan</p>
            <p className="text-body font-semibold break-words text-text-primary">{error.message || 'Tanpa pesan'}</p>
          </div>

          {stack && (
            <details className="rounded-md bg-bg-subtle px-3 py-2">
              <summary className="cursor-pointer text-caption font-semibold text-text-secondary">Detail teknis</summary>
              <pre className="mt-2 max-h-40 overflow-auto text-[11px] leading-relaxed whitespace-pre-wrap text-text-muted">
                {stack}
              </pre>
            </details>
          )}

          <div className="flex flex-wrap gap-2">
            <Button variant="primary" icon={RotateCcw} onClick={() => location.reload()}>
              Muat Ulang
            </Button>
            <Button variant="secondary" icon={Home} onClick={this.kembaliKeAwal}>
              Kembali ke Awal
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
