import { useCallback, useEffect, useState } from 'react'
import { Badge, DataTable, SearchInput } from '@/components/ui'
import type { DataTableColumn } from '@/components/ui'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { useI18n } from '@/i18n/I18nContext'
import { fetchAvailabilityByCategory } from '@/lib/adminHomeData'
import {
  DEFAULT_HOME_OWNERS,
  availabilityCategoryKey,
  availabilityCategoryName,
  type AdminHomeOwner,
  type AvailabilityCategoryRow,
  type FleetStateCounts,
} from '@/lib/adminHomeStats'
import { AdminHomeSection } from './AdminHomeSection'
import { CategoryTypesPanel, METRIC_WIDTH } from './CategoryTypesPanel'
import { OwnerFilter } from './OwnerFilter'
import { useAdminHomeSection } from './useAdminHomeSection'

/** One page of categories. Fixed: there are fourteen categories and «بدون
 *  تصنيف», so one page holds them all; the pager stays for safety. */
const PAGE_SIZE = 20

/**
 * «التوفر حسب التصنيف», the full table «عرض الكل» opens in place (owner
 * 2026-12-22, «ابغاه يكون حسب التصنيف الرئيسية, والصف قابل للتوسع بحيث
 * يعطيني كامل المعدات»; migration 0274): per equipment category, how many
 * units are inside projects, in the workshop, available, and the total. A
 * row expands (the shared `DataTable` expandable mode, one row at a time) on
 * the TYPES of its category with the same four figures under their columns
 * (`CategoryTypesPanel`, 0275, read when it opens; owner 2026-12-22, «اقصد
 * تعرض التصانيف الفرعية فقط … باعدادها»: not the units).
 *
 * The owner filter offers the five owners («واضف للفلتر تكوين والملاك
 * الاخرين»), empty = every owner; it starts on the card's owners. The search
 * matches the category name and the type name (the database's, debounced,
 * and a new search starts again at page one), and an open row lists its
 * types under the same owners and search, so they sum to the row.
 *
 * A refetch keeps the current page on screen — the skeleton is for the first
 * load only.
 */
export function AvailabilitySection({
  initialOwners = DEFAULT_HOME_OWNERS,
  openKey = null,
}: {
  /** The card's owners when it opened the table. */
  initialOwners?: AdminHomeOwner[]
  /** The category row to open on mount (`availabilityCategoryKey`). */
  openKey?: string | null
}) {
  const { t } = useI18n()
  const [owners, setOwners] = useState<AdminHomeOwner[]>(initialOwners)
  // `input` is what the user typed; `search` is what the database was asked
  // for, so the box never lags behind the keyboard.
  const [input, setInput] = useState('')
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)

  useEffect(() => {
    const trimmed = input.trim()
    if (trimmed === search) return
    const timer = window.setTimeout(() => {
      setSearch(trimmed)
      setPage(1)
    }, 300)
    return () => window.clearTimeout(timer)
  }, [input, search])

  const load = useCallback(
    (signal: AbortSignal) =>
      fetchAvailabilityByCategory(
        {
          owners: owners.length ? owners : null,
          search: search || null,
          page,
          pageSize: PAGE_SIZE,
        },
        signal,
      ),
    [owners, page, search],
  )
  const { data, loading, failed, retry } = useAdminHomeSection(load)

  const rows = data?.rows ?? []
  const total = data?.total ?? 0
  const firstLoad = loading && data === null
  const refreshing = loading && data !== null

  const metric = (
    key: string,
    header: string,
    field: keyof FleetStateCounts,
    options: { hideBelow?: 'sm' | 'md' | 'lg'; strong?: boolean } = {},
  ): DataTableColumn<AvailabilityCategoryRow> => ({
    key,
    header,
    align: 'center',
    // Shared with the open row's type lines, so they sit under these.
    width: METRIC_WIDTH,
    hideBelow: options.hideBelow,
    cell: (row) => (
      <span
        className={
          options.strong
            ? 'font-semibold tabular-nums text-fg'
            : 'tabular-nums text-fg'
        }
      >
        {row[field]}
      </span>
    ),
  })

  const columns: DataTableColumn<AvailabilityCategoryRow>[] = [
    {
      key: 'category',
      header: t('adminHomeColCategory'),
      // The English name, as stored (no case or spacing by code).
      cell: (row) => {
        const category = availabilityCategoryName(row)
        return (
          <span className="font-medium">
            {category ? <bdi>{category}</bdi> : t('adminHomeNoCategory')}
          </span>
        )
      },
    },
    metric('inside', t('adminHomeColInside'), 'insideSites'),
    metric('workshop', t('adminHomeColWorkshop'), 'inWorkshop', {
      hideBelow: 'sm',
    }),
    metric('available', t('adminHomeColAvailable'), 'available'),
    metric('total', t('adminHomeColTotal'), 'total', { strong: true }),
  ]

  return (
    <AdminHomeSection
      title={t('adminHomeAvailabilityTitle')}
      description={t('adminHomeAvailabilityDescription')}
      action={
        <div className="flex items-center gap-2">
          <OwnerFilter
            size="sm"
            value={owners}
            onChange={(next) => {
              setOwners(next)
              setPage(1)
            }}
            className="w-36 sm:w-44"
          />
          <Badge tone="info">{t('adminHomeNow')}</Badge>
        </div>
      }
      loading={firstLoad}
      failed={failed}
      onRetry={retry}
      skeletonClassName="h-64 w-full"
    >
      <SearchInput
        value={input}
        onValueChange={setInput}
        placeholder={t('adminHomeSearchCategory')}
        aria-label={t('adminHomeSearchCategory')}
        className="max-w-xs"
      />
      <div
        aria-busy={refreshing || undefined}
        className={
          refreshing
            ? 'min-w-0 opacity-60 transition-opacity'
            : 'min-w-0 transition-opacity'
        }
      >
        <DataTable
          size="lg"
          columns={columns}
          rows={rows}
          rowKey={availabilityCategoryKey}
          loadingRows={6}
          empty={
            search ? t('adminHomeNoCategoryMatch') : t('adminHomeNoCategories')
          }
          caption={t('adminHomeAvailabilityTitle')}
          expandable={{
            defaultOpenKey: openKey,
            render: (row) => (
              <CategoryTypesPanel
                categoryId={row.categoryId}
                name={availabilityCategoryName(row) ?? t('adminHomeNoCategory')}
                owners={owners}
                search={search}
              />
            ),
          }}
        />
        {refreshing && <span className="sr-only">{t('loading')}</span>}
      </div>
      {total > PAGE_SIZE && (
        <DataListPagination
          page={page}
          pageSize={PAGE_SIZE}
          total={total}
          onPage={setPage}
        />
      )}
    </AdminHomeSection>
  )
}
