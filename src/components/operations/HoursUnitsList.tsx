import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import { Save } from 'lucide-react'
import { CardMonthStateBadge } from '@/components/sales/CardMonthCells'
import {
  UnitWideCard,
  UnitWideCardSkeleton,
  UnitWideCardsHead,
} from '@/components/sales/UnitWideCard'
import { Button, Input, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { companyProjectNames } from '@/lib/companyProject'
import { cardVisitState } from '@/lib/operationsCards'
import { rentalContractHref, rentalUnitsWords } from '@/lib/rentalContracts'
import {
  cardMonthState,
  formatDaysText,
  isValidCardMonthDays,
  isValidCardMonthHours,
  monthLabel,
  type MonthKey,
} from '@/lib/sales'
import type { CardMonthSlotRow } from '@/lib/salesData'

/** What is typed for one slot of the month. */
/** The figure a unit's month takes, by its price unit: a unit priced per
 *  day or per week takes DAYS, per hour or per month (and one with no price
 *  unit yet) takes HOURS — the figure its due is computed from. */
export function hoursRowTakesDays(row: CardMonthSlotRow): boolean {
  const unit = row.supplier_rate_unit ?? row.client_rate_unit
  return unit === 'day' || unit === 'week'
}

export interface HoursDraft {
  hours: string
  days: string
  note: string
}

/** The short owner names of a unit that is not a supplier's. */
const OWNER_LABEL: Readonly<Record<string, TranslationKey>> = {
  alazani: 'equipmentCardOwned',
  takween: 'adminHomeOwnerTakween',
  third_party_f: 'adminHomeOwnerThirdPartyF',
  third_party_partnership_b: 'adminHomeOwnerThirdPartyB',
}

/** The widths the card's end block and the header row share. */
const HOURS_COL = 'lg:w-24 lg:shrink-0'
const NOTE_COL = 'xl:w-44 xl:shrink-0'
const STATE_COL = 'lg:w-16 lg:shrink-0'
const END_ROW =
  'flex flex-wrap items-start gap-x-3 gap-y-2 lg:flex-nowrap lg:items-center'

export interface HoursUnitsListProps {
  rows: readonly CardMonthSlotRow[]
  loading?: boolean
  month: MonthKey
  /** The current Saudi month: decides «جاري» for a month not yet recorded. */
  currentMonth: MonthKey
  canManage: boolean
  /** The value of a slot's fields: the typed draft or the stored one. */
  draftOf: (row: CardMonthSlotRow) => HoursDraft
  onDraft: (row: CardMonthSlotRow, patch: Partial<HoursDraft>) => void
  changedCount: number
  hasInvalid: boolean
  saving?: boolean
  onSave: () => void
  onClear: () => void
  hasTyped: boolean
  /** The notices (save error, invalid rows) above the cards. */
  notices?: ReactNode
  onOpenCard?: (cardId: string) => void
  onOpenSupplierPo?: (poId: string) => void
  onOpenContract?: (contractId: string) => void
}

/**
 * «ساعات التشغيل» (/operations/hours), PRESENTATIONAL: the header row and
 * one wide card per unit of the chosen project and month, with the hours,
 * the days, the note and the month state typed inline, and the sticky save
 * bar. No money anywhere on this page. State and handlers come from the
 * container (`OperationsHoursScreen`).
 */
export function HoursUnitsList(props: HoursUnitsListProps) {
  const {
    rows,
    loading = false,
    canManage,
    changedCount,
    hasInvalid,
    saving = false,
    onSave,
    onClear,
    hasTyped,
    notices,
  } = props
  const { t, lang } = useI18n()

  return (
    <div className="space-y-4">
      {notices}
      <div className="space-y-2">
        <UnitWideCardsHead
          end={
            <span className={END_ROW}>
              <span className={HOURS_COL}>{t('opsHoursHeadAmount')}</span>
              <span className={cn('hidden', NOTE_COL, 'xl:block')}>
                {t('cardMonthNote')}
              </span>
              <span className={STATE_COL}>{t('opsHoursHeadState')}</span>
            </span>
          }
        />
        {loading
          ? Array.from({ length: 6 }, (_, index) => (
              <UnitWideCardSkeleton
                key={index}
                end={
                  <span
                    className={cn('h-9 w-full lg:w-[19rem]')}
                    aria-hidden="true"
                  />
                }
              />
            ))
          : rows.map((row) => (
              <HoursUnitCard key={row.slot_id} row={row} {...props} />
            ))}
      </div>

      {canManage && !loading && rows.length > 0 && (
        <div
          className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t bg-bg px-4 pt-3"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <Button
            variant="primary"
            className="h-11"
            icon={<Save size={16} aria-hidden="true" />}
            disabled={changedCount === 0 || hasInvalid}
            loading={saving}
            onClick={onSave}
          >
            {changedCount === 0
              ? t('save')
              : t('opsHoursSave').replace(
                  '{units}',
                  rentalUnitsWords(changedCount, lang),
                )}
          </Button>
          <Button
            variant="ghost"
            className="h-11"
            onClick={onClear}
            disabled={saving || !hasTyped}
          >
            {t('cardMonthClear')}
          </Button>
          {changedCount > 0 && (
            <span className="ms-auto text-xs text-muted">
              {t('opsHoursUnsaved').replace(
                '{units}',
                rentalUnitsWords(changedCount, lang),
              )}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

/** A field of the end block: its label (named by the header row from `lg`,
 *  so shown on smaller screens only) over its control. */
function EndField({
  label,
  className,
  alwaysLabel = false,
  children,
}: {
  label: string
  className?: string
  /** Keep the label visible on wide screens too (the figure's unit). */
  alwaysLabel?: boolean
  children: ReactNode
}) {
  return (
    <label className={cn('flex min-w-0 flex-col gap-1 text-xs', className)}>
      <span className={cn('text-muted', !alwaysLabel && 'lg:sr-only')}>
        {label}
      </span>
      {children}
    </label>
  )
}

function HoursUnitCard({
  row,
  month,
  currentMonth,
  canManage,
  draftOf,
  onDraft,
  onOpenCard,
  onOpenSupplierPo,
  onOpenContract,
}: HoursUnitsListProps & { row: CardMonthSlotRow }) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const cardHref = `/sales/cards/${row.card_id}`
  const draft = draftOf(row)
  const code = row.equipment_code ?? ''

  const { company, project } = companyProjectNames(lang, row)
  const place = [company, project].filter(Boolean).join(' · ') || null
  const status = row.equipment_ownership_status
  // The slot row carries no lessor's name: a supplier's unit leaves it empty.
  const supplierName =
    status && OWNER_LABEL[status] ? t(OWNER_LABEL[status]) : ''

  const hoursInvalid =
    draft.hours.trim() !== '' && !isValidCardMonthHours(draft.hours)
  const daysInvalid =
    draft.days.trim() !== '' && !isValidCardMonthDays(draft.days)
  const presence = row.presence_days
  const takesDays = hoursRowTakesDays(row)
  const differs =
    takesDays &&
    presence !== null &&
    presence !== undefined &&
    draft.days.trim() !== String(presence)
  const label = (key: TranslationKey) => `${t(key)} ${code}`

  return (
    <UnitWideCard
      href={cardHref}
      onOpen={() =>
        onOpenCard ? onOpenCard(row.card_id) : router.push(cardHref)
      }
      unit={{
        code: row.equipment_code,
        type: row.equipment_type,
        plate: row.equipment_plate_number,
        chassis: row.equipment_chassis_number,
        companyNumber: row.contractor_equipment_code,
      }}
      place={place}
      visit={cardVisitState(row)}
      entryAt={row.entry_at}
      exitAt={row.exit_at}
      supplierName={supplierName}
      owned={status === 'alazani'}
      supplierPo={
        row.supplier_po_number
          ? {
              number: row.supplier_po_number,
              href: row.supplier_po_id
                ? `/purchasing/${row.supplier_po_id}`
                : undefined,
              onNavigate:
                onOpenSupplierPo && row.supplier_po_id
                  ? () => onOpenSupplierPo(row.supplier_po_id!)
                  : undefined,
            }
          : null
      }
      contract={
        row.client_po_number
          ? {
              number: row.client_po_number,
              href: row.client_po_id
                ? rentalContractHref(row.client_po_id)
                : undefined,
              onNavigate:
                onOpenContract && row.client_po_id
                  ? () => onOpenContract(row.client_po_id!)
                  : undefined,
            }
          : null
      }
      badge={<CardMonthStateBadge state={cardMonthState(row, currentMonth)} />}
      end={
        <div className={cn(END_ROW, 'border-t pt-2 lg:border-t-0 lg:pt-0')}>
          {!takesDays && (
            <EndField
              label={t('cardMonthHours')}
              alwaysLabel
              className={cn('w-24', HOURS_COL)}
            >
              {canManage ? (
                <Input
                  type="number"
                  inputMode="decimal"
                  dir="ltr"
                  min={0}
                  max={9999}
                  step={1}
                  aria-label={`${label('cardMonthHours')} · ${monthLabel(month, lang)}`}
                  value={draft.hours}
                  onChange={(event) =>
                    onDraft(row, { hours: event.target.value })
                  }
                  placeholder={row.recorded ? String(row.hours) : '0'}
                  invalid={hoursInvalid}
                  className="text-end tabular-nums"
                />
              ) : (
                <ReadValue value={row.recorded ? row.hours : null} />
              )}
            </EndField>
          )}
          {takesDays && (
            <EndField
              label={t('cardMonthDays')}
              alwaysLabel
              className={cn('w-24', HOURS_COL)}
            >
              {canManage ? (
                <Input
                  type="number"
                  inputMode="decimal"
                  dir="ltr"
                  min={0}
                  max={31}
                  step={1}
                  aria-label={`${label('cardMonthDays')} · ${monthLabel(month, lang)}`}
                  value={draft.days}
                  onChange={(event) =>
                    onDraft(row, { days: event.target.value })
                  }
                  placeholder={
                    presence !== null && presence !== undefined
                      ? String(presence)
                      : '0'
                  }
                  invalid={daysInvalid}
                  className="text-end tabular-nums"
                />
              ) : (
                <ReadValue value={row.recorded ? row.days : null} />
              )}
              {differs && (
                <span className="text-xs text-muted">
                  {t('cardMonthPresenceDays').replace(
                    '{days}',
                    formatDaysText(presence, lang),
                  )}
                </span>
              )}
            </EndField>
          )}
          <EndField
            label={t('cardMonthNote')}
            className={cn(
              'min-w-0 flex-1 basis-40 lg:hidden xl:flex xl:flex-none xl:basis-auto',
              NOTE_COL,
            )}
          >
            {canManage ? (
              <Input
                aria-label={label('cardMonthNote')}
                value={draft.note}
                onChange={(event) => onDraft(row, { note: event.target.value })}
                placeholder={t('cardMonthNotePlaceholder')}
                maxLength={500}
              />
            ) : (
              <span className="text-xs text-muted">{row.note ?? '—'}</span>
            )}
          </EndField>
          <span className={cn('hidden lg:inline-flex', STATE_COL)}>
            <CardMonthStateBadge state={cardMonthState(row, currentMonth)} />
          </span>
        </div>
      }
    />
  )
}

/** A stored number without a field (a reader without `sales.manage`). */
function ReadValue({ value }: { value: number | string | null }) {
  return value === null ? (
    <span className="text-muted">—</span>
  ) : (
    <bdi dir="ltr" className="tabular-nums text-[13px]">
      {value}
    </bdi>
  )
}
