import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { Button, cn } from '@/components/ui'
import { SoftDonut } from '@/components/charts/lazy'
import type { FleetDonutSlice } from '@/components/charts/lazy'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { fetchRestUnitsPage } from '@/lib/adminHomeData'
import {
  REST_EXPORT_PAGE_SIZE,
  collectAllPages,
  restUnitExcelColumns,
} from '@/lib/adminHomeExport'
import { openWorkshopVisitsHref } from '@/lib/adminHomeLinks'
import {
  FLEET_STATES,
  ownerStateMatrixFor,
  DEFAULT_HOME_OWNERS,
  ownerTotals,
  type OwnerStateMatrix,
} from '@/lib/adminHomeStats'
import { STATE_SHADE } from './FleetStateCard'
import { HomeBlock, ViewAllAction } from './HomeBlock'
import { DonutSkeleton } from './HomeSkeletons'
import { useOwnerLabel } from './OwnerFilter'
import type { AdminHomeSectionState } from './useAdminHomeSection'

const PURPOSES: {
  state: (typeof FLEET_STATES)[number]
  label: TranslationKey
}[] = [
  { state: 'workshop_maintenance', label: 'maintenancePurpose' },
  { state: 'workshop_parking', label: 'parkingPurpose' },
  { state: 'workshop_out_of_service', label: 'workshopPurposeOutOfService' },
  { state: 'workshop_unclassified', label: 'equipmentStateUnclassified' },
]

/**
 * «الورشة حسب الغرض» (owner 2026-11-09, the v2 mockup): the workshop by
 * purpose as a donut and, under it, the units in the workshop BY OWNER in
 * two columns like the fleet card, without «مالك اخر» (owner 2026-11-26,
 * «المساحة الي تحت خليها مثل الاسطول, بالملاك تصير», his choice «قائمة
 * الملاك تحت الدائرة … بدون المالك الاخر»; the lines «خارج الخدمة اكثر من
 * 30 يوم» and «متاحة للملاك المختارين» it replaced are gone). The owners
 * list reads the page's snapshot over every owner, so it does not follow the
 * card's owner filter; the ring does, and a press on an owner sets that
 * filter to him alone. It took the place of «حالات المتبقي» (owner 2026-10-29)
 * and keeps its decisions: its own owner filter over all five, Al-Azani by
 * default («اضف له فلتر للملاك كلهم، وافتراضي على العزاني»; empty = every
 * owner), and the Excel export of the units outside a project — the workshop
 * and the available ones — for those owners («الاعمدة بيانات المعدة، تاريخ
 * الدخول، والحالة»). «عرض الكل» opens the log's open workshop visits of
 * those owners.
 */
export function WorkshopPurposeCard({
  matrix: pageMatrix,
  canOpenLogs,
}: {
  /** The page's snapshot over every owner: the owners list, and the ring
   *  narrowed to the card's owners. */
  matrix: AdminHomeSectionState<OwnerStateMatrix>
  canOpenLogs: boolean
}) {
  const { t, lang, dir } = useI18n()
  const ownerLabel = useOwnerLabel()
  // Owner 2026-12-30 («… وكذلك الورشة»): no owner filter and no owners list
  // on this branch, Takween's own units only.
  const owners = DEFAULT_HOME_OWNERS
  const [exporting, setExporting] = useState(false)
  const [exportNote, setExportNote] = useState<'failed' | 'capped' | null>(null)
  // The ring and the export count read the page's ONE snapshot narrowed to
  // the chosen owners (owner 2026-12-23, «ابدأ بالرئيسية»): the same
  // numbers as `get_admin_owner_state_matrix(owners)`, without a second
  // request per load and per owner change.
  const { loading, failed, retry } = pageMatrix
  const data = useMemo(
    () =>
      pageMatrix.data
        ? { matrix: ownerStateMatrixFor(pageMatrix.data, owners) }
        : null,
    [pageMatrix.data, owners],
  )

  const runExport = async () => {
    setExporting(true)
    setExportNote(null)
    const controller = new AbortController()
    try {
      const [{ exportRowsToExcel }, collected] = await Promise.all([
        import('@/lib/excel'),
        collectAllPages(
          (page, size) =>
            fetchRestUnitsPage(owners, page, size, controller.signal),
          { pageSize: REST_EXPORT_PAGE_SIZE },
        ),
      ])
      exportRowsToExcel(
        t('adminHomeRestStatesTitle'),
        restUnitExcelColumns({ t, lang, ownerLabel }),
        collected.rows,
        { fileName: 'remaining-by-state', rtl: lang === 'ar' },
      )
      if (collected.capped) setExportNote('capped')
    } catch {
      setExportNote('failed')
    } finally {
      setExporting(false)
    }
  }

  const slices: FleetDonutSlice[] = useMemo(
    () =>
      data
        ? PURPOSES.map((item) => ({
            id: item.state,
            label: t(item.label),
            value: ownerTotals(data.matrix, [item.state]).total,
            color: `var(--chart-${STATE_SHADE[item.state]})`,
            strokeColor: `var(--chart-stroke-${STATE_SHADE[item.state]})`,
          }))
        : [],
    [data, t],
  )
  const outside = data
    ? ownerTotals(
        data.matrix,
        FLEET_STATES.filter((state) => state !== 'inside_site'),
      ).total
    : 0

  return (
    <HomeBlock
      title="homeV2WorkshopByPurpose"
      action={
        <>
          <ViewAllAction
            href={canOpenLogs ? openWorkshopVisitsHref(owners) : null}
          />
        </>
      }
      state={failed ? 'failed' : loading && !data ? 'loading' : 'ready'}
      onRetry={retry}
      skeleton={<DonutSkeleton footerButton />}
    >
      {data && (
        <div
          aria-busy={loading || undefined}
          className={cn(loading && 'opacity-60')}
        >
          <SoftDonut
            ariaLabel={t('homeV2WorkshopByPurpose')}
            dir={dir}
            lang={lang}
            centerLabel={t('homeV2InWorkshop')}
            height={190}
            legend="side"
            slices={slices}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              loading={exporting}
              disabled={outside === 0}
              icon={<Download size={14} aria-hidden="true" />}
              onClick={() => void runExport()}
            >
              {t('exportExcel')}
            </Button>
            {exportNote && (
              <span
                role={exportNote === 'failed' ? 'alert' : undefined}
                className={cn(
                  'text-xs',
                  exportNote === 'failed' ? 'text-danger' : 'text-muted',
                )}
              >
                {exportNote === 'failed'
                  ? t('adminHomeExportFailed')
                  : t('adminHomeExportCapped')}
              </span>
            )}
          </div>
        </div>
      )}
    </HomeBlock>
  )
}
