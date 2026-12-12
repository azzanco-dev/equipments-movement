import { useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  Receipt,
  RotateCcw,
  X,
} from 'lucide-react'
import { SalePrice } from '@/components/sales/SalePrice'
import { AppLink, Button, Checkbox, Input, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  HOURS_ACTION_LABEL,
  slotCounts,
  slotSelectable,
  unitsNoun,
  type HoursAction,
  type HoursHubDraft,
  type HoursSlotRow,
} from '@/lib/operationsHours'
import type { HoursMonthInvoice } from '@/lib/operationsHoursData'
import { rentalUnitsWords } from '@/lib/rentalContracts'
import { monthLabel, monthNameOf, type MonthKey } from '@/lib/sales'
import { HoursProgressBar } from './HoursProgressBar'
import { HoursProjectPanelSkeleton } from './HoursSkeletons'
import {
  HoursUnitRow,
  HoursUnitsHead,
  moveFigureFocus,
  withLtr,
} from './HoursUnitRow'

/** The units a phone shows before «عرض N معدة اخرى». */
export const PHONE_UNITS_PREVIEW = 10

/** The multi-select of the units (owner 2026-12-08, «اختيار متعدد للمعدات
 *  في الساعات»): the selected card ids, held by the screen, and the bulk
 *  actions with the number of selected units each acts on. */
export interface HoursSelection {
  selected: ReadonlySet<string>
  onToggle: (row: HoursSlotRow, checked: boolean) => void
  onToggleAll: (checked: boolean) => void
  onClear: () => void
  /** null = the user may not do it (no button). */
  submitCount: number | null
  approveCount: number | null
  returnCount: number | null
  onSubmit: () => void
  onApprove: () => void
  onReturn: () => void
  /** «اصدار فاتورة» (0236, `sales.manage`): the selected months ready for
   *  invoicing and the «فاتورة جديدة» link with them; null count = no
   *  button. */
  invoiceCount: number | null
  invoiceHref: string | null
  /** A bulk action is running. */
  busy: boolean
}

export interface HoursProjectPanelProps {
  companyName: string
  projectName: string
  /** The project's English name, shown beside the heading on the Arabic
   *  page (owner 2026-12-12, «اضف جنب اسم المشروع, اسم المشروع
   *  بالانقليزي»); null when the project has none. */
  projectNameEn?: string | null
  month: MonthKey
  rows: readonly HoursSlotRow[]
  loading?: boolean
  /** The standard hours field (typed, or the stored / suggested number). */
  standardHours: string
  onStandardHours: (value: string) => void
  standardInvalid: boolean
  /** The standard hours the dues use now (null while invalid). */
  standardValue: number | null
  canManage: boolean
  canApprove: boolean
  draftOf: (row: HoursSlotRow) => HoursHubDraft
  onDraft: (row: HoursSlotRow, patch: Partial<HoursHubDraft>) => void
  isDirty: (row: HoursSlotRow) => boolean
  isInvalid: (row: HoursSlotRow) => boolean
  busyCardId: string | null
  onAction: (action: HoursAction, row: HoursSlotRow) => void
  /** The rows (and the standard hours) «حفظ N» writes. */
  changedCount: number
  /** Something to save: changed rows or a changed standard hours. */
  canSave: boolean
  saving: boolean
  onSave: () => void
  onSaveNext: (() => void) | null
  /** Σ client_due_total of the recorded rows. */
  writtenDue: number
  /** The save error and the invalid rows, above the rows. */
  notices?: ReactNode
  /** The unit a search by equipment opened, marked for a moment. */
  highlightCardId?: string | null
  /** The multi-select; null when the user can neither send nor approve. */
  selection?: HoursSelection | null
  /** The sales invoice of an invoiced month (0236). */
  invoiceOf?: (row: HoursSlotRow) => HoursMonthInvoice | null
  /** «اصدار فاتورة» of one row, or null. */
  invoiceHrefOf?: (row: HoursSlotRow) => string | null
}

/**
 * The project panel of the hours hub (the frame «ورقة الادخال»): the
 * project's head, the month's standard hours, the three-colour progress
 * with its legend, the header row and one row per unit, then the footer
 * «حفظ N» / «حفظ والانتقال للمشروع التالي» / «مستحق العميل للساعات المقيّدة».
 * From `lg` the card is at most as tall as the room the page gives it and
 * its units scroll inside it, the header row staying on top (owner
 * 2026-12-08: the page itself does not scroll).
 */
export function HoursProjectPanel(props: HoursProjectPanelProps) {
  const {
    companyName,
    projectName,
    projectNameEn = null,
    month,
    rows,
    loading = false,
    standardHours,
    onStandardHours,
    standardInvalid,
    standardValue,
    canManage,
    canApprove,
    draftOf,
    onDraft,
    isDirty,
    isInvalid,
    busyCardId,
    onAction,
    changedCount,
    canSave,
    saving,
    onSave,
    onSaveNext,
    writtenDue,
    notices,
    highlightCardId = null,
    selection = null,
    invoiceOf,
    invoiceHrefOf,
  } = props
  const { t, lang } = useI18n()
  const [allOnPhone, setAllOnPhone] = useState(false)
  const counts = slotCounts(rows)
  const monthName = monthNameOf(month, lang)
  const hiddenOnPhone = Math.max(0, rows.length - PHONE_UNITS_PREVIEW)
  // A unit found by the search: brought into view once (past the phone's
  // first ten, the rest open first).
  const highlightIndex = highlightCardId
    ? rows.findIndex((row) => row.card_id === highlightCardId)
    : -1
  const scrolledTo = useRef<string | null>(null)
  useEffect(() => {
    if (!highlightCardId) {
      scrolledTo.current = null
      return
    }
    if (loading || highlightIndex < 0 || scrolledTo.current === highlightCardId)
      return
    if (highlightIndex >= PHONE_UNITS_PREVIEW && !allOnPhone) {
      setAllOnPhone(true)
      return
    }
    const element = document.querySelector(
      `[data-hours-card="${CSS.escape(highlightCardId)}"]`,
    )
    if (!element) return
    scrolledTo.current = highlightCardId
    element.scrollIntoView({ block: 'center' })
  }, [highlightCardId, highlightIndex, loading, allOnPhone])

  const legend = [
    { key: 'opsHubLegendWritten', value: counts.written, dot: 'bg-info' },
    { key: 'opsHubLegendApproved', value: counts.approved, dot: 'bg-warning' },
    { key: 'opsHubLegendInvoiced', value: counts.invoiced, dot: 'bg-success' },
  ] as const

  // The select-all box: checked when every selectable unit is selected,
  // mixed when some are (read as such by screen readers).
  const selectableRows = rows.filter(slotSelectable)
  const selectedCount = selection
    ? selectableRows.filter((row) => selection.selected.has(row.card_id)).length
    : 0
  const allSelected =
    selectableRows.length > 0 && selectedCount === selectableRows.length
  const bulkBusy = selection?.busy ?? false
  const selectAllBox = (label?: string) =>
    selection ? (
      <Checkbox
        aria-label={label ? undefined : t('opsHubSelectAll')}
        label={label}
        checked={
          allSelected ? true : selectedCount > 0 ? 'indeterminate' : false
        }
        disabled={saving || bulkBusy || selectableRows.length === 0}
        onCheckedChange={(checked) => selection.onToggleAll(checked === true)}
      />
    ) : null
  const bulkButton = (
    count: number | null,
    label: string,
    icon: ReactNode,
    onClick: () => void,
  ) =>
    count === null ? null : (
      <Button
        variant="outline"
        icon={icon}
        disabled={count === 0 || saving || bulkBusy}
        onClick={onClick}
      >
        <span className="whitespace-nowrap">
          {label} <bdi dir="ltr">({count})</bdi>
        </span>
      </Button>
    )

  // The whole panel as a skeleton while its units load, also on a change of
  // project or month (owner 2026-12-07, «skeleton loading»).
  if (loading) return <HoursProjectPanelSkeleton />

  // The English name beside the Arabic heading; the English page already
  // shows it as the heading.
  const englishName = projectNameEn?.trim() ?? ''
  const secondName =
    lang === 'ar' && englishName && englishName !== projectName.trim()
      ? englishName
      : null

  return (
    <div className="flex flex-col gap-4 rounded-xl border bg-bg p-4 lg:max-h-full lg:min-h-0">
      {/* The head. */}
      <div className="flex flex-col items-start gap-0.5">
        <span className="text-xs text-muted">{companyName}</span>
        <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <h2 className="text-lg font-bold text-fg">{projectName}</h2>
          {secondName && (
            <bdi
              dir="ltr"
              lang="en"
              className="break-words text-sm font-medium text-muted"
            >
              {secondName}
            </bdi>
          )}
        </div>
        <span className="text-xs text-muted">
          {t('opsHubPanelMeta')
            .replace('{units}', rentalUnitsWords(rows.length, lang))
            .replace('{month}', monthLabel(month, lang))}
        </span>
      </div>

      {/* The month's standard hours. */}
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <label
            htmlFor="hours-standard"
            className="text-xs font-medium text-fg"
          >
            {t('opsHubStandardLabel').replace('{month}', monthName)}
          </label>
          <Input
            id="hours-standard"
            size="sm"
            type="text"
            inputMode="numeric"
            dir="ltr"
            value={standardHours}
            disabled={!canManage || saving}
            invalid={standardInvalid}
            onChange={(event) => onStandardHours(event.target.value)}
            className="h-10 w-[60px] text-end text-base tabular-nums md:h-7 md:text-sm"
          />
          <span className="text-xs text-muted">{t('opsHubUnitHour')}</span>
          <span
            aria-hidden="true"
            className="hidden h-1 w-1 rounded-full bg-placeholder md:inline-block"
          />
          <span className="w-full text-xs text-muted md:w-auto">
            {t('opsHubStandardHint')}
          </span>
        </div>
        {standardInvalid && (
          <span className="text-xs text-danger">
            {t('opsHubStandardInvalid')}
          </span>
        )}
      </div>

      {/* The progress and its legend. */}
      <div className="hidden flex-col gap-2 md:flex">
        <HoursProgressBar {...counts} />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          <span className="font-medium text-fg">
            <bdi dir="ltr">{counts.units}</bdi> {unitsNoun(counts.units, lang)}
          </span>
          {legend.map((item) => (
            <span
              key={item.key}
              className="inline-flex items-center gap-1 text-muted"
            >
              <span
                aria-hidden="true"
                className={cn('h-2 w-2 rounded-full', item.dot)}
              />
              <bdi dir="ltr">{item.value}</bdi> {t(item.key)}
            </span>
          ))}
        </div>
      </div>

      {notices}

      {/* The units: from `lg` they scroll here, inside the card (the
          side padding keeps a row's focus ring from being clipped, the
          scroll padding keeps a focused row clear of the header row). */}
      <div
        className="flex flex-col gap-2 lg:-mx-1 lg:min-h-0 lg:overflow-y-auto lg:px-1 xl:scroll-pt-8"
        onKeyDown={moveFigureFocus}
      >
        <HoursUnitsHead
          className="sticky top-0 z-[1] -mb-2 bg-bg pb-2"
          selectAll={selectAllBox()}
        />
        {selection && rows.length > 0 && (
          <div className="flex items-center xl:hidden">
            {selectAllBox(t('opsHubSelectAll'))}
          </div>
        )}
        {rows.map((row, index) => (
          <div
            key={row.slot_id}
            className={cn(
              !allOnPhone && index >= PHONE_UNITS_PREVIEW && 'hidden md:block',
            )}
          >
            <HoursUnitRow
              row={row}
              draft={draftOf(row)}
              onDraft={onDraft}
              month={month}
              standardHours={standardValue}
              canManage={canManage}
              canApprove={canApprove}
              dirty={isDirty(row)}
              invalid={isInvalid(row)}
              busy={saving || bulkBusy || busyCardId === row.card_id}
              onAction={onAction}
              highlighted={highlightCardId === row.card_id}
              invoice={invoiceOf ? invoiceOf(row) : null}
              invoiceHref={invoiceHrefOf ? invoiceHrefOf(row) : null}
              selection={
                selection
                  ? {
                      checked: selection.selected.has(row.card_id),
                      onChange: selection.onToggle,
                    }
                  : null
              }
            />
          </div>
        ))}
        {hiddenOnPhone > 0 && !allOnPhone && (
          <Button
            variant="ghost"
            size="sm"
            className="self-center md:hidden"
            icon={<ChevronDown size={14} aria-hidden="true" />}
            onClick={() => setAllOnPhone(true)}
          >
            {t('opsHubShowMoreUnits').replace(
              '{units}',
              rentalUnitsWords(hiddenOnPhone, lang),
            )}
          </Button>
        )}
      </div>

      {/* The footer: always in view (owner 2026-12-07, «ما اقدر اعدل
          واحفظ»: in a long project the save sat under the last unit, out
          of sight) — the foot of the card from `lg`, where the units
          scroll above it; sticky at the bottom of the window below. */}
      {rows.length > 0 && (
        <div
          className="sticky bottom-0 z-10 -mx-4 -mb-4 flex flex-col gap-3 rounded-b-xl border-t bg-bg px-4 pt-3"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          {/* The selection line, above the save buttons, while units are
              selected: the count, the bulk actions with how many units
              each acts on, and «الغاء التحديد». */}
          {selection && selectedCount > 0 && (
            <div className="flex flex-col gap-2 rounded-lg bg-surface px-3 py-2 md:flex-row md:flex-wrap md:items-center">
              <span className="text-sm font-medium text-fg">
                {t('opsHubSelected').replace(
                  '{units}',
                  rentalUnitsWords(selectedCount, lang, 'nominative'),
                )}
              </span>
              <div className="grid grid-cols-1 gap-2 sm:flex sm:flex-wrap sm:items-center">
                {bulkButton(
                  selection.submitCount,
                  t(HOURS_ACTION_LABEL.submit),
                  <ArrowUp size={14} aria-hidden="true" />,
                  selection.onSubmit,
                )}
                {bulkButton(
                  selection.approveCount,
                  t(HOURS_ACTION_LABEL.approve),
                  <Check size={14} aria-hidden="true" />,
                  selection.onApprove,
                )}
                {bulkButton(
                  selection.returnCount,
                  t(HOURS_ACTION_LABEL.return),
                  <RotateCcw size={14} aria-hidden="true" />,
                  selection.onReturn,
                )}
                {selection.invoiceCount === null ? null : selection.invoiceHref &&
                  selection.invoiceCount > 0 &&
                  !saving &&
                  !bulkBusy ? (
                  <Button variant="outline" asChild>
                    <AppLink href={selection.invoiceHref}>
                      <Receipt size={14} aria-hidden="true" />
                      <span className="whitespace-nowrap">
                        {t('salesInvoiceIssue')}{' '}
                        <bdi dir="ltr">({selection.invoiceCount})</bdi>
                      </span>
                    </AppLink>
                  </Button>
                ) : (
                  bulkButton(
                    selection.invoiceCount,
                    t('salesInvoiceIssue'),
                    <Receipt size={14} aria-hidden="true" />,
                    () => {},
                  )
                )}
                <Button
                  variant="ghost"
                  icon={<X size={14} aria-hidden="true" />}
                  disabled={bulkBusy}
                  onClick={selection.onClear}
                >
                  {t('opsHubClearSelection')}
                </Button>
              </div>
            </div>
          )}
          <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div className="order-1 flex items-center justify-between gap-2 md:order-2 md:justify-start">
              <span className="text-xs text-muted">
                {t('opsHubDueWritten')}
              </span>
              <SalePrice
                value={writtenDue}
                className="text-sm font-semibold text-fg"
              />
            </div>
            {canManage && (
              <div className="order-2 grid grid-cols-2 gap-3 md:order-1 md:flex md:items-center">
                <Button
                  variant="primary"
                  className="h-11 md:h-9"
                  icon={<Check size={16} aria-hidden="true" />}
                  disabled={!canSave || standardInvalid || bulkBusy}
                  loading={saving}
                  onClick={onSave}
                >
                  {withLtr(t('opsHubSave'), '{count}', String(changedCount))}
                </Button>
                {onSaveNext && (
                  <Button
                    variant="outline"
                    className="h-11 md:h-9"
                    disabled={saving || standardInvalid || bulkBusy}
                    onClick={onSaveNext}
                  >
                    <span className="md:hidden">{t('opsHubNext')}</span>
                    <span className="hidden md:inline">
                      {t('opsHubSaveNext')}
                    </span>
                    <ChevronLeft
                      size={16}
                      aria-hidden="true"
                      className="ltr:-scale-x-100"
                    />
                  </Button>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
