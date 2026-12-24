'use client'

/**
 * The equipment list as approved (owner 2026-11-26 / 2026-11-28, Figma
 * «نموذج 4 صف كامل», built first on the local preview): from 1360 px full
 * rows in columns — the code on a 96 px square in the light colour of the
 * unit's operating state, the type, the plate or the chassis, the state, the
 * owner (or the supplier of «مالك اخر»), the documents, «اخر تعديل» and a
 * black open button; the row itself is not a link, so its text stays
 * selectable. Below 1360 px a card per unit, the whole card a link. Light
 * colours only («الالوان الفاتحة مطلب»).
 */

import type { ReactNode } from 'react'
import { ArrowUpLeft, Building2, Truck, User } from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import type { Equipment } from '@/lib/types'
import { ownershipBadge } from '@/lib/equipmentForm'
import { splitPlateForDisplay } from '@/lib/plate'
import type {
  DocumentRequirementRow,
  DocumentSummary,
} from '@/lib/equipmentDocuments'
import {
  INQUIRY_STATE_COLORS,
  inquiryKeyOfEquipmentState,
} from '@/components/inquiry/inquiryStyle'
import { EquipmentStateBadge } from '@/components/equipment/EquipmentStateBadge'
import { EquipmentNewBadge } from '@/components/equipment/EquipmentNewBadge'
import { DocsRing, DocsTip } from '@/components/equipmentDocuments/DocsRing'
import { RelativeTime } from '@/components/RelativeTime'
import { AppLink, Badge, buttonClasses, Tooltip } from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { EXTERNAL_OWNER } from './equipmentListState'

/** The requirement rows of one unit for the documents tooltip: the rows, the
 *  read in flight (undefined) or a failed read. */
export type RequirementsEntry = DocumentRequirementRow[] | 'error' | undefined

/** What the rows need about the documents; `null` hides the column (the
 *  reader does not hold equipment.documents.view). */
export interface EquipmentListDocs {
  /** The ring counts of the rows on screen; `null` while loading or after a
   *  failed read (each cell then shows «—»). */
  summaries: ReadonlyMap<string, DocumentSummary> | null
  requirements: (id: string) => RequirementsEntry
  /** Asks for a unit's rows when its cell is hovered or focused. */
  onWantRequirements: (id: string) => void
}

export interface EquipmentListRowsProps {
  rows: Equipment[]
  docs: EquipmentListDocs | null
  /** Rows the search found through a previous code (EM-196). */
  previousCodeMatchIds?: ReadonlySet<string>
}

export const equipmentHref = (id: string) =>
  `/equipment/${encodeURIComponent(id)}`

/** The square's colours: the unit's operating state, grey once sold. */
function stateColors(row: Equipment) {
  const sold = row.status === 'sold' || row.status === 'rental_ended'
  const key = sold
    ? 'sold'
    : (inquiryKeyOfEquipmentState(row.equipment_state) ?? 'unrecorded')
  return INQUIRY_STATE_COLORS[key]
}

function Plate({ row }: { row: Equipment }) {
  const split =
    row.plate_digits && row.plate_letters_en
      ? {
          digits: row.plate_digits,
          letters: row.plate_letters_en.toUpperCase(),
        }
      : row.plate_number
        ? splitPlateForDisplay(row.plate_number)
        : null
  if (split)
    return (
      <span
        dir="ltr"
        className="inline-flex h-[26px] items-stretch overflow-hidden rounded-[5px] border-[1.5px] border-border bg-bg text-[12px] font-bold"
      >
        <span className="flex items-center px-2">{split.digits}</span>
        <span className="w-px bg-border" aria-hidden="true" />
        {/* Latin plate letters, spaced (never Arabic text). */}
        <span className="flex items-center px-2 tracking-[0.18em]">
          {split.letters}
        </span>
      </span>
    )
  const text = row.plate_number || row.chassis_number
  if (!text) return null
  return (
    <bdi
      dir="ltr"
      className="inline-flex h-[26px] max-w-full items-center truncate rounded-[5px] border border-border px-2 text-[11px] text-muted"
    >
      {text}
    </bdi>
  )
}

function TypeLine({
  row,
  previousCode,
}: {
  row: Equipment
  previousCode: boolean
}) {
  const { t } = useI18n()
  return (
    <span className="flex min-w-0 flex-wrap items-center gap-1.5">
      <bdi className="min-w-0 break-words text-[13px] font-normal leading-snug">
        {row.type}
      </bdi>
      <EquipmentNewBadge isNew={row.equipment_is_new} />
      {previousCode && (
        <Badge tone="neutral" size="sm">
          {t('previousCodeBadge')}
        </Badge>
      )}
    </span>
  )
}

/** A state too long for its column wraps inside it instead of running over
 *  the owner beside it. */
const STATE_WRAP = 'max-w-full !shrink !whitespace-normal'

function StateCell({ row, wrap }: { row: Equipment; wrap?: boolean }) {
  const { t } = useI18n()
  const className = wrap ? STATE_WRAP : undefined
  return row.status === 'sold' ? (
    <Badge tone="neutral" size="sm" className={className}>
      {t('equipmentStatusSold')}
    </Badge>
  ) : (
    <EquipmentStateBadge
      size="sm"
      state={row.equipment_state}
      assetStatus={row.status}
      className={className}
    />
  )
}

function OwnerCell({ row, className }: { row: Equipment; className?: string }) {
  const { t } = useI18n()
  const supplier = row.ownership_status === EXTERNAL_OWNER
  const Icon = supplier ? Building2 : User
  return (
    <span className={cn('flex min-w-0 items-center gap-1.5', className)}>
      <Icon size={13} className="shrink-0 text-muted" aria-hidden="true" />
      <bdi className="min-w-0 break-words leading-snug">
        {supplier && row.lessor?.name
          ? row.lessor.name
          : t(ownershipBadge(row.ownership_status).key)}
      </bdi>
    </span>
  )
}

/** The documents of one unit: the ring with «N منتهي» and its tooltip, «معدة
 *  مورد / بدون مستندات» for «مالك اخر», «—» without a summary row. */
function DocsCell({
  row,
  docs,
  size,
  withTip,
}: {
  row: Equipment
  docs: EquipmentListDocs
  size: number
  /** The rows' tooltip; the card (a link as a whole) shows the ring alone. */
  withTip: boolean
}) {
  const { t } = useI18n()
  if (row.ownership_status === EXTERNAL_OWNER)
    return (
      <span className="flex flex-col text-[12px] leading-tight text-placeholder">
        <span>{t('eqListSupplierUnit')}</span>
        <span className="text-[11px]">{t('eqListNoDocs')}</span>
      </span>
    )
  const summary = docs.summaries?.get(row.id)
  if (!summary || summary.required_count <= 0)
    return <span className="text-muted">—</span>
  const ring = (
    <>
      <DocsRing
        required={summary.required_count}
        uploaded={summary.uploaded_count}
        expired={summary.expired_count}
        expiring={summary.expiring_count}
        size={size}
      />
      {(summary.expired_count > 0 || summary.expiring_count > 0) && (
        <span
          className={cn(
            'flex flex-col font-medium leading-snug',
            size > 40 ? 'text-[11px]' : 'text-[12px]',
          )}
        >
          {summary.expired_count > 0 && (
            <span className="text-danger">
              {t('eqListDocsExpired').replace(
                '{count}',
                String(summary.expired_count),
              )}
            </span>
          )}
          {summary.expiring_count > 0 && (
            <span className="text-warning">
              {t('eqListDocsExpiring').replace(
                '{count}',
                String(summary.expiring_count),
              )}
            </span>
          )}
        </span>
      )}
    </>
  )
  const layout = size > 40 ? 'flex-col gap-1' : 'gap-2.5'
  if (!withTip)
    return <span className={cn('flex items-center', layout)}>{ring}</span>
  const entry = docs.requirements(row.id)
  const tip: ReactNode =
    entry === undefined ? (
      <span className="text-muted">{t('eqListDocsLoading')}</span>
    ) : entry === 'error' ? (
      <span className="text-danger">{t('eqDocErrLoadFailed')}</span>
    ) : (
      <DocsTip rows={entry} />
    )
  const want = () => docs.onWantRequirements(row.id)
  return (
    // DocsTip is 22rem wide: the bubble's 256 px cap is lifted for it alone,
    // and kept inside a phone screen (owner 2026-12-22).
    <Tooltip
      content={tip}
      side="bottom"
      delayDuration={150}
      maxWidthClassName="max-w-[min(24rem,calc(100vw-2rem))]"
    >
      <span
        tabIndex={0}
        onPointerEnter={want}
        onFocus={want}
        className={cn(
          'flex cursor-default items-center rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring',
          layout,
        )}
      >
        {ring}
      </span>
    </Tooltip>
  )
}

/** One template for the header and every row, after the code square: unit
 *  type, plate, state, owner, [documents], last updated, open. */
function rowCols(withDocs: boolean) {
  return cn(
    'grid items-center gap-4 px-4',
    withDocs
      ? 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,0.7fr)_28px]'
      : 'grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.4fr)_minmax(0,0.7fr)_28px]',
  )
}

function RowHeader({ withDocs }: { withDocs: boolean }) {
  const { t } = useI18n()
  return (
    <div className="flex text-[12px] text-muted" aria-hidden="true">
      <span className="w-24 shrink-0" />
      <div className={cn(rowCols(withDocs), 'flex-1')}>
        <span>{t('eqListColUnit')}</span>
        <span>{t('eqListColPlate')}</span>
        <span>{t('eqListColState')}</span>
        <span>{t('eqListColOwner')}</span>
        {withDocs && <span>{t('eqListColDocs')}</span>}
        <span>{t('updatedAt')}</span>
        <span />
      </div>
    </div>
  )
}

function UnitRow({
  row,
  docs,
  previousCode,
}: {
  row: Equipment
  docs: EquipmentListDocs | null
  previousCode: boolean
}) {
  const { t } = useI18n()
  const colors = stateColors(row)
  return (
    <li className="flex min-h-16 overflow-hidden rounded-xl border bg-bg transition-colors hover:bg-surface">
      <span
        className="flex w-24 shrink-0 flex-col items-center justify-center gap-0.5 px-1 py-2"
        style={{ backgroundColor: colors.fill }}
      >
        <bdi
          dir="ltr"
          className="max-w-full break-all text-center text-[15px] font-bold leading-tight"
        >
          {row.code}
        </bdi>
      </span>
      <span className={cn(rowCols(docs !== null), 'flex-1 py-2')}>
        <TypeLine row={row} previousCode={previousCode} />
        <span className="min-w-0">
          <Plate row={row} />
        </span>
        <span className="min-w-0">
          <StateCell row={row} wrap />
        </span>
        <OwnerCell row={row} className="text-[13px]" />
        {docs && (
          <span className="flex items-center">
            <DocsCell row={row} docs={docs} size={36} withTip />
          </span>
        )}
        <span className="text-[12px] text-muted">
          <RelativeTime value={row.updated_at} />
        </span>
        <AppLink
          href={equipmentHref(row.id)}
          aria-label={`${t('eqListOpenUnit')} ${row.code}`}
          title={t('eqListOpenUnit')}
          className={buttonClasses({
            variant: 'primary',
            size: 'sm',
            iconOnly: true,
          })}
        >
          <ArrowUpLeft
            size={15}
            className="ltr:-scale-x-100"
            aria-hidden="true"
          />
        </AppLink>
      </span>
    </li>
  )
}

function UnitCard({
  row,
  docs,
  previousCode,
}: {
  row: Equipment
  docs: EquipmentListDocs | null
  previousCode: boolean
}) {
  const colors = stateColors(row)
  return (
    <li className="min-w-0">
      <AppLink
        href={equipmentHref(row.id)}
        className="flex min-h-[112px] overflow-hidden rounded-[14px] border bg-bg transition-shadow hover:shadow-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <span
          className="flex w-[88px] shrink-0 flex-col items-center justify-center gap-1.5 px-1"
          style={{ backgroundColor: colors.fill }}
        >
          <Truck
            size={24}
            style={{ color: colors.stroke }}
            aria-hidden="true"
          />
          <bdi
            dir="ltr"
            className="max-w-full break-all text-center text-[14px] font-bold leading-tight"
          >
            {row.code}
          </bdi>
        </span>
        <span className="flex min-w-0 flex-1 flex-col justify-center gap-2 px-3 py-3.5">
          <TypeLine row={row} previousCode={previousCode} />
          <span className="flex flex-wrap items-center gap-2">
            <Plate row={row} />
            <StateCell row={row} />
          </span>
          <OwnerCell row={row} className="text-[12px] text-muted" />
        </span>
        {docs && (
          <span className="flex w-[84px] shrink-0 flex-col items-center justify-center gap-1 px-1 text-center">
            <DocsCell row={row} docs={docs} size={48} withTip={false} />
          </span>
        )}
      </AppLink>
    </li>
  )
}

/** Full rows from 1360 px, the cards below that width. */
export function EquipmentListRows({
  rows,
  docs,
  previousCodeMatchIds,
}: EquipmentListRowsProps) {
  const { t } = useI18n()
  return (
    <>
      <div className="hidden space-y-2 min-[1360px]:block">
        <RowHeader withDocs={docs !== null} />
        <ul className="space-y-2" aria-label={t('eqListTitle')}>
          {rows.map((row) => (
            <UnitRow
              key={row.id}
              row={row}
              docs={docs}
              previousCode={previousCodeMatchIds?.has(row.id) ?? false}
            />
          ))}
        </ul>
      </div>
      <ul
        className="grid gap-4 lg:grid-cols-2 min-[1360px]:hidden"
        aria-label={t('eqListTitle')}
      >
        {rows.map((row) => (
          <UnitCard
            key={row.id}
            row={row}
            docs={docs}
            previousCode={previousCodeMatchIds?.has(row.id) ?? false}
          />
        ))}
      </ul>
    </>
  )
}
