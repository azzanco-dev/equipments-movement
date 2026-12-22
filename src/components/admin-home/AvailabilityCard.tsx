import { useCallback, useState } from 'react'
import { cn } from '@/components/ui'
import { deepTint } from '@/components/charts'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { fetchAvailabilityByCategory } from '@/lib/adminHomeData'
import {
  DEFAULT_HOME_OWNERS,
  availabilityCategoryKey,
  type AdminHomeOwner,
  type FleetStateCounts,
} from '@/lib/adminHomeStats'
import { sharePercent } from '@/lib/adminHomeV2'
import { localizedName } from '@/lib/localizedName'
import { HomeBlock, ViewAllAction } from './HomeBlock'
import { BarRowsSkeleton } from './HomeSkeletons'
import { OwnerFilter } from './OwnerFilter'
import { useAdminHomeSection } from './useAdminHomeSection'

/** Categories the block draws; the rest are counted under them. */
const CATEGORY_ROWS = 8

const PARTS: {
  field: keyof FleetStateCounts
  label: TranslationKey
  shade: number
}[] = [
  { field: 'insideSites', label: 'homeV2OnProjects', shade: 1 },
  { field: 'inWorkshop', label: 'homeV2Workshop', shade: 2 },
  { field: 'available', label: 'equipmentStateAvailable', shade: 6 },
]

/**
 * «التوفر حسب التصنيف» (owner 2026-12-22, «ابغاه يكون حسب التصنيف
 * الرئيسية»; it was by type since the v2 mockup of 2026-11-09): the eight
 * equipment categories with the most units
 * (`get_admin_availability_by_category`, 0274, largest first), each a bar
 * split into on projects, the workshop and available, with the available
 * count and its share. Its owner filter offers the five owners («واضف للفلتر
 * تكوين والملاك الاخرين»), Al-Azani by default, empty = every owner. A press
 * on a category opens the full table in place with that category's row open
 * on its units; «عرض الكل» opens it with no row open
 * (`AvailabilitySection`); both carry the card's owners.
 */
export function AvailabilityCard({
  onOpen,
}: {
  onOpen: (owners: AdminHomeOwner[], openKey: string | null) => void
}) {
  const { t, lang } = useI18n()
  const [owners, setOwners] = useState<AdminHomeOwner[]>(DEFAULT_HOME_OWNERS)
  const load = useCallback(
    (signal: AbortSignal) =>
      fetchAvailabilityByCategory(
        {
          owners: owners.length ? owners : null,
          search: null,
          page: 1,
          pageSize: CATEGORY_ROWS,
        },
        signal,
      ),
    [owners],
  )
  const { data, loading, failed, retry } = useAdminHomeSection(load)
  const rows = data?.rows ?? []
  const max = Math.max(1, ...rows.map((row) => row.total))
  const others = Math.max(0, (data?.total ?? 0) - rows.length)

  return (
    <HomeBlock
      title="homeV2Availability"
      action={
        <>
          <OwnerFilter
            size="sm"
            className="w-32"
            value={owners}
            onChange={setOwners}
          />
          <ViewAllAction onClick={() => onOpen(owners, null)} />
        </>
      }
      state={failed ? 'failed' : loading && !data ? 'loading' : 'ready'}
      onRetry={retry}
      skeleton={<BarRowsSkeleton rows={CATEGORY_ROWS} />}
    >
      {rows.length === 0 ? (
        <p className="text-sm text-muted">{t('adminHomeNoCategories')}</p>
      ) : (
        <div
          aria-busy={loading || undefined}
          className={cn(loading && 'opacity-60')}
        >
          <ul className="space-y-1.5">
            {rows.map((row) => {
              const name = row.categoryId
                ? localizedName(lang, row.nameAr, row.nameEn)
                : t('adminHomeNoCategory')
              return (
                <li key={availabilityCategoryKey(row)}>
                  <button
                    type="button"
                    onClick={() => onOpen(owners, availabilityCategoryKey(row))}
                    title={t('adminHomeCategoryOpen').replace('{name}', name)}
                    className="group -mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2 rounded-md px-1 py-0.5 text-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  >
                    <span className="truncate-safe w-28 shrink-0 text-start underline-offset-4 group-hover:underline sm:w-32">
                      {name}
                    </span>
                    <span
                      role="img"
                      aria-label={PARTS.map(
                        (part) => `${t(part.label)} ${row[part.field]}`,
                      ).join('، ')}
                      className="flex h-2.5 min-w-0 flex-1 overflow-hidden rounded-full bg-surface-hover"
                    >
                      <span
                        className="bar-grow flex h-full gap-px"
                        style={{ width: `${(row.total / max) * 100}%` }}
                      >
                        {PARTS.map((part) => (
                          <span
                            key={part.field}
                            className="block h-full first:rounded-s-full last:rounded-e-full"
                            style={{
                              width: `${row.total > 0 ? (row[part.field] / row.total) * 100 : 0}%`,
                              backgroundColor: deepTint(
                                `var(--chart-${part.shade})`,
                                `var(--chart-stroke-${part.shade})`,
                              ),
                            }}
                          />
                        ))}
                      </span>
                    </span>
                    <span className="w-9 shrink-0 text-end font-semibold tabular-nums">
                      {row.available}
                    </span>
                    <span className="w-9 shrink-0 text-end text-xs tabular-nums text-muted">
                      {sharePercent(row.available, row.total)}%
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <ul className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 border-t pt-2 text-[11px] text-muted">
            {PARTS.map((part) => (
              <li key={part.field} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="block h-2 w-2 rounded-full"
                  style={{
                    backgroundColor: `var(--chart-stroke-${part.shade})`,
                  }}
                />
                {t(part.label)}
              </li>
            ))}
            {others > 0 && (
              <li>
                {t('homeV2AvailabilityOthers').replace(
                  '{count}',
                  String(others),
                )}
              </li>
            )}
            <li className="ms-auto">{t('homeV2AvailabilityLegend')}</li>
          </ul>
        </div>
      )}
    </HomeBlock>
  )
}
