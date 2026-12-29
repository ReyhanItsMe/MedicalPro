import { ArrowDown, ArrowUp } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { Icon } from '@/components/atoms/Icon'
import { cx } from '@/lib/format'

export interface Column<T> {
  key: string
  header: string
  align?: 'left' | 'right'
  sortBy?: (row: T) => string | number
  render: (row: T) => ReactNode
  hideMobile?: boolean
}

interface Props<T> {
  rows: T[]
  columns: Column<T>[]
  rowKey: (row: T) => string | number
  onRowClick?: (row: T) => void
  mobileCard?: (row: T) => ReactNode
  empty?: ReactNode
}

/** Tabel responsif dengan sort di desktop dan tampilan kartu di mobile. */
export function DataTable<T>({ rows, columns, rowKey, onRowClick, mobileCard, empty }: Props<T>) {
  const [sort, setSort] = useState<{ key: string; dir: 'asc' | 'desc' } | null>(null)

  const sorted = useMemo(() => {
    if (!sort) return rows
    const col = columns.find((c) => c.key === sort.key)
    if (!col?.sortBy) return rows
    const by = col.sortBy
    return [...rows].sort((a, b) => {
      const av = by(a)
      const bv = by(b)
      const cmp = typeof av === 'number' && typeof bv === 'number'
        ? av - bv
        : String(av).localeCompare(String(bv), 'id')
      return sort.dir === 'asc' ? cmp : -cmp
    })
  }, [rows, columns, sort])

  const toggleSort = (key: string) =>
    setSort((s) => (s?.key === key ? { key, dir: s.dir === 'asc' ? 'desc' : 'asc' } : { key, dir: 'asc' }))

  if (!rows.length && empty) return <>{empty}</>

  return (
    <>
      {mobileCard && (
        <div className="grid gap-3 lg:hidden">
          {sorted.map((r) => (
            <div key={rowKey(r)}>{mobileCard(r)}</div>
          ))}
        </div>
      )}
      <div className={cx('overflow-x-auto rounded-lg border border-border-subtle bg-bg-elevated shadow-xs', mobileCard && 'hidden lg:block')}>
        <table className="w-full min-w-full table-auto border-collapse text-left text-body">
          <thead>
            <tr className="border-b border-border-subtle bg-bg-subtle">
              {columns.map((c) => (
                <th
                  key={c.key}
                  className={cx(
                    'px-4 py-3 text-caption font-semibold whitespace-nowrap text-text-secondary',
                    c.align === 'right' && 'text-right',
                    c.hideMobile && 'hidden md:table-cell',
                  )}
                >
                  {c.sortBy ? (
                    <button
                      type="button"
                      onClick={() => toggleSort(c.key)}
                      className={cx(
                        'inline-flex items-center gap-1 rounded-xs transition-colors hover:text-text-primary',
                        c.align === 'right' && 'flex-row-reverse',
                      )}
                    >
                      {c.header}
                      {sort?.key === c.key && (
                        <Icon as={sort.dir === 'asc' ? ArrowUp : ArrowDown} size={13} className="text-pmi-600" />
                      )}
                    </button>
                  ) : (
                    c.header
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-border-subtle">
            {sorted.map((r) => (
              <tr
                key={rowKey(r)}
                onClick={onRowClick ? () => onRowClick(r) : undefined}
                className={cx('transition-colors', onRowClick && 'cursor-pointer hover:bg-bg-subtle/70')}
              >
                {columns.map((c) => (
                  <td
                    key={c.key}
                    className={cx(
                      'px-4 py-3 align-middle',
                      c.align === 'right' && 'text-right tnum',
                      c.hideMobile && 'hidden md:table-cell',
                    )}
                  >
                    {c.render(r)}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
