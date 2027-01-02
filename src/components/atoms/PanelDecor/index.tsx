import { CardDecor } from '@/components/atoms/CardDecor'
import { CardTexture } from '@/components/atoms/CardTexture'
import { SoftBlob } from '@/components/atoms/SoftBlob'

interface Props {
  /** Indeks rotasi: menentukan texture & varian shape agar kartu bertetangga berbeda. */
  i?: number
  /** Sembunyikan shape (hanya texture + bola) untuk kartu kecil. */
  tanpaShape?: boolean
}

/**
 * Dekorasi satu-baris untuk panel/kartu standar (Modern Floating Soft UI):
 * texture kertas + bola gradasi + shape bebas di sudut. Taruh sebagai anak
 * pertama kartu `relative overflow-hidden`; konten diberi `relative`.
 */
export function PanelDecor({ i = 0, tanpaShape = false }: Props) {
  return (
    <>
      <CardTexture i={((i % 3) + 3) % 3} opacity="opacity-[0.14]" />
      <SoftBlob className="absolute -top-12 -right-10 size-36" />
      {!tanpaShape && (
        <CardDecor
          variant={i % 2 ? 1 : 6}
          className="absolute -right-4 -bottom-6 h-20 w-20 opacity-55"
        />
      )}
    </>
  )
}
