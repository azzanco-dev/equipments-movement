import { useMemo } from 'react'
import { SoftDonut } from '@/components/charts/lazy'
import type { FleetDonutSlice } from '@/components/charts/lazy'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { openProjectVisitsHref } from '@/lib/adminHomeLinks'
import {
  FLEET_STATES,
  ownerTotals,
  type AdminHomeOwner,
  type FleetStateId,
  type OwnerStateMatrix,
} from '@/lib/adminHomeStats'
import { HomeBlock } from './HomeBlock'
import { DonutSkeleton } from './HomeSkeletons'
import type { AdminHomeSectionState } from './useAdminHomeSection'

/** The light chart shade of each state (the approved v2 mockup's). */
export const STATE_SHADE: Record<FleetStateId, number> = {
  inside_site: 1,
  workshop_maintenance: 2,
  workshop_parking: 3,
  workshop_out_of_service: 5,
  workshop_unclassified: 4,
  available: 6,
}

/** One chart shade per owner (the tones the owner cards had). */
export const OWNER_SHADE: Record<AdminHomeOwner, number> = {
  alazani: 1,
  takween: 3,
  third_party_f: 2,
  third_party_partnership_b: 5,
  external_supplier: 4,
}

export type FleetTab = 'fleet' | 'projects'

/** The two tabs in order, each with its label and the states it sums. */
export const FLEET_TABS: readonly {
  id: FleetTab
  label: TranslationKey
  states: readonly string[]
}[] = [
  { id: 'fleet', label: 'homeV2TabFleetTotal', states: FLEET_STATES },
  { id: 'projects', label: 'homeV2OnProjects', states: ['inside_site'] },
]

/**
 * «الاسطول» on this branch (owner 2026-12-30, «الرسم البياني في الاسطول يكون
 * بدون الاجمالي وفي المشاريع، خلاص الدايرة نفسها نسبة المشاريع من الاجمالي»):
 * ONE ring over the page's snapshot, no tabs and no owners: the units inside
 * projects against the rest of the fleet, the fleet's total in the middle and
 * the two parts under it with their count and share. «في المشاريع» links to
 * the log's open project visits when the shell opens the page. `main` keeps
 * the two tabs by owner (`FLEET_TABS` stays for it).
 */
export function FleetStateCard({
  matrix,
  canOpenLogs,
}: {
  /** The page's snapshot over every owner (the KPI strip's). */
  matrix: AdminHomeSectionState<OwnerStateMatrix>
  canOpenEquipment: boolean
  canOpenLogs: boolean
}) {
  const { t, lang, dir } = useI18n()
  const data = matrix.data
  const counts = useMemo(
    () =>
      data
        ? {
            total: ownerTotals(data, FLEET_STATES).total,
            inside: ownerTotals(data, ['inside_site']).total,
          }
        : null,
    [data],
  )

  const slices: FleetDonutSlice[] = counts
    ? [
        {
          id: 'inside_site',
          label: t('homeV2OnProjects'),
          value: counts.inside,
          color: `var(--chart-${STATE_SHADE.inside_site})`,
          strokeColor: `var(--chart-stroke-${STATE_SHADE.inside_site})`,
          href: canOpenLogs ? openProjectVisitsHref() : undefined,
        },
        {
          id: 'outside',
          label: t('outsideSites'),
          value: counts.total - counts.inside,
          color: `var(--chart-${STATE_SHADE.available})`,
          strokeColor: `var(--chart-stroke-${STATE_SHADE.available})`,
        },
      ]
    : []

  return (
    <HomeBlock
      title="homeV2FleetStatus"
      state={matrix.failed ? 'failed' : !data ? 'loading' : 'ready'}
      onRetry={matrix.retry}
      skeleton={<DonutSkeleton legendRows={2} under />}
    >
      {counts && (
        <SoftDonut
          ariaLabel={`${t('homeV2FleetStatus')} · ${t('homeV2OnProjects')}`}
          dir={dir}
          lang={lang}
          centerLabel={t('adminHomeDonutTotal')}
          height={230}
          legend="under"
          slices={slices}
        />
      )}
    </HomeBlock>
  )
}
