import type { ReactNode } from 'react'
import { Check } from 'lucide-react'
import { useMovementNotes } from '@/components/movement/useMovementNotes'
import { CardPriceStateBadge as PriceStateBadge } from '@/components/sales/CardPricingCells'
import { SalePrice } from '@/components/sales/SalePrice'
import {
  UNIT_WIDE_CARD_LABEL,
  UNIT_WIDE_CARDS_GAP,
  UnitWideCard,
  UnitWideCardSkeleton,
  UnitWideCardsHead,
} from '@/components/sales/UnitWideCard'
import {
  Badge,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { cardVisitsCountKey } from '@/lib/cardVisits'
import { companyProjectNames } from '@/lib/companyProject'
import { cardRowNoteVisits } from '@/lib/movementNotes'
import {
  CARDS_CHIPS,
  CARDS_CHIP_TONE,
  cardContractState,
  operationsCardPriceState,
  cardVisitState,
  type CardsChip,
  type CardsChipTone,
} from '@/lib/operationsCards'
import {
  SALE_PER_UNIT_KEYS,
  formatMarginPct,
  isSaleRateUnit,
} from '@/lib/sales'
import type { OperationsCardRow } from '@/lib/salesData'

/**
 * The owner of a unit that is not a supplier's, by the short names the
 * approved frame prints («تكوين», as the admin home's owner names); an
 * Al-Azani unit reads «مملوكة».
 */
const OWNER_SHORT_LABEL: Readonly<Record<string, TranslationKey>> = {
  alazani: 'equipmentCardOwned',
  takween: 'adminHomeOwnerTakween',
  third_party_f: 'adminHomeOwnerThirdPartyF',
  third_party_partnership_b: 'adminHomeOwnerThirdPartyB',
}

// --- The chips ---------------------------------------------------------------

const CHIP_LABEL: Record<CardsChip, TranslationKey> = {
  all: 'all',
  inside: 'siteUnitsInside',
  exited: 'siteUnitsExited',
  no_contract: 'opsCardsNoContract',
}
const CHIP_DOT: Record<CardsChipTone, string> = {
  neutral: 'bg-muted',
  success: 'bg-success',
  warning: 'bg-warning',
}
const CHIP_ACTIVE: Record<CardsChipTone, string> = {
  neutral:
    'data-[state=active]:border-fg data-[state=active]:bg-surface-hover data-[state=active]:text-fg',
  success:
    'data-[state=active]:border-success data-[state=active]:bg-success-soft data-[state=active]:text-success',
  warning:
    'data-[state=active]:border-warning data-[state=active]:bg-warning-soft data-[state=active]:text-warning',
}

/** A chip's count: a number, or `null` while it is read or after its read
 *  failed (no number is shown then, never 0). */
export type CardsChipCounts = Readonly<Record<CardsChip, number | null>>

/**
 * The chips above the cards list (the shared `Tabs` variant `chips`, as the
 * installments contracts): «الكل», «داخل الان», «خرجت», «بدون عقد تاجير»,
 * each with its count for the current search and filters.
 */
export function OperationsCardsChips({
  chip,
  counts,
  onChip,
}: {
  chip: CardsChip
  counts: CardsChipCounts
  onChip: (chip: CardsChip) => void
}) {
  const { t } = useI18n()
  return (
    <Tabs
      value={chip}
      onValueChange={(next) => onChip(next as CardsChip)}
      className="max-w-full"
    >
      <TabsList variant="chips" aria-label={t('opsCardsChipsLabel')}>
        {CARDS_CHIPS.map((value) => {
          const tone = CARDS_CHIP_TONE[value]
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
              {t(CHIP_LABEL[value])}
              {count !== null && (
                <span className="text-xs tabular-nums opacity-70">{count}</span>
              )}
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )
}

// --- The money (read only) ---------------------------------------------------

/**
 * The cards' end block and its heading share these widths. From `lg` the
 * grey box of the three amounts («ايجار العميل», «سعر المورد», «الهامش»),
 * narrower until `xl`; the pricing status sits under it, and beside it from
 * 1360 px (the frame's 432 px + a 160 px status column, the frame's 190 less 30 for the details) where the row has room for both.
 */
const END_BLOCK =
  'flex flex-col gap-2 lg:shrink-0 min-[1360px]:flex-row min-[1360px]:items-center min-[1360px]:gap-4'
const MONEY_BOX = 'lg:w-72 lg:shrink-0 xl:w-[27rem]'
const MONEY_GAP = 'lg:gap-3 lg:px-3'
const STATUS_COLUMN = 'min-[1360px]:w-40 min-[1360px]:shrink-0'

/** An amount with its unit: on one line on a phone (medium, as the phone
 *  frame), the unit under the amount from `lg` where the rent and the
 *  margin are semi-bold and the supplier price regular (the frame). */
function MoneyAmount({
  value,
  unit,
  strong = false,
  className,
  after,
}: {
  value: number | string
  unit?: string | null
  strong?: boolean
  className?: string
  after?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <span className="inline-flex flex-nowrap items-baseline gap-x-1.5 whitespace-nowrap lg:flex-col lg:items-start lg:gap-0.5">
      <SalePrice
        value={value}
        className={cn(
          'text-[13px] font-medium lg:text-sm',
          strong ? 'lg:font-semibold' : 'lg:font-normal',
          className,
        )}
      />
      {isSaleRateUnit(unit) && (
        <span className="text-xs text-muted">{t(SALE_PER_UNIT_KEYS[unit])}</span>
      )}
      {after}
    </span>
  )
}

/** One amount of the box: a labelled row on a phone (the label at the
 *  start, the amount at the end), a column from `lg` named by the heading. */
function MoneyCell({
  label,
  phoneLabel,
  children,
}: {
  label: string
  phoneLabel?: string
  children: ReactNode
}) {
  return (
    <div className="flex min-h-6 items-baseline gap-2 lg:min-w-0 lg:flex-1 lg:flex-col lg:items-start lg:gap-0">
      {/* On a phone every label has the same width, so the amounts of the
          rows (and the contract and supplier lines above) share one edge. */}
      <span className={cn('text-xs text-muted lg:sr-only', UNIT_WIDE_CARD_LABEL)}>
        {phoneLabel ? (
          <>
            <span className="lg:hidden">{phoneLabel}</span>
            <span className="hidden lg:inline">{label}</span>
          </>
        ) : (
          label
        )}
      </span>
      {children}
    </div>
  )
}

const Dash = () => <span className="text-[13px] text-muted lg:text-sm">—</span>

/**
 * The money of a card, read only (owner «الاول», 2026-12-06): «قيمة
 * الايجار» = the card's own client price with its unit, «سعر المورد» = the
 * supplier line's price with its unit («تحتاج سعر» on a line with no price
 * yet, a dash with no line), «الهامش» = the view's margin and its share of
 * the rent (a dash when it has none), then the pricing status. Nothing here
 * writes or approves: that is the rental contracts page.
 */
function CardMoney({ row }: { row: OperationsCardRow }) {
  const { t } = useI18n()
  const margin = row.effective_margin
  return (
    <div className={cn(END_BLOCK, 'border-t pt-2 lg:border-t-0 lg:pt-0')}>
      <div
        className={cn(
          'flex flex-col gap-1 lg:flex-row lg:rounded-lg lg:bg-surface lg:py-2.5 lg:transition-colors lg:group-hover/card:bg-surface-hover',
          MONEY_BOX,
          MONEY_GAP,
        )}
      >
        <MoneyCell
          label={t('opsCardsRentValue')}
          phoneLabel={t('opsCardsRentShort')}
        >
          {row.effective_client_price === null ? (
            <Dash />
          ) : (
            <MoneyAmount
              value={row.effective_client_price}
              unit={row.effective_client_price_unit ?? row.card_rate_unit}
              strong
            />
          )}
        </MoneyCell>
        <MoneyCell label={t('cardPriceSupplier')}>
          {row.supplier_price !== null ? (
            <MoneyAmount
              value={row.supplier_price}
              unit={row.supplier_rate_unit}
            />
          ) : row.supplier_line_id ? (
            <Badge tone="warning" size="sm">
              {t('cardMonthNeedsPrice')}
            </Badge>
          ) : row.equipment_ownership_status !== 'alazani' ? (
            // 0267: a supplier card opens at the entry, before its PO.
            <Badge tone="warning" size="sm">
              {t('equipmentCardNoSupplierPo')}
            </Badge>
          ) : (
            <Dash />
          )}
        </MoneyCell>
        <MoneyCell label={t('equipmentCardMargin')}>
          {margin === null ? (
            <Dash />
          ) : (
            <MoneyAmount
              value={margin}
              strong
              className={cn(Number(margin) < 0 && 'text-danger')}
              after={
                row.effective_margin_pct !== null && (
                  <bdi
                    dir="ltr"
                    className={cn(
                      'text-xs tabular-nums',
                      Number(margin) < 0 ? 'text-danger' : 'text-muted',
                    )}
                  >
                    {formatMarginPct(row.effective_margin_pct)}
                  </bdi>
                )
              }
            />
          )}
        </MoneyCell>
      </div>
      <div className={cn('hidden lg:flex', STATUS_COLUMN)}>
        <PriceStateBadge state={operationsCardPriceState(row)} />
      </div>
    </div>
  )
}

/** The heading of the end block, with the same widths. */
function CardMoneyHead() {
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

/** The loading shape of the end block. */
function CardMoneySkeleton() {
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

// --- The list ----------------------------------------------------------------

export interface OperationsCardsListProps {
  rows: readonly OperationsCardRow[]
  loading?: boolean
  /** How many card shapes the loading state draws. */
  loadingRows?: number
  onOpenCard: (cardId: string) => void
  /** Given only when the shell opens the supplier PO page. */
  onOpenSupplierPo?: (poId: string) => void
  /** Given only when the shell opens the rental contract (client PO) page. */
  onOpenContract?: (poId: string) => void
}

/**
 * The cards of «كروت المعدات» as WIDE CARDS under their header row: the
 * unit, the place and the visit, the supplier with its PO, the rental
 * contract, and at the end the money read only with the pricing status
 * (on a phone the status sits beside the code and the amounts in rows).
 */
export function OperationsCardsList({
  rows,
  loading = false,
  loadingRows = 6,
  onOpenCard,
  onOpenSupplierPo,
  onOpenContract,
}: OperationsCardsListProps) {
  const { t, lang } = useI18n()
  // The movement notes of the page's visits, read beside the rows (a failed
  // read is no mark).
  const notes = useMovementNotes(loading ? [] : cardRowNoteVisits(rows))

  const supplierName = (row: OperationsCardRow): string => {
    const status = row.equipment_ownership_status
    if (status === 'external_supplier') return row.equipment_lessor_name ?? '—'
    const key = status ? OWNER_SHORT_LABEL[status] : undefined
    return key ? t(key) : '—'
  }
  // 0252: a card that holds more than one visit (an Al-Azani card) says so
  // beside its code.
  const visitsBadge = (row: OperationsCardRow): ReactNode => {
    const key = cardVisitsCountKey(row.visits_count)
    if (!key || row.visits_count === null) return null
    return (
      <Badge tone="neutral" size="sm">
        {t(key).replace('{count}', String(row.visits_count))}
      </Badge>
    )
  }
  const placeOf = (row: OperationsCardRow): string | null => {
    const { company, project } = companyProjectNames(lang, row)
    return [company, project].filter(Boolean).join(' · ') || null
  }

  return (
    <div className="space-y-3">
      <UnitWideCardsHead end={<CardMoneyHead />} />
      {loading ? (
        <div className={UNIT_WIDE_CARDS_GAP} aria-busy="true">
          {Array.from({ length: loadingRows }, (_, index) => (
            <UnitWideCardSkeleton key={index} end={<CardMoneySkeleton />} />
          ))}
        </div>
      ) : (
        <ul
          role="list"
          aria-label={t('equipmentCards')}
          className={UNIT_WIDE_CARDS_GAP}
        >
          {rows.map((row) => {
            const contract = cardContractState(row)
            const supplierPoId = row.supplier_po_id
            const contractId = row.client_po_id
            return (
              <li key={row.card_id}>
                <UnitWideCard
                  href={`/sales/cards/${row.card_id}`}
                  onOpen={() => onOpenCard(row.card_id)}
                  unit={{
                    code: row.equipment_code,
                    type: row.equipment_type,
                    plate: row.equipment_plate_number,
                    chassis: row.equipment_chassis_number,
                    companyNumber: row.contractor_equipment_code,
                  }}
                  codeBadge={visitsBadge(row)}
                  place={placeOf(row)}
                  visit={cardVisitState(row)}
                  entryAt={row.entry_at}
                  exitAt={row.exit_at}
                  notes={notes.get(row.card_id) ?? null}
                  supplierName={supplierName(row)}
                  owned={row.equipment_ownership_status === 'alazani'}
                  supplierPo={
                    row.supplier_po_number
                      ? {
                          number: row.supplier_po_number,
                          href:
                            onOpenSupplierPo && supplierPoId
                              ? `/purchasing/${supplierPoId}`
                              : undefined,
                          onNavigate:
                            onOpenSupplierPo && supplierPoId
                              ? () => onOpenSupplierPo(supplierPoId)
                              : undefined,
                        }
                      : null
                  }
                  contract={
                    row.client_po_number
                      ? {
                          number: row.client_po_number,
                          closed: contract === 'closed',
                          href:
                            onOpenContract && contractId
                              ? `/sales/${contractId}`
                              : undefined,
                          onNavigate:
                            onOpenContract && contractId
                              ? () => onOpenContract(contractId)
                              : undefined,
                        }
                      : null
                  }
                  badge={<PriceStateBadge state={operationsCardPriceState(row)} />}
                  end={<CardMoney row={row} />}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
