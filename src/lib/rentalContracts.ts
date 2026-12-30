import type { Language, TranslationKey } from '@/i18n/translations'
import type { CompanyProjectSource } from '@/lib/companyProject'
import { cardPriceState, type CardPriceState } from '@/lib/operationsCards'
import type { SaleRateUnit } from '@/lib/sales'

/**
 * «عقود التاجير» (`/operations/contracts`, stage 2 of the rental cycle, lead's
 * plan 2026-12-06): the PURE rules of the page that replaces «اسعار المعدات»
 * and «PO العملاء» — its two views and their URL keys, the chips of «حسب
 * المعدات» and their server conditions, the price state and the approval
 * blocker on the EFFECTIVE client price of 0223, the selection rules of
 * «ربط بعقد تاجير», the count words, the reference types of a contract, the
 * payloads of the write functions, and the FROZEN contract of the link
 * dialog (`LinkableCard`, `LinkCardsDialogProps`).
 *
 * «عقد التاجير» is a `client_pos` row (the database names stay). The client
 * price of a card is its contract line's (`client_po_equipment.price`); a
 * card with no contract line keeps its legacy card price until it is linked
 * (`sales_equipment_cards.effective_client_price`, `client_price_source`).
 * The price UNIT is always purchasing's, the card's `card_rate_unit`.
 *
 * Nothing here calls the database or React. The only runtime import is the
 * pure `@/lib/operationsCards` (itself import-free), so node tests can load
 * this file with a recursive `@/lib` loader.
 */

// --- The two views and their URL keys ------------------------------------------------

/** «حسب المعدات» (`units`, the default) or «حسب العقود» (`contracts`). */
export type RentalContractsView = 'units' | 'contracts'

/** The URL key of the view. «حسب المعدات» writes none; «حسب العقود»
 *  writes `contracts` (`orders` is read as a synonym, the old «PO العملاء»
 *  links); `units` is written only when the URL would otherwise open the
 *  contracts view (see `withRentalContractsView`). */
export const RENTAL_VIEW_KEY = 'view'

/** The prefix of the «حسب المعدات» list state (`useDataListState`'s
 *  second argument). */
export const RENTAL_UNITS_URL_PREFIX = 'u'

/** The list keys of «حسب المعدات» (prefixed). */
export const RENTAL_UNITS_LIST_KEYS: readonly string[] = [
  'uq',
  'ufilters',
  'usort',
  'udir',
  'upage',
  'usize',
]

/** The list keys of «حسب العقود» (unprefixed): one of them in a URL with no
 *  `view` opens the contracts view (the purchasing / logs rule). */
export const RENTAL_CONTRACTS_LIST_KEYS: readonly string[] = [
  'q',
  'filters',
  'sort',
  'dir',
  'page',
  'size',
]

/** The URL key of the chosen chip of «حسب المعدات». */
export const RENTAL_UNITS_CHIP_KEY = 'uchip'

/** The URL key of the toggle «بدون عقد تاجير» (`1` = on). */
export const RENTAL_UNITS_NO_CONTRACT_KEY = 'unocontract'

/** The page's own path (sidebar child and page key `operations/contracts`;
 *  under «العمليات والتشغيل» since 2026-12-07). */
export const RENTAL_CONTRACTS_PATH = '/operations/contracts'

/** The parent and back fallback of a contract page: the contracts view. */
export const RENTAL_CONTRACTS_LIST_HREF = '/operations/contracts?view=contracts'

/** Every path that opens the page `operations/contracts` (the URL is never
 *  rewritten): its own, its path of 2026-12-06 and the two pages it
 *  replaced. /sales is no longer one of them (it opens «عروض الاسعار»). */
export const RENTAL_CONTRACTS_PATHS: readonly string[] = [
  '/operations/contracts',
  '/sales/contracts',
  '/sales/orders',
  '/sales/prices',
]

const ORDERS_PATH = '/sales/orders'

function normalisePath(pathname: string): string {
  const path = pathname.split(/[?#]/)[0] ?? ''
  return path.length > 1 ? path.replace(/\/+$/, '') : path
}

/** True for a path that opens the page «عقود التاجير». */
export function isRentalContractsPath(pathname: string): boolean {
  return RENTAL_CONTRACTS_PATHS.includes(normalisePath(pathname))
}

/** The contract page (`/sales/:id`). */
export function rentalContractHref(contractId: string): string {
  return `/sales/${encodeURIComponent(contractId)}`
}

/**
 * The view a URL opens: an explicit `view` wins (`contracts` / `orders` →
 * contracts, `units` → units); else an unprefixed list key, or the old path
 * `/sales/orders`, opens the contracts view; else «حسب المعدات».
 */
export function resolveRentalContractsView(
  pathname: string,
  get: (name: string) => string | null,
): RentalContractsView {
  const view = get(RENTAL_VIEW_KEY)
  if (view === 'contracts' || view === 'orders') return 'contracts'
  if (view === 'units') return 'units'
  if (RENTAL_CONTRACTS_LIST_KEYS.some((key) => get(key) !== null))
    return 'contracts'
  if (normalisePath(pathname) === ORDERS_PATH) return 'contracts'
  return 'units'
}

/**
 * The query string after the user picks a view; every list key of both
 * views stays, so Back restores each. «حسب العقود» writes `view=contracts`;
 * «حسب المعدات» drops `view`, unless an unprefixed list key or the path
 * `/sales/orders` would then open the contracts view, where it writes
 * `view=units`.
 */
export function withRentalContractsView(
  pathname: string,
  search: string,
  next: RentalContractsView,
): string {
  const query = new URLSearchParams(search)
  if (next === 'contracts') {
    query.set(RENTAL_VIEW_KEY, 'contracts')
    return query.toString()
  }
  query.delete(RENTAL_VIEW_KEY)
  const opensContracts =
    RENTAL_CONTRACTS_LIST_KEYS.some((key) => query.has(key)) ||
    normalisePath(pathname) === ORDERS_PATH
  if (opensContracts) query.set(RENTAL_VIEW_KEY, 'units')
  return query.toString()
}

// --- The chips and the toggle of «حسب المعدات» ----------------------------------------

export type RentalUnitsChip =
  'all' | 'no_client_price' | 'no_supplier_price' | 'pending' | 'approved'

/** The chips in their order; the first is the default (no URL key). */
export const RENTAL_UNITS_CHIPS: readonly RentalUnitsChip[] = [
  'all',
  'no_client_price',
  'no_supplier_price',
  'pending',
  'approved',
]

export const DEFAULT_RENTAL_UNITS_CHIP: RentalUnitsChip = 'all'

/** «الكل / ناقص ايجار العميل / ناقص سعر المورد / بانتظار اعتماد الاسعار /
 *  الاسعار معتمدة» — the same words as the price-state badge. */
export const RENTAL_UNITS_CHIP_LABEL_KEYS: Readonly<
  Record<RentalUnitsChip, TranslationKey>
> = {
  all: 'all',
  no_client_price: 'opsCardsNoClientPrice',
  no_supplier_price: 'opsCardsNoSupplierPrice',
  pending: 'opsCardsPricePending',
  approved: 'opsCardsPriceApproved',
}

export type RentalUnitsChipTone = 'neutral' | 'success' | 'warning' | 'info'

/** A chip's colour: the missing prices amber, approved green. */
export const RENTAL_UNITS_CHIP_TONE: Readonly<
  Record<RentalUnitsChip, RentalUnitsChipTone>
> = {
  all: 'neutral',
  no_client_price: 'warning',
  no_supplier_price: 'warning',
  pending: 'info',
  approved: 'success',
}

/** The chosen chip from the query string; an unknown value is «الكل». */
export function readRentalUnitsChip(
  get: (name: string) => string | null,
): RentalUnitsChip {
  const value = get(RENTAL_UNITS_CHIP_KEY) as RentalUnitsChip | null
  return value && RENTAL_UNITS_CHIPS.includes(value)
    ? value
    : DEFAULT_RENTAL_UNITS_CHIP
}

/**
 * The query string after a chip is chosen: its key is set (dropped for
 * «الكل») and «حسب المعدات» goes back to its first page (`upage`); every
 * other key stays.
 */
export function withRentalUnitsChip(
  search: string,
  chip: RentalUnitsChip,
): string {
  const query = new URLSearchParams(search)
  if (chip === DEFAULT_RENTAL_UNITS_CHIP) query.delete(RENTAL_UNITS_CHIP_KEY)
  else query.set(RENTAL_UNITS_CHIP_KEY, chip)
  query.delete('upage')
  return query.toString()
}

/** True while the toggle «بدون عقد تاجير» is on (`unocontract=1`). */
export function readRentalUnitsNoContract(
  get: (name: string) => string | null,
): boolean {
  return get(RENTAL_UNITS_NO_CONTRACT_KEY) === '1'
}

/** The query string after the toggle changes; back to the first page. */
export function withRentalUnitsNoContract(search: string, on: boolean): string {
  const query = new URLSearchParams(search)
  if (on) query.set(RENTAL_UNITS_NO_CONTRACT_KEY, '1')
  else query.delete(RENTAL_UNITS_NO_CONTRACT_KEY)
  query.delete('upage')
  return query.toString()
}

/** One test on one column of `sales_equipment_cards`. */
export type RentalUnitsTest =
  | { column: string; test: 'null' }
  | { column: string; test: 'not_null' }
  | { column: string; test: 'eq'; value: string | boolean }
  | { column: string; test: 'neq'; value: string }

/** One server-side condition over `sales_equipment_cards`: a test, or
 *  `any` = at least one of its tests (a PostgREST `or=(…)`). */
export type RentalUnitsCondition =
  RentalUnitsTest | { test: 'any'; of: readonly RentalUnitsTest[] }

/** 0252: an Al-Azani card (made at the entry, no supplier PO line). */
const ALAZANI: RentalUnitsTest = {
  column: 'equipment_ownership_status',
  test: 'eq',
  value: 'alazani',
}

/** A supplier price, or an Al-Azani card, which needs none (0252). */
const SUPPLIER_PRICE_OR_ALAZANI: RentalUnitsCondition = {
  test: 'any',
  of: [{ column: 'supplier_price', test: 'not_null' }, ALAZANI],
}

/** Not an Al-Azani card (a unit with no owner class included). */
const NOT_ALAZANI: RentalUnitsCondition = {
  test: 'any',
  of: [
    { column: 'equipment_ownership_status', test: 'null' },
    { column: 'equipment_ownership_status', test: 'neq', value: 'alazani' },
  ],
}

/**
 * «حسب المعدات» lists EVERY card: since 0267 (owner 2026-12-21) a supplier
 * unit's card opens at its project entry, before purchasing's PO, so sales
 * can type its rent and link it to a contract from the entry (it waits in
 * «ناقص سعر المورد» until the PO). Before it the list read «a supplier PO
 * line or an Al-Azani card» (0252 / 0259: the Al-Azani card is made at the
 * entry with no supplier PO).
 */
export const RENTAL_UNITS_BASE_CONDITIONS: readonly RentalUnitsCondition[] = []

/**
 * The conditions of «حسب المعدات» for one chip and the toggle, the base one
 * first. An Al-Azani card has no supplier price to wait for: it is approved
 * on its client price alone (`approve_equipment_card_pricing`, 0252).
 *
 * - «ناقص ايجار العميل»: draft, the supplier price set or an Al-Azani card,
 *   no effective client price;
 * - «ناقص سعر المورد»: draft, no supplier price, not an Al-Azani card;
 * - «بانتظار اعتماد الاسعار»: draft, the supplier price set or an Al-Azani
 *   card, an effective client price;
 * - «الاسعار معتمدة»: approved;
 * - the toggle «بدون عقد تاجير»: no OPEN contract (`has_client_po = false`),
 *   combined with any chip.
 *
 * Migration 0267 (`rental_units_chip_counts`, replacing 0259's, which
 * replaced 0257's) counts the same conditions.
 */
export function rentalUnitsConditions(
  chip: RentalUnitsChip,
  noContract: boolean,
): readonly RentalUnitsCondition[] {
  const conditions: RentalUnitsCondition[] = [...RENTAL_UNITS_BASE_CONDITIONS]
  const draft: RentalUnitsCondition = {
    column: 'pricing_status',
    test: 'eq',
    value: 'draft',
  }
  if (chip === 'no_client_price')
    conditions.push(draft, SUPPLIER_PRICE_OR_ALAZANI, {
      column: 'effective_client_price',
      test: 'null',
    })
  else if (chip === 'no_supplier_price')
    conditions.push(
      draft,
      { column: 'supplier_price', test: 'null' },
      NOT_ALAZANI,
    )
  else if (chip === 'pending')
    conditions.push(draft, SUPPLIER_PRICE_OR_ALAZANI, {
      column: 'effective_client_price',
      test: 'not_null',
    })
  else if (chip === 'approved')
    conditions.push({ column: 'pricing_status', test: 'eq', value: 'approved' })
  if (noContract)
    conditions.push({ column: 'has_client_po', test: 'eq', value: false })
  return conditions
}

/** One test as a PostgREST logic-tree item (`col.not.is.null`, …). The
 *  values are fixed words of this file, never user input. */
function rentalUnitsTestFilter(test: RentalUnitsTest): string {
  if (test.test === 'null') return `${test.column}.is.null`
  if (test.test === 'not_null') return `${test.column}.not.is.null`
  if (test.test === 'neq') return `${test.column}.neq.${test.value}`
  return `${test.column}.eq.${String(test.value)}`
}

type ConditionQuery = {
  is: (column: string, value: null) => ConditionQuery
  not: (column: string, operator: 'is', value: null) => ConditionQuery
  eq: (column: string, value: string | boolean) => ConditionQuery
  neq: (column: string, value: string) => ConditionQuery
  or: (filters: string) => ConditionQuery
}

/** Applies the conditions to a PostgREST query; typed loosely (as
 *  `applyListFilters`) so the pure tests can pass a recorder. An `any`
 *  condition is one more `or=(…)`, ANDed with the search's own. */
export function applyRentalUnitsConditions<T>(
  source: T,
  conditions: readonly RentalUnitsCondition[],
): T {
  let query = source as unknown as ConditionQuery
  for (const condition of conditions) {
    if (condition.test === 'any')
      query = query.or(condition.of.map(rentalUnitsTestFilter).join(','))
    else if (condition.test === 'null') query = query.is(condition.column, null)
    else if (condition.test === 'not_null')
      query = query.not(condition.column, 'is', null)
    else if (condition.test === 'neq')
      query = query.neq(condition.column, condition.value)
    else query = query.eq(condition.column, condition.value)
  }
  return query as unknown as T
}

/** The chips' counts; `null` = not read yet or the read failed (never 0). */
export type RentalUnitsChipCounts = Readonly<
  Record<RentalUnitsChip, number | null>
>

export const NO_RENTAL_UNITS_CHIP_COUNTS: RentalUnitsChipCounts = {
  all: null,
  no_client_price: null,
  no_supplier_price: null,
  pending: null,
  approved: null,
}

// --- Price state, rent value and the approval blocker (effective values) ---------------

/** The columns of a «حسب المعدات» row the rules below read (0223). */
export interface RentalUnitPricing {
  pricing_status: string | null
  /** The card's price unit (purchasing's). */
  card_rate_unit: string | null
  /** The contract line's price when the card has a client line (even
   *  NULL), else the legacy card price. */
  effective_client_price: number | string | null
  effective_client_price_unit: string | null
  client_price_source: string | null
  /** The open contract's line first, else the latest (closed) one. */
  client_line_id: string | null
  /** On an OPEN contract. */
  has_client_po: boolean
  supplier_line_id: string | null
  supplier_price: number | string | null
  supplier_rate_unit: string | null
  /** 0252: an Al-Azani card (`alazani`) has no supplier line; its unit
   *  comes from the rental contract. Missing = a supplier card. */
  equipment_ownership_status?: string | null
}

/** 0252: an Al-Azani card — no supplier line, price, margin or PO of its
 *  own on «حسب المعدات»; its unit comes from the rental contract. */
export function isAlazaniUnit(row: {
  equipment_ownership_status?: string | null
}): boolean {
  return row.equipment_ownership_status === 'alazani'
}

const toNumber = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  const amount = typeof value === 'string' ? Number(value) : value
  return Number.isNaN(amount) ? null : amount
}

/** The four states of the badge, on the EFFECTIVE client price (the rule
 *  of `cardPriceState`, which `/operations/cards` keeps on its own). An
 *  Al-Azani card (0252) has no supplier side: never «ناقص سعر المورد», as
 *  the chips of `rentalUnitsConditions`. */
export function rentalUnitPriceState(
  row: Pick<
    RentalUnitPricing,
    | 'pricing_status'
    | 'supplier_line_id'
    | 'supplier_price'
    | 'effective_client_price'
    | 'equipment_ownership_status'
  >,
): CardPriceState {
  return cardPriceState({
    pricing_status: row.pricing_status,
    supplier_line_id: isAlazaniUnit(row) ? null : row.supplier_line_id,
    supplier_price: row.supplier_price,
    card_client_price: row.effective_client_price,
  })
}

/**
 * Lead's decision 1: the card's ONLY contract line is on a CLOSED contract
 * (a client line exists, none is open). Its rent value is read only — the
 * price functions would write the legacy card price, which the effective
 * price never reads while the closed line exists — with a hint to link the
 * card to a new contract.
 */
export function isClosedContractOnly(
  row: Pick<RentalUnitPricing, 'client_line_id' | 'has_client_po'>,
): boolean {
  return Boolean(row.client_line_id) && !row.has_client_po
}

/**
 * Lead's decision 2: a price whose unit is not the card's unit (the legacy
 * card prices of three cards today). It is shown with its own unit and a
 * warning; saving sends the card's unit; approval stays blocked until the
 * value is typed again.
 */
export function isLegacyUnitMismatch(
  row: Pick<
    RentalUnitPricing,
    'effective_client_price' | 'effective_client_price_unit' | 'card_rate_unit'
  >,
): boolean {
  return (
    toNumber(row.effective_client_price) !== null &&
    Boolean(row.effective_client_price_unit) &&
    Boolean(row.card_rate_unit) &&
    row.effective_client_price_unit !== row.card_rate_unit
  )
}

/**
 * How the card's rent value is shown: `editable` (typed inline by
 * `sales.manage`), `approved` (read only until «رجوع للتعديل»),
 * `closed_contract` (read only, decision 1).
 */
export type RentValueMode = 'editable' | 'approved' | 'closed_contract'

export function rentValueMode(
  row: Pick<
    RentalUnitPricing,
    'pricing_status' | 'client_line_id' | 'has_client_po'
  >,
): RentValueMode {
  if (row.pricing_status === 'approved') return 'approved'
  if (isClosedContractOnly(row)) return 'closed_contract'
  return 'editable'
}

/**
 * How the card's supplier price is shown (owner 2026-12-29, 0310):
 * `editable` (typed inline by `purchasing.manage`), `approved` (locked until
 * «رجوع للتعديل»: its PO is approved, or the card's pricing is), `none` (no
 * supplier line: an Al-Azani card, or a unit on no supplier PO). An unknown
 * PO state is locked. The database refuses the same writes
 * (`po_approved_locked`, `card_pricing_approved_locked`).
 */
export type SupplierPriceMode = 'editable' | 'approved' | 'none'

export function supplierPriceMode(
  row: Pick<
    RentalUnitPricing,
    'pricing_status' | 'supplier_line_id' | 'equipment_ownership_status'
  > & { supplier_po_approval_status: string | null },
): SupplierPriceMode {
  if (isAlazaniUnit(row) || !row.supplier_line_id) return 'none'
  return row.pricing_status === 'draft' &&
    row.supplier_po_approval_status === 'draft'
    ? 'editable'
    : 'approved'
}

/**
 * Why «اعتماد الاسعار والهامش» cannot run on this card now, or null: the
 * checks of `approve_equipment_card_pricing` on the effective price, in the
 * order the user can fix them, plus the screen's own ones — the unsaved
 * value, decision 1 (closed contract only) and decision 2 (a price in
 * another unit must be typed again). The database re-checks its own.
 */
export function rentalUnitApprovalBlocker(
  row: RentalUnitPricing,
  options: { unsaved?: boolean } = {},
): TranslationKey | null {
  if (row.pricing_status === 'approved') return 'cardPricingErrorNotDraft'
  if (options.unsaved) return 'cardPricingBlockedUnsaved'
  if (isClosedContractOnly(row)) return 'rentalUnitClosedContractHint'
  if (toNumber(row.effective_client_price) === null)
    return 'cardPricingBlockedNoClientPrice'
  // 0252 (owner 2026-12-16): an Al-Azani card is approved on its client
  // price alone — no supplier line, price or unit to check, and its unit is
  // the rental contract's (approve_equipment_card_pricing skips them too).
  if (isAlazaniUnit(row)) return null
  if (!row.supplier_line_id) return 'cardPricingBlockedNoSupplierLine'
  if (toNumber(row.supplier_price) === null)
    return 'cardPricingBlockedNoSupplierPrice'
  if (isLegacyUnitMismatch(row)) return 'rentalUnitRetypePrice'
  if (
    row.effective_client_price_unit &&
    row.supplier_rate_unit &&
    row.effective_client_price_unit !== row.supplier_rate_unit
  )
    return 'cardPricingBlockedUnitMismatch'
  return null
}

// --- Selection and «ربط بعقد تاجير» ---------------------------------------------------

/** Lead's decision 3: the checkbox shows only on a card with no OPEN
 *  contract (a closed-only card can be linked to a new one). */
export function isLinkableUnit(row: { has_client_po: boolean }): boolean {
  return !row.has_client_po
}

/**
 * Why the selected cards cannot be linked together, or null: one contract
 * belongs to ONE company and project, so a selection across companies or
 * projects is refused with its reason. An empty selection is not refused
 * here (the button is disabled with nothing selected).
 */
export function linkSelectionBlocker(
  cards: readonly { companyId: string; projectId: string }[],
): TranslationKey | null {
  if (cards.length < 2) return null
  const first = cards[0]
  if (cards.some((card) => card.companyId !== first.companyId))
    return 'rentalLinkMixedCompanies'
  if (cards.some((card) => card.projectId !== first.projectId))
    return 'rentalLinkMixedProjects'
  return null
}

/**
 * The selection after a checkbox changes, keyed by card id so it survives
 * paging (the caller clears it after a link). Returns a new map.
 */
export function toggleRentalSelection(
  selection: ReadonlyMap<string, LinkableCard>,
  card: LinkableCard,
  selected: boolean,
): Map<string, LinkableCard> {
  const next = new Map(selection)
  if (selected) next.set(card.cardId, card)
  else next.delete(card.cardId)
  return next
}

/** The grammatical case of the count words: `oblique` after a noun or a
 *  preposition («ربط معدتين»), `nominative` as the subject («رُبطت
 *  معدتان»). */
export type ArabicCase = 'oblique' | 'nominative'

/**
 * «معدة واحدة» / «معدتين» (or «معدتان») / «3 معدات» / «11 معدة»; English
 * «1 unit» / «N units».
 */
export function rentalUnitsWords(
  count: number,
  lang: Language,
  grammaticalCase: ArabicCase = 'oblique',
): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'unit' : 'units'}`
  if (count === 1) return 'معدة واحدة'
  if (count === 2) return grammaticalCase === 'nominative' ? 'معدتان' : 'معدتين'
  if (count >= 3 && count <= 10) return `${count} معدات`
  return `${count} معدة`
}

/** The link button: «ربط معدة واحدة / معدتين / 3 معدات بعقد تاجير». */
export function rentalLinkButtonLabel(count: number, lang: Language): string {
  if (lang === 'en')
    return `Link ${rentalUnitsWords(count, 'en')} to a rental contract`
  return `ربط ${rentalUnitsWords(count, 'ar')} بعقد تاجير`
}

/** The success words after a link: «رُبطت معدتان بعقد التاجير». */
export function rentalLinkedMessage(count: number, lang: Language): string {
  if (lang === 'en')
    return `${rentalUnitsWords(count, 'en')} linked to the rental contract`
  return `رُبطت ${rentalUnitsWords(count, 'ar', 'nominative')} بعقد التاجير`
}

// --- Reference types of a contract -------------------------------------------------------

/** `client_pos.reference_type` (0222): the document the contract stands on. */
export type RentalReferenceType = 'contract' | 'po' | 'quotation'

export const RENTAL_REFERENCE_TYPES: readonly RentalReferenceType[] = [
  'contract',
  'po',
  'quotation',
]

/** «عقد» / «امر شراء» / «عرض سعر». The type shows ONLY in the form;
 *  everywhere else the reference number alone. */
export const RENTAL_REFERENCE_TYPE_LABEL_KEYS: Readonly<
  Record<RentalReferenceType, TranslationKey>
> = {
  contract: 'rentalRefTypeContract',
  po: 'rentalRefTypePo',
  quotation: 'rentalRefTypeQuotation',
}

export function isRentalReferenceType(
  value: string | null | undefined,
): value is RentalReferenceType {
  return RENTAL_REFERENCE_TYPES.includes(value as RentalReferenceType)
}

// --- The contract's numbers (0227) --------------------------------------------------------

/**
 * A contract carries its internal number (`client_pos.contract_number`,
 * `RC260001`, set by the database) and an optional reference number
 * (`po_number`, «الرقم المرجعي»). The identity shown is the reference when
 * there is one, else the internal number; the internal number is the
 * secondary line only when a reference exists.
 */
export function rentalContractDisplayNumber(row: {
  po_number: string | null
  contract_number?: string | null
}): string {
  const reference = row.po_number?.trim()
  return reference || row.contract_number?.trim() || ''
}

/** The internal number to show UNDER the identity: only when the identity
 *  is the reference (else it would repeat). */
export function rentalContractSecondaryNumber(row: {
  po_number: string | null
  contract_number?: string | null
}): string | null {
  const reference = row.po_number?.trim()
  const internal = row.contract_number?.trim()
  return reference && internal ? internal : null
}

// --- The contract form -----------------------------------------------------------------------

/**
 * The shared fields of «عقد تاجير جديد» and its edit form, as typed (strings
 * like every form of the program). The company and the project come from
 * the selected cards or the form's own pickers, never from these fields.
 */
export interface RentalContractFormValues {
  /** '' = none; optional since 0227. */
  reference_type: RentalReferenceType | ''
  /** `client_pos.po_number`: the reference number, optional since 0227
   *  (the contract has its internal number), at most 60 characters. */
  reference_number: string
  /** `client_pos.issue_date` («تاريخ البداية»), `YYYY-MM-DD`. */
  start_date: string
  /** 0235: the way of «ايجار الدوام الاضافي»: «نسبة» (`pct`, the default)
   *  or «مبلغ ثابت» (`amount`, ONE amount for every unit of the contract,
   *  read in each unit's own rent unit). */
  additional_shift_mode: RentalShiftMode
  /** «النسبة %», 0 to 100, optional; read only in the way `pct`. */
  additional_shift_pct: string
  /** «المبلغ», 0 to 9999999999.99, optional; read only in the way `amount`. */
  additional_shift_amount: string
  notes: string
}

/** `client_pos.additional_shift_mode` (0235). */
export type RentalShiftMode = 'pct' | 'amount'

export const RENTAL_SHIFT_MODES: readonly RentalShiftMode[] = ['pct', 'amount']

export function isRentalShiftMode(
  value: string | null | undefined,
): value is RentalShiftMode {
  return value === 'pct' || value === 'amount'
}

/** A stored way; anything else (a row read before 0235) is `pct`. */
export function rentalShiftModeOf(
  value: string | null | undefined,
): RentalShiftMode {
  return isRentalShiftMode(value) ? value : 'pct'
}

export const RENTAL_CONTRACT_FIELD_ORDER: readonly (keyof RentalContractFormValues)[] =
  [
    'reference_type',
    'reference_number',
    'start_date',
    'additional_shift_mode',
    'additional_shift_pct',
    'additional_shift_amount',
    'notes',
  ]

export const EMPTY_RENTAL_CONTRACT_FORM: RentalContractFormValues = {
  reference_type: '',
  reference_number: '',
  start_date: '',
  additional_shift_mode: 'pct',
  additional_shift_pct: '',
  additional_shift_amount: '',
  notes: '',
}

/** One unit of the link dialog as typed: its rent value (optional, empty
 *  = «تحتاج سعر»), «الكمية التعاقدية» (optional, above zero) and note. */
export interface RentalLinkItemFormValues {
  price: string
  quantity: string
  note: string
}

/** «تعديل المعدة» on a contract (`update_client_po_equipment`): the price,
 *  the quantity and the note; never the unit nor the standard hours. */
export interface RentalContractLineFormValues {
  price: string
  quantity: string
  note: string
}

/** The form values of a stored contract (the edit form's start). */
export function rentalContractFormValuesOf(stored: {
  reference_type: string | null
  po_number: string | null
  issue_date: string
  additional_shift_pct: number | string | null
  /** 0235; missing or unknown = `pct`. */
  additional_shift_mode?: string | null
  additional_shift_amount?: number | string | null
  notes: string | null
}): RentalContractFormValues {
  const mode = rentalShiftModeOf(stored.additional_shift_mode)
  const pct = toNumber(stored.additional_shift_pct)
  const amount = toNumber(stored.additional_shift_amount)
  return {
    reference_type: isRentalReferenceType(stored.reference_type)
      ? stored.reference_type
      : '',
    reference_number: stored.po_number ?? '',
    start_date: stored.issue_date,
    additional_shift_mode: mode,
    // Only the figure of the way in force (the other one is NULL anyway).
    additional_shift_pct: mode === 'pct' && pct !== null ? String(pct) : '',
    additional_shift_amount:
      mode === 'amount' && amount !== null ? String(amount) : '',
    notes: stored.notes ?? '',
  }
}

/** The percentage as typed, a number or null when empty. */
export function parseAdditionalShiftPct(value: string): number | null {
  const trimmed = value.trim()
  if (!trimmed) return null
  const pct = Number(trimmed)
  return Number.isNaN(pct) ? null : pct
}

/** The fixed amount as typed, a number or null when empty. */
export function parseAdditionalShiftAmount(value: string): number | null {
  return parseAdditionalShiftPct(value)
}

/** The way a form holds (a value missing from an older caller = `pct`). */
function formShiftMode(values: RentalContractFormValues): RentalShiftMode {
  return rentalShiftModeOf(values.additional_shift_mode)
}

// --- Payloads of the write functions (named parameters of 0223) ------------------------------

/** `set_equipment_card_client_prices.p_items`: ALWAYS the card's unit
 *  (sales never chooses a unit; decision 2 rewrites an old unit). */
export function unitPricesPayload(
  items: readonly {
    cardId: string
    price: number | null
    cardRateUnit: SaleRateUnit
  }[],
): { card_id: string; price: number | null; rate_unit: SaleRateUnit }[] {
  return items.map((item) => ({
    card_id: item.cardId,
    price: item.price,
    rate_unit: item.cardRateUnit,
  }))
}

/** `p_items` of `set_supplier_po_line_prices` (0310): each price with the
 *  unit it was typed in, so a line whose unit changed meanwhile is refused. */
export function supplierPricesPayload(
  items: readonly {
    lineId: string
    price: number | null
    rateUnit: SaleRateUnit
  }[],
): { line_id: string; price: number | null; rate_unit: SaleRateUnit }[] {
  return items.map((item) => ({
    line_id: item.lineId,
    price: item.price,
    rate_unit: item.rateUnit,
  }))
}

/** One card carried onto a contract (`p_cards` / `p_items`). */
export interface RentalLinkItem {
  cardId: string
  /** null = «تحتاج سعر». */
  price: number | null
  /** «الكمية التعاقدية» in the card's unit; null = no ceiling. */
  quantity: number | null
  note: string
  /** 0252: the unit chosen for an Al-Azani card (its unit comes from the
   *  rental contract); never set for a supplier card, whose unit is
   *  purchasing's. */
  rateUnit?: SaleRateUnit | null
}

export function rentalLinkItemsPayload(items: readonly RentalLinkItem[]): {
  card_id: string
  price: number | null
  quantity: number | null
  note: string | null
  rate_unit?: SaleRateUnit
}[] {
  return items.map((item) => ({
    card_id: item.cardId,
    price: item.price,
    quantity: item.quantity,
    note: item.note.trim() || null,
    // 0252: "rate_unit" only for an Al-Azani card; any other card keeps
    // the payload of 0223 (the card's own unit).
    ...(item.rateUnit ? { rate_unit: item.rateUnit } : {}),
  }))
}

/**
 * `create_client_po` for «عقد تاجير جديد»: no end date (`p_expiry_date`
 * NULL), no standard hours (the default), no `p_equipment`; `p_cards` only
 * when cards are linked in the same call.
 */
export function rentalContractCreateParams(input: {
  companyId: string
  projectId: string
  values: RentalContractFormValues
  cards?: readonly RentalLinkItem[]
}): Record<string, unknown> {
  // 0227: a blank number is stored NULL (no reference; the contract has
  // its internal number) and a type without a number is not sent.
  const reference = input.values.reference_number.trim()
  const params: Record<string, unknown> = {
    p_company_id: input.companyId,
    p_project_id: input.projectId,
    p_po_number: reference || null,
    p_issue_date: input.values.start_date,
    p_expiry_date: null,
    p_notes: input.values.notes.trim() || null,
    p_reference_type: reference ? input.values.reference_type || null : null,
  }
  // 0235: the way, and the figure of that way only (the database refuses
  // the figure of the other way).
  const mode = formShiftMode(input.values)
  params.p_additional_shift_mode = mode
  if (mode === 'amount')
    params.p_additional_shift_amount = parseAdditionalShiftAmount(
      input.values.additional_shift_amount,
    )
  else
    params.p_additional_shift_pct = parseAdditionalShiftPct(
      input.values.additional_shift_pct,
    )
  if (input.cards && input.cards.length > 0)
    params.p_cards = rentalLinkItemsPayload(input.cards)
  return params
}

/** The stored contract the edit wrapper needs (the trap of 0223). */
export interface StoredRentalContract {
  id: string
  issue_date: string
  /** Kept as stored: `update_client_po` writes whatever it receives. */
  expiry_date: string | null
  additional_shift_pct: number | string | null
  /** 0235; missing or unknown = `pct`. */
  additional_shift_mode?: string | null
  additional_shift_amount?: number | string | null
}

/**
 * `update_client_po` from the edit form. The trap: the function STORES the
 * expiry it receives (NULL erases it), so the stored `expiry_date` goes back
 * unchanged; the start date is the form's (the stored one when untouched).
 * «ايجار الدوام الاضافي» (0235): `p_additional_shift_mode` only when the way
 * changed (the database then empties the other figure itself); the figure
 * of the way in force is sent when typed — `p_additional_shift_pct` in the
 * way `pct`, `p_additional_shift_amount` in the way `amount`, never the
 * other one — and `p_clear_additional_shift` only when the stored figure of
 * the SAME way is emptied (never together with a figure). The reference
 * number and type are always sent as the form holds them (an untouched value
 * is the stored one): since 0227 a blank string CLEARS them (NULL would mean
 * «unchanged»), so an emptied field sends `''`, never null.
 */
export function rentalContractUpdateParams(
  stored: StoredRentalContract,
  values: RentalContractFormValues,
): Record<string, unknown> {
  const storedMode = rentalShiftModeOf(stored.additional_shift_mode)
  const mode = formShiftMode(values)
  const switched = mode !== storedMode
  const figure =
    mode === 'amount'
      ? parseAdditionalShiftAmount(values.additional_shift_amount ?? '')
      : parseAdditionalShiftPct(values.additional_shift_pct)
  const storedFigure = toNumber(
    mode === 'amount'
      ? stored.additional_shift_amount
      : stored.additional_shift_pct,
  )
  const clear = !switched && figure === null && storedFigure !== null
  const params: Record<string, unknown> = {
    p_client_po_id: stored.id,
    p_issue_date: values.start_date.trim() || stored.issue_date,
    p_expiry_date: stored.expiry_date,
    p_notes: values.notes.trim() || null,
  }
  if (mode === 'amount') params.p_additional_shift_amount = figure
  else params.p_additional_shift_pct = figure
  params.p_clear_additional_shift = clear
  params.p_po_number = values.reference_number.trim()
  params.p_reference_type = values.reference_type
  if (switched) params.p_additional_shift_mode = mode
  return params
}

/**
 * `update_client_po_equipment` for one contract line: the price, the
 * quantity and the note are VALUES (NULL clears them), so the current ones
 * are always sent; the unit and the standard hours are never sent (NULL
 * keeps the line's).
 */
export function contractLineUpdateParams(input: {
  lineId: string
  price: number | null
  quantity: number | null
  note: string
  /** 0252: the unit of an Al-Azani card's line (any valid unit); never
   *  sent for a supplier card. */
  rateUnit?: SaleRateUnit | null
}): Record<string, unknown> {
  return {
    p_line_id: input.lineId,
    p_price: input.price,
    p_quantity: input.quantity,
    p_note: input.note.trim() || null,
    ...(input.rateUnit ? { p_rate_unit: input.rateUnit } : {}),
  }
}

// --- The link dialog's FROZEN contract (packages B, C, D build on it) -------------------------

/**
 * One card handed to the link dialog. Built by `linkableCardOf` from a row
 * of «حسب المعدات» (or of `fetchLinkableCards`). Every card of one dialog
 * belongs to the same company and project (`linkSelectionBlocker`).
 */
export interface LinkableCard {
  /** `equipment_cards.id` — the `card_id` of the link items. */
  cardId: string
  companyId: string
  projectId: string
  /** The unit as the dialog lists it. */
  unit: {
    code: string | null
    type: string | null
    plate: string | null
    chassis: string | null
  }
  /** The company and project names (`companyProjectNames`). */
  place: CompanyProjectSource
  /** The card's price unit (purchasing's): the unit of `price` and of the
   *  contract quantity. */
  rateUnit: SaleRateUnit
  /** The rent value the dialog proposes for the contract line, in
   *  `rateUnit`; null = «تحتاج سعر». */
  price: number | null
  /** Where `price` comes from: the value typed on the page and not saved
   *  (`typed`), the card's latest (closed) contract line (`contract`), the
   *  legacy card price (`card`), or none. */
  priceSource: 'typed' | 'contract' | 'card' | null
  /** A stored price in ANOTHER unit (decision 2): shown with its own unit,
   *  never carried; `price` is then null. */
  otherUnitPrice: { price: number; unit: SaleRateUnit } | null
  /** 0252: an Al-Azani card — its unit is chosen on the rental contract
   *  line («شهري» / «يومي» …), not taken from a supplier line. */
  alazani?: boolean
  /** The card already sits on a contract line (open or closed), so its unit
   *  was chosen there. False for a card no contract has taken yet: its
   *  `rateUnit` is only the database default. */
  unitFromContract?: boolean
}

/**
 * The unit a link dialog starts with for one card (owner 2026-12-27, «على
 * اي اساس افترض انها شهرية؟»). An Al-Azani card that no contract has taken
 * yet has NO unit of its own — `month` on it is the column's default, not
 * a decision — so the dialog starts empty (null) and asks for a choice. A
 * card whose unit came from a contract, and every supplier card (its unit is
 * purchasing's), starts with the card's unit.
 */
export function initialContractUnit(
  card: Pick<LinkableCard, 'rateUnit' | 'alazani' | 'unitFromContract'>,
): SaleRateUnit | null {
  return card.alazani && !card.unitFromContract ? null : card.rateUnit
}

/** True while an Al-Azani row still shows the column's default unit: no
 *  contract line has set it, so the screens do not print it as a fact. */
export function isUnitUndecided(row: {
  equipment_ownership_status?: string | null
  client_price_source?: string | null
}): boolean {
  return isAlazaniUnit(row) && row.client_price_source !== 'contract'
}

/** What `onLinked` receives once the cards are on a contract. */
export interface LinkCardsResult {
  /** `client_pos.id` of the contract the cards are on now. */
  contractId: string
  /** Its number as shown: the reference (`client_pos.po_number`), else the
   *  internal number (`contract_number`, 0227). */
  contractNumber: string
  /** True when the dialog created the contract («عقد تاجير جديد»). */
  created: boolean
  /** How many cards were linked. */
  linked: number
}

/**
 * The link dialog («ربط بعقد تاجير», Figma frame `368:59715`): links the
 * given cards to an OPEN contract of their company and project
 * («عقد مسجل من قبل», `link_cards_to_client_po`) or to a new one
 * («عقد تاجير جديد», `create_client_po` with `p_cards`), each with its rent
 * value, «الكمية التعاقدية» and note. The caller clears its selection and
 * reloads in `onLinked`.
 */
export interface LinkCardsDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The selected cards, all of one company and project (non-empty). */
  cards: LinkableCard[]
  /** Called once after a successful link; the dialog closes itself. */
  onLinked: (result: LinkCardsResult) => void
}

/** The row columns `linkableCardOf` reads. */
export interface LinkableCardSource {
  card_id: string
  company_id: string
  project_id: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  card_rate_unit: SaleRateUnit
  effective_client_price: number | string | null
  effective_client_price_unit: string | null
  client_price_source: string | null
  /** 0252: `alazani` marks a card whose unit the contract line sets. */
  equipment_ownership_status?: string | null
}

/**
 * The dialog's card from a row: `typedPrice` is the page's unsaved value
 * (undefined = nothing typed; null = typed empty). A stored price in the
 * card's unit is proposed; one in another unit goes to `otherUnitPrice`.
 */
export function linkableCardOf(
  row: LinkableCardSource,
  typedPrice?: number | null,
): LinkableCard {
  const stored = toNumber(row.effective_client_price)
  const storedUnit = row.effective_client_price_unit as SaleRateUnit | null
  const sameUnit = !storedUnit || storedUnit === row.card_rate_unit
  const source =
    row.client_price_source === 'contract' || row.client_price_source === 'card'
      ? row.client_price_source
      : null
  let price: number | null = null
  let priceSource: LinkableCard['priceSource'] = null
  if (typedPrice !== undefined) {
    price = typedPrice
    priceSource = typedPrice === null ? null : 'typed'
  } else if (stored !== null && sameUnit) {
    price = stored
    priceSource = source
  }
  return {
    cardId: row.card_id,
    companyId: row.company_id,
    projectId: row.project_id,
    unit: {
      code: row.equipment_code,
      type: row.equipment_type,
      plate: row.equipment_plate_number,
      chassis: row.equipment_chassis_number,
    },
    place: {
      company_id: row.company_id,
      company_name_ar: row.company_name_ar,
      company_name_en: row.company_name_en,
      project_id: row.project_id,
      project_name_ar: row.project_name_ar,
      project_name_en: row.project_name_en,
    },
    rateUnit: row.card_rate_unit,
    price,
    priceSource,
    otherUnitPrice:
      stored !== null && storedUnit && !sameUnit
        ? { price: stored, unit: storedUnit }
        : null,
    alazani: isAlazaniUnit(row),
    unitFromContract: row.client_price_source === 'contract',
  }
}

// --- «الكمية التعاقدية» with its unit -------------------------------------------------

const QUANTITY_AR: Readonly<
  Record<
    SaleRateUnit,
    { one: string; two: string; few: string; tens: string; plain: string }
  >
> = {
  month: {
    one: 'شهر واحد',
    two: 'شهران',
    few: 'اشهر',
    tens: 'شهرا',
    plain: 'شهر',
  },
  week: {
    one: 'اسبوع واحد',
    two: 'اسبوعان',
    few: 'اسابيع',
    tens: 'اسبوعا',
    plain: 'اسبوع',
  },
  day: {
    one: 'يوم واحد',
    two: 'يومان',
    few: 'ايام',
    tens: 'يوما',
    plain: 'يوم',
  },
  hour: {
    one: 'ساعة واحدة',
    two: 'ساعتان',
    few: 'ساعات',
    tens: 'ساعة',
    plain: 'ساعة',
  },
}

const QUANTITY_EN: Readonly<
  Record<SaleRateUnit, { one: string; many: string }>
> = {
  month: { one: 'month', many: 'months' },
  week: { one: 'week', many: 'weeks' },
  day: { one: 'day', many: 'days' },
  hour: { one: 'hour', many: 'hours' },
}

/** The plain unit word of a contract quantity («شهر» / «يوم» / «ساعة»),
 *  shown after the quantity field. */
export function contractQuantityUnitWord(
  unit: SaleRateUnit,
  lang: Language,
): string {
  return lang === 'en' ? QUANTITY_EN[unit].one : QUANTITY_AR[unit].plain
}

/**
 * A stored contract quantity with its unit and the right number agreement:
 * «شهر واحد», «شهران», «3 اشهر», «45 يوما», «500 ساعة», «2.5 شهر» (English
 * «1 month», «3 months»). null for an empty or invalid quantity, so the
 * caller keeps showing what it showed before.
 */
export function contractQuantityText(
  quantity: number | string | null | undefined,
  unit: SaleRateUnit,
  lang: Language,
): string | null {
  const amount = typeof quantity === 'string' ? Number(quantity) : quantity
  if (amount === null || amount === undefined || Number.isNaN(amount))
    return null
  const text = new Intl.NumberFormat('en-US', {
    maximumFractionDigits: 2,
  }).format(amount)
  if (lang === 'en') {
    const words = QUANTITY_EN[unit]
    return `${text} ${amount === 1 ? words.one : words.many}`
  }
  const words = QUANTITY_AR[unit]
  if (!Number.isInteger(amount) || amount < 0) return `${text} ${words.plain}`
  if (amount === 1) return words.one
  if (amount === 2) return words.two
  if (amount <= 10) return `${text} ${words.few}`
  if (amount <= 99) return `${text} ${words.tens}`
  return `${text} ${words.plain}`
}
