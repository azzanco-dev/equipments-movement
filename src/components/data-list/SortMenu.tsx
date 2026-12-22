import { ArrowDownAZ, ArrowUpAZ, ChevronDown, Loader2 } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useI18n } from '@/i18n/I18nContext'
import { Button } from '@/components/ui'

/**
 * The site's sort button: the direction's icon, the field's name and a
 * chevron; its box has «تصاعدي» / «تنازلي» on top and the fields under it.
 * Picking a field keeps the direction, picking a direction keeps the field.
 * Taken out of `DataListToolbar` (2026-11-29) so the equipment list, whose
 * filters sit beside the search, uses the same control (owner «سويها زي
 * السورت الي في الموقع, فيه تنازلي وتصاعدي»).
 */
export interface SortMenuField {
  key: string
  label: string
}

export interface SortMenuProps {
  fields: readonly SortMenuField[]
  sort: string
  direction: 'asc' | 'desc'
  onSort: (field: string, direction: 'asc' | 'desc') => void
  size?: 'sm' | 'md'
  /** Extra classes for the button (opt-in; e.g. the equipment list's 32 px row). */
  buttonClassName?: string
  /** Where the box hangs from on a phone: `start` (default, the button
   *  sits near the start edge) or `end` (opt-in, the button sits at the
   *  end of its row, e.g. the hours panel's toolbar). */
  align?: 'start' | 'end'
  /** Opt-in: the list is being re-read in the chosen order — the shared
   *  spinner replaces the direction icon; the button stays usable (a newer
   *  choice replaces the read). */
  loading?: boolean
  /** Opt-in: the button cannot be pressed (e.g. while the page saves). */
  disabled?: boolean
}

export function SortMenu({
  fields,
  sort,
  direction,
  onSort,
  size = 'md',
  buttonClassName,
  align = 'start',
  loading = false,
  disabled = false,
}: SortMenuProps) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const boxRef = useRef<HTMLDivElement>(null)
  const current = fields.find((field) => field.key === sort)

  useEffect(() => {
    if (!open) return
    const close = (event: MouseEvent) => {
      if (!boxRef.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', escape)
    }
  }, [open])

  const pick = (field: string, next: 'asc' | 'desc') => {
    onSort(field, next)
    setOpen(false)
  }

  return (
    <div ref={boxRef} className="relative">
      <Button
        variant="outline"
        size={size}
        className={buttonClassName}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-busy={loading || undefined}
        disabled={disabled}
        onClick={() => setOpen((now) => !now)}
      >
        {loading ? (
          <Loader2 size={15} className="animate-spin" aria-hidden="true" />
        ) : direction === 'asc' ? (
          <ArrowUpAZ size={15} />
        ) : (
          <ArrowDownAZ size={15} />
        )}
        <span className="hidden sm:inline">
          {current ? current.label : t('sortBy')}
        </span>
        <ChevronDown size={14} />
      </Button>
      {open && (
        // On a phone the sort button sits near the start edge, so the box
        // hangs from its start side and opens inward; from `sm` it keeps
        // hanging from the end side (owner 2026-10-26: it ran off the screen
        // on the phone).
        <div
          className={`absolute top-[calc(100%+8px)] z-40 min-w-[230px] rounded-xl border py-2 shadow-xl ${align === 'end' ? 'end-0' : 'start-0 sm:start-auto sm:end-0'}`}
          style={{
            background: 'var(--bg)',
            borderColor: 'var(--border)',
          }}
        >
          <div
            className="flex gap-1 border-b px-2 pb-2"
            style={{ borderColor: 'var(--border)' }}
          >
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={direction === 'asc'}
              className={`flex-1 ${direction === 'asc' ? 'bg-surface-hover' : ''}`}
              onClick={() => pick(sort, 'asc')}
            >
              {t('ascending')}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              aria-pressed={direction === 'desc'}
              className={`flex-1 ${direction === 'desc' ? 'bg-surface-hover' : ''}`}
              onClick={() => pick(sort, 'desc')}
            >
              {t('descending')}
            </Button>
          </div>
          <div className="max-h-72 overflow-y-auto p-1">
            {fields.map((field) => (
              <button
                key={field.key}
                className={`flex w-full items-center rounded-lg px-3 py-2 text-start text-sm hover:bg-surface-hover ${field.key === sort ? 'font-semibold' : ''}`}
                onClick={() => pick(field.key, direction)}
              >
                {field.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}
