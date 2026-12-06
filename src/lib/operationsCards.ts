/**
 * «كروت المعدات», a page of «العمليات والتشغيل» (owner 2026-12-06,
 * the Figma frame «كروت المعدات / القائمة»): the cards as WIDE CARDS under
 * the chips «الكل / داخل الان / خرجت / بدون عقد تاجير», with their money read
 * only (owner «الاول», 2026-12-06: shown, not written or approved here).
 *
 * The chip lives in the URL under its own key (`chip`; no key = «الكل»),
 * beside the list's unprefixed keys. It is applied on
 * the server as plain conditions over `sales_equipment_cards`:
 *
 * - «داخل الان»: the card's entry is known and no exit closes it
 *   (`entry_at` set, `exit_at` NULL). A card whose movement the reader may
 *   not see has neither date and is in neither visit chip.
 * - «خرجت»: `exit_at` set.
 * - «بدون عقد تاجير»: `has_client_po = false` — no OPEN rental contract
 *   (client PO), the condition of the list's own contract filter.
 *
 * This file has no runtime imports so the node tests can load it directly.
 */

export type CardsChip = 'all' | 'inside' | 'exited' | 'no_contract'

/** The chips in their order; the first is the default. */
export const CARDS_CHIPS: readonly CardsChip[] = [
  'all',
  'inside',
  'exited',
  'no_contract',
]

export const DEFAULT_CARDS_CHIP: CardsChip = 'all'

/** The URL key of the chosen chip. */
export const CARDS_CHIP_KEY = 'chip'

/** The chosen chip from the query string; an unknown value is «الكل». */
export function readCardsChip(
  get: (name: string) => string | null,
): CardsChip {
  const value = get(CARDS_CHIP_KEY) as CardsChip | null
  return value && CARDS_CHIPS.includes(value) ? value : DEFAULT_CARDS_CHIP
}

/** What the chip writes to the URL: nothing for «الكل». */
export function cardsChipParam(chip: CardsChip): string | null {
  return chip === DEFAULT_CARDS_CHIP ? null : chip
}

/**
 * The query string after a chip is chosen: the chip's own key is set (or
 * dropped for «الكل») and the page goes back to the first; every other key —
 * the list's own — stays as it was.
 */
export function withCardsChip(search: string, chip: CardsChip): string {
  const query = new URLSearchParams(search)
  const value = cardsChipParam(chip)
  if (value) query.set(CARDS_CHIP_KEY, value)
  else query.delete(CARDS_CHIP_KEY)
  query.delete('page')
  return query.toString()
}

export type CardsChipTone = 'neutral' | 'success' | 'warning'

/** A chip's colour: inside green, without a contract amber, else neutral. */
export const CARDS_CHIP_TONE: Readonly<Record<CardsChip, CardsChipTone>> = {
  all: 'neutral',
  inside: 'success',
  exited: 'neutral',
  no_contract: 'warning',
}

/** One server-side condition of a chip. */
export type CardsChipCondition =
  | { column: string; test: 'null' }
  | { column: string; test: 'not_null' }
  | { column: string; test: 'eq'; value: boolean }

/** The conditions a chip adds to the query (none for «الكل»). */
export function cardsChipConditions(
  chip: CardsChip,
): readonly CardsChipCondition[] {
  if (chip === 'inside')
    return [
      { column: 'entry_at', test: 'not_null' },
      { column: 'exit_at', test: 'null' },
    ]
  if (chip === 'exited') return [{ column: 'exit_at', test: 'not_null' }]
  if (chip === 'no_contract')
    return [{ column: 'has_client_po', test: 'eq', value: false }]
  return []
}

type ChipQuery = {
  is: (column: string, value: null) => ChipQuery
  not: (column: string, operator: 'is', value: null) => ChipQuery
  eq: (column: string, value: boolean) => ChipQuery
}

/** Applies a chip's conditions to a PostgREST query; typed loosely (as
 *  `applyListFilters`) so the pure tests can pass a recorder. */
export function applyCardsChip<T>(source: T, chip: CardsChip): T {
  let query = source as unknown as ChipQuery
  for (const condition of cardsChipConditions(chip)) {
    if (condition.test === 'null') query = query.is(condition.column, null)
    else if (condition.test === 'not_null')
      query = query.not(condition.column, 'is', null)
    else query = query.eq(condition.column, condition.value)
  }
  return query as unknown as T
}

/** Where a card's visit stands, as the card's badge shows it: `null` when
 *  the entry is not known to the reader (no badge, never a guess). */
export type CardVisitState = 'inside' | 'exited'

export function cardVisitState(row: {
  entry_at: string | null
  exit_at: string | null
}): CardVisitState | null {
  if (row.exit_at) return 'exited'
  return row.entry_at ? 'inside' : null
}

/**
 * The rental contract of a card as the card prints it: `open` = on an open
 * contract (the green pill), `closed` = its latest contract is closed (the
 * muted pill; the card is in «بدون عقد تاجير» like any card without an open
 * one), `none` = on no contract.
 */
export type CardContractState = 'open' | 'closed' | 'none'

export function cardContractState(row: {
  client_po_number: string | null
  has_client_po: boolean
}): CardContractState {
  if (!row.client_po_number) return 'none'
  return row.has_client_po ? 'open' : 'closed'
}

/**
 * The pricing of a card as its status column reads it (read only on this
 * page, owner «الاول» 2026-12-06; the frame's four states):
 *
 * - `approved`: «الاسعار معتمدة» (the card's `pricing_status`);
 * - `no_supplier_price`: «ناقص سعر المورد» — the card has a supplier PO
 *   line whose price is not set yet. A card with no supplier line at all
 *   already reads «بدون PO» (or is owned), and a reader without the
 *   purchasing side gets no line either: no guess either way;
 * - `no_client_price`: «ناقص سعر العميل» — no «قيمة الايجار» on the card;
 * - `pending`: both prices set, «بانتظار اعتماد الاسعار».
 */
export type CardPriceState =
  | 'approved'
  | 'no_supplier_price'
  | 'no_client_price'
  | 'pending'

const isMissing = (value: number | string | null | undefined) =>
  value === null || value === undefined || value === ''

export function cardPriceState(row: {
  pricing_status: string | null
  supplier_line_id: string | null
  supplier_price: number | string | null
  card_client_price: number | string | null
}): CardPriceState {
  if (row.pricing_status === 'approved') return 'approved'
  if (row.supplier_line_id && isMissing(row.supplier_price))
    return 'no_supplier_price'
  if (isMissing(row.card_client_price)) return 'no_client_price'
  return 'pending'
}

/** `cardPriceState` of a «كروت المعدات» row: the EFFECTIVE client price
 *  (the contract line's, else the legacy card price). */
export function operationsCardPriceState(row: {
  pricing_status: string | null
  supplier_line_id: string | null
  supplier_price: number | string | null
  effective_client_price: number | string | null
}): CardPriceState {
  return cardPriceState({
    pricing_status: row.pricing_status,
    supplier_line_id: row.supplier_line_id,
    supplier_price: row.supplier_price,
    card_client_price: row.effective_client_price,
  })
}

export type CardPriceTone = 'success' | 'warning' | 'neutral'

/** A price state's badge colour: approved green, a missing price amber. */
export const CARD_PRICE_TONE: Readonly<Record<CardPriceState, CardPriceTone>> =
  {
    approved: 'success',
    no_supplier_price: 'warning',
    no_client_price: 'warning',
    pending: 'neutral',
  }
