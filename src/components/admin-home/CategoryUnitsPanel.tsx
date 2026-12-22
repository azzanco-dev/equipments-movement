import { useCallback } from 'react'
import { Button, DataTable, type DataTableColumn } from '@/components/ui'
import { EquipmentStateBadge } from '@/components/equipment/EquipmentStateBadge'
import { useI18n } from '@/i18n/I18nContext'
import { fetchCategoryUnits } from '@/lib/adminHomeData'
import type { AdminHomeOwner, CategoryUnitRow } from '@/lib/adminHomeStats'
import { formatDateTime } from '@/lib/dateFormat'
import { elapsedInWords } from '@/lib/elapsedWords'
import { localizedName } from '@/lib/localizedName'
import { useOwnerLabel } from './OwnerFilter'
import { useAdminHomeSection } from './useAdminHomeSection'

/** The panel's own scroll box: a category of 77 cranes scrolls under the
 *  sticky header instead of pushing the rest of the table away. */
const PANEL_MAX_HEIGHT = '360px'

/**
 * The units of one opened row of «التوفر حسب التصنيف» (owner 2026-12-22,
 * «والصف قابل للتوسع بحيث يعطيني كامل المعدات»; migration 0274): read only
 * when the row opens (`DataTable` renders the panel of the open row alone),
 * under the table's owners and search, by type then code, in ONE read capped
 * at 500 («الارقام جزئية» past it). Each unit: its code with the type under
 * it, the owner, the state badge, and where it is — the open project (also
 * for a workshop stay nested in it), «الورشة», or a dash. A row opens the
 * unit.
 */
export function CategoryUnitsPanel({
  categoryId,
  owners,
  search,
  onSelectEquipment,
}: {
  categoryId: string | null
  owners: AdminHomeOwner[]
  search: string
  onSelectEquipment?: (id: string) => void
}) {
  const { t, lang } = useI18n()
  const ownerLabel = useOwnerLabel()
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchCategoryUnits(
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
  const rows = data?.rows ?? []

  const columns: DataTableColumn<CategoryUnitRow>[] = [
    {
      key: 'code',
      header: t('homeV2ColUnit'),
      cell: (row) => (
        <span className="block">
          <bdi dir="ltr" className="font-semibold">
            {row.code}
          </bdi>
          <span className="block text-xs leading-4 text-muted">
            <bdi dir="ltr">{row.type}</bdi>
          </span>
        </span>
      ),
    },
    {
      key: 'owner',
      header: t('adminHomeColOwner'),
      hideBelow: 'sm',
      cell: (row) => ownerLabel(row.owner),
    },
    {
      key: 'state',
      header: t('adminHomeColState'),
      cell: (row) => (
        <EquipmentStateBadge state={row.equipmentState} size="sm" />
      ),
    },
    {
      key: 'where',
      header: t('adminHomeColWhere'),
      cell: (row) => {
        // `localizedName` gives a dash for no name; a missing visit is ''.
        const project =
          row.projectNameAr || row.projectNameEn
            ? localizedName(lang, row.projectNameAr, row.projectNameEn)
            : ''
        const company =
          row.companyNameAr || row.companyNameEn
            ? localizedName(lang, row.companyNameAr, row.companyNameEn)
            : ''
        if (project || company)
          return (
            <span className="block">
              <span className="block">{project || company}</span>
              {project && company && (
                <span className="block text-xs leading-4 text-muted">
                  {company}
                </span>
              )}
            </span>
          )
        if (row.state.startsWith('workshop_'))
          return <span>{t('adminHomeLastSiteWorkshop')}</span>
        return <span className="text-muted">—</span>
      },
    },
    {
      key: 'since',
      header: t('adminHomeColSince'),
      align: 'end',
      hideBelow: 'md',
      cell: (row) =>
        row.since ? (
          <time
            dateTime={row.since}
            title={formatDateTime(row.since, false)}
            className="whitespace-nowrap text-muted"
          >
            {elapsedInWords(row.since, lang) ?? '—'}
          </time>
        ) : (
          <span className="text-muted">—</span>
        ),
    },
  ]

  return (
    <div className="space-y-1.5 px-3 py-2.5">
      <div
        aria-busy={loading || undefined}
        className={loading && data ? 'opacity-60' : undefined}
      >
        <DataTable
          size="sm"
          columns={columns}
          rows={failed ? [] : rows}
          rowKey={(row) => row.id}
          loading={loading && !data}
          loadingRows={4}
          error={
            failed ? (
              <span className="flex flex-wrap items-center justify-center gap-2">
                {t('adminHomeCategoryUnitsError')}
                <Button size="sm" variant="outline" onClick={retry}>
                  {t('retry')}
                </Button>
              </span>
            ) : undefined
          }
          empty={t('adminHomeCategoryUnitsEmpty')}
          maxHeight={PANEL_MAX_HEIGHT}
          stickyHeader
          cellTextClassName="text-[13px]"
          cellClassName="py-1.5"
          onRowClick={
            onSelectEquipment
              ? (row: CategoryUnitRow) => onSelectEquipment(row.id)
              : undefined
          }
          rowHref={(row) => `/equipment/${row.id}`}
        />
      </div>
      {data && data.total > data.rows.length && (
        <p className="text-xs text-muted">{t('homeV2Capped')}</p>
      )}
    </div>
  )
}
