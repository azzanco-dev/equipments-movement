import { Check } from 'lucide-react'
import {
  UnitWideCard,
  UnitWideCardFact,
  UnitWideCardSkeleton,
  UnitWideCardsHead,
} from '@/components/sales/UnitWideCard'
import { Skeleton, Tabs, TabsList, TabsTrigger, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { companyProjectNames } from '@/lib/companyProject'
import { ownershipBadge } from '@/lib/equipmentForm'
import {
  CARDS_CHIPS,
  CARDS_CHIP_TONE,
  cardContractState,
  cardVisitState,
  type CardsChip,
  type CardsChipTone,
} from '@/lib/operationsCards'
import { SALE_RATE_UNIT_LABEL_KEYS, isSaleRateUnit } from '@/lib/sales'
import type { OperationsCardRow } from '@/lib/salesData'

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

// --- The list ----------------------------------------------------------------

/** The width of the cards' end fact and of its heading. */
const END_COLUMN = 'lg:w-28'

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
 * contract, and ONE quiet fact at the end — the price unit of the supplier
 * line. No money on this list.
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
  const unitLabel = t('supplierPoRateUnit')

  const supplierName = (row: OperationsCardRow): string => {
    const status = row.equipment_ownership_status
    if (status === 'alazani') return t('equipmentCardOwned')
    if (status === 'external_supplier') return row.equipment_lessor_name ?? '—'
    return status ? t(ownershipBadge(status).key) : '—'
  }
  const placeOf = (row: OperationsCardRow): string | null => {
    const { company, project } = companyProjectNames(lang, row)
    return [company, project].filter(Boolean).join(' · ') || null
  }

  return (
    <div className="space-y-3">
      <UnitWideCardsHead
        end={<span className={cn('shrink-0', END_COLUMN)}>{unitLabel}</span>}
      />
      {loading ? (
        <div className="space-y-3" aria-busy="true">
          {Array.from({ length: loadingRows }, (_, index) => (
            <UnitWideCardSkeleton
              key={index}
              end={
                <div className={cn('shrink-0', END_COLUMN)}>
                  <Skeleton variant="text" className="w-12" />
                </div>
              }
            />
          ))}
        </div>
      ) : (
        <ul role="list" aria-label={t('equipmentCards')} className="space-y-3">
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
                  }}
                  place={placeOf(row)}
                  visit={cardVisitState(row)}
                  entryAt={row.entry_at}
                  exitAt={row.exit_at}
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
                  end={
                    <UnitWideCardFact label={unitLabel} className={END_COLUMN}>
                      {isSaleRateUnit(row.supplier_rate_unit)
                        ? t(SALE_RATE_UNIT_LABEL_KEYS[row.supplier_rate_unit])
                        : '—'}
                    </UnitWideCardFact>
                  }
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
