import type { TranslationKey } from '@/i18n/translations'
import type {
  DatabaseFieldRule,
  PostgresLikeError,
} from '@/lib/formValidation'
import type { OwnershipStatus } from '@/lib/types'

/**
 * «فواتير المبيعات» (migration 0236, the Figma section the owner approved on
 * 2026-12-03, named «فاتورة المبيعات» everywhere since 2026-12-09) — the
 * PURE rules of the screens: the row types, the preview totals (mirroring
 * `sales_invoice_refresh_totals`: the sum of the ticked months'
 * `client_due_total`, VAT = round(subtotal × 15 / 100, 2), the total; with a
 * typed total, 0294, its split), which
 * months may be ticked and what the save sends, the Arabic counts, the month
 * labels, the error-token map and the URLs. No Supabase here: the reads and
 * the calls live in `src/lib/salesInvoicesData.ts`.
 */

// --- URLs ------------------------------------------------------------------------------

export const SALES_INVOICES_PATH = '/sales/invoices'
export const SALES_INVOICE_NEW_PATH = '/sales/invoices/new'

/** The page of one invoice. */
export function salesInvoicePath(id: string): string {
  return `${SALES_INVOICES_PATH}/${encodeURIComponent(id)}`
}

/** A safe in-app path to return to: one leading slash, no scheme, no
 *  protocol-relative `//`, no backslash. Anything else is dropped. */
export function safeBackPath(value: string | null | undefined): string | null {
  if (!value) return null
  const path = value.trim()
  if (!path.startsWith('/') || path.startsWith('//') || path.includes('\\'))
    return null
  if (/^\/[a-z][a-z0-9+.-]*:/i.test(path)) return null
  return path
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** True for an id the database could hold (the URL is user input). */
export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID.test(value))
}

export interface NewSalesInvoiceQuery {
  /** The client (`company`), or null. */
  companyId: string | null
  /** Exactly these month records (`months`, comma separated), or empty. */
  monthIds: string[]
  /** Where the save returns (`back`, the hours page), or null. */
  back: string | null
}

/**
 * «فاتورة جديدة» opened with its context:
 * `/sales/invoices/new?company=<id>&months=<id,id>&back=<path>`. The hours
 * page («اصدار فاتورة») passes the company, the months it selected and
 * itself; the list's button passes nothing.
 */
export function newSalesInvoiceHref(query: Partial<NewSalesInvoiceQuery> = {}) {
  const params = new URLSearchParams()
  if (query.companyId) params.set('company', query.companyId)
  if (query.monthIds && query.monthIds.length)
    params.set('months', query.monthIds.join(','))
  const back = safeBackPath(query.back)
  if (back) params.set('back', back)
  const text = params.toString()
  return text ? `${SALES_INVOICE_NEW_PATH}?${text}` : SALES_INVOICE_NEW_PATH
}

/** Reads the query of «فاتورة جديدة»; ids that are not uuids are dropped,
 *  repeated ones kept once. */
export function parseNewSalesInvoiceQuery(
  search: string | URLSearchParams,
): NewSalesInvoiceQuery {
  const params =
    typeof search === 'string' ? new URLSearchParams(search) : search
  const company = params.get('company')
  const months = (params.get('months') ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter(isUuid)
  return {
    companyId: isUuid(company) ? company : null,
    monthIds: Array.from(new Set(months)),
    back: safeBackPath(params.get('back')),
  }
}

/** The filters of the list (`salesInvoicesListConfig`) the screen applies
 *  itself as array overlaps (`project_ids`, `month_list`), not
 *  `applyListFilters`. */
export const SALES_INVOICE_ARRAY_FILTERS: ReadonlySet<string> = new Set([
  'project_ids',
  'month_list',
])

// --- Amounts ---------------------------------------------------------------------------

/** The VAT of 0236 (`sales_invoices.vat_rate` default). */
export const SALES_INVOICE_VAT_RATE = 15

export const toAmount = (value: number | string | null | undefined): number => {
  if (value === null || value === undefined || value === '') return 0
  const amount = Number(value)
  return Number.isFinite(amount) ? amount : 0
}

/** Halves away from zero, as PostgreSQL's `round(numeric, 0)`. */
function roundHalfAway(value: number): number {
  return Math.sign(value) * Math.round(Math.abs(value))
}

/** An amount in halalas (the stored figures have two decimals). */
const toCents = (value: number | string | null | undefined) =>
  roundHalfAway(toAmount(value) * 100)

export interface SalesInvoiceTotals {
  subtotal: number
  vat: number
  total: number
}

/**
 * The totals of an invoice from its line amounts, as
 * `sales_invoice_refresh_totals` computes them: subtotal = the sum, VAT =
 * round(subtotal × rate / 100, 2), total = subtotal + VAT. Worked in halalas,
 * so a sum of two-decimal amounts never drifts.
 */
export function salesInvoiceTotals(
  amounts: readonly (number | string | null | undefined)[],
  vatRate: number = SALES_INVOICE_VAT_RATE,
): SalesInvoiceTotals {
  const subtotalCents = amounts.reduce<number>(
    (sum, amount) => sum + toCents(amount),
    0,
  )
  const vatCents = roundHalfAway((subtotalCents * vatRate) / 100)
  return {
    subtotal: subtotalCents / 100,
    vat: vatCents / 100,
    total: (subtotalCents + vatCents) / 100,
  }
}

/**
 * 0294: the totals of an invoice whose total WITH VAT was typed from the
 * paper, as `sales_invoice_refresh_totals` stores them: total = the typed
 * amount, subtotal = round(typed × 100 / (100 + rate), 2), VAT = the rest,
 * so the two always add up to the typed total.
 */
export function typedInvoiceTotals(
  typedTotal: number | string,
  vatRate: number = SALES_INVOICE_VAT_RATE,
): SalesInvoiceTotals {
  const totalCents = toCents(typedTotal)
  const subtotalCents = roundHalfAway((totalCents * 100) / (100 + vatRate))
  return {
    subtotal: subtotalCents / 100,
    vat: (totalCents - subtotalCents) / 100,
    total: totalCents / 100,
  }
}

/** The typed total read from its field, as the receivables amounts are
 *  read (Arabic digits, thousands commas and spaces accepted, two decimals
 *  at most): null when empty or not an amount above zero (the form's rule
 *  says why). */
export function typedTotalValue(text: string): number | null {
  const clean = text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[,\s٬]/g, '')
    .replace('٫', '.')
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return null
  const value = Number(clean)
  return value > 0 && value < 1e12 ? value : null
}

/** The typed total minus the calculated one, in halalas then riyals. */
export const typedTotalDifference = (
  typedTotal: number | string,
  calculatedTotal: number | string,
): number => (toCents(typedTotal) - toCents(calculatedTotal)) / 100

/** A stored amount shown back in its field: «1250.5» → «1250.50». */
export const typedTotalText = (value: number | string | null | undefined) =>
  value === null || value === undefined || value === ''
    ? ''
    : toAmount(value).toFixed(2)

// --- The months of «فاتورة جديدة» ----------------------------------------------------

/** A price unit of a card (`card_rate_unit` / `effective_client_price_unit`). */
export type SalesInvoiceRateUnit = 'month' | 'week' | 'day' | 'hour'

/** The columns of `sales_card_months` «فاتورة جديدة» reads (status ready). */
export interface InvoiceableMonth {
  id: string
  month: string
  card_id: string
  company_id: string
  equipment_code: string | null
  equipment_type: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
  hours: number | string | null
  days: number | string | null
  additional_hours: number | string | null
  additional_days: number | string | null
  card_rate_unit: SalesInvoiceRateUnit | null
  effective_client_price: number | string | null
  effective_client_price_unit: SalesInvoiceRateUnit | null
  client_additional_mode: 'pct' | 'amount' | null
  client_additional_pct: number | string | null
  client_additional_amount: number | string | null
  client_due_basic: number | string | null
  client_due_additional: number | string | null
  client_due_total: number | string | null
  /** The standard hours the client's due divides a month price by (the
   *  contract's, else the month's; `sales_card_months`). */
  due_standard_hours?: number | string | null
  additional_pct_missing: boolean | null
  /** ready, or held (a ready month with a hold). */
  display_status: string
  hold_reason_id: string | null
  hold_reason_name_ar: string | null
  hold_reason_name_en: string | null
  hold_note: string | null
  /** The unit's rental contract (null = «بدون عقد تاجير»). */
  client_po_id: string | null
  /** Owner 2026-12-12 («ابغى تضيف تفاصيل, اسم المورد, ترقيم الشركة, رقم
   *  الPO وزر النسخ»): the contract's number to show (0227), «ترقيم
   *  الشركة» of the card's entry (0227), the unit's supplier and owner. */
  client_po_number: string | null
  contractor_equipment_code: string | null
  equipment_lessor_name: string | null
  equipment_ownership_status: OwnershipStatus | null
}

/**
 * «الوحدة» and «سعر الوحدة» of a unit-month on «فاتورة جديدة» (owner
 * 2026-12-17, «في صفحة انشاء فاتورة المبيعات في صف المعدة اعرض الوحدة وسعر
 * الوحدة»), as on the supplier «مستخلص»: the unit is the hour for an hour or
 * month price and the day for a day or week price; the unit price is the
 * price of one of them — an hour or day price as is, a month price ÷ the
 * standard hours the due divides by, a week price ÷ 7 — to two decimals.
 * Null when there is no price, or a month price has no standard hours. It
 * is shown only: the amount stays the stored due.
 */
export function invoiceUnitPrice(
  row: Pick<
    InvoiceableMonth,
    'effective_client_price' | 'effective_client_price_unit' | 'due_standard_hours'
  >,
): { unit: 'hour' | 'day' | null; price: number | null } {
  const unit = row.effective_client_price_unit
  const kind = unit === 'hour' || unit === 'month' ? 'hour' : unit === 'day' || unit === 'week' ? 'day' : null
  const raw = row.effective_client_price
  const price = raw === null || raw === undefined || raw === '' ? null : Number(raw)
  if (price === null || !Number.isFinite(price) || kind === null) return { unit: kind, price: null }
  const round2 = (value: number) => Math.round(value * 100) / 100
  if (unit === 'hour' || unit === 'day') return { unit: kind, price: round2(price) }
  if (unit === 'week') return { unit: kind, price: round2(price / 7) }
  const std = row.due_standard_hours
  const hours = std === null || std === undefined || std === '' ? null : Number(std)
  return { unit: kind, price: hours !== null && Number.isFinite(hours) && hours > 0 ? round2(price / hours) : null }
}

/** Why a month cannot be invoiced now, or null: no client rent («تحتاج
 *  سعر»), or additional work without the contract's figure. */
export type InvoiceMonthBlock = 'unpriced' | 'additional_missing'

export function invoiceMonthBlock(
  row: Pick<InvoiceableMonth, 'client_due_basic' | 'additional_pct_missing'>,
): InvoiceMonthBlock | null {
  if (row.client_due_basic === null || row.client_due_basic === undefined)
    return 'unpriced'
  if (row.additional_pct_missing) return 'additional_missing'
  return null
}

export const isHeldMonth = (row: Pick<InvoiceableMonth, 'display_status'>) =>
  row.display_status === 'held'

/** A month's choice on the page: ticked, or left out with a reason. */
export interface InvoiceMonthChoice {
  ticked: boolean
  reasonId: string
  note: string
}

export type InvoiceMonthChoices = Record<string, InvoiceMonthChoice>

/** The first choices: every invoiceable month ticked, a held month and a
 *  blocked one not. */
export function initialInvoiceChoices(
  rows: readonly InvoiceableMonth[],
): InvoiceMonthChoices {
  const choices: InvoiceMonthChoices = {}
  for (const row of rows)
    choices[row.id] = {
      ticked: !invoiceMonthBlock(row) && !isHeldMonth(row),
      reasonId: '',
      note: '',
    }
  return choices
}

/** Whether ticking / unticking this month is a hold or a release (both need
 *  `sales.approve`): every unblocked month is. */
export function invoiceMonthToggleNeedsApprove(row: InvoiceableMonth): boolean {
  return !invoiceMonthBlock(row)
}

/** A month left out of the invoice that the save HOLDS: ready, not held
 *  yet, not blocked, not ticked. */
export function needsHoldReason(
  row: InvoiceableMonth,
  choice: InvoiceMonthChoice | undefined,
): boolean {
  return (
    !invoiceMonthBlock(row) && !isHeldMonth(row) && !(choice?.ticked ?? false)
  )
}

/** One item of `p_holds`. */
export interface SalesInvoiceHoldItem {
  card_id: string
  month: string
  reason_id: string
  note: string | null
}

/** What «حفظ الفاتورة» sends: the ticked months and the holds. */
export function salesInvoiceSavePayload(
  rows: readonly InvoiceableMonth[],
  choices: InvoiceMonthChoices,
): { monthIds: string[]; holds: SalesInvoiceHoldItem[] } {
  const monthIds: string[] = []
  const holds: SalesInvoiceHoldItem[] = []
  for (const row of rows) {
    const choice = choices[row.id]
    if (invoiceMonthBlock(row)) continue
    if (choice?.ticked) monthIds.push(row.id)
    else if (needsHoldReason(row, choice))
      holds.push({
        card_id: row.card_id,
        month: row.month,
        reason_id: choice?.reasonId ?? '',
        note: choice?.note.trim() ? choice.note.trim() : null,
      })
  }
  return { monthIds, holds }
}

export interface SalesInvoicePreview extends SalesInvoiceTotals {
  /** The ticked months. */
  count: number
  /** The months shown and not on this invoice. */
  outside: number
  /** 0294: the total the ticked months calculate (= `total` when no amount
   *  is typed). */
  calculatedTotal: number
  /** 0294: the typed total, or null. */
  typedTotal: number | null
}

/** «خلاصة الفاتورة», live; with a typed total (0294) its figures are the
 *  typed total's and the calculated total stays beside them. */
export function salesInvoicePreview(
  rows: readonly InvoiceableMonth[],
  choices: InvoiceMonthChoices,
  typedTotal: number | null = null,
): SalesInvoicePreview {
  const ticked = rows.filter(
    (row) => !invoiceMonthBlock(row) && choices[row.id]?.ticked,
  )
  const calculated = salesInvoiceTotals(
    ticked.map((row) => row.client_due_total),
  )
  return {
    ...(typedTotal === null ? calculated : typedInvoiceTotals(typedTotal)),
    count: ticked.length,
    outside: rows.length - ticked.length,
    calculatedTotal: calculated.total,
    typedTotal,
  }
}

// --- The invoice and its lines --------------------------------------------------------

/** A row of `sales_invoice_list`. */
export interface SalesInvoiceRow {
  id: string
  invoice_number: string
  invoice_date: string
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  vat_rate: number | string
  subtotal: number | string
  vat_amount: number | string
  total: number | string
  file_path: string | null
  file_name: string | null
  file_size: number | null
  file_type: string | null
  units: number
  projects: number
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  month_from: string | null
  month_to: string | null
  months: number
  month_list: string[] | null
  created_by_name: string | null
  created_at: string
  updated_at: string
  /** 0294: the typed total with VAT (null = calculated). Absent (undefined)
   *  while the migration is not applied: the screens hide the field. */
  typed_total?: number | string | null
  /** 0294: what the lines calculate (the sum, its VAT, both). */
  calculated_subtotal?: number | string
  calculated_vat?: number | string
  calculated_total?: number | string
  /** 0294: typed − calculated, null without a typed total. */
  total_difference?: number | string | null
}

/** A line of `sales_invoice_lines` with its unit's type and project. */
export interface SalesInvoiceLine {
  id: string
  card_month_id: string
  equipment_card_id: string
  month: string
  equipment_code: string | null
  project_id: string
  rate_unit: SalesInvoiceRateUnit | null
  price: number | string
  standard_hours: number | null
  hours: number | string | null
  days: number | string | null
  additional_hours: number | string | null
  additional_days: number | string | null
  additional_mode: 'pct' | 'amount' | null
  additional_pct: number | string | null
  additional_amount: number | string | null
  amount_basic: number | string
  amount_additional: number | string
  amount: number | string
  equipment: { type: string | null } | null
  project: { name_ar: string | null; name_en: string | null } | null
}

/** A held month of the invoice's company in its months («معدات خارج هذه
 *  الفاتورة»). */
export interface HeldOutsideMonth {
  id: string
  card_id: string
  month: string
  equipment_code: string | null
  equipment_type: string | null
  project_name_ar: string | null
  project_name_en: string | null
  hours: number | string | null
  hold_reason_name_ar: string | null
  hold_reason_name_en: string | null
  hold_note: string | null
}

/** `billing_hold_reasons` (0225), active, by `sort`. */
export interface SalesInvoiceHoldReason {
  id: string
  code: string | null
  name_ar: string
  name_en: string
  requires_note: boolean
}

/** A day-or-week price counts days; a month or hour price counts hours. */
export const countsDays = (unit: SalesInvoiceRateUnit | null | undefined) =>
  unit === 'day' || unit === 'week'

/** The basic and additional quantity of a month or a line. */
export function invoiceQuantity(row: {
  hours: number | string | null
  days: number | string | null
  additional_hours: number | string | null
  additional_days: number | string | null
  unit: SalesInvoiceRateUnit | null
}): { basic: number | null; additional: number; inDays: boolean } {
  const inDays = countsDays(row.unit)
  const basic = inDays ? row.days : row.hours
  return {
    basic: basic === null || basic === undefined || basic === '' ? null : toAmount(basic),
    additional: toAmount(inDays ? row.additional_days : row.additional_hours),
    inDays,
  }
}

/** «1,648» / «22.5»: a quantity with its decimals only when it has them. */
export function formatQuantity(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(
    value,
  )
}

/** «70%» or the additional shift's fixed amount: how the additional work of
 *  a month is priced (null when there is none to show). */
export function additionalWayText(row: {
  mode: 'pct' | 'amount' | null
  pct: number | string | null
  amount: number | string | null
}): { kind: 'pct'; value: number } | { kind: 'amount'; value: number } | null {
  if (row.mode === 'amount') {
    if (row.amount === null || row.amount === undefined || row.amount === '')
      return null
    return { kind: 'amount', value: toAmount(row.amount) }
  }
  if (row.pct === null || row.pct === undefined || row.pct === '') return null
  return { kind: 'pct', value: toAmount(row.pct) }
}

// --- Counts in Arabic -----------------------------------------------------------------

/**
 * The Arabic form of a count: 1 «معدة واحدة», 2 «معدتان», 3–10 «3 معدات»,
 * 11 and above «11 معدة» (and 103 «103 معدات», 111 «111 معدة» by the last
 * two digits). English uses one/many.
 */
export type CountForm = 'one' | 'two' | 'few' | 'many'

export function countForm(count: number): CountForm {
  const n = Math.abs(Math.trunc(count))
  if (n === 1) return 'one'
  if (n === 2) return 'two'
  const lastTwo = n % 100
  if (lastTwo >= 3 && lastTwo <= 10) return 'few'
  return 'many'
}

const UNIT_COUNT_KEYS: Record<CountForm, TranslationKey> = {
  one: 'salesInvoiceUnitsOne',
  two: 'salesInvoiceUnitsTwo',
  few: 'salesInvoiceUnitsFew',
  many: 'salesInvoiceUnitsMany',
}

const PROJECT_COUNT_KEYS: Record<CountForm, TranslationKey> = {
  one: 'salesInvoiceProjectsOne',
  two: 'salesInvoiceProjectsTwo',
  few: 'salesInvoiceProjectsFew',
  many: 'salesInvoiceProjectsMany',
}

const INVOICE_COUNT_KEYS: Record<CountForm, TranslationKey> = {
  one: 'salesInvoiceInvoicesOne',
  two: 'salesInvoiceInvoicesTwo',
  few: 'salesInvoiceInvoicesFew',
  many: 'salesInvoiceInvoicesMany',
}

type Translate = (key: TranslationKey) => string

function countText(
  keys: Record<CountForm, TranslationKey>,
  count: number,
  t: Translate,
): string {
  return t(keys[countForm(count)]).replace('{count}', String(count))
}

/** «معدة واحدة» / «معدتان» / «3 معدات» / «11 معدة». */
export const unitsCountText = (count: number, t: Translate) =>
  countText(UNIT_COUNT_KEYS, count, t)
/** «مشروع واحد» / «مشروعان» / «3 مشاريع» / «11 مشروعا». */
export const projectsCountText = (count: number, t: Translate) =>
  countText(PROJECT_COUNT_KEYS, count, t)
/** «فاتورة واحدة» / «فاتورتان» / «3 فواتير» / «11 فاتورة». */
export const invoicesCountText = (count: number, t: Translate) =>
  countText(INVOICE_COUNT_KEYS, count, t)

// --- Months ---------------------------------------------------------------------------

const MONTHS_AR = [
  'يناير',
  'فبراير',
  'مارس',
  'ابريل',
  'مايو',
  'يونيو',
  'يوليو',
  'اغسطس',
  'سبتمبر',
  'اكتوبر',
  'نوفمبر',
  'ديسمبر',
] as const

const MONTHS_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
] as const

/** The month index (0–11) and year of `YYYY-MM-DD` / `YYYY-MM`. */
function monthParts(value: string): { year: number; index: number } | null {
  const match = /^(\d{4})-(\d{2})/.exec(value)
  if (!match) return null
  const index = Number(match[2]) - 1
  if (index < 0 || index > 11) return null
  return { year: Number(match[1]), index }
}

/** «اكتوبر 2026» / «October 2026». */
export function invoiceMonthLabel(value: string, lang: 'ar' | 'en'): string {
  const parts = monthParts(value)
  if (!parts) return value
  return `${(lang === 'ar' ? MONTHS_AR : MONTHS_EN)[parts.index]} ${parts.year}`
}

/** «اكتوبر (10)» / «October (10)»: the short month of a row. */
export function invoiceMonthShort(value: string, lang: 'ar' | 'en'): string {
  const parts = monthParts(value)
  if (!parts) return value
  return `${(lang === 'ar' ? MONTHS_AR : MONTHS_EN)[parts.index]} (${parts.index + 1})`
}

/** The months of an invoice: «اكتوبر 2026», or «سبتمبر 2026 – اكتوبر 2026». */
export function invoiceMonthsRange(
  from: string | null,
  to: string | null,
  lang: 'ar' | 'en',
): string {
  if (!from) return '—'
  if (!to || to.slice(0, 7) === from.slice(0, 7))
    return invoiceMonthLabel(from, lang)
  return `${invoiceMonthLabel(from, lang)} – ${invoiceMonthLabel(to, lang)}`
}

/** The month filter's choices: the current Saudi month and the `count - 1`
 *  before it, newest first, as `YYYY-MM-01`. */
export function recentMonthStarts(today: string, count = 24): string[] {
  const parts = monthParts(today)
  if (!parts) return []
  const starts: string[] = []
  for (let back = 0; back < count; back += 1) {
    const date = new Date(Date.UTC(parts.year, parts.index - back, 1))
    starts.push(date.toISOString().slice(0, 10))
  }
  return starts
}

// --- Files ----------------------------------------------------------------------------

/** The bucket of 0236 and its rule: a PDF or a JPEG / PNG / WEBP image. No
 *  size limit of ours since 0241 (owner 2026-12-12, «شيل قيد المساحة, خليه
 *  يرفع زي مايبغى»): only the Storage service's own ceiling is left. */
export const SALES_INVOICE_BUCKET = 'sales-invoices'
export const SALES_INVOICE_FILE_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export const SALES_INVOICE_FILE_ACCEPT = SALES_INVOICE_FILE_TYPES.join(',')
export const SALES_INVOICE_FILE_NAME_MAX = 200

const FILE_EXTENSIONS: Record<(typeof SALES_INVOICE_FILE_TYPES)[number], string> =
  {
    'application/pdf': 'pdf',
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/webp': 'webp',
  }

export function isSalesInvoiceFileType(
  value: string,
): value is (typeof SALES_INVOICE_FILE_TYPES)[number] {
  return (SALES_INVOICE_FILE_TYPES as readonly string[]).includes(value)
}

/** Why a picked file cannot be stored, or null. */
export function salesInvoiceFileError(file: {
  type: string
  size: number
}): TranslationKey | null {
  if (!isSalesInvoiceFileType(file.type)) return 'salesInvoiceErrFileType'
  if (file.size <= 0) return 'salesInvoiceErrFileEmpty'
  return null
}

/** Whether a failed Storage upload was refused for the file's size (the
 *  service's own ceiling, or the bucket's 5 MB before 0241 is applied). */
export function isStorageSizeRefusal(
  error: { message?: string; statusCode?: string | number; status?: number } | null,
): boolean {
  if (!error) return false
  if (String(error.statusCode ?? '') === '413' || error.status === 413) return true
  return /exceeded the maximum allowed size|payload too large|entity too large/i.test(
    error.message ?? '',
  )
}

/**
 * The object path `<invoice id>/<safe file name>` the 0236 policies accept:
 * the picked name reduced to Latin letters, digits, `.`, `_` and `-` (the
 * Storage keys refuse many characters), prefixed with `stamp` so a second
 * file never collides with the first, and ending with the type's extension.
 */
export function salesInvoiceFilePath(
  invoiceId: string,
  file: { name: string; type: string },
  stamp: string,
): string {
  const extension = isSalesInvoiceFileType(file.type)
    ? FILE_EXTENSIONS[file.type]
    : 'bin'
  const base = file.name
    .replace(/\.[^.]*$/, '')
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '')
    .slice(0, 80)
  return `${invoiceId}/${stamp}-${base || 'invoice'}.${extension}`
}

/** The name kept for the screens: the picked name, at most 200 characters
 *  (the end kept, so the extension stays). */
export function salesInvoiceFileName(name: string): string {
  const trimmed = name.trim() || 'invoice'
  return trimmed.length <= SALES_INVOICE_FILE_NAME_MAX
    ? trimmed
    : trimmed.slice(trimmed.length - SALES_INVOICE_FILE_NAME_MAX)
}

/** «412 KB» / «1.2 MB». */
export function formatFileSize(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return ''
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.max(1, Math.round(kb))} KB`
  return `${(kb / 1024).toFixed(1)} MB`
}

// --- Error tokens ---------------------------------------------------------------------

/**
 * Every stable token the 0236 functions raise, and the hold tokens they can
 * raise through `hold_card_month` / `release_card_month_hold` (0225) → its
 * safe message. The raw database text is never shown.
 */
export const SALES_INVOICE_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  sales_manage_required: 'salesInvoiceErrManageRequired',
  sales_approve_required: 'salesInvoiceErrApproveRequired',
  // 0254: a hold or a release inside an invoice needs hours.approve.
  hours_approve_required: 'salesInvoiceErrApproveRequired',
  invalid_company: 'salesInvoiceErrCompany',
  invalid_invoice_number: 'salesInvoiceErrNumber',
  invalid_invoice_date: 'salesInvoiceErrDate',
  invalid_items: 'salesInvoiceErrItems',
  invalid_file: 'salesInvoiceErrFile',
  invalid_card: 'salesInvoiceErrItems',
  sales_invoice_number_taken: 'salesInvoiceErrNumberTaken',
  sales_invoice_not_found: 'salesInvoiceErrNotFound',
  card_month_not_found: 'salesInvoiceErrMonthGone',
  sales_invoice_company_mismatch: 'salesInvoiceErrCompanyMismatch',
  card_month_already_invoiced: 'salesInvoiceErrAlreadyInvoiced',
  card_month_not_ready: 'salesInvoiceErrNotReady',
  card_month_unpriced: 'salesInvoiceErrUnpriced',
  additional_shift_pct_missing: 'salesInvoiceErrAdditionalMissing',
  card_month_not_on_invoice: 'salesInvoiceErrNotOnInvoice',
  sales_invoice_empty: 'salesInvoiceErrEmpty',
  // Through hold_card_month / release_card_month_hold.
  invalid_hold_reason: 'salesInvoiceErrHoldReason',
  hold_note_required: 'salesInvoiceErrNoteRequired',
  invalid_note: 'salesInvoiceErrNoteTooLong',
  card_month_invoiced_locked: 'salesInvoiceErrAlreadyInvoiced',
  invalid_month: 'salesInvoiceErrItems',
  month_outside_card: 'salesInvoiceErrItems',
  month_in_future: 'salesInvoiceErrItems',
  // 0276: a payment recorded in «مديونيات العملاء» covers the invoice — it
  // cannot be deleted, nor its total brought below what is paid.
  receivable_item_has_payments: 'salesInvoiceErrHasReceivablePayments',
  receivable_below_paid: 'salesInvoiceErrBelowReceivablePaid',
  // 0294: the typed total.
  invalid_invoice_total: 'salesInvoiceErrTypedTotal',
}

/** Every token of the map, for the tests. */
export const SALES_INVOICE_ERROR_TOKENS: readonly string[] = Object.keys(
  SALES_INVOICE_ERROR_MESSAGES,
)

/** The tokens, the longest first, so a short token never answers for a
 *  longer one that contains it. */
const TOKENS_LONGEST_FIRST = Object.entries(SALES_INVOICE_ERROR_MESSAGES).sort(
  ([a], [b]) => b.length - a.length,
)

function errorText(error: PostgresLikeError): string {
  return [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/** The safe message of a refused write: the token's, else `fallback`. */
export function salesInvoiceErrorMessage(
  error: PostgresLikeError | null | undefined,
  fallback: TranslationKey = 'salesInvoiceSaveFailed',
): TranslationKey {
  if (!error) return fallback
  const text = errorText(error)
  for (const [token, key] of TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return key
  if (error.code === '42501') return 'salesInvoiceErrManageRequired'
  return fallback
}

/** The fields of «فاتورة جديدة» and of «تعديل الفاتورة». */
export interface SalesInvoiceFormValues {
  company_id: string
  invoice_number: string
  invoice_date: string
  /** 0294: «مبلغ الفاتورة شامل الضريبة» as typed (empty = calculated). */
  typed_total: string
  /** The shown months and their choices (the rows the save reads). */
  rows: SalesInvoiceFormRow[]
}

/** One month as the form rules see it. */
export interface SalesInvoiceFormRow {
  id: string
  ticked: boolean
  /** Left out and needing a reason (a ready month not held yet). */
  needs_reason: boolean
  reason_id: string
  requires_note: boolean
  note: string
}

/** The tokens a form attributes to one of its fields. */
export const SALES_INVOICE_FIELD_RULES: readonly DatabaseFieldRule<SalesInvoiceFormValues>[] =
  [
    {
      on: 'raised',
      match: 'sales_invoice_number_taken',
      field: 'invoice_number',
      key: 'salesInvoiceErrNumberTaken',
    },
    {
      on: 'unique',
      match: 'sales_invoices_number_unique',
      field: 'invoice_number',
      key: 'salesInvoiceErrNumberTaken',
    },
    {
      on: 'raised',
      match: 'invalid_invoice_number',
      field: 'invoice_number',
      key: 'salesInvoiceErrNumber',
    },
    {
      on: 'raised',
      match: 'invalid_invoice_date',
      field: 'invoice_date',
      key: 'salesInvoiceErrDate',
    },
    {
      on: 'raised',
      match: 'invalid_company',
      field: 'company_id',
      key: 'salesInvoiceErrCompany',
    },
    // 0294: the typed total's own rule, and a typed total below what the
    // receivables show paid or credited on the invoice.
    {
      on: 'raised',
      match: 'invalid_invoice_total',
      field: 'typed_total',
      key: 'salesInvoiceErrTypedTotal',
    },
    {
      on: 'raised',
      match: 'receivable_below_paid',
      field: 'typed_total',
      key: 'salesInvoiceErrTypedBelowPaid',
    },
    {
      on: 'raised',
      match: 'invalid_hold_reason',
      field: 'rows',
      key: 'salesInvoiceErrHoldReason',
    },
    {
      on: 'raised',
      match: 'hold_note_required',
      field: 'rows',
      key: 'salesInvoiceErrNoteRequired',
    },
    {
      on: 'raised',
      match: 'invalid_note',
      field: 'rows',
      key: 'salesInvoiceErrNoteTooLong',
    },
  ]

/** The longest hold note (`hold_card_month`, 0225). */
export const SALES_INVOICE_HOLD_NOTE_MAX = 500
export const SALES_INVOICE_NUMBER_MAX = 50
