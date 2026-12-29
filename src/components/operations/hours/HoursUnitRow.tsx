import {
  AlertTriangle,
  ArrowUp,
  Ban,
  BadgePlus,
  Check,
  Info,
  MessageSquareText,
  MoreHorizontal,
  Plus,
  Receipt,
  RotateCcw,
  Truck,
  Unlock,
} from 'lucide-react'
import { useId, type KeyboardEvent, type ReactNode } from 'react'
import { SalePrice } from '@/components/sales/SalePrice'
import { SalesInvoiceNumberBadge } from '@/components/salesInvoices/SalesInvoiceNumberBadge'
import {
  CompanyNumberCopyChip,
  PlateOrChassis,
} from '@/components/sales/UnitIdentityCell'
import {
  AppLink,
  Badge,
  Button,
  Checkbox,
  CopyButton,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  Textarea,
  Tooltip,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  HOURS_ACTION_LABEL,
  HOURS_NOTE_MAX,
  HOURS_STATUS_BADGE,
  dueBreakdown,
  estimateAdditionalAmountDue,
  estimateAdditionalDue,
  estimateDue,
  formatHoursAmount,
  hoursMenuActions,
  hoursPrimaryAction,
  isValidFigure,
  noteTooLong,
  slotAdditionalByAmount,
  slotClearConflict,
  slotClearsHours,
  slotExtraUnpriced,
  slotExtraUnpricedReason,
  slotSelectable,
  slotTakesDays,
  slotVisitMarks,
  toNumber,
  type HoursAction,
  type HoursHubDraft,
  type HoursSlotRow,
} from '@/lib/operationsHours'
import type { ForemanMark } from '@/lib/foremanHoursData'
import {
  allowanceLocked,
  allowanceMenuShown,
  allowancesTotal,
  type MonthAllowance,
} from '@/lib/hoursAllowances'
import type { HoursMonthInvoice } from '@/lib/operationsHoursData'
import { rentalContractHref } from '@/lib/rentalContracts'
import { salesInvoicePath } from '@/lib/salesInvoices'
import type { MonthKey } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'

/** The fixed widths the header row and every unit row share (from `xl`),
 *  so the labels sit over their columns and the inputs and amounts line up
 *  down the list. The unit column takes the rest. */
export const HOURS_COLS = {
  figure: 'xl:w-[84px] xl:shrink-0',
  due: 'xl:w-[140px] xl:shrink-0',
  state: 'xl:w-[140px] xl:shrink-0',
  /** The «…» menu with the note button under it (the row is at least
   *  two lines tall): one 28 px column, so the unit column keeps its room
   *  at 1440 px, where a wider one pushed the row out of its card. */
  menu: 'xl:w-7 xl:shrink-0 [@container(min-width:1130px)]:!w-[60px]',
}

/** The row's card and the header row are containers of the same width, so
 *  what the unit column does follows the room the row really has (the
 *  projects list beside the panel takes 340 px from 1380 px), not the
 *  window. Owner 2026-12-22 («نبغى نقلل ارتفاع الصف, فممكن نوزع البيانات
 *  على اعمدة؟», then «ابنيه مباشرة على اللوكل»): from 930 px the rental
 *  contract and the visit dates stand in a column of their own, and from
 *  1130 px the supplier does too; narrower, the unit column stacks them as
 *  before. 930, not the first 980: inside the page's 1700 px frame, with the
 *  projects list beside the panel, a row is 976 px wide at most, and the two
 *  columns must show there (owner the same day, after the page width went
 *  back to 1700: «ايش بك كنسلت تعديلات صف الساعات؟؟»). At 930 the unit
 *  column still holds the code, the company number and the plate on one
 *  line beside a 148 px contract column. */
export const HOURS_ROW_CONTAINER = '[container-type:inline-size]'

/** The unit area's columns: unit | (supplier) | rental contract. */
export const HOURS_UNIT_GRID =
  '[@container(min-width:930px)]:grid [@container(min-width:930px)]:grid-cols-[minmax(0,1fr)_148px] [@container(min-width:930px)]:items-start [@container(min-width:930px)]:gap-x-3 [@container(min-width:1130px)]:!grid-cols-[minmax(0,1fr)_140px_156px]'

/** Shown only where the supplier has its own column. */
const SUPPLIER_COLUMN_ONLY = 'hidden [@container(min-width:1130px)]:block'

const ACTION_ICON: Readonly<Record<HoursAction, ReactNode>> = {
  submit: <ArrowUp size={14} aria-hidden="true" />,
  approve: <Check size={14} aria-hidden="true" />,
  hold: <Ban size={14} aria-hidden="true" />,
  release: <Unlock size={14} aria-hidden="true" />,
  return: <RotateCcw size={14} aria-hidden="true" />,
  return_foreman: <RotateCcw size={14} aria-hidden="true" />,
}

/** A translated sentence with one value kept left-to-right inside it (a
 *  number, a date, a code), never flipped by the Arabic around it. */
export function withLtr(
  template: string,
  token: string,
  value: string,
): ReactNode {
  const [before, ...rest] = template.split(token)
  if (!rest.length) return template
  return (
    <>
      {before}
      <bdi dir="ltr">{value}</bdi>
      {rest.join(token)}
    </>
  )
}

/**
 * The keyboard of the figure fields (owner 2026-12-07, «التنقل بين الساعات
 * بسهم تحت»): ArrowDown / Enter and ArrowUp move to the SAME column
 * («الاساسي» or «الاضافي») of the next / previous unit that has an enabled,
 * shown field, and select its text. One handler on the list of rows; the
 * fields carry `data-hours-figure` (the column) and `data-hours-layout` (the
 * wide row or the phone card, both rendered, one hidden). Nothing happens at
 * the last / first row; the fields are text, so the arrows change no number.
 */
export function moveFigureFocus(event: KeyboardEvent<HTMLElement>) {
  const target = event.target
  if (!(target instanceof HTMLInputElement)) return
  const kind = target.dataset.hoursFigure
  const layout = target.dataset.hoursLayout
  if (!kind || !layout) return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (event.nativeEvent.isComposing) return
  const step =
    event.key === 'ArrowDown' || event.key === 'Enter'
      ? 1
      : event.key === 'ArrowUp'
        ? -1
        : 0
  if (!step) return
  event.preventDefault()
  const fields = Array.from(
    event.currentTarget.querySelectorAll<HTMLInputElement>(
      `input[data-hours-figure="${kind}"][data-hours-layout="${layout}"]`,
    ),
  )
  for (
    let index = fields.indexOf(target) + step;
    index >= 0 && index < fields.length;
    index += step
  ) {
    const next = fields[index]
    if (next.disabled || next.getClientRects().length === 0) continue
    next.focus()
    next.select()
    return
  }
}

/** The header row over the unit rows (from `xl`); `selectAll` is the
 *  «select all» checkbox over the rows' checkboxes. */
export function HoursUnitsHead({
  className,
  selectAll,
}: {
  className?: string
  selectAll?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <div
      className={cn(
        'hidden px-[15px] text-xs text-muted xl:block',
        HOURS_ROW_CONTAINER,
        className,
      )}
    >
      <div className="flex items-end gap-3">
        <span className="flex min-w-0 flex-1 items-center gap-2 text-start">
          {selectAll}
          <span className={cn('min-w-0 flex-1', HOURS_UNIT_GRID)}>
            <span className="[@container(min-width:930px)]:hidden">
              {t('opsHubHeadUnit')}
            </span>
            <span className="hidden [@container(min-width:930px)]:block">
              {t('equipmentNameLabel')}
            </span>
            <span className={SUPPLIER_COLUMN_ONLY}>{t('supplierFilter')}</span>
            <span className="hidden [@container(min-width:930px)]:block">
              {t('opsCardsContract')}
            </span>
          </span>
        </span>
        <span className={cn('text-start', HOURS_COLS.figure)}>
          {t('opsHubHeadBasic')}
        </span>
        <span className={cn('text-start', HOURS_COLS.figure)}>
          {t('opsHubHeadExtra')}
        </span>
        <span className="w-2 shrink-0" aria-hidden="true" />
        <span className={cn('text-start', HOURS_COLS.due)}>
          {t('opsHubHeadDue')}
        </span>
        <span className={cn('text-start', HOURS_COLS.state)}>
          {t('opsHubHeadState')}
        </span>
        <span className={HOURS_COLS.menu} aria-hidden="true" />
      </div>
    </div>
  )
}

export interface HoursUnitRowProps {
  row: HoursSlotRow
  draft: HoursHubDraft
  onDraft: (row: HoursSlotRow, patch: Partial<HoursHubDraft>) => void
  /** The panel's month. */
  month: MonthKey
  /** The standard hours the panel uses now (typed or stored). */
  standardHours: number | null
  canManage: boolean
  canApprove: boolean
  /** The row has typed changes not saved yet. */
  dirty: boolean
  invalid: boolean
  busy?: boolean
  onAction: (action: HoursAction, row: HoursSlotRow) => void
  /** The sales invoice of an invoiced month (0236): its number replaces
   *  the status word and opens the invoice. */
  invoice?: HoursMonthInvoice | null
  /** «اصدار فاتورة» in the row menu (a ready month, `sales.manage`):
   *  «فاتورة جديدة» with this unit; null = no item. */
  invoiceHref?: string | null
  /** 0251: who of the foremen sent the month, and the reason while it is
   *  back with him. */
  foreman?: ForemanMark | null
  /** Marked for a moment after a search by equipment opened it. */
  highlighted?: boolean
  /** «ربط مع عقد تاجير» in place of «بدون عقد تاجير» (owner 2026-12-22):
   *  opens the rental contracts' link dialog for this unit; null = no
   *  button (the user may not link, `sales.manage`). */
  onLinkContract?: ((row: HoursSlotRow) => void) | null
  /** «البدل» of the month (0296, owner 2026-12-26): each shows as a small
   *  mark with its name and amount, and the due includes them. */
  allowances?: readonly MonthAllowance[] | null
  /** «اضافة بدل» in the row menu and a press on a mark (null = the user may
   *  not write them, `hours.manage`): opens the dialog on a new allowance
   *  (null) or on the one pressed. */
  onAllowance?: ((row: HoursSlotRow, allowance: MonthAllowance | null) => void) | null
  /** The multi-select; null = no checkbox (nothing the user may act on). */
  selection?: {
    checked: boolean
    onChange: (row: HoursSlotRow, checked: boolean) => void
  } | null
}

/**
 * One unit of the project panel (the frame's row): the unit and its rental
 * contract, «الاساسي» and «الاضافي» typed inline (hours, or days for a unit
 * priced per day or week), «المستحق» with its breakdown, the status badge
 * and its action, the row menu and the warning line. A wide row from `xl`,
 * the phone card below it.
 */
export function HoursUnitRow(props: HoursUnitRowProps) {
  const {
    row,
    draft,
    onDraft,
    month,
    standardHours,
    canManage,
    canApprove,
    dirty,
    invalid,
    busy = false,
    onAction,
    highlighted = false,
    selection = null,
    invoice = null,
    invoiceHref = null,
    foreman = null,
    onLinkContract = null,
    allowances = null,
    onAllowance = null,
  } = props
  const { t, lang } = useI18n()
  const fieldId = useId()
  const unpricedId = `${fieldId}-extra-unpriced`
  const code = row.equipment_code ?? '—'
  const takesDays = slotTakesDays(row)
  const unitWord = t(takesDays ? 'opsHubUnitDay' : 'opsHubUnitHour')
  // Owner 2026-12-29 (0308): an extra without its price is typed and saved
  // like any other; the warning under the row says what waits.
  const extraPriced = slotExtraUnpricedReason(row) === null
  const extraUnpriced = slotExtraUnpriced(row, draft)
  const status = row.display_status
  const locked = status === 'invoiced'
  const can = { manage: canManage, approve: canApprove }
  // 0251: a month returned to its foreman waits for him: no «ارسال للمراجعة».
  const backWithForeman = status === 'draft' && Boolean(foreman?.returnReason)
  const primary = backWithForeman ? null : hoursPrimaryAction(status, can)
  const menu = hoursMenuActions(status, can, Boolean(foreman))
  // Owner 2026-12-16 («امكانية اني اشيل الساعات واسوي حفظ»): an emptied
  // basic of a recorded month deletes its hours on save; with an extra above
  // 0 left it is an invalid row.
  const clears = canManage && dirty && slotClearsHours(row, draft)
  const clearConflict = canManage && slotClearConflict(row, draft)

  // The due: the stored one, or an estimate of the typed figures.
  const price =
    row.effective_client_price === null
      ? null
      : Number(row.effective_client_price)
  const priceUnit = row.effective_client_price_unit ?? row.card_rate_unit
  const pct =
    row.client_additional_pct === null
      ? null
      : Number(row.client_additional_pct)
  // 0235: the contract's way — a percentage of the rent or one fixed amount.
  const byAmount = slotAdditionalByAmount(row)
  const extraAmount =
    row.client_additional_amount === null ||
    row.client_additional_amount === undefined ||
    row.client_additional_amount === ''
      ? null
      : Number(row.client_additional_amount)
  let basicDue = row.client_due_basic
  let extraDue = row.client_due_additional
  let shown = row.recorded
  if (dirty && draft.basic.trim() !== '' && !invalid) {
    const std = standardHours ?? row.effective_standard_hours
    basicDue = estimateDue(price, priceUnit, Number(draft.basic), std)
    const typedExtra = draft.extra.trim() ? Number(draft.extra) : 0
    extraDue = byAmount
      ? estimateAdditionalAmountDue(
          extraAmount,
          priceUnit,
          takesDays ? null : typedExtra,
          std,
          takesDays ? typedExtra : null,
        )
      : estimateAdditionalDue(price, priceUnit, typedExtra, std, pct)
    shown = true
  }
  // 0296: the month's allowances are part of the client's due, shown as
  // their own marks under it (never mixed into the basic or the additional).
  const allowanceSum = allowancesTotal(allowances)
  const total =
    basicDue === null
      ? null
      : toNumber(basicDue) + toNumber(extraDue) + (allowanceSum ?? 0)
  const waitsPct = shown && extraDue === null && basicDue !== null
  const breakdown = dueBreakdown({
    unit: priceUnit,
    price: row.effective_client_price,
    basic: basicDue,
    additional: extraDue,
  })

  // The visit dates under the unit: the entry in every month (owner
  // 2026-12-15), and the exit whenever the unit has left — amber inside the shown month
  // (a partial month), muted when it left in another one. Both dates in
  // the site's one look, DD/MM/YYYY; no separator dot, the line may wrap.
  const visitMarks = slotVisitMarks(
    row.entry_at ? saudiDateKey(row.entry_at) : null,
    row.exit_at ? saudiDateKey(row.exit_at) : null,
    month,
  )
  const visitLine =
    visitMarks.entered || visitMarks.exited ? (
      <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-muted">
        {visitMarks.entered && (
          <span>
            {withLtr(t('opsHubEntered'), '{date}', visitMarks.entered)}
          </span>
        )}
        {visitMarks.exited && (
          <span
            className={cn(
              visitMarks.exited.inMonth && 'font-medium text-warning',
            )}
          >
            {withLtr(t('opsHubExited'), '{date}', visitMarks.exited.date)}
          </span>
        )}
      </span>
    ) : null

  const figureInput = (kind: 'basic' | 'extra', layout: 'wide' | 'phone') => {
    const extra = kind === 'extra'
    const disabled = !canManage || locked || busy
    const value = extra ? draft.extra : draft.basic
    const label = `${t(extra ? 'opsHubHeadExtra' : 'opsHubHeadBasic')} ${code}`
    return (
      <Input
        size="sm"
        type="text"
        inputMode="decimal"
        dir="ltr"
        aria-label={label}
        data-hours-figure={kind}
        data-hours-layout={layout}
        enterKeyHint="next"
        value={value}
        disabled={disabled}
        placeholder="0"
        aria-describedby={extra && extraUnpriced ? unpricedId : undefined}
        invalid={
          invalid &&
          (!isValidFigure(extra ? draft.extra : draft.basic, takesDays) ||
            (extra && clearConflict))
        }
        onChange={(event) =>
          onDraft(row, { [kind]: event.target.value } as Partial<HoursHubDraft>)
        }
        className="h-10 w-full text-start text-base tabular-nums xl:h-7 xl:text-sm"
      />
    )
  }

  const basicField = (layout: 'wide' | 'phone') => (
    <div className={cn('flex min-w-0 flex-col gap-[3px]', HOURS_COLS.figure)}>
      <span className="text-xs text-muted xl:sr-only">
        {t('opsHubHeadBasic')}
      </span>
      {figureInput('basic', layout)}
      <span className="text-[11px] text-muted">{unitWord}</span>
    </div>
  )
  const extraField = (layout: 'wide' | 'phone') => (
    <div className={cn('flex min-w-0 flex-col gap-[3px]', HOURS_COLS.figure)}>
      <span className="text-xs text-muted xl:sr-only">
        {t('opsHubHeadExtra')}
      </span>
      {figureInput('extra', layout)}
      {!extraPriced ? (
        <span className="text-[11px] text-warning">{t('opsHubNoPct')}</span>
      ) : (
        <span className="whitespace-nowrap text-[11px] text-muted">
          {t('opsHubNight')} ·{' '}
          {byAmount ? (
            <SalePrice value={extraAmount} />
          ) : (
            <bdi dir="ltr">{formatHoursAmount(row.client_additional_pct)}%</bdi>
          )}
        </span>
      )}
    </div>
  )

  // «البدل» marks (0296): a press opens the allowance for whoever may write
  // it while the month is on no invoice; otherwise they only read.
  const allowanceWritable =
    Boolean(onAllowance) && allowanceMenuShown(row, canManage) && !allowanceLocked(row)
  const allowanceMarks =
    allowances && allowances.length ? (
      <span className="mt-1 flex flex-wrap gap-1">
        {allowances.map((allowance) => {
          const content = (
            <>
              <span className="truncate-safe min-w-0 max-w-[96px]">
                {allowance.name}
              </span>
              <SalePrice value={allowance.amount} className="font-medium" />
            </>
          )
          return allowanceWritable ? (
            <button
              key={allowance.id}
              type="button"
              disabled={busy}
              aria-label={`${t('allowanceMarkEdit').replace('{name}', allowance.name)} ${code}`}
              onClick={() => onAllowance?.(row, allowance)}
              className="inline-flex max-w-full min-h-6 items-center gap-1 rounded-full border bg-bg px-2 text-[11px] text-fg hover:bg-surface-hover focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-50 max-md:min-h-10"
            >
              {content}
            </button>
          ) : (
            <span
              key={allowance.id}
              className="inline-flex max-w-full min-h-6 items-center gap-1 rounded-full bg-surface-hover px-2 text-[11px] text-fg"
            >
              {content}
            </span>
          )
        })}
      </span>
    ) : null

  const due = (
    <div className={cn('flex min-w-0 flex-col gap-0.5', HOURS_COLS.due)}>
      {!shown ? (
        <>
          <span className="text-sm text-muted">—</span>
          <span className="text-[11px] text-muted">
            {t(takesDays ? 'opsHubTypeDays' : 'opsHubTypeHours')}
          </span>
        </>
      ) : total === null ? (
        <>
          <span className="text-sm text-muted">—</span>
          <span className="text-[11px] text-muted">{t('opsHubUnpriced')}</span>
        </>
      ) : (
        <>
          <SalePrice value={total} className="text-sm font-semibold text-fg" />
          {waitsPct ? (
            <span className="text-[11px] text-warning">
              {t('opsHubExtraWaits')}
            </span>
          ) : breakdown?.kind === 'month' ? (
            <span className="whitespace-nowrap text-[11px] text-muted">
              <bdi dir="ltr">{breakdown.price}</bdi> / {t('opsHubPerMonth')}
            </span>
          ) : breakdown?.kind === 'sum' ? (
            <span className="whitespace-nowrap text-[11px] text-muted">
              <bdi dir="ltr">
                {breakdown.additional
                  ? `${breakdown.basic} + ${breakdown.additional}`
                  : breakdown.basic}
              </bdi>
            </span>
          ) : null}
        </>
      )}
      {allowanceMarks}
    </div>
  )

  // An invoiced month shows its invoice number, a link to the invoice, in
  // place of the status word (owner 2026-12-09, «بدال كلمة جاهزة للفوترة,
  // يصير بدالها رقم الفاتورة وقابل انه يضغط عليها ويروح الفاتورة»).
  const badge =
    status === 'invoiced' && invoice ? (
      <AppLink
        href={salesInvoicePath(invoice.id)}
        aria-label={t('salesInvoiceOpenNumber').replace(
          '{number}',
          invoice.number,
        )}
        className="inline-flex rounded hover:underline"
      >
        <SalesInvoiceNumberBadge number={invoice.number} />
      </AppLink>
    ) : (
      <Badge
        size="sm"
        tone={backWithForeman ? 'warning' : HOURS_STATUS_BADGE[status].tone}
      >
        <span className="whitespace-nowrap">
          {t(
            backWithForeman
              ? 'opsHubStatusReturnedToForeman'
              : HOURS_STATUS_BADGE[status].label,
          )}
        </span>
      </Badge>
    )
  // Every action acts on the stored figures: closed while the row has
  // typed changes (a save makes the month ready, 0229).
  const actionDisabled = busy || invalid || dirty
  const actionButton = primary ? (
    <Button
      variant="outline"
      size="sm"
      icon={ACTION_ICON[primary]}
      disabled={actionDisabled}
      onClick={() => onAction(primary, row)}
    >
      <span className="whitespace-nowrap">
        {t(HOURS_ACTION_LABEL[primary])}
      </span>
    </Button>
  ) : null
  // 0251: «كتبها {name}», and the reason while the month is back with him.
  const foremanText = foreman
    ? [
        foreman.enteredByName
          ? t('foremanEnteredBy').replace('{name}', foreman.enteredByName)
          : null,
        backWithForeman ? foreman.returnReason : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : ''
  const heldText =
    status === 'held'
      ? row.hold_note?.trim() ||
        localizedName(lang, row.hold_reason_name_ar, row.hold_reason_name_en)
      : null

  // The note of the month (owner 2026-12-08): part of the row's draft,
  // saved by «حفظ N» with the figures. It needs no figure: a note alone
  // can say why there are no hours (owner 2026-12-08).
  const noteText = draft.note.trim()
  const noteReadOnly = !canManage || locked || busy
  const noteInvalid = noteTooLong(draft.note)
  const noteLabel = t('opsHubNoteButton').replace('{code}', code)
  const noteControl = (layout: 'wide' | 'phone') => {
    const id = `${fieldId}-note-${layout}`
    return (
      <Popover>
        {layout === 'phone' ? (
          // The phone card: a full line that reads the note itself.
          <PopoverTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={noteLabel}
              data-hours-note={row.card_id}
              icon={<MessageSquareText size={16} aria-hidden="true" />}
              className={cn(
                'h-10 w-full justify-start gap-2 px-2 text-start',
                noteInvalid ? 'text-danger' : !noteText && 'text-muted',
              )}
            >
              <span className="min-w-0 truncate">
                {noteText || t('opsHubNoteAdd')}
              </span>
            </Button>
          </PopoverTrigger>
        ) : (
          <Tooltip content={noteText || null}>
            <PopoverTrigger asChild>
              <IconButton
                variant="ghost"
                size="sm"
                label={noteLabel}
                title={noteText ? undefined : noteLabel}
                data-hours-note={row.card_id}
                disabled={noteReadOnly && !noteText}
                className={cn('relative', noteInvalid && 'text-danger')}
                icon={
                  <>
                    <MessageSquareText size={16} aria-hidden="true" />
                    {noteText && (
                      <span
                        aria-hidden="true"
                        className={cn(
                          'absolute end-1 top-1 h-1.5 w-1.5 rounded-full',
                          noteInvalid ? 'bg-danger' : 'bg-info',
                        )}
                      />
                    )}
                  </>
                }
              />
            </PopoverTrigger>
          </Tooltip>
        )}
        <PopoverContent
          align="end"
          className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 p-3"
        >
          <label htmlFor={id} className="text-xs font-medium text-fg">
            {withLtr(t('opsHubNoteLabel'), '{code}', code)}
          </label>
          <Textarea
            id={id}
            rows={3}
            maxLength={HOURS_NOTE_MAX}
            value={draft.note}
            readOnly={noteReadOnly}
            invalid={noteInvalid}
            placeholder={t('cardMonthNotePlaceholder')}
            onChange={(event) => onDraft(row, { note: event.target.value })}
            className="text-base md:text-sm"
          />
          {noteInvalid ? (
            <span className="text-xs text-danger">
              {t('cardMonthNoteTooLong')}
            </span>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-muted">
              <bdi dir="ltr">
                {draft.note.length} / {HOURS_NOTE_MAX}
              </bdi>
            </span>
            <PopoverClose asChild>
              <Button variant="outline" size="sm" className="h-10 md:h-7">
                {t('opsHubNoteDone')}
              </Button>
            </PopoverClose>
          </div>
        </PopoverContent>
      </Popover>
    )
  }

  // On a phone the note line shows only when there is a note to read or
  // the user may write one.
  const phoneNote =
    noteText || !noteReadOnly ? (
      <div className="-my-1.5">{noteControl('phone')}</div>
    ) : null

  // The multi-select checkbox (owner 2026-12-08): an invoiced month cannot
  // be selected.
  const selectLabel = t('opsHubSelectUnit').replace('{code}', code)
  const selectBox = selection ? (
    <Checkbox
      aria-label={selectLabel}
      checked={selection.checked}
      disabled={busy || !slotSelectable(row)}
      onCheckedChange={(checked) => selection.onChange(row, checked === true)}
    />
  ) : null

  const rowMenu = (phonePrimary: boolean) => (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          variant="ghost"
          size="sm"
          label={t('opsHubRowMenu').replace('{code}', code)}
          icon={<MoreHorizontal size={16} aria-hidden="true" />}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {phonePrimary && primary && (
          <DropdownMenuItem
            icon={ACTION_ICON[primary]}
            disabled={actionDisabled}
            onSelect={() => onAction(primary, row)}
          >
            {t(HOURS_ACTION_LABEL[primary])}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem asChild>
          <AppLink href={`/sales/cards/${row.card_id}`}>
            <Truck size={14} aria-hidden="true" />
            {t('opsHubActOpenCard')}
          </AppLink>
        </DropdownMenuItem>
        {invoiceHref &&
          (dirty || busy ? (
            <DropdownMenuItem
              icon={<Receipt size={14} aria-hidden="true" />}
              disabled
            >
              {t('salesInvoiceIssue')}
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem asChild>
              <AppLink
                href={invoiceHref}
                aria-label={t('salesInvoiceIssueFor').replace('{code}', code)}
              >
                <Receipt size={14} aria-hidden="true" />
                {t('salesInvoiceIssue')}
              </AppLink>
            </DropdownMenuItem>
          ))}
        {onAllowance && allowanceMenuShown(row, canManage) && (
          <DropdownMenuItem
            icon={<BadgePlus size={14} aria-hidden="true" />}
            disabled={busy || allowanceLocked(row)}
            aria-label={t('allowanceAddFor').replace('{code}', code)}
            onSelect={() => onAllowance(row, null)}
          >
            {t('allowanceAdd')}
          </DropdownMenuItem>
        )}
        {menu.map((action) => (
          <DropdownMenuItem
            key={action}
            icon={ACTION_ICON[action]}
            disabled={busy || (action !== 'release' && dirty)}
            onSelect={() => onAction(action, row)}
          >
            {t(HOURS_ACTION_LABEL[action])}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  // Owner 2026-12-12 («زر نسخ للترقيم, لرقم الPO»): a copy button after the
  // rental contract's (client PO) number; the company number copies from its
  // own chip since 2026-12-22.
  const contract = row.client_po_number ? (
    <span className="inline-flex shrink-0 items-center gap-0.5">
      {row.client_po_id ? (
        <AppLink
          href={rentalContractHref(row.client_po_id)}
          className="inline-flex h-7 shrink-0 items-center rounded-full bg-success-soft px-2.5 text-xs font-semibold text-success hover:underline"
        >
          <bdi dir="ltr">{row.client_po_number}</bdi>
        </AppLink>
      ) : (
        <span className="inline-flex h-7 shrink-0 items-center rounded-full bg-success-soft px-2.5 text-xs font-semibold text-success">
          <bdi dir="ltr">{row.client_po_number}</bdi>
        </span>
      )}
      <CopyButton value={row.client_po_number} what={t('copyWhatClientPo')} />
    </span>
  ) : onLinkContract && !locked && row.card_rate_unit ? (
    // Owner 2026-12-22 («وفي الساعات بدون عقد تأجير تصير زر صغير ربط مع
    // عقد تأجير +»): the contracts page's link dialog for this unit. 28 px
    // like the contract pill, 40 px on a phone; an invoiced month keeps the
    // text, a busy row disables it.
    <Button
      size="sm"
      variant="outline"
      className="shrink-0 max-md:h-10"
      icon={<Plus size={14} aria-hidden="true" />}
      disabled={busy}
      aria-label={t('opsHubLinkContractFor').replace('{code}', code)}
      onClick={() => onLinkContract(row)}
    >
      {t('opsHubLinkContract')}
    </Button>
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-warning">
      <Info size={13} aria-hidden="true" />
      {t('opsHubNoContract')}
    </span>
  )

  const entryLabel = t('opsHubOpenEntry').replace('{code}', code)
  // Owner 2026-12-22: the supplier's name only. The fixed owner names
  // (Al-Azani, Takween, F, B) are not written here: they took a line in
  // every row and the code already tells the owner.
  const supplierLine = row.equipment_lessor_name?.trim() ?? ''
  const identity = (
    <div className="flex w-full min-w-0 flex-col gap-0.5 text-start">
      {/* The line wraps where the unit column is narrow, so nothing runs
          over the hours fields beside it. */}
      <span className="flex min-w-0 max-w-full flex-wrap items-center gap-x-1.5 gap-y-0.5 self-start">
        {row.entry_log_id ? (
          // Owner 2026-12-08: the code opens the unit's entry movement.
          <AppLink
            href={`/movements/${row.entry_log_id}`}
            title={entryLabel}
            aria-label={entryLabel}
            className="rounded-sm underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
          >
            <bdi
              dir="ltr"
              className="whitespace-nowrap text-base font-bold text-fg"
            >
              {code}
            </bdi>
          </AppLink>
        ) : (
          <bdi
            dir="ltr"
            className="whitespace-nowrap text-base font-bold text-fg"
          >
            {code}
          </bdi>
        )}
        {/* 0227: «ترقيم الشركة» of the card's entry. Owner 2026-12-22
            («ظهور رقم الR اهم من اللوحة والشاصي»): it comes right after the
            code; the plate or the chassis follows and is what moves to the
            next line when the room is short. The same day («شيل زر النسخ,
            خلي مجرد اضغط على مربع الR يسوي نسخ»): a press on the chip
            copies it, with no copy button beside it. */}
        <CompanyNumberCopyChip value={row.contractor_equipment_code} />
        {/* Owner 2026-12-12: the plate sits in the code's line. */}
        <PlateOrChassis
          plate={row.equipment_plate_number}
          chassis={row.equipment_chassis_number}
        />
      </span>
      {row.equipment_type && (
        <span className="truncate-safe w-full min-w-0 text-xs text-fg">
          {row.equipment_type}
        </span>
      )}
      {/* Owner 2026-12-12 («اضف اسم المورد تحت رقم المعدة والنوع»): the
          supplier's name; a unit with no supplier has no line (2026-12-22).
          `truncate-safe`, not `truncate`: plain truncation cut the Arabic
          letters that hang below the line («جزء من بعض الحروف ماكول من تحت»). */}
      {supplierLine && (
        <span
          className="truncate-safe w-full min-w-0 text-xs leading-5 text-muted [@container(min-width:1130px)]:hidden"
          title={supplierLine}
        >
          {supplierLine}
        </span>
      )}
    </div>
  )

  const unusual =
    row.quantity_unusual && row.usual_quantity !== null ? (
      <div className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-xs text-warning">
        <AlertTriangle size={14} aria-hidden="true" className="shrink-0" />
        <span>
          {withLtr(
            t('opsHubUnusual').replace('{unit}', unitWord),
            '{usual}',
            formatHoursAmount(row.usual_quantity),
          )}
        </span>
      </div>
    ) : null

  return (
    <div
      data-hours-card={row.card_id}
      className={cn(
        'scroll-mt-24 rounded-xl border px-[14px] py-3 transition-[background-color,box-shadow] duration-1000 ease-out',
        HOURS_ROW_CONTAINER,
        // Owner 2026-12-22 («طلبت بوردر للصف الي عليه ملاحظة», then «جرب
        // تعطي الصف لون خفيف»): a row that carries a note has the note's
        // own blue as a thin border and a light fill (red while the note is
        // too long), so it is found without reading every row. The fill
        // alone was tried («جرب تشيل البوردر») and the border came back
        // («رجع البوردر»). The mark of a searched unit is the thicker ring.
        highlighted
          ? 'bg-info-soft ring-2 ring-info'
          : noteText
            ? noteInvalid
              ? 'border-danger bg-danger-soft'
              : 'border-info bg-info-soft'
            : 'bg-bg',
      )}
    >
      {/* From xl: one row, the columns of the header. */}
      <div className="hidden items-start gap-3 xl:flex">
        <div className="flex min-w-[140px] flex-1 items-start gap-2">
          {selectBox && (
            <div className="flex h-6 shrink-0 items-center">{selectBox}</div>
          )}
          <div
            className={cn(
              'flex min-w-0 flex-1 flex-col items-start gap-1.5',
              HOURS_UNIT_GRID,
            )}
          >
            {identity}
            {/* The supplier's own column (from 1130 px): the cell stays for
                a unit with no supplier, so the contracts line up, and it
                holds a dash there (owner 2026-12-22, «حط placeholder
                للعزاني و f and b and tk في الساعات»): a unit of Al-Azani,
                Takween, F or B has no supplier to name. Only in this
                column: the stacked row adds no line for it. */}
            <span
              className={cn(
                'min-w-0 break-words text-xs leading-5 text-muted',
                SUPPLIER_COLUMN_ONLY,
              )}
            >
              {supplierLine || <span aria-hidden="true">—</span>}
            </span>
            <div className="flex min-w-0 flex-col items-start gap-1.5">
              {contract}
              {visitLine}
            </div>
          </div>
        </div>
        {basicField('wide')}
        {extraField('wide')}
        <span className="w-2 shrink-0" aria-hidden="true" />
        {due}
        <div
          className={cn('flex flex-col items-start gap-1.5', HOURS_COLS.state)}
        >
          {badge}
          {foremanText && (
            <span className="text-[11px] text-muted">{foremanText}</span>
          )}
          {heldText && (
            <span className="text-[11px] text-danger">{heldText}</span>
          )}
          {clears && (
            <span className="text-[11px] text-muted">
              {t('opsHoursClearHint')}
            </span>
          )}
          {actionButton}
        </div>
        <div
          className={cn(
            'flex flex-col items-center gap-1 [@container(min-width:1130px)]:flex-row [@container(min-width:1130px)]:items-start',
            HOURS_COLS.menu,
          )}
        >
          {rowMenu(false)}
          {noteControl('wide')}
        </div>
      </div>

      {/* Below xl: the phone card of the frame. */}
      <div className="flex flex-col gap-3 xl:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-2">
            {selectBox && (
              // A 40 px target around the 20 px box; the label hands its
              // press to the checkbox inside it.
              <label className="-m-2.5 flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center">
                {selectBox}
              </label>
            )}
            <div className="flex min-w-0 flex-col gap-1">
              {identity}
              {visitLine}
            </div>
          </div>
          {contract}
        </div>
        <div className="grid grid-cols-2 gap-3">
          {basicField('phone')}
          {extraField('phone')}
        </div>
        <div className="flex items-start justify-between gap-3 border-t pt-3">
          {due}
          <div className="flex shrink-0 flex-col items-end gap-1">
            <div className="flex items-center gap-1">
              {badge}
              {rowMenu(true)}
            </div>
            {foremanText && (
              <span className="text-[11px] text-muted">{foremanText}</span>
            )}
            {heldText && (
              <span className="text-[11px] text-danger">{heldText}</span>
            )}
            {clears && (
              <span className="text-[11px] text-muted">
                {t('opsHoursClearHint')}
              </span>
            )}
          </div>
        </div>
        {phoneNote}
      </div>

      {clearConflict && (
        <p className="mt-2 text-xs text-danger">{t('opsHoursClearConflict')}</p>
      )}
      {extraUnpriced && (
        <div
          id={unpricedId}
          className="mt-2.5 flex items-start gap-1.5 rounded-md bg-warning-soft px-2.5 py-1.5 text-xs text-warning"
        >
          <AlertTriangle
            size={14}
            aria-hidden="true"
            className="mt-px shrink-0"
          />
          <span>{t('opsHubExtraUnpriced')}</span>
        </div>
      )}
      {unusual && <div className="mt-2.5">{unusual}</div>}
    </div>
  )
}
