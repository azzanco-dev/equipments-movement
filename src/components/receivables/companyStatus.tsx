import { useCallback } from 'react'
import { Badge } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { companyStatusHintKey, companyStatusLabelKey } from '@/lib/companyStatus'
import { fetchCompanyStatuses } from '@/lib/receivablesData'
import { useCachedLoad } from './useCachedLoad'

/**
 * The client's status on the receivables screens (owner 2026-12-24, «بدال
 * عليه متاخر خليه نشط غير نشط, قدني من تحت اعرف اذا عليه متاخر, نشط ازرق
 * غير نشط رمادي»): 0289's `companies.has_units_inside` of the companies on
 * screen, read once per set of ids. A failed read (no read of companies)
 * gives an empty map: no badge, never an error.
 */
export function useCompanyStatuses(
  companyIds: readonly string[],
  version = 0,
): ReadonlyMap<string, boolean> {
  const key = [...new Set(companyIds)].sort().join(',')
  // Kept by the module: the company page's badge stays through a press on
  // another of its projects (the app remounts on every path change).
  const load = useCachedLoad(
    `company-status:${key}`,
    useCallback(
      (signal: AbortSignal) =>
        key
          ? fetchCompanyStatuses(key.split(','), signal)
          : Promise.resolve(new Map<string, boolean>()),
      [key],
    ),
    version,
  )
  return load.data ?? NO_STATUSES
}

const NO_STATUSES: ReadonlyMap<string, boolean> = new Map()

/** «نشط» in the info tone (blue on its light fill), «غير نشط» grey; nothing
 *  while the status is unknown. */
export function CompanyStatusBadge({ active }: { active: boolean | undefined }) {
  const { t } = useI18n()
  if (active === undefined) return null
  return (
    <span title={t(companyStatusHintKey(active))} className="shrink-0">
      <Badge size="sm" tone={active ? 'info' : 'neutral'}>
        {t(companyStatusLabelKey(active))}
      </Badge>
    </span>
  )
}
