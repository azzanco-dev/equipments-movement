import type { ReactNode } from 'react'
import { useRouter } from 'next/navigation'
import {
  Check,
  CheckCheck,
  Link2,
  ListFilter,
  Lock,
  MoreHorizontal,
  RotateCcw,
  X,
} from 'lucide-react'
import { useMovementNotes } from '@/components/movement/useMovementNotes'
import { CardPriceStateBadge } from '@/components/sales/CardPricingCells'
import { SalePrice } from '@/components/sales/SalePrice'
import {
  UNIT_WIDE_CARD_LABEL,
  UNIT_WIDE_CARDS_GAP,
  UnitWideCard,
  UnitWideCardSkeleton,
  UnitWideCardsHead,
} from '@/components/sales/UnitWideCard'
import {
  Button,
  Checkbox,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  IconButton,
  Input,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  Tooltip,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { Language, TranslationKey } from '@/i18n/translations'
import { companyProjectNames } from '@/lib/companyProject'
import {
  cardRowNoteVisits,
  type MovementVisitNotes,
} from '@/lib/movementNotes'
import { cardVisitState } from '@/lib/operationsCards'
import {
  RENTAL_UNITS_CHIPS,
  RENTAL_UNITS_CHIP_LABEL_KEYS,
  RENTAL_UNITS_CHIP_TONE,
  isAlazaniUnit,
  isUnitUndecided,
  isLegacyUnitMismatch,
  isLinkableUnit,
  rentValueMode,
  rentalContractHref,
  rentalLinkButtonLabel,
  rentalUnitApprovalBlocker,
  rentalUnitPriceState,
  rentalUnitsWords,
  supplierPriceMode,
  type LinkableCard,
  type RentalUnitsChip,
  type RentalUnitsChipCounts,
  type RentalUnitsChipTone,
} from '@/lib/rentalContracts'
import {
  SALE_PER_UNIT_KEYS,
  cardMargin,
  cardMarginPct,
  formatMarginPct,
  isSaleRateUnit,
  isValidCardPrice,
  parseCardPrice,
} from '@/lib/sales'
import type { RentalUnitRow } from '@/lib/salesData'

// --- Pure helpers of the typed rent value (shared with the container) ---------

/** The text the rent-value input starts from: the stored effective price in
 *  the card's unit; empty for none, and for a price in another unit
 *  (decision 2: it must be typed again). */
export function rentValueSavedText(row: RentalUnitRow): string {
  if (isLegacyUnitMismatch(row)) return ''
  return row.effective_client_price === null
    ? ''
    : String(row.effective_client_price)
}

/** True when the typed text differs from the stored value (an empty draft
 *  over a stored price clears it; an empty draft over a price in another
 *  unit changes nothing). `draft` undefined = nothing typed. */
export function isRentValueChanged(
  row: RentalUnitRow,
  draft: string | undefined,
): boolean {
  if (draft === undefined) return false
  if (rentValueMode(row) !== 'editable') return false
  const text = draft.trim()
  const mismatch = isLegacyUnitMismatch(row)
  if (text === '') return !mismatch && row.effective_client_price !== null
  if (!isValidCardPrice(text)) return true
  return mismatch || Number(text) !== Number(row.effective_client_price)
}

/** A typed text that is not a price. */
export function isRentValueInvalid(draft: string | undefined): boolean {
  const text = draft?.trim() ?? ''
  return text !== '' && !isValidCardPrice(text)
}

/** The typed value to carry into the link dialog: undefined when nothing
 *  changed, null for a cleared value, else the number. */
export function typedRentValue(
  row: RentalUnitRow,
  draft: string | undefined,
): number | null | undefined {
  if (!isRentValueChanged(row, draft) || isRentValueInvalid(draft))
    return undefined
  return parseCardPrice(draft ?? '')
}

/** The text the supplier-price input starts from. */
export function supplierPriceSavedText(row: RentalUnitRow): string {
  return row.supplier_price === null ? '' : String(row.supplier_price)
}

/** True when the typed supplier price differs from the stored one (an empty
 *  draft over a stored price clears it). */
export function isSupplierPriceChanged(
  row: RentalUnitRow,
  draft: string | undefined,
): boolean {
  if (draft === undefined) return false
  if (supplierPriceMode(row) !== 'editable') return false
  const text = draft.trim()
  if (text === '') return row.supplier_price !== null
  if (!isValidCardPrice(text)) return true
  return row.supplier_price === null || Number(text) !== Number(row.supplier_price)
}

/** «سعر واحد / سعرين (سعران) / 3 اسعار / 11 سعرا»; English «1 price». */
export function rentPricesWords(
  count: number,
  lang: Language,
  grammaticalCase: 'oblique' | 'nominative' = 'oblique',
): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'price' : 'prices'}`
  if (count === 1) return 'سعر واحد'
  if (count === 2) return grammaticalCase === 'nominative' ? 'سعران' : 'سعرين'
  if (count >= 3 && count <= 10) return `${count} اسعار`
  return `${count} سعرا`
}

/** The short hint under the badge for the approval blocker. */
const BLOCKER_HINT: Partial<Record<TranslationKey, TranslationKey>> = {
  cardPricingBlockedNoSupplierPrice: 'rentalUnitsHintWaitSupplier',
  cardPricingBlockedNoClientPrice: 'rentalUnitsHintTypeAndSave',
  cardPricingBlockedUnsaved: 'cardPricingBlockedUnsaved',
  rentalUnitClosedContractHint: 'rentalUnitsHintClosed',
  rentalUnitRetypePrice: 'rentalUnitsHintRetype',
}

/** The owner of a unit that is not a supplier's (stage 1's short names). */
const OWNER_SHORT_LABEL: Readonly<Record<string, TranslationKey>> = {
  alazani: 'equipmentCardOwned',
  takween: 'adminHomeOwnerTakween',
  third_party_f: 'adminHomeOwnerThirdPartyF',
  third_party_partnership_b: 'adminHomeOwnerThirdPartyB',
}

// --- The chips -----------------------------------------------------------------

const CHIP_DOT: Record<RentalUnitsChipTone, string> = {
  neutral: 'bg-muted',
  success: 'bg-success',
  warning: 'bg-warning',
  info: 'bg-info',
}
const CHIP_ACTIVE: Record<RentalUnitsChipTone, string> = {
  neutral:
    'data-[state=active]:border-fg data-[state=active]:bg-surface-hover data-[state=active]:text-fg',
  success:
    'data-[state=active]:border-success data-[state=active]:bg-success-soft data-[state=active]:text-success',
  warning:
    'data-[state=active]:border-warning data-[state=active]:bg-warning-soft data-[state=active]:text-warning',
  info: 'data-[state=active]:border-info data-[state=active]:bg-info-soft data-[state=active]:text-info',
}

function RentalUnitsChips({
  chip,
  counts,
  onChip,
  noContract,
  noContractCount,
  onNoContract,
}: {
  chip: RentalUnitsChip
  counts: RentalUnitsChipCounts
  onChip: (chip: RentalUnitsChip) => void
  noContract: boolean
  noContractCount: number | null
  onNoContract: (on: boolean) => void
}) {
  const { t } = useI18n()
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Tabs
        value={chip}
        onValueChange={(next) => onChip(next as RentalUnitsChip)}
        className="max-w-full"
      >
        <TabsList variant="chips" aria-label={t('rentalUnitsChipsLabel')}>
          {RENTAL_UNITS_CHIPS.map((value) => {
            const tone = RENTAL_UNITS_CHIP_TONE[value]
            const count = counts[value]
            return (
              <TabsTrigger
                key={value}
                value={value}
                className={cn(
                  'bg-bg text-fg hover:bg-surface-hover data-[state=active]:font-semibold',
                  CHIP_ACTIVE[tone],
                )}
              >
                {value === chip ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn('size-2 rounded-full', CHIP_DOT[tone])}
                  />
                )}
                {t(RENTAL_UNITS_CHIP_LABEL_KEYS[value])}
                {count !== null && (
                  <span className="text-xs tabular-nums opacity-70">
                    {count}
                  </span>
                )}
              </TabsTrigger>
            )
          })}
        </TabsList>
      </Tabs>
      <span aria-hidden="true" className="hidden h-6 w-px bg-border sm:block" />
      {/* The toggle «بدون عقد تاجير»: combines with any chip. */}
      <button
        type="button"
        aria-pressed={noContract}
        onClick={() => onNoContract(!noContract)}
        className={cn(
          'inline-flex h-8 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring',
          noContract
            ? 'border-warning bg-warning-soft font-semibold text-warning'
            : 'bg-bg text-fg hover:bg-surface-hover',
        )}
      >
        {noContract ? (
          <Check size={14} aria-hidden="true" />
        ) : (
          <ListFilter size={14} aria-hidden="true" />
        )}
        {t('opsCardsNoContract')}
        {noContractCount !== null && (
          <span className="text-xs tabular-nums opacity-70">
            {noContractCount}
          </span>
        )}
      </button>
    </div>
  )
}

// --- The end block: money and status -----------------------------------------------

/** The widths the end block and its heading share (stage 1's, so the two
 *  lists read alike): the grey box of three amounts, then the status
 *  column beside it from 1360 px, under it before. */
const END_BLOCK =
  'flex flex-col gap-2 lg:shrink-0 min-[1360px]:flex-row min-[1360px]:items-center min-[1360px]:gap-4'
const MONEY_BOX = 'lg:w-72 lg:shrink-0 xl:w-[27rem]'
const MONEY_GAP = 'lg:gap-3 lg:px-3'
const STATUS_COLUMN = 'min-[1360px]:w-40 min-[1360px]:shrink-0'

function MoneyCell({
  label,
  children,
}: {
  label: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-6 items-center gap-2 lg:min-w-0 lg:flex-1 lg:flex-col lg:items-stretch lg:gap-0">
      {/* On a phone every label has the same width, so the values of the
          rows start on one edge, right after their labels (the phone
          frame). */}
      <span
        className={cn('text-xs text-muted lg:sr-only', UNIT_WIDE_CARD_LABEL)}
      >
        {label}
      </span>
      {/* On a phone the amount and its unit share one line (stage 1's
          rule); from lg the unit sits under the amount (the frame). */}
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 lg:flex-col lg:flex-nowrap lg:items-start lg:gap-x-0">
        {children}
      </div>
    </div>
  )
}

const Dash = () => <span className="text-[13px] text-muted lg:text-sm">—</span>

function UnitLine({ unit }: { unit: string | null | undefined }) {
  const { t } = useI18n()
  if (!isSaleRateUnit(unit)) return null
  return (
    <span className="whitespace-nowrap text-xs text-muted">
      {t(SALE_PER_UNIT_KEYS[unit])}
    </span>
  )
}

function MarginAmount({
  margin,
  pct,
}: {
  margin: number | null
  pct: number | null
}) {
  if (margin === null) return <Dash />
  const negative = margin < 0
  return (
    <>
      <SalePrice
        value={margin}
        className={cn(
          'text-[13px] font-medium lg:text-sm lg:font-semibold',
          negative && 'text-danger',
        )}
      />
      {pct !== null && (
        <bdi
          dir="ltr"
          className={cn(
            'text-xs tabular-nums',
            negative ? 'text-danger' : 'text-muted',
          )}
        >
          {formatMarginPct(pct)}
        </bdi>
      )}
    </>
  )
}

function EndHead() {
  const { t } = useI18n()
  return (
    <div className={END_BLOCK}>
      <div className={cn('flex', MONEY_BOX, MONEY_GAP)}>
        <span className="min-w-0 flex-1">{t('opsCardsRentValue')}</span>
        <span className="min-w-0 flex-1">{t('cardPriceSupplier')}</span>
        <span className="min-w-0 flex-1">{t('equipmentCardMargin')}</span>
      </div>
      <span className={cn('hidden min-[1360px]:block', STATUS_COLUMN)}>
        {t('status')}
      </span>
    </div>
  )
}

function EndSkeleton() {
  return (
    <div className={END_BLOCK}>
      <div
        className={cn(
          'flex flex-col gap-1.5 lg:flex-row lg:rounded-lg lg:bg-surface lg:py-2.5',
          MONEY_BOX,
          MONEY_GAP,
        )}
      >
        {[0, 1, 2].map((index) => (
          <div key={index} className="lg:flex-1">
            <Skeleton variant="text" className="w-16" />
          </div>
        ))}
      </div>
      <div className={cn('hidden lg:block', STATUS_COLUMN)}>
        <Skeleton className="h-5 w-24" />
      </div>
    </div>
  )
}

// --- The list ------------------------------------------------------------------------

export interface RentalUnitsListProps {
  rows: readonly RentalUnitRow[]
  loading?: boolean
  loadingRows?: number
  /** Replaces the cards (the container's error or empty state). */
  emptyOrError?: ReactNode
  /** The toolbar (search, filters, sort) under the chips. */
  toolbar?: ReactNode
  /** Notices above the cards (save error, invalid values, no purchasing). */
  notices?: ReactNode
  /** The pager under the cards. */
  pager?: ReactNode

  chip: RentalUnitsChip
  counts: RentalUnitsChipCounts
  onChip: (chip: RentalUnitsChip) => void
  noContract: boolean
  /** The count the toggle would show; null = not read. */
  noContractCount: number | null
  onNoContract: (on: boolean) => void

  /** `sales.manage`: the input, the save bar, the selection and linking. */
  canManage: boolean
  /** `sales.approve`: «اعتماد» and «رجوع للتعديل». */
  canApprove: boolean
  /** `purchasing.manage`: the supplier price's input (owner 2026-12-29). */
  canEditSupplier: boolean
  /** `purchasing.approve`: «رجوع امر الشراء للتعديل» on a card whose own
   *  prices are a draft while its supplier PO is approved. */
  canReturnPo: boolean

  /** The typed values by card id (undefined = nothing typed). */
  drafts: Readonly<Record<string, string>>
  onDraft: (row: RentalUnitRow, value: string) => void
  /** The typed supplier prices by card id. */
  supplierDrafts: Readonly<Record<string, string>>
  onSupplierDraft: (row: RentalUnitRow, value: string) => void
  /** How many typed values, client and supplier, differ from the stored ones (every page). */
  changedCount: number
  /** A typed value that is not a price blocks the save. */
  hasInvalid: boolean
  saving?: boolean
  onSave: () => void
  onClear: () => void

  /** The ticked cards, by card id (kept across pages). */
  selection: ReadonlyMap<string, LinkableCard>
  onToggle: (row: RentalUnitRow, selected: boolean) => void
  onClearSelection: () => void
  /** Why the ticked cards cannot be linked together, or null. */
  selectionBlocker: TranslationKey | null
  onLinkSelection: () => void
  onLinkOne: (row: RentalUnitRow) => void
  /** «تحديد الكل»: ticks every linkable unit of the current search, filters
   *  and chip (every page). */
  onSelectAll?: () => void
  selectingAll?: boolean

  onApprove: (row: RentalUnitRow) => void
  onReturn: (row: RentalUnitRow) => void
  onReturnPo: (row: RentalUnitRow) => void

  /** Plain-click handlers; without them the links route by their href. */
  onOpenCard?: (cardId: string) => void
  onOpenSupplierPo?: (poId: string) => void
  onOpenContract?: (contractId: string) => void
}

/**
 * «عقود التاجير» › «حسب المعدات» (Figma frame `368:58419`), PRESENTATIONAL:
 * the chips and the toggle «بدون عقد تاجير», the toolbar slot, the selection
 * bar, the header row, the WIDE CARDS (`UnitWideCard`) with the rent value
 * typed inline in the card's unit (purchasing's), the supplier price typed
 * the same way while it is not approved, the margin live from both, the price state with «اعتماد» / a hint /
 * the «…» menu, the pager slot and the sticky save bar. Every state and
 * handler comes from the container (`RentalUnitsView`).
 */
export function RentalUnitsList(props: RentalUnitsListProps) {
  const {
    rows,
    loading = false,
    loadingRows = 6,
    emptyOrError,
    toolbar,
    notices,
    pager,
    canManage,
    canEditSupplier,
    drafts,
    supplierDrafts,
    changedCount,
    hasInvalid,
    saving = false,
    onSave,
    onClear,
    selection,
    onClearSelection,
    selectionBlocker,
    onLinkSelection,
    onSelectAll,
    selectingAll = false,
  } = props
  const { t, lang } = useI18n()
  // The movement notes of the page's visits, read beside the rows (a failed
  // read is no mark).
  const notes = useMovementNotes(loading ? [] : cardRowNoteVisits(rows))
  const selectedCount = selection.size
  const showSaveBar =
    (canManage || canEditSupplier) && !emptyOrError && rows.length > 0

  return (
    <div className="space-y-4">
      <RentalUnitsChips
        chip={props.chip}
        counts={props.counts}
        onChip={props.onChip}
        noContract={props.noContract}
        noContractCount={props.noContractCount}
        onNoContract={props.onNoContract}
      />
      {toolbar}

      {canManage && selectedCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border bg-surface px-3 py-2">
          <span className="text-sm font-semibold">
            {t('rentalUnitsSelected').replace(
              '{units}',
              rentalUnitsWords(selectedCount, lang, 'nominative'),
            )}
          </span>
          <span className="ms-auto flex flex-wrap items-center gap-2">
            <Tooltip
              content={selectionBlocker ? t(selectionBlocker) : ''}
              disabled={!selectionBlocker}
            >
              <span className="inline-flex">
                <Button
                  variant="primary"
                  size="sm"
                  icon={<Link2 size={14} aria-hidden="true" />}
                  disabled={selectionBlocker !== null}
                  onClick={onLinkSelection}
                >
                  {rentalLinkButtonLabel(selectedCount, lang)}
                </Button>
              </span>
            </Tooltip>
            <Button
              variant="outline"
              size="sm"
              icon={<X size={14} aria-hidden="true" />}
              onClick={onClearSelection}
            >
              {t('rentalUnitsClearSelection')}
            </Button>
          </span>
          {selectionBlocker && (
            <p className="basis-full text-xs text-warning">
              {t(selectionBlocker)}
            </p>
          )}
        </div>
      )}

      {notices}

      {canManage && onSelectAll && !emptyOrError && rows.length > 0 && (
        <div className="flex justify-end">
          <Button
            variant="outline"
            size="sm"
            icon={<CheckCheck size={14} aria-hidden="true" />}
            loading={selectingAll}
            onClick={onSelectAll}
          >
            {t('rentalUnitsSelectAll')}
          </Button>
        </div>
      )}

      {emptyOrError ?? (
        <div className="space-y-3">
          <UnitWideCardsHead end={<EndHead />} selection={canManage} />
          {loading ? (
            <div className={UNIT_WIDE_CARDS_GAP} aria-busy="true">
              {Array.from({ length: loadingRows }, (_, index) => (
                <UnitWideCardSkeleton key={index} end={<EndSkeleton />} />
              ))}
            </div>
          ) : (
            <ul
              role="list"
              aria-label={t('rentalUnitsListLabel')}
              className={UNIT_WIDE_CARDS_GAP}
            >
              {rows.map((row) => (
                <li key={row.card_id}>
                  <RentalUnitCard
                    {...props}
                    row={row}
                    draft={drafts[row.card_id]}
                    supplierDraft={supplierDrafts[row.card_id]}
                    selected={selection.has(row.card_id)}
                    notes={notes.get(row.card_id) ?? null}
                  />
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {pager}

      {/* The sticky bottom bar (whoever may type a price): the save with its count,
          «تفريغ», and the unsaved count at the far end. */}
      {showSaveBar && (
        <div
          className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t bg-bg px-4 pt-3"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          <Button
            variant="primary"
            className="h-11"
            icon={<Check size={16} aria-hidden="true" />}
            disabled={changedCount === 0 || hasInvalid}
            loading={saving}
            onClick={onSave}
          >
            {changedCount === 0
              ? t('save')
              : t('rentalUnitsSave').replace(
                  '{prices}',
                  rentPricesWords(changedCount, lang),
                )}
          </Button>
          <Button
            variant="ghost"
            className="h-11"
            onClick={onClear}
            disabled={
              saving ||
              Object.keys(drafts).length + Object.keys(supplierDrafts).length ===
                0
            }
          >
            {t('cardMonthClear')}
          </Button>
          {changedCount > 0 && (
            <span className="ms-auto text-xs text-muted">
              {t('rentalUnitsUnsaved').replace(
                '{prices}',
                rentPricesWords(changedCount, lang, 'nominative'),
              )}
            </span>
          )}
        </div>
      )}
    </div>
  )
}

// --- One card ----------------------------------------------------------------------

function RentalUnitCard({
  row,
  draft,
  supplierDraft,
  selected,
  notes,
  canManage,
  canApprove,
  canEditSupplier,
  canReturnPo,
  onDraft,
  onSupplierDraft,
  onToggle,
  onLinkOne,
  onApprove,
  onReturn,
  onReturnPo,
  onOpenCard,
  onOpenSupplierPo,
  onOpenContract,
}: RentalUnitsListProps & {
  row: RentalUnitRow
  draft: string | undefined
  supplierDraft: string | undefined
  selected: boolean
  notes: MovementVisitNotes | null
}) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const cardHref = `/sales/cards/${row.card_id}`
  const linkable = canManage && isLinkableUnit(row)
  const mode = rentValueMode(row)
  const mismatch = isLegacyUnitMismatch(row)
  const changed = isRentValueChanged(row, draft)
  const invalid = isRentValueInvalid(draft)
  const supplierMode = supplierPriceMode(row)
  const supplierChanged = isSupplierPriceChanged(row, supplierDraft)
  const supplierInvalid = isRentValueInvalid(supplierDraft)
  const supplierTyped = supplierInvalid
    ? null
    : parseCardPrice(supplierDraft ?? '')
  const code = row.equipment_code ?? '—'
  // 0252: an Al-Azani card has no supplier side here — no supplier price,
  // margin or supplier PO; its rent value and contract stay.
  const alazani = isAlazaniUnit(row)

  const { company, project } = companyProjectNames(lang, row)
  const place = [company, project].filter(Boolean).join(' · ') || null
  const status = row.equipment_ownership_status
  const supplierName =
    status === 'external_supplier'
      ? (row.equipment_lessor_name ?? '—')
      : status && OWNER_SHORT_LABEL[status]
        ? t(OWNER_SHORT_LABEL[status])
        : '—'

  // The margin: live from a typed value of either side, else the view's.
  let margin: number | null
  let pct: number | null
  if (alazani) {
    margin = null
    pct = null
  } else if (changed || supplierChanged) {
    const typed = !changed
      ? row.effective_client_price
      : invalid
        ? null
        : parseCardPrice(draft ?? '')
    margin = cardMargin(
      typed,
      changed ? row.card_rate_unit : row.effective_client_price_unit,
      supplierChanged ? supplierTyped : row.supplier_price,
      row.supplier_rate_unit,
    )
    pct = cardMarginPct(margin, typed)
  } else {
    margin = row.effective_margin === null ? null : Number(row.effective_margin)
    pct =
      row.effective_margin_pct === null
        ? null
        : Number(row.effective_margin_pct)
  }

  const priceState = rentalUnitPriceState(row)
  const blocker = rentalUnitApprovalBlocker(row, {
    unsaved: changed || supplierChanged,
  })
  const hintKey =
    blocker && blocker !== 'cardPricingErrorNotDraft'
      ? (BLOCKER_HINT[blocker] ?? blocker)
      : null

  const rentValue = (() => {
    if (mode === 'editable' && canManage)
      return (
        <>
          <Input
            type="text"
            inputMode="decimal"
            dir="ltr"
            aria-label={t('rentalUnitsRentInput').replace('{unit}', code)}
            value={draft ?? rentValueSavedText(row)}
            onChange={(event) => onDraft(row, event.target.value)}
            placeholder="0"
            invalid={invalid}
            className={cn(
              'w-32 text-end tabular-nums lg:w-full',
              changed && 'font-semibold',
            )}
          />
          {/* Owner 2026-12-27: an Al-Azani card no contract has taken yet
            has no unit of its own (`month` is only the default): none is
            printed; it is chosen in «ربط بعقد تاجير». */}
          {!isUnitUndecided(row) && <UnitLine unit={row.card_rate_unit} />}
          {mismatch && (
            <span className="basis-full text-xs text-warning">
              {t('rentalUnitsOldPrice')}{' '}
              <SalePrice
                value={row.effective_client_price}
                unit={row.effective_client_price_unit}
                className="text-xs"
              />
            </span>
          )}
        </>
      )
    if (row.effective_client_price === null) return <Dash />
    const unit = mismatch
      ? row.effective_client_price_unit
      : (row.effective_client_price_unit ?? row.card_rate_unit)
    return (
      <>
        <span className="inline-flex items-center gap-1">
          {mode === 'approved' && (
            <Lock
              size={13}
              aria-hidden="true"
              className="shrink-0 text-muted"
            />
          )}
          <SalePrice
            value={row.effective_client_price}
            className="text-[13px] font-medium lg:text-sm lg:font-semibold"
          />
        </span>
        <UnitLine unit={unit} />
      </>
    )
  })()

  // Owner 2026-12-29: typed like the rent value while it is not approved.
  const supplierPrice = (() => {
    if (supplierMode === 'editable' && canEditSupplier)
      return (
        <>
          <Input
            type="text"
            inputMode="decimal"
            dir="ltr"
            aria-label={t('rentalUnitsSupplierInput').replace('{unit}', code)}
            value={supplierDraft ?? supplierPriceSavedText(row)}
            onChange={(event) => onSupplierDraft(row, event.target.value)}
            placeholder="0"
            invalid={supplierInvalid}
            className={cn(
              'w-32 text-end tabular-nums lg:w-full',
              supplierChanged && 'font-semibold',
            )}
          />
          {supplierChanged && supplierTyped !== null ? (
            <SalePrice
              value={supplierTyped}
              unit={row.supplier_rate_unit}
              className="text-xs text-muted"
            />
          ) : (
            <UnitLine unit={row.supplier_rate_unit} />
          )}
        </>
      )
    return row.supplier_price !== null ? (
      <>
        <span className="inline-flex items-center gap-1">
          {supplierMode === 'approved' && (
            <Lock
              size={13}
              aria-hidden="true"
              className="shrink-0 text-muted"
            />
          )}
          <SalePrice
            value={row.supplier_price}
            className="text-[13px] font-medium lg:text-sm lg:font-normal"
          />
        </span>
        <UnitLine unit={row.supplier_rate_unit} />
      </>
    ) : row.supplier_line_id ? (
      <span className="text-[13px] text-warning lg:text-sm">
        {t('cardMonthNeedsPrice')}
      </span>
    ) : (
      // 0267: a supplier card opens at the entry, before its PO (an Al-Azani
      // card never shows this).
      <span className="text-[13px] text-warning lg:text-sm">
        {t('equipmentCardNoSupplierPo')}
      </span>
    )
  })()

  const decision = (() => {
    if (row.pricing_status === 'approved')
      return canApprove ? (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              size="sm"
              label={t('rentalUnitsMore').replace('{unit}', code)}
              icon={<MoreHorizontal size={16} aria-hidden="true" />}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              icon={<RotateCcw size={14} aria-hidden="true" />}
              onSelect={() => onReturn(row)}
            >
              {t('cardPricingReturn')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      ) : null
    if (!blocker)
      return canApprove ? (
        <Button
          size="sm"
          variant="outline"
          icon={<Check size={14} aria-hidden="true" />}
          onClick={() => onApprove(row)}
        >
          {t('rentalUnitsApprove')}
        </Button>
      ) : null
    return hintKey ? (
      <span
        className={cn(
          'text-xs',
          blocker === 'rentalUnitRetypePrice' ? 'text-warning' : 'text-muted',
        )}
        title={t(blocker)}
      >
        {t(hintKey)}
      </span>
    ) : null
  })()

  // The supplier PO was approved on its own page while this card's prices are
  // a draft: «رجوع للتعديل» of the card does not apply, the PO's does.
  const action =
    canReturnPo &&
    row.pricing_status !== 'approved' &&
    supplierMode === 'approved' &&
    row.supplier_po_id ? (
      <span className="inline-flex items-center gap-2">
        {decision}
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              size="sm"
              label={t('rentalUnitsMore').replace('{unit}', code)}
              icon={<MoreHorizontal size={16} aria-hidden="true" />}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              icon={<RotateCcw size={14} aria-hidden="true" />}
              onSelect={() => onReturnPo(row)}
            >
              {t('rentalUnitsReturnPo')}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </span>
    ) : (
      decision
    )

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
      notes={notes}
      supplierName={supplierName}
      owned={alazani}
      supplierPo={
        row.supplier_po_number && !alazani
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
              closed: !row.has_client_po,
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
      // Owner 2026-12-12: a copy button for the contract (client PO) number.
      copyContractNumber
      contractAction={
        linkable ? (
          <Button
            size="sm"
            variant="outline"
            icon={<Link2 size={14} aria-hidden="true" />}
            onClick={() => onLinkOne(row)}
          >
            {t('rentalUnitsLinkOne')}
          </Button>
        ) : undefined
      }
      selection={
        canManage ? (
          linkable ? (
            <span className="flex size-5 shrink-0 items-center lg:self-center">
              <Checkbox
                checked={selected}
                onCheckedChange={(value) => onToggle(row, value === true)}
                aria-label={t('rentalUnitsSelect').replace('{unit}', code)}
              />
            </span>
          ) : (
            <span
              aria-hidden="true"
              className="hidden size-5 shrink-0 lg:block"
            />
          )
        ) : undefined
      }
      selected={selected}
      badge={<CardPriceStateBadge state={priceState} />}
      end={
        <div className={cn(END_BLOCK, 'border-t pt-2 lg:border-t-0 lg:pt-0')}>
          <div
            className={cn(
              'flex flex-col gap-1 lg:flex-row lg:items-start lg:rounded-lg lg:bg-surface lg:py-2.5 lg:transition-colors lg:group-hover/card:bg-surface-hover',
              MONEY_BOX,
              MONEY_GAP,
            )}
          >
            <MoneyCell label={t('opsCardsRentValue')}>{rentValue}</MoneyCell>
            {alazani ? (
              // The two columns stay empty from lg, so the rent value lines
              // up with the other cards' («سعر المورد» and «الهامش» heads).
              <>
                <div
                  aria-hidden="true"
                  className="hidden lg:block lg:min-w-0 lg:flex-1"
                />
                <div
                  aria-hidden="true"
                  className="hidden lg:block lg:min-w-0 lg:flex-1"
                />
              </>
            ) : (
              <>
                <MoneyCell label={t('cardPriceSupplier')}>
                  {supplierPrice}
                </MoneyCell>
                <MoneyCell label={t('equipmentCardMargin')}>
                  <MarginAmount margin={margin} pct={pct} />
                </MoneyCell>
              </>
            )}
          </div>
          {/* The status column: on a phone the badge sits beside the code
              (the card's `badge`), so only the action stays here. */}
          <div
            className={cn(
              'min-h-6 items-center justify-end gap-2 lg:flex lg:flex-col lg:items-start lg:justify-start',
              action ? 'flex' : 'hidden',
              STATUS_COLUMN,
            )}
          >
            <span className="hidden lg:inline-flex">
              <CardPriceStateBadge state={priceState} />
            </span>
            {action}
          </div>
        </div>
      }
    />
  )
}
