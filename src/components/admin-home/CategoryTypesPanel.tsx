import { useCallback } from 'react'
import { Button, Skeleton, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { fetchCategoryTypes } from '@/lib/adminHomeData'
import type {
  AdminHomeOwner,
  CategoryTypeRow,
  FleetStateCounts,
} from '@/lib/adminHomeStats'
import { useAdminHomeSection } from './useAdminHomeSection'

/**
 * The columns of the parent table (`AvailabilitySection`, size `lg`): the
 * plus / minus cell, the name, then four figures of `METRIC_WIDTH` each (wide enough for the longest
 * header, «Inside projects», so no header widens its column). The
 * lines below repeat them so every figure sits under its parent column.
 */
export const METRIC_WIDTH = '7.5rem'
const METRICS: {
  field: keyof FleetStateCounts
  hideBelowSm?: boolean
  strong?: boolean
}[] = [
  { field: 'insideSites' },
  { field: 'inWorkshop', hideBelowSm: true },
  { field: 'available' },
  { field: 'total', strong: true },
]

/**
 * The types of one opened row of «التوفر حسب التصنيف» (owner 2026-12-22,
 * «لا يا ابني, مش تعرض كل المعدات, اقصد تعرض التصانيف الفرعية فقط», then
 * «باعدادها»; migration 0275): one line per equipment type of the category,
 * largest first, with the row's four figures under its own columns, summing
 * to it. Read only when the row opens (`DataTable` renders the panel of the
 * open row alone), under the table's owners and search; a complete read (a
 * category has a handful of types). The type names as stored (English).
 */
export function CategoryTypesPanel({
  categoryId,
  name,
  owners,
  search,
}: {
  categoryId: string | null
  /** The category's name as its row shows it, for the table's caption. */
  name: string
  owners: AdminHomeOwner[]
  search: string
}) {
  const { t } = useI18n()
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchCategoryTypes(
        {
          categoryId,
          owners: owners.length ? owners : null,
          search: search || null,
        },
        signal,
      ),
    [categoryId, owners, search],
  )
  const { data, loading, failed, retry } = useAdminHomeSection(load)

  if (failed)
    return (
      <div
        role="alert"
        className="flex flex-wrap items-center gap-2 px-3 py-2.5 ps-11 text-sm text-danger"
      >
        {t('adminHomeCategoryTypesError')}
        <Button size="sm" variant="outline" onClick={retry}>
          {t('retry')}
        </Button>
      </div>
    )
  if (!data)
    return (
      <div aria-busy="true" className="space-y-2 px-3 py-2.5 ps-11">
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-full" />
        <span className="sr-only">{t('loading')}</span>
      </div>
    )
  if (data.length === 0)
    return (
      <p className="px-3 py-2.5 ps-11 text-sm text-muted">
        {t('adminHomeCategoryTypesEmpty')}
      </p>
    )

  const headers = [
    t('adminHomeColInside'),
    t('adminHomeColWorkshop'),
    t('adminHomeColAvailable'),
    t('adminHomeColTotal'),
  ]
  return (
    <table
      aria-busy={loading || undefined}
      className={cn('w-full text-sm', loading && 'opacity-60')}
    >
      <caption className="sr-only">
        {t('adminHomeCategoryOpen').replace('{name}', name)}
      </caption>
      <thead className="sr-only">
        <tr>
          <th scope="col" />
          <th scope="col">{t('adminHomeColType')}</th>
          {METRICS.map((metric, index) => (
            <th key={metric.field} scope="col">
              {headers[index]}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {data.map((row: CategoryTypeRow) => (
          <tr key={row.type} className="border-t first:border-t-0">
            {/* The parent's plus / minus cell, empty here. */}
            <td className="w-8 pe-0 ps-3" />
            <td className="h-9 pe-3 ps-6 text-start text-[13px] text-muted">
              <bdi dir="ltr">{row.type}</bdi>
            </td>
            {METRICS.map((metric) => (
              <td
                key={metric.field}
                style={{ width: METRIC_WIDTH }}
                className={cn(
                  'h-9 px-3 text-center tabular-nums text-fg',
                  metric.strong && 'font-semibold',
                  metric.hideBelowSm && 'hidden sm:table-cell',
                )}
              >
                {row[metric.field]}
              </td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}
