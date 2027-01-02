import type { Language, TranslationKey } from '@/i18n/translations'

/**
 * «مديونيات العملاء» (migrations 0276 / 0277; docs/features/receivables.md):
 * the row types of the readers, the statuses, the paths and the URL keys.
 * No runtime imports, so the node tests load it directly.
 */

/** The page's tabs; «لوحة» is the default (no `tab` in the URL). */
export type ReceivablesTab = 'board' | 'invoices' | 'clients' | 'payments'
/** The tabs in their order (owner 2026-12-24, «تاب العملاء … خليه ثاني
 *  تاب والفواتير الثالث»). */
export const RECEIVABLES_TABS: readonly ReceivablesTab[] = [
  'board',
  'clients',
  'invoices',
  'payments',
]

export const RECEIVABLES_PATH = '/receivables'

/** The URL keys of the page; the two lists keep their own search / filters /
 *  sort / page through `useDataListState` with the prefixes `i` and `c`. */
export const RECEIVABLES_URL_KEYS = {
  tab: 'tab',
  invoiceChip: 'ichip',
} as const

export const RECEIVABLE_INVOICES_PREFIX = 'i'
export const RECEIVABLE_CLIENTS_PREFIX = 'c'
/** «السدادات»: its list's URL keys carry the prefix `p`. */
export const RECEIVABLE_PAYMENTS_PREFIX = 'p'

/** The permission key of each tab (migration 0312), beside
 *  `receivables.view`, the key of the whole section. */
export const RECEIVABLES_TAB_KEYS: Readonly<Record<ReceivablesTab, string>> = {
  board: 'receivables.tab.overview',
  clients: 'receivables.tab.clients',
  invoices: 'receivables.tab.invoices',
  payments: 'receivables.tab.payments',
}

/** The tabs a user sees, in their order: `receivables.view` AND the tab's
 *  own key. None while the permissions load or after a failed load (`can`
 *  answers false then). */
export function allowedReceivablesTabs(
  can: (key: string) => boolean,
): ReceivablesTab[] {
  if (!can('receivables.view')) return []
  return RECEIVABLES_TABS.filter((tab) => can(RECEIVABLES_TAB_KEYS[tab]))
}

/** The open tab: the URL's when the user has it, else the first one
 *  held (no `tab`, an unknown one, or one not held); null when none is held. */
export function openReceivablesTab(
  value: string | null,
  allowed: readonly ReceivablesTab[],
): ReceivablesTab | null {
  return allowed.find((tab) => tab === value) ?? allowed[0] ?? null
}

/** The project segment of the client + project page for the client's
 *  «بدون مشروع» line. */
export const NO_PROJECT_SEGMENT = 'none'

/**
 * The client + project page: `/receivables/<company>/<project | none>`;
 * without a project, `/receivables/<company>` opens the client's project with
 * the largest remaining.
 */
export function receivableAccountPath(
  companyId: string,
  projectId?: string | null,
): string {
  if (projectId === undefined) return `${RECEIVABLES_PATH}/${companyId}`
  return `${RECEIVABLES_PATH}/${companyId}/${projectId ?? NO_PROJECT_SEGMENT}`
}

/** The project of a page segment: an id, null for «بدون مشروع», undefined
 *  when the URL names none. */
export function projectOfSegment(
  segment: string | undefined,
): string | null | undefined {
  if (!segment) return undefined
  return segment === NO_PROJECT_SEGMENT ? null : segment
}

/** 0277 `receivable_late_days()`: the days after the issue date past which
 *  an item with a remaining amount is «متاخرة». One setting for all. */
export const RECEIVABLE_LATE_DAYS = 30

export type ReceivableKind = 'sales' | 'old' | 'balance'
export type ReceivableStatus = 'unpaid' | 'partial' | 'late' | 'paid'

/** The status of an item as 0277 derives it: nothing remains = paid; older
 *  than the late days with something remaining = late (it wins over a
 *  partial payment); some paid = partial; else unpaid. */
export function receivableStatus(
  total: number,
  paid: number,
  ageDays: number,
): ReceivableStatus {
  if (total - paid <= 0) return 'paid'
  if (ageDays > RECEIVABLE_LATE_DAYS) return 'late'
  if (paid > 0) return 'partial'
  return 'unpaid'
}

export const RECEIVABLE_STATUS_LABEL: Readonly<
  Record<ReceivableStatus, TranslationKey>
> = {
  unpaid: 'rcvStatusUnpaid',
  partial: 'rcvStatusPartial',
  late: 'rcvStatusLate',
  paid: 'rcvStatusPaid',
}

export type ReceivableTone = 'neutral' | 'info' | 'danger' | 'success'

export const RECEIVABLE_STATUS_TONE: Readonly<
  Record<ReceivableStatus, ReceivableTone>
> = {
  unpaid: 'neutral',
  partial: 'info',
  late: 'danger',
  paid: 'success',
}

/** The chips of «الفواتير»: every item, then by status (the drawing's order). */
export type ReceivableInvoiceChip = 'all' | ReceivableStatus
export const RECEIVABLE_INVOICE_CHIPS: readonly ReceivableInvoiceChip[] = [
  'all',
  'unpaid',
  'partial',
  'late',
  'paid',
]

export function readInvoiceChip(value: string | null): ReceivableInvoiceChip {
  return RECEIVABLE_INVOICE_CHIPS.includes(value as ReceivableInvoiceChip)
    ? (value as ReceivableInvoiceChip)
    : 'all'
}

/** The chips of the invoices on the client + project page; «المفتوحة» is the
 *  default and keeps the paid ones in a folded row under the list. */
export type ReceivableAccountChip = 'open' | 'late' | 'paid' | 'all'
export const RECEIVABLE_ACCOUNT_CHIPS: readonly ReceivableAccountChip[] = [
  'open',
  'late',
  'paid',
  'all',
]

export type ReceivableAccountSort = 'oldest' | 'newest' | 'remaining'
export const RECEIVABLE_ACCOUNT_SORTS: readonly ReceivableAccountSort[] = [
  'oldest',
  'newest',
  'remaining',
]

/** The age bands of the board and of «اعمار المتبقي» (0277 `receivables_board`). */
export type ReceivableAgeBand = '0_30' | '31_60' | '61_90' | '90_plus'
export const RECEIVABLE_AGE_BANDS: readonly ReceivableAgeBand[] = [
  '0_30',
  '31_60',
  '61_90',
  '90_plus',
]

export const RECEIVABLE_AGE_BAND_LABEL: Readonly<
  Record<ReceivableAgeBand, TranslationKey>
> = {
  '0_30': 'rcvBand0to30',
  '31_60': 'rcvBand31to60',
  '61_90': 'rcvBand61to90',
  '90_plus': 'rcvBand90Plus',
}

export function ageBandOf(ageDays: number): ReceivableAgeBand {
  if (ageDays <= 30) return '0_30'
  if (ageDays <= 60) return '31_60'
  if (ageDays <= 90) return '61_90'
  return '90_plus'
}

/** A numeric field of a reader (PostgREST sends numeric as a string). */
export function amountOf(value: number | string | null | undefined): number {
  if (value === null || value === undefined) return 0
  const amount = typeof value === 'string' ? Number(value) : value
  return Number.isFinite(amount) ? amount : 0
}

/** A share of a total, whole percent (0 for an empty total). */
export function percentOf(part: number, whole: number): number {
  if (!(whole > 0)) return 0
  return Math.round((part / whole) * 100)
}

/** 0277 `receivable_item_list`. */
export interface ReceivableItemRow {
  id: string
  kind: ReceivableKind
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  sales_invoice_id: string | null
  opening_balance_id: string | null
  invoice_number: string | null
  issue_date: string
  work_month_from: string | null
  work_month_to: string | null
  amount_before_vat: number | string | null
  vat_amount: number | string | null
  total: number | string
  paid: number | string
  remaining: number | string
  age_days: number
  status: ReceivableStatus
  is_open: boolean
  payments: number
  last_paid_on: string | null
  note: string | null
  file_path: string | null
  file_name: string | null
  created_by_name: string | null
  created_at: string
}

/** 0277 `receivable_project_list` (project NULL = «بدون مشروع»). */
export interface ReceivableProjectRow {
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  invoices: number
  old_invoices: number
  has_balance: boolean
  total: number | string
  paid: number | string
  remaining: number | string
  overdue: number | string
  late_items: number
  open_items: number
  paid_invoices: number
  oldest_open_age: number | null
  oldest_open_number: string | null
  last_paid_on: string | null
}

/** 0277 `receivable_client_list`. */
export interface ReceivableClientRow {
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  projects: number
  has_no_project: boolean
  invoices: number
  total: number | string
  paid: number | string
  remaining: number | string
  overdue: number | string
  late_items: number
  open_items: number
  oldest_open_age: number | null
  last_paid_on: string | null
  /** 0299: the client's 0289 status (read only once 0299 is applied). */
  has_units_inside?: boolean | null
  /** 0314: the client is «في المحكمة» (read only once 0314 is applied). */
  in_court?: boolean | null
}

/** 0314 `receivable_court_list`: a client «في المحكمة». */
export interface ReceivableCourtMark {
  company_id: string
  note: string | null
  marked_by_name: string | null
  marked_at: string
}

/** 0314's column of `receivable_client_list`. */
export const RECEIVABLE_COURT_COLUMN = 'in_court'

/** True when a read failed only because 0314 is not applied yet: the screen
 *  reads again without the column (no client is in court). */
export function courtColumnMissing(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return (
    (error?.code === '42703' || error?.code === 'PGRST204') &&
    (error.message ?? '').includes(RECEIVABLE_COURT_COLUMN)
  )
}

/** 0277 `receivable_allocation_list`: a share of a payment on an item. */
export interface ReceivableAllocationRow {
  id: string
  item_id: string
  payment_id: string
  amount: number | string
  paid_on: string
  method: ReceivablePaymentMethod
  reference: string | null
  status: 'posted' | 'voided'
  void_reason: string | null
  file_path: string | null
  file_name: string | null
}

export type ReceivablePaymentMethod = 'transfer' | 'cheque' | 'cash'

/** 0290 `receivable_credit_note_list`: «اشعار دائن» on one item. It lowers
 *  the item's remaining while posted; it is not money received. */
export interface ReceivableCreditNoteRow {
  id: string
  item_id: string
  invoice_number: string | null
  note_number: string
  issued_on: string
  amount: number | string
  reason: string
  status: 'posted' | 'voided'
  void_reason: string | null
  file_path: string | null
  file_name: string | null
}

/** «الباقي بعد الاشعار»: what remains on the invoice after the note. */
export function creditNoteRemainingAfter(
  remaining: number | string | null | undefined,
  amount: number | null,
): number {
  return round2(amountOf(remaining) - (amount !== null && !Number.isNaN(amount) ? amount : 0))
}

/** 0290: the number of a credit note is typed, at most this long. */
export const RECEIVABLE_CREDIT_NUMBER_MAX = 50

/** A share of a payment as `receivable_payment_list.shares` gives it. */
export interface ReceivablePaymentShare {
  item_id: string
  kind: ReceivableKind
  number: string | null
  issue_date: string | null
  amount: number | string
  /** 0302: the share's line (null = «بدون مشروع»; absent before 0302). */
  project_id?: string | null
}

/** 0302: a line («مشروع» or «بدون مشروع») a payment's shares sit on, with
 *  its share of the payment. */
export interface ReceivablePaymentLine {
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  amount: number | string
}

/** 0277 `receivable_payment_list`: one client payment, voided ones kept. */
export interface ReceivablePaymentListRow {
  id: string
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  amount: number | string
  paid_on: string
  method: ReceivablePaymentMethod
  reference: string | null
  note: string | null
  status: 'posted' | 'voided'
  void_reason: string | null
  file_path: string | null
  file_name: string | null
  /** Read by «تعديل السداد» only. */
  file_size?: number | null
  created_by_name: string | null
  created_at: string
  shares: ReceivablePaymentShare[] | null
  /** 0302: the lines its shares sit on, oldest first (absent before 0302
   *  and on the single-payment read). */
  lines?: ReceivablePaymentLine[] | null
  line_count?: number | null
}

/**
 * «تعديل السداد»: what each item can take from the payment being edited —
 * its remaining plus the payment's own share on it (0284 gives that share
 * back while it checks). The items keep their order.
 */
export function withOwnShares<Item extends { id: string; remaining: number | string }>(
  items: readonly Item[],
  shares: readonly { item_id: string; amount: number | string }[],
): Item[] {
  const own = new Map<string, number>()
  for (const share of shares)
    own.set(share.item_id, (own.get(share.item_id) ?? 0) + amountOf(share.amount))
  return items.map((item) =>
    own.has(item.id)
      ? { ...item, remaining: round2(amountOf(item.remaining) + (own.get(item.id) ?? 0)) }
      : item,
  )
}

/** Up to this many invoice numbers are named on a payment's row. */
export const PAYMENT_NUMBERS_SHOWN = 3

/**
 * What a payment covered: how many invoices (the unlisted part of a balance
 * is not one), their numbers when they are few, and whether part of it went
 * to the unlisted balance («من الرصيد»).
 */
export function paymentShareSummary(
  shares: readonly ReceivablePaymentShare[] | null | undefined,
): { invoices: number; numbers: string[] | null; fromBalance: boolean } {
  const list = shares ?? []
  const numbered = list.filter((share) => share.kind !== 'balance')
  const numbers = numbered
    .map((share) => share.number)
    .filter((number): number is string => Boolean(number))
  return {
    invoices: numbered.length,
    numbers:
      numbered.length > 0 && numbered.length <= PAYMENT_NUMBERS_SHOWN
        ? numbers
        : null,
    fromBalance: list.some((share) => share.kind === 'balance'),
  }
}

export const RECEIVABLE_METHOD_LABEL: Readonly<
  Record<ReceivablePaymentMethod, TranslationKey>
> = {
  transfer: 'rcvMethodTransfer',
  cheque: 'rcvMethodCheque',
  cash: 'rcvMethodCash',
}

export type ReceivableEventType =
  | 'invoice_added'
  | 'invoice_updated'
  | 'invoice_deleted'
  | 'balance_added'
  | 'balance_updated'
  | 'balance_deleted'
  | 'payment_recorded'
  | 'payment_voided'
  | 'payment_updated'
  // 0290: «اشعار دائن».
  | 'credit_note_recorded'
  | 'credit_note_voided'
  // 0314: «في المحكمة», on the client (no project).
  | 'court_marked'
  | 'court_cleared'


/** 0277 `receivable_event_list`. */
export interface ReceivableEventRow {
  id: string
  event_type: ReceivableEventType
  item_id: string | null
  payment_id: string | null
  payload: Record<string, unknown>
  actor_name: string | null
  created_at: string
}

export interface ReceivablesBoardBand {
  band: ReceivableAgeBand
  amount: number | string
  items: number
  invoices: number
}

export interface ReceivablesBoardClient {
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  projects: number
  has_no_project: boolean
  invoices: number
  remaining: number | string
  overdue: number | string
}

/** 0277 `receivables_board()`. */
export interface ReceivablesBoard {
  total: number | string
  paid: number | string
  remaining: number | string
  overdue: number | string
  late_invoices: number
  late_items: number
  oldest_late_age: number | null
  open_invoices: number
  remaining_recent: number | string
  last_paid_on: string | null
  late_days: number
  bands: ReceivablesBoardBand[]
  top_clients: ReceivablesBoardClient[]
}

/** The remaining of the open items of one account in the four age bands. */
export function bandsOfItems(
  items: readonly Pick<ReceivableItemRow, 'age_days' | 'remaining' | 'is_open'>[],
): Record<ReceivableAgeBand, number> {
  const bands: Record<ReceivableAgeBand, number> = {
    '0_30': 0,
    '31_60': 0,
    '61_90': 0,
    '90_plus': 0,
  }
  for (const item of items) {
    if (!item.is_open) continue
    bands[ageBandOf(item.age_days)] += amountOf(item.remaining)
  }
  return bands
}

/** What `bandsOnDay` reads of an item, and of a payment share or a posted
 *  credit note dated after the day. */
export interface AgedItem {
  id: string
  issue_date: string
  remaining: number | string
}
export interface LaterCredit {
  item_id: string
  amount: number | string
}

/**
 * The four age bands as they stood on a day (owner 2026-12-29, «ايه
 * احسبها»: the ages of a statement up to an earlier day must add up to its
 * balance): an item issued after the day is out, its age is counted up to
 * the day, and what was paid or credited after the day is still open on it.
 */
export function bandsOnDay(
  items: readonly AgedItem[],
  later: readonly LaterCredit[],
  day: string,
): Record<ReceivableAgeBand, number> {
  const back = new Map<string, number>()
  for (const { item_id, amount } of later)
    back.set(item_id, (back.get(item_id) ?? 0) + amountOf(amount))
  const dayTime = Date.parse(`${day}T00:00:00Z`)
  const bands: Record<ReceivableAgeBand, number> = {
    '0_30': 0,
    '31_60': 0,
    '61_90': 0,
    '90_plus': 0,
  }
  for (const item of items) {
    const issued = item.issue_date.slice(0, 10)
    if (issued > day) continue
    const open = round2(amountOf(item.remaining) + (back.get(item.id) ?? 0))
    if (open <= 0) continue
    const age = Math.round((dayTime - Date.parse(`${issued}T00:00:00Z`)) / 86_400_000)
    const band = ageBandOf(age)
    bands[band] = round2(bands[band] + open)
  }
  return bands
}

/** The items of the client + project page for its chip and sort. With
 *  «المفتوحة», the paid ones are returned apart (the folded row). */
export function accountItems(
  items: readonly ReceivableItemRow[],
  chip: ReceivableAccountChip,
  sort: ReceivableAccountSort,
): { shown: ReceivableItemRow[]; folded: ReceivableItemRow[] } {
  const order = (a: ReceivableItemRow, b: ReceivableItemRow) => {
    if (sort === 'remaining') {
      const diff = amountOf(b.remaining) - amountOf(a.remaining)
      if (diff !== 0) return diff
    }
    const byDate =
      sort === 'newest'
        ? b.issue_date.localeCompare(a.issue_date)
        : a.issue_date.localeCompare(b.issue_date)
    return byDate !== 0 ? byDate : a.id.localeCompare(b.id)
  }
  const sorted = [...items].sort(order)
  if (chip === 'all') return { shown: sorted, folded: [] }
  if (chip === 'late')
    return { shown: sorted.filter((item) => item.status === 'late'), folded: [] }
  if (chip === 'paid')
    return { shown: sorted.filter((item) => !item.is_open), folded: [] }
  return {
    shown: sorted.filter((item) => item.is_open),
    folded: sorted.filter((item) => !item.is_open),
  }
}

/** The counts of the chips of the client + project page. */
export function accountChipCounts(
  items: readonly ReceivableItemRow[],
): Record<ReceivableAccountChip, number> {
  return {
    open: items.filter((item) => item.is_open).length,
    late: items.filter((item) => item.status === 'late').length,
    paid: items.filter((item) => !item.is_open).length,
    all: items.length,
  }
}

/** The keys of a counted noun: one, two, three to ten, eleven and more. */
export interface CountWordKeys {
  one: TranslationKey
  two: TranslationKey
  few: TranslationKey
  many: TranslationKey
}

export const INVOICE_COUNT_KEYS: CountWordKeys = {
  one: 'rcvInvoicesOne',
  two: 'rcvInvoicesTwo',
  few: 'rcvInvoicesFew',
  many: 'rcvInvoicesMany',
}

export const OPEN_INVOICE_COUNT_KEYS: CountWordKeys = {
  one: 'rcvOpenOne',
  two: 'rcvOpenTwo',
  few: 'rcvOpenFew',
  many: 'rcvOpenMany',
}

export const PAID_INVOICE_COUNT_KEYS: CountWordKeys = {
  one: 'rcvPaidOne',
  two: 'rcvPaidTwo',
  few: 'rcvPaidFew',
  many: 'rcvPaidMany',
}

export const LATE_INVOICE_COUNT_KEYS: CountWordKeys = {
  one: 'rcvLateOne',
  two: 'rcvLateTwo',
  few: 'rcvLateFew',
  many: 'rcvLateMany',
}

export const PROJECT_COUNT_KEYS: CountWordKeys = {
  one: 'rcvProjectsOne',
  two: 'rcvProjectsTwo',
  few: 'rcvProjectsFew',
  many: 'rcvProjectsMany',
}

export const CLIENT_COUNT_KEYS: CountWordKeys = {
  one: 'rcvClientsOne',
  two: 'rcvClientsTwo',
  few: 'rcvClientsFew',
  many: 'rcvClientsMany',
}

/** «فاتورة واحدة», «فاتورتان», «3 فواتير», «16 فاتورة». */
export function countWords(
  count: number,
  keys: CountWordKeys,
  t: (key: TranslationKey) => string,
): string {
  const key =
    count === 1
      ? keys.one
      : count === 2
        ? keys.two
        : count >= 3 && count <= 10
          ? keys.few
          : keys.many
  return t(key).replace('{count}', String(count))
}

// --- Stage 3: the writes ----------------------------------------------------

/** 0276's ceilings: an amount, a number, a note, a reference, a reason. */
export const RECEIVABLE_AMOUNT_MAX = 999999999999
export const RECEIVABLE_NUMBER_MAX = 50
export const RECEIVABLE_NOTE_MAX = 500
export const RECEIVABLE_REFERENCE_MAX = 100
export const RECEIVABLE_REASON_MAX = 500
/** At most this many invoices listed under one opening balance (0276). */
export const RECEIVABLE_BALANCE_LINES_MAX = 500

/** Two decimals, the way PostgreSQL's numeric(14, 2) rounds. */
export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100
}

const ARABIC_DIGITS = /[٠-٩]/g

/**
 * A typed amount: empty = null; Arabic digits, thousands commas and spaces
 * are accepted; anything else, or more than two decimals = NaN.
 */
export function parseReceivableAmount(text: string): number | null {
  const clean = text
    .replace(ARABIC_DIGITS, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[,\s٬]/g, '')
    .replace('٫', '.')
  if (clean === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return Number.NaN
  return Number(clean)
}

/** An amount typed back into a field: «1250.5» → «1250.50». */
export function amountText(value: number): string {
  return value.toFixed(2)
}

/**
 * A payment spread over the picked items, oldest first (the order given):
 * each takes what remains on it until the amount runs out (owner
 * «يتوزع»). Returns the share of each item (0 when nothing is left).
 */
export function distributePayment(
  amount: number,
  items: readonly { id: string; remaining: number }[],
): Record<string, number> {
  let left = round2(Math.max(0, amount))
  const shares: Record<string, number> = {}
  for (const item of items) {
    const share = round2(Math.min(left, Math.max(0, item.remaining)))
    shares[item.id] = share
    left = round2(left - share)
  }
  return shares
}

/** The figures under the payment table: received, spread, difference. */
export function paymentBalance(
  amount: number | null,
  shares: readonly (number | null)[],
): { received: number; spread: number; difference: number } {
  const received = round2(amount ?? 0)
  const spread = round2(
    shares.reduce<number>((sum, share) => sum + (share ?? 0), 0),
  )
  return { received, spread, difference: round2(received - spread) }
}

/**
 * 0302 (owner 2026-12-27, «مرات يكون مبلغ الحوالة زايد ومايكون حق اي فاتورة
 * … المهم انها تمشي, بس يوضح لي قبل ارفع انها زايدة او ناقصة»): the most a
 * payment's amount may differ from the sum of its shares, over or under.
 * Mirrors `receivable_payment_tolerance()` (10.00 riyals, the lead's limit).
 */
export const RECEIVABLE_PAYMENT_TOLERANCE = 10

/** Where the amount stands against the picked invoices. */
export interface PaymentFit {
  /** matched: the shares equal the amount and nothing small is left;
   *  over: the amount is above its shares (within the limit);
   *  under: its shares are above the amount (within the limit);
   *  short: the shares equal the amount, and the invoices need a little
   *  more (within the limit) to close in full;
   *  beyond: the amount and its shares differ by more than the limit. */
  fit: 'matched' | 'over' | 'under' | 'short' | 'beyond'
  /** The amount over (over) or under (under, short) the invoices. */
  by: number
  /** Closing every picked invoice in full stays within the limit (and
   *  something is still left on one). */
  canCloseAll: boolean
}

export function paymentFit(
  amount: number,
  items: readonly { remaining: number; share: number }[],
  limit = RECEIVABLE_PAYMENT_TOLERANCE,
): PaymentFit {
  const spread = round2(items.reduce((sum, item) => sum + item.share, 0))
  const total = round2(items.reduce((sum, item) => sum + Math.max(0, item.remaining), 0))
  const difference = round2(amount - spread)
  const gap = round2(items.reduce((sum, item) => sum + Math.max(0, item.remaining - item.share), 0))
  const canCloseAll = gap > 0 && Math.abs(round2(amount - total)) <= limit
  if (Math.abs(difference) > limit) return { fit: 'beyond', by: Math.abs(difference), canCloseAll }
  if (difference > 0) return { fit: 'over', by: difference, canCloseAll }
  if (difference < 0) return { fit: 'under', by: -difference, canCloseAll }
  const short = round2(total - amount)
  if (short > 0 && short <= limit) return { fit: 'short', by: short, canCloseAll }
  return { fit: 'matched', by: 0, canCloseAll: false }
}

/** The months «شهر الاعمال» offers: this one and the `count - 1` before,
 *  newest first, as the first day of each month (YYYY-MM-01). */
export function recentWorkMonths(today: string, count = 24): string[] {
  const [year, month] = today.split('-').map(Number)
  const months: string[] = []
  for (let step = 0; step < count; step += 1) {
    const total = year * 12 + (month - 1) - step
    const y = Math.floor(total / 12)
    const m = (total % 12) + 1
    months.push(`${y}-${String(m).padStart(2, '0')}-01`)
  }
  return months
}

/**
 * The first year the «شهر الاعمال» search reaches (owner 2026-12-23, «لو
 * دخلت 2018 يعطيني كل الاشهر حقها»): the database takes any month (0276
 * stores its first day, no bound), the list stops here for old invoices.
 */
export const WORK_MONTH_FIRST_YEAR = 2000
/** The most months the search shows at a time. */
export const WORK_MONTH_SHOWN = 24

/** The month names typed in the search, by month (1..12), written without
 *  hamza (the typed text loses it too), the common other spellings beside. */
const WORK_MONTH_NAMES: readonly (readonly string[])[] = [
  ['يناير', 'january'],
  ['فبراير', 'february'],
  ['مارس', 'march'],
  ['ابريل', 'april'],
  ['مايو', 'may'],
  ['يونيو', 'يونيه', 'june'],
  ['يوليو', 'يوليه', 'july'],
  ['اغسطس', 'august'],
  ['سبتمبر', 'september'],
  ['اكتوبر', 'october'],
  ['نوفمبر', 'november'],
  ['ديسمبر', 'december'],
]

/** Lower case, Latin digits (Arabic-Indic and Persian too), no hamza seat,
 *  no tatweel, and a space wherever digits meet letters («nov2018»). */
function normaliseMonthQuery(query: string): string {
  return query
    .toLowerCase()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ـ/g, '')
    .replace(/(\d)(?=\D)|(\D)(?=\d)/g, '$1$2 ')
}

/**
 * «شهر الاعمال» search, in the browser: the months (YYYY-MM-01, newest
 * first, at most `WORK_MONTH_SHOWN`) from the current Saudi month back to
 * `WORK_MONTH_FIRST_YEAR`; never a month after this one. A four-digit
 * number is a year («2018»: its twelve months), a shorter one 1..12 a month
 * number, any other number the start of a year («201»); a word is the start
 * of a month name in Arabic or English; the parts may come in any order and
 * with any separator («2018-11», «11/2018», «11 2018», «نوفمبر 2018»,
 * «nov 2018», «201811»). Nothing typed = the recent months. A part that
 * names nothing, or two parts that disagree, find nothing.
 */
export function matchWorkMonths(query: string, today: string): string[] {
  const [lastYear, lastMonth] = today.split('-').map(Number)
  const tokens = normaliseMonthQuery(query)
    .split(/[^0-9a-z\u0621-\u064a]+/)
    .filter(Boolean)
  if (!tokens.length) return recentWorkMonths(today, WORK_MONTH_SHOWN)

  const yearTests: ((year: number) => boolean)[] = []
  const monthTests: ((month: number) => boolean)[] = []
  for (const token of tokens) {
    if (/^\d+$/.test(token)) {
      if (token.length === 6) {
        yearTests.push((year) => year === Number(token.slice(0, 4)))
        monthTests.push((month) => month === Number(token.slice(4)))
      } else if (token.length <= 2 && Number(token) >= 1 && Number(token) <= 12)
        monthTests.push((month) => month === Number(token))
      else yearTests.push((year) => String(year).startsWith(token))
    } else {
      const months = WORK_MONTH_NAMES.flatMap((names, index) =>
        names.some((name) => name.startsWith(token)) ? [index + 1] : [],
      )
      monthTests.push((month) => months.includes(month))
    }
  }

  const found: string[] = []
  for (let year = lastYear; year >= WORK_MONTH_FIRST_YEAR; year -= 1) {
    if (!yearTests.every((test) => test(year))) continue
    for (let month = year === lastYear ? lastMonth : 12; month >= 1; month -= 1) {
      if (!monthTests.every((test) => test(month))) continue
      found.push(`${year}-${String(month).padStart(2, '0')}-01`)
      if (found.length === WORK_MONTH_SHOWN) return found
    }
  }
  return found
}

/** The kinds of a stored file and the folder of each (0276 paths). */
export type ReceivableFileKind = 'invoice' | 'balance' | 'payment' | 'credit'
export const RECEIVABLE_BUCKET = 'receivables'
export const RECEIVABLE_FILE_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export const RECEIVABLE_FILE_MAX_BYTES = 20 * 1024 * 1024
export const RECEIVABLE_FILE_NAME_MAX = 200

const FILE_EXTENSION: Record<(typeof RECEIVABLE_FILE_TYPES)[number], string> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** Why a picked file cannot be stored, or null. */
export function receivableFileError(file: {
  type: string
  size: number
}): TranslationKey | null {
  if (!(RECEIVABLE_FILE_TYPES as readonly string[]).includes(file.type))
    return 'rcvErrFileType'
  if (file.size <= 0) return 'rcvErrFileEmpty'
  if (file.size > RECEIVABLE_FILE_MAX_BYTES) return 'rcvErrFileSize'
  return null
}

/** `<kind>/<row id>/<stamp>-<name>.<ext>`: the one shape 0276 accepts. */
export function receivableFilePath(
  kind: ReceivableFileKind,
  rowId: string,
  file: { name: string; type: string },
  stamp: string,
): string {
  const extension =
    FILE_EXTENSION[file.type as (typeof RECEIVABLE_FILE_TYPES)[number]] ?? 'bin'
  const base = file.name
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
  return `${kind}/${rowId}/${stamp}-${base || kind}.${extension}`
}

/** The stored name: trimmed, its end kept when longer than 200. */
export function receivableFileName(name: string): string {
  const trimmed = name.trim() || 'file'
  return trimmed.length <= RECEIVABLE_FILE_NAME_MAX
    ? trimmed
    : trimmed.slice(trimmed.length - RECEIVABLE_FILE_NAME_MAX)
}

/**
 * The 0276 refusals a screen can meet, each with its message; the rest falls
 * back to `rcvErrSaveFailed`. The keys are matched in the error's text
 * (message, details or hint), so a token is never shown raw.
 */
export const RECEIVABLE_ERROR_MESSAGES: readonly (readonly [
  string,
  TranslationKey,
])[] = [
  ['receivables_payments_required', 'rcvErrNoPermission'],
  ['receivables_manage_required', 'rcvErrNoPermission'],
  ['receivable_invoice_number_taken', 'rcvErrNumberTaken'],
  ['duplicate_invoice_number', 'rcvErrDuplicateNumber'],
  ['receivable_balance_exists', 'rcvErrBalanceExists'],
  ['breakdown_exceeds_balance', 'rcvErrBreakdownAbove'],
  ['allocation_exceeds_remaining', 'rcvErrShareAbove'],
  // 0302: refused only beyond the limit (receivable_payment_tolerance()).
  ['allocations_not_equal', 'rcvErrDifferenceAboveLimit'],
  // 0302: only an invoice of another client is refused now.
  ['allocation_item_mismatch', 'rcvErrOtherClient'],
  ['receivable_item_has_payments', 'rcvErrHasPayments'],
  ['receivable_below_paid', 'rcvErrBelowPaid'],
  ['payment_already_voided', 'rcvErrAlreadyVoided'],
  // 0290: «اشعار دائن» (before invalid_item and invalid_amount).
  ['credit_note_exceeds_remaining', 'rcvErrCreditAbove'],
  ['credit_note_number_taken', 'rcvErrCreditNumberTaken'],
  ['credit_note_invalid_item', 'rcvErrCreditOnBalance'],
  ['invalid_credit_note_number', 'rcvErrCreditNumberRequired'],
  ['invalid_credit_note_date', 'rcvErrCreditDate'],
  ['credit_note_already_voided', 'rcvErrCreditAlreadyVoided'],
  ['receivable_credit_note_not_found', 'rcvErrNotFound'],
  ['receivable_item_has_credit_notes', 'rcvErrHasCreditNotes'],
  ['receivable_invoice_not_found', 'rcvErrNotFound'],
  ['receivable_balance_not_found', 'rcvErrNotFound'],
  ['receivable_payment_not_found', 'rcvErrNotFound'],
  // 0314: «في المحكمة».
  ['company_already_in_court', 'rcvErrAlreadyInCourt'],
  ['company_not_in_court', 'rcvErrNotInCourt'],
  ['invalid_company', 'rcvErrClientRequired'],
  ['invalid_project', 'rcvErrProjectRequired'],
  ['invalid_invoice_number', 'rcvErrNumberRequired'],
  ['invalid_issue_date', 'rcvErrIssueDate'],
  ['invalid_balance_date', 'rcvErrBalanceDate'],
  ['invalid_payment_date', 'rcvErrPaymentDate'],
  ['invalid_work_month', 'rcvErrSaveFailed'],
  ['invalid_amount', 'rcvErrAmount'],
  ['invalid_vat', 'rcvErrVat'],
  ['invalid_note', 'rcvErrNote'],
  ['invalid_reference', 'rcvErrReference'],
  ['invalid_method', 'rcvErrMethod'],
  ['invalid_allocations', 'rcvErrPickInvoices'],
  ['invalid_items', 'rcvErrSaveFailed'],
  ['invalid_item', 'rcvErrPickInvoice'],
  ['reason_required', 'rcvErrReasonRequired'],
  ['invalid_file', 'rcvErrFileType'],
  // 0282: «رصيد افتتاحي للشركة».
  ['split_total_mismatch', 'rcvErrSplitMismatch'],
  ['duplicate_project', 'rcvErrDuplicateProject'],
  ['invalid_lines', 'rcvErrSaveFailed'],
]

/** The message of a refusal, by its token; a fallback for the rest. */
export function receivableErrorMessage(
  error: {
    message?: string | null
    details?: string | null
    hint?: string | null
  } | null,
  fallback: TranslationKey = 'rcvErrSaveFailed',
): TranslationKey {
  if (!error) return fallback
  const text = [error.message, error.details, error.hint].filter(Boolean).join(' ')
  for (const [token, key] of RECEIVABLE_ERROR_MESSAGES)
    if (text.includes(token)) return key
  return fallback
}

/** The token of a refusal that belongs to one field of a form, if any. */
export function receivableErrorField<Field extends string>(
  error: {
    message?: string | null
    details?: string | null
    hint?: string | null
  } | null,
  fields: Readonly<Record<string, Field>>,
): Field | null {
  if (!error) return null
  const text = [error.message, error.details, error.hint].filter(Boolean).join(' ')
  for (const [token, field] of Object.entries(fields))
    if (text.includes(token)) return field
  return null
}

/** The line a refusal of `save_receivable_company_balances` belongs to
 *  (its DETAIL `line=<index from 0>`, 0282), or null. */
export function receivableErrorLine(
  error: { details?: string | null } | null,
): number | null {
  const found = /\bline=(\d+)\b/.exec(error?.details ?? '')
  return found ? Number(found[1]) : null
}

/** The item a refusal of «تعديل السداد» names (0284: `DETAIL 'item=<id>'`). */
export function receivableErrorItem(
  error: { details?: string | null } | null,
): string | null {
  const found = /\bitem=([0-9a-f-]{36})\b/i.exec(error?.details ?? '')
  return found ? found[1] : null
}

/** «رصيد افتتاحي للشركة» (0282): at most this many lines in one save. */
export const RECEIVABLE_COMPANY_LINES_MAX = 200

/** The live sums of «رصيد افتتاحي للشركة»: what the lines add up to and
 *  what is left to split (null while the total is empty or not a number). */
export function companySplitSums(
  totalText: string,
  amountTexts: readonly string[],
): { lines: number; left: number | null } {
  const lines = round2(
    amountTexts.reduce((sum, text) => {
      const value = parseReceivableAmount(text)
      return sum + (value !== null && !Number.isNaN(value) ? value : 0)
    }, 0),
  )
  const total = parseReceivableAmount(totalText)
  return {
    lines,
    left: total !== null && !Number.isNaN(total) ? round2(total - lines) : null,
  }
}

// --- Stage 4: «كشف حساب» -----------------------------------------------------

/** 0277 `receivable_statement`: «رصيد اول الفترة» (seq 0), then by date the
 *  items (debit) and the payments' shares (credit), each with the balance. */
export interface ReceivableStatementRow {
  seq: number
  /** credit_note since 0290: a posted credit note («دائن»). */
  row_kind: 'opening' | 'invoice' | 'payment' | 'credit_note'
  row_date: string | null
  item_id: string | null
  item_kind: ReceivableKind | null
  from_balance: boolean
  payment_id: string | null
  reference: string | null
  work_month_from: string | null
  work_month_to: string | null
  method: ReceivablePaymentMethod | null
  debit: number | string
  credit: number | string
  balance: number | string
  /** 0290: the credit note of a credit_note row (absent before 0290). */
  credit_note_id?: string | null
  credit_note_number?: string | null
  /** 0293, the company statement only: the row's project (null = «بدون
   *  مشروع», and on the opening row; 0302: null on a payment over several
   *  lines). */
  project_id?: string | null
  /** 0302, the company statement only: on a payment row, how many lines
   *  its shares sit on (one row per payment, its full amount). */
  payment_lines?: number | null
  /** «المتبقي فقط» only (`openStatementRows`): a share paid up to the day on
   *  an invoice issued after it. */
  advance?: boolean
}

/** What a statement shows: the whole ledger, or only what is still owed. */
export type ReceivableStatementMode = 'all' | 'open'

export const RECEIVABLE_STATEMENT_MODE_LABEL: Readonly<
  Record<ReceivableStatementMode, TranslationKey>
> = {
  all: 'rcvStatementModeAll',
  open: 'rcvStatementModeOpen',
}

/** A posted payment's share on one invoice, as «المتبقي فقط» reads it. */
export interface ReceivableStatementShare {
  payment_id: string
  item_id: string
  amount: number | string
}

/** The shares a project's statement already carries: one payment row each. */
export function statementShares(
  rows: readonly ReceivableStatementRow[],
): ReceivableStatementShare[] {
  return rows.flatMap((row) =>
    row.row_kind === 'payment' && row.payment_id && row.item_id
      ? [{ payment_id: row.payment_id, item_id: row.item_id, amount: row.credit }]
      : [],
  )
}

/**
 * «المتبقي فقط» (owner 2026-12-29, «المتبقي فقط (بحيث تشيل السداد والفاتورة
 * حقه)»), made from the whole ledger up to the end date (no start date): one
 * line per invoice still open on that day, `debit` its amount, `credit` what
 * its payments and credit notes settled, `balance` what remains of it (not a
 * running balance). A settled invoice leaves with its payments and notes.
 * A share on an invoice the ledger does not hold (issued after the end date,
 * paid before it) stays as a line in the client's favour (`advance`), so the
 * lines add up to the ledger's closing balance. `shares`: the posted shares
 * of the company (or `statementShares` of a project's ledger); only those of
 * the ledger's payments count. Throws when the lines do not add up to the
 * closing balance (the two reads disagree).
 */
export function openStatementRows(
  rows: readonly ReceivableStatementRow[],
  shares: readonly ReceivableStatementShare[],
): ReceivableStatementRow[] {
  const invoices = new Set(
    rows.filter((row) => row.row_kind === 'invoice').map((row) => row.item_id),
  )
  const payments = new Map(
    rows
      .filter((row) => row.row_kind === 'payment')
      .map((row) => [row.payment_id, row]),
  )
  const settled = new Map<string, number>()
  const settle = (itemId: string, amount: number | string) =>
    settled.set(itemId, (settled.get(itemId) ?? 0) + amountOf(amount))
  const ahead = new Map<string, number>()
  for (const share of shares) {
    if (!payments.has(share.payment_id)) continue
    if (invoices.has(share.item_id)) settle(share.item_id, share.amount)
    else
      ahead.set(
        share.payment_id,
        (ahead.get(share.payment_id) ?? 0) + amountOf(share.amount),
      )
  }
  for (const row of rows)
    if (row.row_kind === 'credit_note' && row.item_id)
      settle(row.item_id, row.credit)

  const open: ReceivableStatementRow[] = []
  for (const row of rows) {
    if (row.row_kind === 'invoice') {
      const credit = round2(settled.get(row.item_id ?? '') ?? 0)
      const remaining = round2(amountOf(row.debit) - credit)
      if (remaining !== 0)
        open.push({ ...row, credit, balance: remaining })
    } else if (row.row_kind === 'payment') {
      const credit = round2(ahead.get(row.payment_id ?? '') ?? 0)
      if (credit !== 0)
        open.push({ ...row, advance: true, debit: 0, credit, balance: -credit })
    }
  }
  const lines = open.map((row, index) => ({ ...row, seq: index + 1 }))
  const closing = statementTotals(rows).closing
  if (Math.abs(statementTotals(lines, 'open').closing - closing) >= 0.005)
    throw new Error('receivable_statement_open_mismatch')
  return lines
}

/** The ages of the lines of «المتبقي فقط», counted up to `day`. */
export function openStatementBands(
  rows: readonly ReceivableStatementRow[],
  day: string,
): Record<ReceivableAgeBand, number> {
  return bandsOnDay(
    rows.flatMap((row) =>
      row.row_kind === 'invoice' && row.row_date
        ? [{ id: row.item_id ?? '', issue_date: row.row_date, remaining: row.balance }]
        : [],
    ),
    [],
    day,
  )
}

/**
 * «البيان» of a statement row. Owner 2026-12-27 («البيان بيكون فاتورة مبيعات
 * في كل الاحوال, والسداد بيكون سداد - خيار السداد»): every invoice row reads
 * «فاتورة مبيعات» whatever its source (a sales invoice of the program, a
 * typed one, one listed under an opening balance, the balance's unlisted
 * part: all come from the accounting program); a payment «سداد - <its
 * method>», «سداد» alone when no method is stored.
 */
export function statementRowLabel(
  row: ReceivableStatementRow,
  t: (key: TranslationKey) => string,
): string {
  if (row.row_kind === 'opening') return t('rcvStatementOpening')
  if (row.row_kind === 'credit_note')
    return t('rcvStatementRowCredit').replace('{number}', row.credit_note_number ?? '')
  if (row.advance) return t('rcvStatementRowAdvance')
  if (row.row_kind === 'payment')
    return row.method
      ? t('rcvStatementRowPayment').replace(
          '{method}',
          t(RECEIVABLE_METHOD_LABEL[row.method]),
        )
      : t('rcvStatementRowPaymentOnly')
  return t('rcvStatementRowSales')
}

const STATEMENT_MONTH_SHORT = [
  'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
  'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
] as const

/**
 * «شهر الاعمال» on the printed statement (owner 2026-12-27, first «خليه
 * 01/2026, 12/2026», then the same day «خليه اختصار الشهر OCT NOV 2026»):
 * the month's short English name in capitals and the year, «OCT 2026»; a
 * range of months «OCT - NOV 2026» within one year, «NOV 2025 - FEB 2026»
 * across two; empty without a month.
 */
export function statementWorkMonth(
  from: string | null | undefined,
  to: string | null | undefined,
): string {
  const month = (value: string | null | undefined) => {
    const match = /^(\d{4})-(\d{2})/.exec(value ?? '')
    const name = match ? STATEMENT_MONTH_SHORT[Number(match[2]) - 1] : undefined
    return match && name ? { name, year: match[1] } : null
  }
  const first = month(from)
  if (!first) return ''
  const last = month(to)
  if (!last || (last.name === first.name && last.year === first.year))
    return `${first.name} ${first.year}`
  return last.year === first.year
    ? `${first.name} - ${last.name} ${last.year}`
    : `${first.name} ${first.year} - ${last.name} ${last.year}`
}

/** «المرجع»: the invoice an item is or a share paid; «من الرصيد» for the
 *  balance's unlisted part. */
export function statementReference(
  row: ReceivableStatementRow,
  t: (key: TranslationKey) => string,
  lang: Language = 'ar',
): string {
  if (row.row_kind === 'opening') return ''
  if (row.item_kind === 'balance')
    return row.row_kind === 'payment' ? t('rcvFromBalanceChoice') : ''
  const reference = row.reference ?? ''
  // 0302 joins the numbers of a payment over several invoices with «، ».
  return lang === 'en' ? reference.replaceAll('، ', ', ') : reference
}

/** The project of a row of the company statement; «عدة مشاريع» on a payment
 *  over several (0302: one row per payment). */
export function statementProject(
  row: ReceivableStatementRow,
  t: (key: TranslationKey) => string,
  projectOf: (projectId: string | null) => string,
): string {
  return (row.payment_lines ?? 0) > 1
    ? t('rcvSeveralProjects')
    : projectOf(row.project_id ?? null)
}

/** The totals under the statement: the period's debit and credit, and the
 *  closing balance (the last row's, or the opening one alone; in «المتبقي
 *  فقط», the sum of what remains on its lines). */
export function statementTotals(
  rows: readonly ReceivableStatementRow[],
  mode: ReceivableStatementMode = 'all',
): {
  opening: number
  debit: number
  credit: number
  closing: number
} {
  const opening = amountOf(rows.find((row) => row.row_kind === 'opening')?.balance)
  let debit = 0
  let credit = 0
  let remaining = 0
  for (const row of rows) {
    if (row.row_kind === 'opening') continue
    debit += amountOf(row.debit)
    credit += amountOf(row.credit)
    remaining += amountOf(row.balance)
  }
  const last = rows.at(-1)
  return {
    opening,
    debit: round2(debit),
    credit: round2(credit),
    closing:
      mode === 'open' ? round2(remaining) : last ? amountOf(last.balance) : 0,
  }
}

/** The suggested file name (PDF or Excel): «كشف حساب - client - project - date». */
export function statementFileName(
  title: string,
  client: string,
  project: string,
  date: string,
): string {
  return [title, client, project, date]
    .filter(Boolean)
    .join(' - ')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
}

// --- «نظرة عامة» (owner 2026-12-23) ------------------------------------------

/** 0279 `receivable_month_columns()`: seq 0 = «اقدم» (month null), then the
 *  twelve months up to the Saudi current month. */
export interface ReceivableMonthColumnRow {
  seq: number
  month: string | null
  total: number | string
  paid: number | string
  remaining: number | string
  overdue: number | string
  items: number
}

/** A column of the chart: its three parts, paid / not late / late. */
export interface ReceivableMonthColumn {
  seq: number
  month: string | null
  paid: number
  notLate: number
  late: number
  total: number
  items: number
}

export function monthColumns(
  rows: readonly ReceivableMonthColumnRow[],
): ReceivableMonthColumn[] {
  return [...rows]
    .sort((a, b) => a.seq - b.seq)
    .map((row) => {
      const remaining = amountOf(row.remaining)
      const late = Math.min(amountOf(row.overdue), remaining)
      return {
        seq: row.seq,
        month: row.month,
        paid: amountOf(row.paid),
        notLate: round2(Math.max(0, remaining - late)),
        late,
        total: amountOf(row.total),
        items: row.items,
      }
    })
}

/** The months are short English names in both languages, as the
 *  installments chart («خلي الاشهر بالانقليزي»). */
const MONTH_SHORT_EN = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
]

/** A column's label and, under the first month and every January, its year. */
export function monthColumnLabel(
  month: string,
  first: boolean,
): { label: string; year: string | null } {
  const index = Number(month.slice(5, 7)) - 1
  return {
    label: MONTH_SHORT_EN[index] ?? month,
    year: first || index === 0 ? month.slice(0, 4) : null,
  }
}

/** The first and last day of a month (`YYYY-MM-01`). */
export function monthBounds(month: string): { from: string; to: string } {
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(5, 7))
  const last = new Date(Date.UTC(year, index, 0)).getUTCDate()
  return {
    from: `${month.slice(0, 7)}-01`,
    to: `${month.slice(0, 7)}-${String(last).padStart(2, '0')}`,
  }
}

/** «الفواتير» filtered to the invoices issued in a month (a press on a
 *  column): the list's own date filter on the issue date. */
export function receivableInvoicesMonthHref(month: string): string {
  const { from, to } = monthBounds(month)
  const filters = [
    {
      id: 'issue-month',
      field: 'issue_date',
      operator: 'between',
      value: from,
      valueTo: to,
    },
  ]
  const params = new URLSearchParams({
    [RECEIVABLES_URL_KEYS.tab]: 'invoices',
    [`${RECEIVABLE_INVOICES_PREFIX}filters`]: JSON.stringify(filters),
  })
  return `${RECEIVABLES_PATH}?${params.toString()}`
}

/** «عرض الكل» of the oldest accounts: «العملاء» sorted by the oldest open
 *  invoice. */
export function receivableOldestClientsHref(): string {
  const params = new URLSearchParams({
    [RECEIVABLES_URL_KEYS.tab]: 'clients',
    [`${RECEIVABLE_CLIENTS_PREFIX}sort`]: 'oldest_open_age',
    [`${RECEIVABLE_CLIENTS_PREFIX}dir`]: 'desc',
  })
  return `${RECEIVABLES_PATH}?${params.toString()}`
}

/** A client's colour on the overview (1…6, the chart tokens), stable for
 *  his id. */
export function clientTone(companyId: string): number {
  let hash = 0
  for (const char of companyId) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return (hash % 6) + 1
}

/** The share paid of an account or a client, whole percent. */
export function paidPercent(
  paid: number | string,
  total: number | string,
): number {
  return percentOf(amountOf(paid), amountOf(total))
}

// --- «مسؤول الحسابات» on the client + project page ---------------------------

/** The persons of a client the page lists (0285 `department` = accounts). */
export interface ReceivableAccountsPerson {
  id: string
  name: string
  contact_number: string | null
  email: string | null
  department: string | null
  projects: readonly { id: string }[]
}

/**
 * «مسؤول الحسابات» of a client + project page (owner 2026-12-23, «ايوه»):
 * the client's persons of the accounts department who answer for this
 * project — assigned to every project (no project), or to this one. The
 * client's «بدون مشروع» page lists every accounts person.
 */
export function accountsPersonsFor<T extends ReceivableAccountsPerson>(
  persons: readonly T[],
  projectId: string | null,
): T[] {
  return persons.filter(
    (person) =>
      person.department === 'accounts' &&
      (projectId === null ||
        person.projects.length === 0 ||
        person.projects.some((project) => project.id === projectId)),
  )
}

/** A `tel:` link of a typed number: digits and a leading + only. */
export function telHref(number: string): string | null {
  const trimmed = number.trim()
  const digits = trimmed
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 0x06f0))
    .replace(/\D/g, '')
  if (!digits) return null
  return `tel:${trimmed.startsWith('+') ? '+' : ''}${digits}`
}

// --- Ages in words (owner 2026-12-24) -----------------------------------------

/** Below this many days an age is said in days («45 يوم»). */
export const AGE_DAYS_UNTIL = 60
/** From this many days an age is said in years and months. */
export const AGE_YEARS_FROM = 365

export const AGE_MONTH_KEYS: CountWordKeys = {
  one: 'rcvAgeMonthOne',
  two: 'rcvAgeMonthTwo',
  few: 'rcvAgeMonthFew',
  many: 'rcvAgeMonthMany',
}

export const AGE_YEAR_KEYS: CountWordKeys = {
  one: 'rcvAgeYearOne',
  two: 'rcvAgeYearTwo',
  few: 'rcvAgeYearFew',
  many: 'rcvAgeYearMany',
}

/**
 * An age or a lateness in words (owner 2026-12-24, «الفواتير القديمة مرة
 * ماينفع تكون بالايام, خليها بالاشهر والسنوات حتى»): under 60 days in days
 * («45 يوم»); from 60 days to under a year in whole months of 30 days
 * («شهرين», «7 اشهر», at most 11); from 365 days in WHOLE years of 365
 * days alone, rounded down (2026-12-24, «في المديونيات مش مهم الاشهر اذا
 * كان سنة وفوق»: «سنة», «سنتين», «3 سنوات»; 1 year and 11 months is «سنة»).
 * Only the words: sorting, the age bands and «متاخرة» keep the real days.
 */
export function ageWords(
  days: number,
  t: (key: TranslationKey) => string,
): string {
  const whole = Math.max(0, Math.floor(days))
  if (whole < AGE_DAYS_UNTIL)
    return t('rcvAgeDaysValue').replace('{days}', String(whole))
  if (whole < AGE_YEARS_FROM)
    return countWords(Math.min(11, Math.floor(whole / 30)), AGE_MONTH_KEYS, t)
  return countWords(Math.floor(whole / AGE_YEARS_FROM), AGE_YEAR_KEYS, t)
}

// --- «اخر سداد» on «العملاء» (owner 2026-12-26) --------------------------------

/**
 * «اخر سداد بس مش تاريخ, يكون بالايام, اخر سدد قبل كذا, يكون في دائرة خضراء
 * اذا اقل من 30 واذا من 31 الى 60 برتقالي واذا فوق ال90 يكون احمر»: the
 * days since the client's (or the line's) last posted payment, always in
 * days, in a light round mark. Up to 30 days green, from 31 orange, above 90
 * red; 61 to 90 was left unsaid and is read as orange (the lead's reading,
 * not objected to). Never paid: a grey «ما سدد».
 */
export const LAST_PAID_GREEN_UNTIL = 30
export const LAST_PAID_RED_AFTER = 90

export const DAY_COUNT_KEYS: CountWordKeys = {
  one: 'rcvDaysOne',
  two: 'rcvDaysTwo',
  few: 'rcvDaysFew',
  many: 'rcvDaysMany',
}

export type LastPaidTone = 'success' | 'warning' | 'danger' | 'neutral'

/** Whole days from `lastPaidOn` (a date) to `today` (the Saudi
 *  `saudiDateKey()`); null when he never paid or the date is unreadable.
 *  A day after today (not expected) counts as today. */
export function daysSincePaid(
  lastPaidOn: string | null | undefined,
  today: string,
): number | null {
  if (!lastPaidOn) return null
  const from = Date.parse(`${lastPaidOn.slice(0, 10)}T00:00:00Z`)
  const to = Date.parse(`${today.slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(from) || Number.isNaN(to)) return null
  return Math.max(0, Math.round((to - from) / 86_400_000))
}

export function lastPaidTone(days: number | null): LastPaidTone {
  if (days === null) return 'neutral'
  if (days <= LAST_PAID_GREEN_UNTIL) return 'success'
  if (days <= LAST_PAID_RED_AFTER) return 'warning'
  return 'danger'
}

/** «اليوم», «قبل يوم», «قبل يومين», «قبل 5 ايام», «قبل 12 يوم», «ما سدد». */
export function lastPaidWords(
  days: number | null,
  t: (key: TranslationKey) => string,
): string {
  if (days === null) return t('rcvNeverPaid')
  if (days === 0) return t('rcvPaidToday')
  return t('rcvPaidAgo').replace('{days}', countWords(days, DAY_COUNT_KEYS, t))
}

// --- «المسدد هذا الشهر» (owner 2026-12-24) -----------------------------------

/** A posted payment as the month card reads it. */
export interface ReceivablePaidDay {
  amount: number | string
  paid_on: string
}

/** The first day of the month before the Saudi `today` (`YYYY-MM-DD`). */
export function previousMonthStart(today: string): string {
  const year = Number(today.slice(0, 4))
  const month = Number(today.slice(5, 7))
  const prevYear = month === 1 ? year - 1 : year
  const prevMonth = month === 1 ? 12 : month - 1
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}-01`
}

export interface ReceivablePaidTrend {
  /** Paid from the first of the Saudi month up to today. */
  thisMonth: number
  /** Paid over the same days of last month (its 1st to the same day, or
   *  its last day when it is shorter). */
  lastMonth: number
  /** The change in whole percent; null when last month's part is zero. */
  percent: number | null
  direction: 'up' | 'down' | 'same' | 'none'
}

/**
 * «المسدد هذا الشهر» against last month (owner 2026-12-24, «المسدد الشهر
 * هذا خليه في الكرت, وتحت مقارنة بالنسبة عن الشهر الماضي نزول او صعود»):
 * this month so far against the SAME days of last month, so the first days
 * of a month do not always read as a fall. Saudi days: `today` is
 * `saudiDateKey()`, `paid_on` a Saudi date. Last month zero: no percent
 * (`none`), whatever this month holds.
 */
export function paidMonthTrend(
  payments: readonly ReceivablePaidDay[],
  today: string,
): ReceivablePaidTrend {
  const thisStart = `${today.slice(0, 7)}-01`
  const lastStart = previousMonthStart(today)
  const year = Number(lastStart.slice(0, 4))
  const month = Number(lastStart.slice(5, 7))
  const lastDays = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const lastEnd = `${lastStart.slice(0, 8)}${String(
    Math.min(Number(today.slice(8, 10)), lastDays),
  ).padStart(2, '0')}`
  let thisMonth = 0
  let lastMonth = 0
  for (const payment of payments) {
    const day = payment.paid_on.slice(0, 10)
    if (day >= thisStart && day <= today) thisMonth += amountOf(payment.amount)
    else if (day >= lastStart && day <= lastEnd)
      lastMonth += amountOf(payment.amount)
  }
  thisMonth = round2(thisMonth)
  lastMonth = round2(lastMonth)
  if (lastMonth === 0)
    return { thisMonth, lastMonth, percent: null, direction: 'none' }
  const percent = Math.round(((thisMonth - lastMonth) / lastMonth) * 100)
  return {
    thisMonth,
    lastMonth,
    percent: Math.abs(percent),
    direction: percent > 0 ? 'up' : percent < 0 ? 'down' : 'same',
  }
}
