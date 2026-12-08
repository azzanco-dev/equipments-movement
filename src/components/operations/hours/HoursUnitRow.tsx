import {
  AlertTriangle,
  ArrowUp,
  Ban,
  Check,
  Info,
  MoreHorizontal,
  RotateCcw,
  Truck,
  Unlock,
} from 'lucide-react'
import type { KeyboardEvent, ReactNode } from 'react'
import { SalePrice } from '@/components/sales/SalePrice'
import {
  CompanyNumberChip,
  PlateOrChassis,
} from '@/components/sales/UnitIdentityCell'
import {
  AppLink,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  HOURS_ACTION_LABEL,
  HOURS_STATUS_BADGE,
  dueBreakdown,
  estimateAdditionalDue,
  estimateDue,
  formatHoursAmount,
  hoursMenuActions,
  hoursPrimaryAction,
  slotExtraBlock,
  slotTakesDays,
  toNumber,
  type HoursAction,
  type HoursHubDraft,
  type HoursSlotRow,
} from '@/lib/operationsHours'
import { rentalContractHref } from '@/lib/rentalContracts'
import { monthKeyOf, type MonthKey } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'

/** The fixed widths the header row and every unit row share (from `xl`),
 *  so the labels sit over their columns and the inputs and amounts line up
 *  down the list. The unit column takes the rest. */
export const HOURS_COLS = {
  figure: 'xl:w-[84px] xl:shrink-0',
  due: 'xl:w-[140px] xl:shrink-0',
  state: 'xl:w-[140px] xl:shrink-0',
  menu: 'xl:w-7 xl:shrink-0',
}

const ACTION_ICON: Readonly<Record<HoursAction, ReactNode>> = {
  submit: <ArrowUp size={14} aria-hidden="true" />,
  approve: <Check size={14} aria-hidden="true" />,
  hold: <Ban size={14} aria-hidden="true" />,
  release: <Unlock size={14} aria-hidden="true" />,
  return: <RotateCcw size={14} aria-hidden="true" />,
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

/** The header row over the unit rows (from `xl`). */
export function HoursUnitsHead({ className }: { className?: string }) {
  const { t } = useI18n()
  return (
    <div
      className={cn(
        'hidden items-end gap-3 px-[15px] text-xs text-muted xl:flex',
        className,
      )}
    >
      <span className="min-w-0 flex-1 text-start">{t('opsHubHeadUnit')}</span>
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
  /** Marked for a moment after a search by equipment opened it. */
  highlighted?: boolean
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
  } = props
  const { t, lang } = useI18n()
  const code = row.equipment_code ?? '—'
  const takesDays = slotTakesDays(row)
  const unitWord = t(takesDays ? 'opsHubUnitDay' : 'opsHubUnitHour')
  const block = slotExtraBlock(row)
  const status = row.display_status
  const locked = status === 'invoiced'
  const can = { manage: canManage, approve: canApprove }
  const primary = hoursPrimaryAction(status, can)
  const menu = hoursMenuActions(status, can)
  const storedExtra = toNumber(
    takesDays ? row.additional_days : row.additional_hours,
  )
  const extraDanger = block !== null && storedExtra > 0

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
  let basicDue = row.client_due_basic
  let extraDue = row.client_due_additional
  let shown = row.recorded
  if (dirty && draft.basic.trim() !== '' && !invalid) {
    const std = standardHours ?? row.effective_standard_hours
    basicDue = estimateDue(price, priceUnit, Number(draft.basic), std)
    extraDue = estimateAdditionalDue(
      price,
      priceUnit,
      draft.extra.trim() ? Number(draft.extra) : 0,
      std,
      pct,
    )
    shown = true
  }
  const total =
    basicDue === null ? null : toNumber(basicDue) + toNumber(extraDue)
  const waitsPct = shown && extraDue === null && basicDue !== null
  const breakdown = dueBreakdown({
    unit: priceUnit,
    price: row.effective_client_price,
    basic: basicDue,
    additional: extraDue,
  })

  const visitLine = (() => {
    const inMonth = (value: string | null) =>
      value !== null && monthKeyOf(saudiDateKey(value)) === month
    const dayMonth = (value: string) => {
      const key = saudiDateKey(value)
      return `${key.slice(8, 10)}/${key.slice(5, 7)}`
    }
    if (inMonth(row.exit_at))
      return withLtr(t('opsHubExited'), '{date}', dayMonth(row.exit_at!))
    if (inMonth(row.entry_at))
      return withLtr(t('opsHubEntered'), '{date}', dayMonth(row.entry_at!))
    return null
  })()

  const figureInput = (kind: 'basic' | 'extra', layout: 'wide' | 'phone') => {
    const extra = kind === 'extra'
    const disabled = !canManage || locked || busy || (extra && block !== null)
    const value = extra
      ? block !== null
        ? storedExtra > 0
          ? String(storedExtra)
          : ''
        : draft.extra
      : draft.basic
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
        placeholder={extra && block === null ? '0' : extra ? '—' : '0'}
        invalid={
          (extra && extraDanger) ||
          (invalid &&
            (extra ? draft.extra.trim() !== '' : draft.basic.trim() !== ''))
        }
        onChange={(event) =>
          onDraft(row, { [kind]: event.target.value } as Partial<HoursHubDraft>)
        }
        className="h-10 w-full text-end text-base tabular-nums xl:h-7 xl:text-sm"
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
      {block !== null ? (
        <span className="text-[11px] text-danger">{t('opsHubNoPct')}</span>
      ) : (
        <span className="whitespace-nowrap text-[11px] text-muted">
          {t('opsHubNight')} ·{' '}
          <bdi dir="ltr">{formatHoursAmount(row.client_additional_pct)}%</bdi>
        </span>
      )}
    </div>
  )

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
            <span className="text-[11px] text-danger">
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
    </div>
  )

  const badge = (
    <Badge size="sm" tone={HOURS_STATUS_BADGE[status].tone}>
      <span className="whitespace-nowrap">
        {t(HOURS_STATUS_BADGE[status].label)}
      </span>
    </Badge>
  )
  // An approval or a hold acts on the stored figures: closed while the row
  // has typed changes (the send for review saves them first).
  const actionDisabled =
    busy ||
    invalid ||
    (primary !== 'submit' && dirty) ||
    (primary === 'submit' && !dirty && status === 'pending')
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
  const heldText =
    status === 'held'
      ? row.hold_note?.trim() ||
        localizedName(lang, row.hold_reason_name_ar, row.hold_reason_name_en)
      : null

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

  const contract = row.client_po_number ? (
    row.client_po_id ? (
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
    )
  ) : (
    <span className="inline-flex items-center gap-1 text-xs text-warning">
      <Info size={13} aria-hidden="true" />
      {t('opsHubNoContract')}
    </span>
  )

  const identity = (
    <div className="flex w-full min-w-0 flex-col gap-0.5 text-start">
      <span className="flex min-w-0 max-w-full items-center gap-1.5 self-start">
        <bdi
          dir="ltr"
          className="whitespace-nowrap text-base font-bold text-fg"
        >
          {code}
        </bdi>
        {/* 0227: «ترقيم الشركة» of the card's entry. */}
        <CompanyNumberChip value={row.contractor_equipment_code} />
      </span>
      <span className="flex w-full min-w-0 items-center gap-x-1.5 text-xs">
        {row.equipment_type && (
          <span className="min-w-0 truncate text-fg">{row.equipment_type}</span>
        )}
        <PlateOrChassis
          plate={row.equipment_plate_number}
          chassis={row.equipment_chassis_number}
        />
      </span>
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
        highlighted ? 'bg-info-soft ring-2 ring-info' : 'bg-bg',
      )}
    >
      {/* From xl: one row, the columns of the header. */}
      <div className="hidden items-start gap-3 xl:flex">
        <div className="flex min-w-[140px] flex-1 flex-col items-start gap-1.5">
          {identity}
          {contract}
          {visitLine && (
            <span className="text-[11px] text-muted">{visitLine}</span>
          )}
        </div>
        {basicField('wide')}
        {extraField('wide')}
        <span className="w-2 shrink-0" aria-hidden="true" />
        {due}
        <div
          className={cn('flex flex-col items-start gap-1.5', HOURS_COLS.state)}
        >
          {badge}
          {heldText && (
            <span className="text-[11px] text-danger">{heldText}</span>
          )}
          {actionButton}
        </div>
        <div className={HOURS_COLS.menu}>{rowMenu(false)}</div>
      </div>

      {/* Below xl: the phone card of the frame. */}
      <div className="flex flex-col gap-3 xl:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            {identity}
            {visitLine && (
              <span className="text-[11px] text-muted">{visitLine}</span>
            )}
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
            {heldText && (
              <span className="text-[11px] text-danger">{heldText}</span>
            )}
          </div>
        </div>
      </div>

      {unusual && <div className="mt-2.5">{unusual}</div>}
    </div>
  )
}
