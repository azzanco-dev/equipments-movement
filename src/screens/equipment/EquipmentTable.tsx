import type { ReactNode } from 'react'
import { PackageSearch } from 'lucide-react'
import { EmptyState, ErrorState, Skeleton } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { Equipment } from '@/lib/types'
import {
  EquipmentListRows,
  type EquipmentListDocs,
} from '@/components/equipment/list/EquipmentListRows'

/**
 * The equipment list's body (owner 2026-11-28, the approved design that
 * replaced the old table): exactly one of `ErrorState` (a failed load, never
 * an empty list), the skeleton of the first load, `EmptyState` (no rows) or
 * the rows / cards of `EquipmentListRows`. Presentational: the screen owns
 * the server query, the URL state and the documents read.
 */
export interface EquipmentTableProps {
  rows: Equipment[]
  loading: boolean
  /** Message for a failed load; replaces the list with `ErrorState`. */
  error: string | null
  onRetry: () => void
  /** The documents column; `null` without equipment.documents.view. */
  docs: EquipmentListDocs | null
  /** Rendered in the empty state, e.g. the "add equipment" link. */
  emptyAction?: ReactNode
  /** Rows the search found through a previous code (EM-196). */
  previousCodeMatchIds?: ReadonlySet<string>
}

export function EquipmentTable({
  rows,
  loading,
  error,
  onRetry,
  docs,
  emptyAction,
  previousCodeMatchIds,
}: EquipmentTableProps) {
  const { t } = useI18n()

  if (error) return <ErrorState description={error} onRetry={onRetry} />

  if (loading && rows.length === 0)
    return (
      <div
        className="grid gap-2 lg:grid-cols-2 min-[1360px]:grid-cols-1"
        aria-busy="true"
      >
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton
            key={index}
            className="h-28 w-full rounded-xl min-[1360px]:h-16"
          />
        ))}
      </div>
    )

  if (rows.length === 0)
    return (
      <EmptyState
        icon={<PackageSearch size={28} aria-hidden="true" />}
        title={t('noEquipment')}
        action={emptyAction}
      />
    )

  return (
    <div
      className={cn(loading && 'opacity-60 transition-opacity')}
      aria-busy={loading || undefined}
    >
      <EquipmentListRows
        rows={rows}
        docs={docs}
        previousCodeMatchIds={previousCodeMatchIds}
      />
    </div>
  )
}
