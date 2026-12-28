import { Search, X } from 'lucide-react'
import { CustomInput } from '@/components/atoms/CustomInput'
import { Icon } from '@/components/atoms/Icon'

export const SearchBar = ({ value, onChange, placeholder, className }: { value: string; onChange: (v: string) => void; placeholder: string; className?: string }) => (
  <CustomInput value={value} onChange={onChange} placeholder={placeholder} aria-label={placeholder} icon={Search} className={className}
    suffix={value && (
      <button type="button" aria-label="Hapus pencarian" onClick={() => onChange('')} className="-mr-3 grid size-11 shrink-0 place-items-center text-text-secondary">
        <Icon as={X} size={16} />
      </button>
    )} />
)
