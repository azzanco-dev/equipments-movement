import type { ListFilter } from '@/components/data-list/types'
import type { TranslationKey } from '@/i18n/translations'
import {
  classOfPartyValue,
  isSupplierOwnerClass,
  invoiceTotals,
  isUuid,
  rowStatus,
  type SupplierInvoiceKind,
  type SupplierPaymentStatus,
  type SupplierRowStatus,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'

/**
 * «استحقاقات وفواتير الموردين», stage 3 (owner 2026-12-14; the approved
 * frames `498:53359` / `498:54198` «بانتظار الفوترة», `498:54956` /
 * `498:55463` «المفوتر», `501:58886` the filter dialog) — the PURE side of
 * the page over migration 0245: the row of `supplier_dues_unit_months`, the
 * state chips, the multi-select filters turned into the readers' arguments,
 * and the figures of the summary strip. No client here.
 */

type Amount = number | string | null

/** `due_state` of 0245: the chip a row belongs to. */
export type SupplierDueState =
  'no_hours' | 'awaiting_approval' | 'ready' | 'held' | 'invoiced'

/**
 * One row of `supplier_dues_unit_months` (0245): the columns of the old
 * reader (`SupplierWaitingRow`) with the same names, then the new ones.
 * `card_month_id` is NULL on a month with no hours record («بدون ساعات»):
 * such a row is shown, never ticked, delivered, exported as a due or sent
 * to a new invoice; `row_id` keys every row.
 */
export interface SupplierDuesRow
  extends Omit<SupplierWaitingRow, 'card_month_id'> {
  card_month_id: string | null
  /** The frozen line amount once on a supplier invoice. */
  invoiced_amount: Amount
  /** The month record id, else the slot id «<card id>:YYYY-MM». */
  row_id: string
  /** A hours record exists for the month. */
  recorded: boolean
  has_supplier_po: boolean
  supplier_invoiced: boolean
  due_state: SupplierDueState
  /** The amount the list shows, before VAT; NULL without a record. */
  due_amount: Amount
  due_without_additional: boolean
  can_select: boolean
  can_invoice: boolean
  can_deliver: boolean
  not_delivered: boolean
  delivered_at: string | null
  delivered_by_name: string | null
  sales_invoice_id: string | null
  sales_invoice_number: string | null
  sales_invoice_file_path: string | null
  /** What operations typed on the hours page (the record's note, else
   *  «ملاحظة بدون ساعات» of 0232). */
  operations_note: string | null
  supplier_invoice_date: string | null
  supplier_invoice_subtotal: Amount
  supplier_invoice_vat_amount: Amount
  supplier_invoice_total: Amount
  supplier_invoice_supplier_amount: Amount
  supplier_invoice_file_path: string | null
  /** 0246: the payment of the row's supplier invoice (NULL off an invoice). */
  supplier_invoice_payment_status: SupplierPaymentStatus | null
  supplier_invoice_paid_on: string | null
  supplier_invoice_hold_note: string | null
  /** 0256: «المفوتر» (`tax`) or «نقدي» (`cash`); NULL off an invoice. */
  supplier_invoice_kind: SupplierInvoiceKind | null
}

/** A row with a hours record: the one kind the selection, the delivery, the
 *  statement and the supplier's figures take. */
export type SupplierDuesRecordedRow = SupplierDuesRow & { card_month_id: string }

export function isRecordedRow(
  row: SupplierDuesRow,
): row is SupplierDuesRecordedRow {
  return row.card_month_id !== null
}

/** The box of a row can be ticked (0245 `can_select`: the «مستخلص» and
 *  «تسليم الكرت»; a row with no record never). */
export function canSelectDue(
  row: SupplierDuesRow,
): row is SupplierDuesRecordedRow {
  return isRecordedRow(row) && row.can_select === true
}

/**
 * The badge of a row: the old reader's status (`rowStatus`), and a month
 * with no hours on no supplier PO reads «بدون امر شراء» (the note of
 * `498:53359`: «واذا ما عليها امر شراء مورد يصير البادج بدون امر شراء»).
 */
export function duesBadgeStatus(row: SupplierDuesRow): SupplierRowStatus {
  if (row.blocked_reason === 'no_hours' && !row.has_supplier_po)
    return 'no_supplier_po'
  return rowStatus(row as SupplierWaitingRow)
}

// --- The tabs ----------------------------------------------------------------------------

/** «بانتظار الفوترة» (no `tab`), «المفوتر» (`tab=invoices`, the value the
 *  old invoices tab used, so links to it keep working) or, since 0256,
 *  «نقدي» (`tab=cash`, owner 2026-12-17 «ليش مانخليهم في تاب لحالهم,
 *  نقدي؟»). */
export type SupplierDuesTab = 'waiting' | 'invoiced' | 'cash'

/** The URL value of each tab (absent = «بانتظار الفوترة»). */
export const SUPPLIER_DUES_TAB_PARAM: Readonly<
  Record<SupplierDuesTab, string | null>
> = {
  waiting: null,
  invoiced: 'invoices',
  cash: 'cash',
}

export function parseSupplierDuesTab(params: {
  get(name: string): string | null
}): SupplierDuesTab {
  const value = params.get('tab')
  if (value === 'invoices') return 'invoiced'
  if (value === 'cash') return 'cash'
  return 'waiting'
}

/** The two tabs of units on a supplier invoice share the payment chips, the
 *  columns and the row's «خيارات». */
export function isPaymentTab(tab: SupplierDuesTab): boolean {
  return tab !== 'waiting'
}

// --- The chips of «بانتظار الفوترة» ------------------------------------------------------

/** The chips in the drawing's order; «الكل» first, the page opens on it. */
export type SupplierDuesChip =
  'all' | 'no_hours' | 'awaiting_approval' | 'ready' | 'not_delivered' | 'held'

export const SUPPLIER_DUES_CHIPS: readonly SupplierDuesChip[] = [
  'all',
  'no_hours',
  'awaiting_approval',
  'ready',
  'not_delivered',
  'held',
]

/** The URL key of the chosen chip (absent = «الكل»). */
export const SUPPLIER_DUES_CHIP_KEY = 'state'

export const SUPPLIER_DUES_CHIP_LABEL_KEYS: Readonly<
  Record<SupplierDuesChip, TranslationKey>
> = {
  all: 'all',
  no_hours: 'supplierDuesNoHours',
  awaiting_approval: 'supplierWaitStatusNotApproved',
  ready: 'supplierWaitStatusReady',
  not_delivered: 'supplierDuesNotDelivered',
  held: 'supplierDuesHeldChip',
}

export type SupplierDuesChipTone = 'neutral' | 'success' | 'warning' | 'info'

/** The dots as drawn: grey for the waiting states, green «بانتظار الفوترة»
 *  («جاهز للفوترة» until 2026-12-15), blue «جاهز للتسليم» («لم يُسلّم
 *  الكرت» until then; something still to do), amber «معلّقة» («موقوفة»). */
export const SUPPLIER_DUES_CHIP_TONE: Readonly<
  Record<SupplierDuesChip, SupplierDuesChipTone>
> = {
  all: 'neutral',
  no_hours: 'neutral',
  awaiting_approval: 'neutral',
  ready: 'success',
  not_delivered: 'info',
  held: 'warning',
}

export function readSupplierDuesChip(
  get: (name: string) => string | null,
): SupplierDuesChip {
  const value = get(SUPPLIER_DUES_CHIP_KEY) as SupplierDuesChip | null
  return value && SUPPLIER_DUES_CHIPS.includes(value) ? value : 'all'
}

/** The server filter of a chip: `due_state` for a state, `not_delivered`
 *  for «جاهز للتسليم», none for «الكل». */
export function chipFilter(
  chip: SupplierDuesChip,
):
  | { column: 'due_state'; value: SupplierDueState }
  | { column: 'not_delivered'; value: true }
  | null {
  if (chip === 'all') return null
  if (chip === 'not_delivered') return { column: 'not_delivered', value: true }
  return { column: 'due_state', value: chip }
}

/** One row of `supplier_dues_counts` (0246 adds the payment's three; they
 *  add up to `invoiced`). */
export interface SupplierDuesCounts {
  all_count: number
  no_hours: number
  awaiting_approval: number
  ready: number
  held: number
  not_delivered: number
  invoiced: number
  invoiced_unpaid: number
  invoiced_paid: number
  invoiced_held: number
  /** 0256 «نقدي»: the same four for the cash entries. */
  cash: number
  cash_unpaid: number
  cash_paid: number
  cash_held: number
}

export function chipCount(
  counts: SupplierDuesCounts | null,
  chip: SupplierDuesChip,
): number | null {
  if (!counts) return null
  return chip === 'all' ? counts.all_count : counts[chip]
}

/** One row of `supplier_dues_stats` (amounts before VAT). 0246 adds the
 *  payment's three cards: units, amount and invoices in each state. */
export interface SupplierDuesStats {
  units_total: number
  units_with_hours: number
  waiting_units: number
  waiting_amount: Amount
  invoiced_units: number
  invoiced_amount: Amount
  invoiced_invoices: number
  unpaid_units: number
  unpaid_amount: Amount
  unpaid_invoices: number
  paid_units: number
  paid_amount: Amount
  paid_invoices: number
  held_units: number
  held_amount: Amount
  held_invoices: number
  /** 0256 «نقدي» (one unit per entry; amounts with no VAT). */
  cash_units: number
  cash_amount: Amount
  cash_unpaid_units: number
  cash_unpaid_amount: Amount
  cash_paid_units: number
  cash_paid_amount: Amount
  cash_held_units: number
  cash_held_amount: Amount
}

// --- The chips of «المفوتر» (stage 4, 0246) ------------------------------------------------

/** «الكل», then the payment states in the drawing's order (`498:54956`). */
export type SupplierDuesInvoicedChip = 'all' | SupplierPaymentStatus

export const SUPPLIER_DUES_INVOICED_CHIPS: readonly SupplierDuesInvoicedChip[] = [
  'all',
  'unpaid',
  'paid',
  'held',
]

export const SUPPLIER_DUES_INVOICED_CHIP_LABEL_KEYS: Readonly<
  Record<SupplierDuesInvoicedChip, TranslationKey>
> = {
  all: 'all',
  unpaid: 'supplierPayUnpaid',
  paid: 'supplierPayPaid',
  held: 'supplierPayHeld',
}

/** The dots as drawn: blue waiting, green paid, amber held. */
export const SUPPLIER_DUES_INVOICED_CHIP_TONE: Readonly<
  Record<SupplierDuesInvoicedChip, SupplierDuesChipTone>
> = {
  all: 'neutral',
  unpaid: 'info',
  paid: 'success',
  held: 'warning',
}

/** The chip of «المفوتر» in the URL (the same key as the other tab's; a
 *  change of tab clears it). */
export function readSupplierDuesInvoicedChip(
  get: (name: string) => string | null,
): SupplierDuesInvoicedChip {
  const value = get(SUPPLIER_DUES_CHIP_KEY) as SupplierDuesInvoicedChip | null
  return value && SUPPLIER_DUES_INVOICED_CHIPS.includes(value) ? value : 'all'
}

/** The count of a payment chip of «المفوتر», or of «نقدي» (0256). */
export function invoicedChipCount(
  counts: SupplierDuesCounts | null,
  chip: SupplierDuesInvoicedChip,
  tab: 'invoiced' | 'cash' = 'invoiced',
): number | null {
  if (!counts) return null
  if (tab === 'cash') {
    if (chip === 'all') return counts.cash
    if (chip === 'unpaid') return counts.cash_unpaid
    if (chip === 'paid') return counts.cash_paid
    return counts.cash_held
  }
  if (chip === 'all') return counts.invoiced
  if (chip === 'unpaid') return counts.invoiced_unpaid
  if (chip === 'paid') return counts.invoiced_paid
  return counts.invoiced_held
}

// --- One read for the chips and the cards (0249) ---------------------------------------

/** What `supplier_dues_summary` (0249) returns in its one row: the ten
 *  counts of `supplier_dues_counts` then the sixteen figures of
 *  `supplier_dues_stats`, same names; since 0256 «المفوتر» counts the tax
 *  invoices only and the «نقدي» counts and figures follow. */
export type SupplierDuesSummaryRow = Partial<
  Record<keyof SupplierDuesCounts | keyof SupplierDuesStats, Amount>
>

const countOf = (value: Amount | undefined) => Number(value ?? 0)

/** The one row split into the page's two shapes (the counts follow the
 *  search, the figures do not: the database's own rule). */
export function splitSupplierDuesSummary(
  row: SupplierDuesSummaryRow | null | undefined,
): { counts: SupplierDuesCounts; stats: SupplierDuesStats } {
  const r = row ?? {}
  return {
    counts: {
      all_count: countOf(r.all_count),
      no_hours: countOf(r.no_hours),
      awaiting_approval: countOf(r.awaiting_approval),
      ready: countOf(r.ready),
      held: countOf(r.held),
      not_delivered: countOf(r.not_delivered),
      invoiced: countOf(r.invoiced),
      invoiced_unpaid: countOf(r.invoiced_unpaid),
      invoiced_paid: countOf(r.invoiced_paid),
      invoiced_held: countOf(r.invoiced_held),
      cash: countOf(r.cash),
      cash_unpaid: countOf(r.cash_unpaid),
      cash_paid: countOf(r.cash_paid),
      cash_held: countOf(r.cash_held),
    },
    stats: {
      units_total: countOf(r.units_total),
      units_with_hours: countOf(r.units_with_hours),
      waiting_units: countOf(r.waiting_units),
      waiting_amount: r.waiting_amount ?? 0,
      invoiced_units: countOf(r.invoiced_units),
      invoiced_amount: r.invoiced_amount ?? 0,
      invoiced_invoices: countOf(r.invoiced_invoices),
      unpaid_units: countOf(r.unpaid_units),
      unpaid_amount: r.unpaid_amount ?? 0,
      unpaid_invoices: countOf(r.unpaid_invoices),
      paid_units: countOf(r.paid_units),
      paid_amount: r.paid_amount ?? 0,
      paid_invoices: countOf(r.paid_invoices),
      held_units: countOf(r.held_units),
      held_amount: r.held_amount ?? 0,
      held_invoices: countOf(r.held_invoices),
      cash_units: countOf(r.cash_units),
      cash_amount: r.cash_amount ?? 0,
      cash_unpaid_units: countOf(r.cash_unpaid_units),
      cash_unpaid_amount: r.cash_unpaid_amount ?? 0,
      cash_paid_units: countOf(r.cash_paid_units),
      cash_paid_amount: r.cash_paid_amount ?? 0,
      cash_held_units: countOf(r.cash_held_units),
      cash_held_amount: r.cash_held_amount ?? 0,
    },
  }
}

/**
 * The rows' total for the pager, from the summary (the rows' read asks no
 * count since 0249): the open tab's chip count under the same month,
 * filters and search — «بانتظار الفوترة» `all_count` or its chip's count,
 * «المفوتر» `invoiced` or its payment chip's. `null` without counts (the
 * pager then waits; never a zero it does not know).
 */
export function supplierDuesTotal(
  counts: SupplierDuesCounts | null,
  tab: SupplierDuesTab,
  chip: SupplierDuesChip,
  invoicedChip: SupplierDuesInvoicedChip,
): number | null {
  return tab === 'waiting'
    ? chipCount(counts, chip)
    : invoicedChipCount(counts, invoicedChip, tab)
}

// --- The filters ---------------------------------------------------------------------------

/** The filter fields of the dialog: the supplier (the lessors and the owner
 *  classes together), the company and the project, each a multi-select. */
export const SUPPLIER_DUES_FILTER_KEYS = {
  party: 'party',
  company: 'company_id',
  project: 'project_id',
} as const

/** The arguments of the three readers. NULL = all. */
export interface SupplierDuesArgs {
  p_lessor_ids: string[] | null
  p_owner_classes: string[] | null
  p_company_ids: string[] | null
  p_project_ids: string[] | null
}

function valuesOf(filters: readonly ListFilter[], field: string): string[] {
  const values: string[] = []
  for (const filter of filters) {
    if (filter.field !== field) continue
    if (filter.operator !== 'in' && filter.operator !== 'eq') continue
    for (const value of filter.value.split(','))
      if (value.trim() && !values.includes(value.trim()))
        values.push(value.trim())
  }
  return values
}

/**
 * The page's filters as the readers' arrays: a supplier value is a lessor
 * id or `class:<owner class>` (a row matches either list); malformed values
 * are dropped, so a hand-typed URL never reaches the database.
 */
export function supplierDuesArgs(
  filters: readonly ListFilter[],
): SupplierDuesArgs {
  const K = SUPPLIER_DUES_FILTER_KEYS
  const lessors: string[] = []
  const classes: string[] = []
  for (const value of valuesOf(filters, K.party)) {
    const ownerClass = classOfPartyValue(value)
    if (ownerClass !== null) {
      if (isSupplierOwnerClass(ownerClass)) classes.push(ownerClass)
    } else if (isUuid(value)) lessors.push(value)
  }
  const companies = valuesOf(filters, K.company).filter(isUuid)
  const projects = valuesOf(filters, K.project).filter(isUuid)
  return {
    p_lessor_ids: lessors.length ? lessors : null,
    p_owner_classes: classes.length ? classes : null,
    p_company_ids: companies.length ? companies : null,
    p_project_ids: projects.length ? projects : null,
  }
}

/** A stable key of the arguments (the effects' dependency). */
export function argsKey(args: SupplierDuesArgs): string {
  return JSON.stringify(args)
}

// --- «المفوتر» ---------------------------------------------------------------------------

/**
 * The rows of «المفوتر» whose supplier invoice is the second, fourth …
 * of the page (the proposal on `498:54956`, «كل فاتورة ثانية بخلفية رمادية
 * فاتحة عشان يبان وين تخلص الفاتورة»): their ids, for a light grey band.
 * Only meaningful while the list is sorted by the invoice number.
 */
export function bandedInvoiceRows(
  rows: readonly Pick<SupplierDuesRow, 'row_id' | 'supplier_invoice_id'>[],
): Set<string> {
  const banded = new Set<string>()
  let previous: string | null | undefined
  let index = -1
  for (const row of rows) {
    if (row.supplier_invoice_id !== previous) {
      index += 1
      previous = row.supplier_invoice_id
    }
    if (index % 2 === 1) banded.add(row.row_id)
  }
  return banded
}

// --- The order ---------------------------------------------------------------------------

/**
 * The sorts of the two tabs (owner 2026-12-15, «نبغى نضيف فرز الاعمدة, مثل
 * فرز فاتورة المبيعات, الاجراءات حسب التسليم»), each a column key of the
 * table: «المعدة», «المستحق», «فاتورة المورد» (stage 3), and since then
 * «المشروع» (the company's name, then the project's), «فاتورة المبيعات»,
 * «الاجراءات» by the delivery and «السداد», and «PO المورد» since it has a
 * column of its own (2026-12-22). Anything else falls back to the unit's
 * number.
 */
export const SUPPLIER_DUES_SORTS = [
  'equipment_code',
  'due_amount',
  'supplier_invoice_number',
  'project',
  'supplier_po',
  'sales_invoice',
  'actions',
  'payment',
] as const
export type SupplierDuesSort = (typeof SUPPLIER_DUES_SORTS)[number]

/** One `order` of the reader: a real column of `supplier_dues_unit_months`. */
export interface SupplierDuesOrderTerm {
  column: string
  ascending: boolean
  nullsFirst: boolean
}

const term = (
  column: string,
  ascending: boolean,
  nullsFirst = false,
): SupplierDuesOrderTerm => ({ column, ascending, nullsFirst })

/**
 * The reader's order for a sort and a direction: the chosen terms, then the
 * unit's number, then `row_id` (a page never repeats or skips a row). Empty
 * values go last in both directions, but for «فاتورة المبيعات»: ascending the
 * units WITHOUT a sales invoice come first, then the numbers (owner
 * 2026-12-15, «فرز فاتورة المبيعات اذا مافي رقم ليش مايعطيني اياه؟»);
 * descending the highest number first and the units without one last. Two sorts are made of several columns
 * (PostgREST orders by columns, not expressions):
 * - «الاجراءات» ascending: the units to deliver first (`not_delivered`), then
 *   the delivered ones by `delivered_at`, then the rows with nothing to do;
 *   descending: the newest delivered first, then the units to deliver, then
 *   the rest.
 * - «السداد» ascending: المتبقي للسداد، معلّق عن السداد، مسدد (by the payment
 *   date) — the unpaid and held rows have no `paid_on`, and «unpaid» sorts
 *   after «held» —; descending the other way round, the newest paid first.
 */
export function supplierDuesOrder(
  sort: string,
  direction: 'asc' | 'desc',
): SupplierDuesOrderTerm[] {
  const asc = direction === 'asc'
  const key: SupplierDuesSort = (SUPPLIER_DUES_SORTS as readonly string[]).includes(sort)
    ? (sort as SupplierDuesSort)
    : 'equipment_code'
  const terms: SupplierDuesOrderTerm[] =
    key === 'equipment_code'
      ? [term('equipment_code', asc)]
      : key === 'due_amount'
        ? [term('due_amount', asc)]
        : key === 'supplier_invoice_number'
          ? [term('supplier_invoice_number', asc)]
          : key === 'project'
            ? [term('company_name_ar', asc), term('project_name_ar', asc)]
            : key === 'supplier_po'
              ? [term('supplier_po_number', asc)]
            : key === 'sales_invoice'
              ? [term('sales_invoice_number', asc, asc)]
              : key === 'actions'
                ? asc
                  ? [term('not_delivered', false), term('delivered_at', true)]
                  : [term('delivered_at', false), term('not_delivered', false)]
                : asc
                  ? [
                      term('supplier_invoice_paid_on', true, true),
                      term('supplier_invoice_payment_status', false),
                    ]
                  : [
                      term('supplier_invoice_paid_on', false),
                      term('supplier_invoice_payment_status', true),
                    ]
  if (key !== 'equipment_code') terms.push(term('equipment_code', true))
  terms.push(term('row_id', true))
  return terms
}

// --- The strip's amounts ---------------------------------------------------------------

/**
 * An amount card of the strip (owner 2026-12-15, «خليها كلها الاجمالي, ووضح
 * في الكرت كم الضريبة»): the reader's amount before VAT turned into the
 * total with VAT, and the VAT inside it. The VAT is 15% of the card's summed
 * dues to the halala (`invoiceTotals`). On the invoiced cards it can differ
 * by a halala or two from the sum of the invoices' own rounded VAT, and a
 * card can hold part of an invoice (the month and the filters cut it), so
 * the invoices' stored totals cannot be used here.
 */
export function stripAmount(amount: number | string | null | undefined): {
  vat: number
  total: number
} {
  const { vat, total } = invoiceTotals([amount ?? 0])
  return { vat, total }
}
