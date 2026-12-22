import type { Language, TranslationKey } from '@/i18n/translations'
import type {
  DatabaseFieldRule,
  PostgresLikeError,
} from '@/lib/formValidation'

/**
 * «فواتير الموردين» (migration 0239, the Figma section «4 · فواتير الموردين»
 * the owner approved; «بانتظار الفوترة» is the SECOND MODEL, the flat
 * equipment list `466:10137`, and «تعديل ساعات المورد» the dialog
 * `474:10258` / `477:13249` with the row after saving `474:10908`) — the PURE
 * rules of the screens: the row types of `supplier_invoice_waiting_units`
 * and `supplier_transfer_candidates`, the party of a row, the status a row
 * shows, which rows may be ticked and the selection's total, the figures of
 * «ساعات المورد» (the client's, the supplier's, what a unit typed, gave and
 * received), what the dialog sends to `set_card_month_supplier_figures`, the
 * hover text of «معدلة», the URL state and the error-token map. No Supabase
 * and no runtime import here (the node tests load this file alone): the
 * reads and the calls live in `src/lib/supplierInvoicesData.ts`.
 */

// --- URLs ------------------------------------------------------------------------------

export const SUPPLIER_INVOICES_PATH = '/purchasing/invoices'

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export function isUuid(value: string | null | undefined): value is string {
  return Boolean(value && UUID.test(value))
}

// --- The party: a lessor or an owner class -------------------------------------------

/** The owner classes a supplier invoice can be for (0239: never alazani). */
export type SupplierOwnerClass =
  'takween' | 'third_party_f' | 'third_party_partnership_b'

export const SUPPLIER_OWNER_CLASSES: readonly SupplierOwnerClass[] = [
  'takween',
  'third_party_f',
  'third_party_partnership_b',
]

/** Their labels: the keys of the PO's party picker. */
export const SUPPLIER_OWNER_CLASS_LABEL_KEYS: Readonly<
  Record<SupplierOwnerClass, TranslationKey>
> = {
  takween: 'supplierPoOwnerTakween',
  third_party_f: 'supplierPoOwnerF',
  third_party_partnership_b: 'supplierPoOwnerB',
}

export function isSupplierOwnerClass(
  value: string | null | undefined,
): value is SupplierOwnerClass {
  return (SUPPLIER_OWNER_CLASSES as readonly string[]).includes(value ?? '')
}

/** The supplier filter's option value of an owner class (the PO picker's). */
export const PARTY_CLASS_PREFIX = 'class:'

export function classOfPartyValue(value: string): string | null {
  return value.startsWith(PARTY_CLASS_PREFIX)
    ? value.slice(PARTY_CLASS_PREFIX.length)
    : null
}

/** The function's arguments for a supplier filter value. */
export function partyFilterArgs(value: string): {
  p_lessor_id: string | null
  p_owner_class: string | null
} {
  const ownerClass = classOfPartyValue(value)
  if (ownerClass !== null)
    return {
      p_lessor_id: null,
      p_owner_class: isSupplierOwnerClass(ownerClass) ? ownerClass : null,
    }
  return { p_lessor_id: isUuid(value) ? value : null, p_owner_class: null }
}

/** One key per party: the lessor's id, else `class:<owner class>`. */
export function partyKeyOf(row: {
  lessor_id: string | null
  owner_class: string | null
}): string {
  return row.lessor_id ?? `${PARTY_CLASS_PREFIX}${row.owner_class ?? ''}`
}

/** The party's name: the owner class's label, else the lessor's name. */
export function partyNameOf(
  row: { owner_class: string | null; party_name: string | null },
  t: (key: TranslationKey) => string,
): string {
  if (isSupplierOwnerClass(row.owner_class))
    return t(SUPPLIER_OWNER_CLASS_LABEL_KEYS[row.owner_class])
  return row.party_name?.trim() || '—'
}

// --- The rows -------------------------------------------------------------------------

export type SupplierRateUnit = 'month' | 'week' | 'day' | 'hour'

/** `blocked_reason` of `supplier_invoice_waiting_units`; 0245's
 *  `supplier_dues_unit_months` adds `no_hours` (no hours record) and
 *  `no_supplier_po` (approved hours, no supplier PO line). */
export type SupplierBlockedReason =
  | 'not_approved'
  | 'po_not_approved'
  | 'no_timesheet'
  | 'no_supplier_price'
  | 'additional_missing'
  | 'no_hours'
  | 'no_supplier_po'

type Amount = number | string | null

/** The columns of `supplier_invoice_waiting_units` the screens read. */
export interface SupplierWaitingRow {
  card_month_id: string
  card_id: string
  month: string
  lessor_id: string | null
  owner_class: string | null
  party_name: string | null
  equipment_id: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
  contractor_equipment_code: string | null
  supplier_po_id: string | null
  supplier_po_number: string | null
  supplier_po_approval_status: string | null
  status: string | null
  display_status: string | null
  hold_reason_code: string | null
  hold_reason_name_ar: string | null
  hold_reason_name_en: string | null
  hold_note: string | null
  hours: Amount
  days: Amount
  additional_hours: Amount
  additional_days: Amount
  supplier_hours: Amount
  supplier_days: Amount
  supplier_additional_hours: Amount
  supplier_additional_days: Amount
  supplier_figures_set: boolean | null
  supplier_figures_differ: boolean | null
  supplier_figures_note: string | null
  supplier_figures_reason: string | null
  supplier_transfer_target_month_id: string | null
  supplier_transfer_target_code: string | null
  supplier_received_hours: Amount
  supplier_received_days: Amount
  supplier_received_additional_hours: Amount
  supplier_received_additional_days: Amount
  supplier_received_from: string | null
  supplier_price: Amount
  supplier_rate_unit: SupplierRateUnit | null
  /** The month's effective standard hours (record, else project month,
   *  else proposed): what a month price is divided by. */
  standard_hours: Amount
  supplier_additional_amount: Amount
  supplier_due_basic: Amount
  supplier_due_additional: Amount
  supplier_due_total: Amount
  blocked_reason: SupplierBlockedReason | null
  supplier_invoice_id: string | null
  supplier_invoice_number: string | null
  /** 0244 «سعر الشهر» (both readers, the same names): the PO line's price
   *  (the invoice line's frozen one once on one), purchasing's month price
   *  with its reason, note, who and when (NULL when none), whether the dues
   *  use it (`supplier_price` is then the month price), the basic due at the
   *  PO price and the discount (that due minus `supplier_due_basic`). */
  supplier_po_price?: Amount
  supplier_month_price?: Amount
  supplier_month_price_reason?: SupplierMonthPriceReason | null
  supplier_month_price_note?: string | null
  supplier_month_price_applied?: boolean | null
  supplier_month_price_updated_at?: string | null
  supplier_month_price_updated_by_name?: string | null
  supplier_due_basic_at_po_price?: Amount
  supplier_month_discount?: Amount
  /** 0261 «ايجار الشهر للاضافي» (both readers): the PO line's additional
   *  amount (the invoice line's frozen one once on one), purchasing's month
   *  additional price (NULL when none; its reason and note are the month
   *  price's), whether the dues use it (`supplier_additional_amount` is then
   *  the month additional price), the additional due at the PO amount and
   *  the discount (that due minus `supplier_due_additional`). */
  supplier_po_additional_amount?: Amount
  supplier_month_additional_price?: Amount
  supplier_month_additional_applied?: boolean | null
  supplier_due_additional_at_po_price?: Amount
  supplier_month_additional_discount?: Amount
  /** The SALES invoice the month is on (0236; owner 2026-12-13, «اضف عمود
   *  رقم فاتورة المبيعات»): read after the page from `sales_invoice_lines`,
   *  which `purchasing.view` reads too; absent until then. */
  sales_invoice_id?: string | null
  sales_invoice_number?: string | null
  /** The invoice's uploaded file (owner 2026-12-13, «واذا ضغط عليها يعرض
   *  الملف»); NULL when the invoice has none. */
  sales_invoice_file_path?: string | null
  /** «تم التسليم» (0242; owner 2026-12-13, «اخر عمود يكون تم التسليم»): when
   *  the mark was pressed and by whom, read after the page from
   *  `card_month_supplier_deliveries` (NULL = not marked); absent until then. */
  delivered_at?: string | null
  delivered_by_name?: string | null
}

/** The columns of `supplier_transfer_candidates`. */
export interface SupplierTransferCandidate {
  card_month_id: string | null
  card_id: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  contractor_equipment_code: string | null
  owned: boolean | null
  party_name: string | null
  hours: Amount
  days: Amount
  additional_hours: Amount
  additional_days: Amount
  supplier_hours: Amount
  supplier_days: Amount
  supplier_additional_hours: Amount
  supplier_additional_days: Amount
  supplier_rate_unit: SupplierRateUnit | null
  is_current_target: boolean | null
  can_receive: boolean | null
  blocked_reason: 'no_month_record' | 'supplier_invoiced' | 'price_kind' | null
  supplier_invoice_number: string | null
}

export const toNumber = (value: Amount | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  const number = Number(value)
  return Number.isFinite(number) ? number : null
}

/** Halves away from zero, to two decimals (the stored figures). */
export function round2(value: number): number {
  return (Math.sign(value) * Math.round(Math.abs(value) * 100)) / 100
}

/** A day or a week price counts days; an hour or a month price, hours. */
export function takesDays(unit: SupplierRateUnit | null | undefined): boolean {
  return unit === 'day' || unit === 'week'
}

/** The four figures of a row in the kind of its price: the basic and the
 *  additional, the client's and the supplier's, and what other units moved
 *  to it. */
export interface RowFigures {
  days: boolean
  client: number | null
  clientAdditional: number | null
  supplier: number | null
  supplierAdditional: number | null
  received: number
  receivedAdditional: number
}

export function rowFigures(row: SupplierWaitingRow): RowFigures {
  const days = takesDays(row.supplier_rate_unit)
  return days
    ? {
        days,
        client: toNumber(row.days),
        clientAdditional: toNumber(row.additional_days),
        supplier: toNumber(row.supplier_days),
        supplierAdditional: toNumber(row.supplier_additional_days),
        received: toNumber(row.supplier_received_days) ?? 0,
        receivedAdditional: toNumber(row.supplier_received_additional_days) ?? 0,
      }
    : {
        days,
        client: toNumber(row.hours),
        clientAdditional: toNumber(row.additional_hours),
        supplier: toNumber(row.supplier_hours),
        supplierAdditional: toNumber(row.supplier_additional_hours),
        received: toNumber(row.supplier_received_hours) ?? 0,
        receivedAdditional:
          toNumber(row.supplier_received_additional_hours) ?? 0,
      }
}

/** Whether the row carries additional work (the client's or the supplier's). */
export function hasAdditional(figures: RowFigures): boolean {
  return (
    (figures.clientAdditional ?? 0) > 0 || (figures.supplierAdditional ?? 0) > 0
  )
}

/**
 * What purchasing TYPED for this unit (the dialog's prefill): its supplier
 * figure without what other units moved to it — '' while it follows the
 * client's (no row of its own).
 */
export function typedFigures(row: SupplierWaitingRow): {
  base: string
  additional: string
} {
  // Its own row (0278: a split of the basic over the additional has no
  // «سبب الخصم», so the row is told by `supplier_figures_set`).
  if (!row.supplier_figures_set) return { base: '', additional: '' }
  const figures = rowFigures(row)
  const own = (supplier: number | null, received: number, client: number | null) => {
    if (supplier === null) return ''
    const value = round2(supplier - received)
    return client !== null && value === client ? '' : String(value)
  }
  return {
    base: own(figures.supplier, figures.received, figures.client),
    additional: own(
      figures.supplierAdditional,
      figures.receivedAdditional,
      figures.clientAdditional,
    ),
  }
}

/** What this unit's deduction moved, per column (client − typed). */
export function deductedOf(
  client: number | null,
  typed: number | null,
): number {
  if (client === null || typed === null) return 0
  return Math.max(0, round2(client - typed))
}

/**
 * The deducted figures of a basic and an additional, as 0278's writer
 * stores them (owner 2026-12-22, «ويقدر يقسم حق الاساسي على الاساسي
 * والاضافي»): client − supplier per column, a null figure following the
 * client's; when the additional is raised above the client's, what it took
 * is taken off the basic's deduction, so neither is negative and a split
 * that keeps the total moves nothing. `split` is what went from the basic to
 * the additional.
 */
export function splitDeducted(
  clientBase: number | null,
  clientAdditional: number | null,
  typedBase: number | null,
  typedAdditional: number | null,
): { base: number; additional: number; split: number } {
  const cb = clientBase ?? 0
  const ca = clientAdditional ?? 0
  let base = round2(cb - (typedBase ?? cb))
  let additional = round2(ca - (typedAdditional ?? ca))
  let split = 0
  if (additional < 0) {
    split = -additional
    base = round2(base + additional)
    additional = 0
  }
  return { base: Math.max(0, base), additional, split }
}

/** Basic + additional of the client and of the supplier (a null typed
 *  figure follows the client's): the dialog's total line and its rule. */
export function figureTotals(
  clientBase: number | null,
  clientAdditional: number | null,
  typedBase: number | null,
  typedAdditional: number | null,
): { client: number; supplier: number } {
  const cb = clientBase ?? 0
  const ca = clientAdditional ?? 0
  return {
    client: round2(cb + ca),
    supplier: round2((typedBase ?? cb) + (typedAdditional ?? ca)),
  }
}

// --- The status a row shows ----------------------------------------------------------

export type SupplierRowStatus = SupplierBlockedReason | 'ready' | 'invoiced'

export function rowStatus(row: SupplierWaitingRow): SupplierRowStatus {
  if (row.supplier_invoice_id) return 'invoiced'
  return row.blocked_reason ?? 'ready'
}

export const SUPPLIER_STATUS_LABEL_KEYS: Readonly<
  Record<SupplierRowStatus, TranslationKey>
> = {
  ready: 'supplierWaitStatusReady',
  invoiced: 'supplierWaitStatusInvoiced',
  not_approved: 'supplierWaitStatusNotApproved',
  po_not_approved: 'supplierWaitStatusPoDraft',
  no_timesheet: 'supplierWaitStatusNoTimesheet',
  no_supplier_price: 'supplierWaitStatusNoPrice',
  additional_missing: 'supplierWaitStatusAdditionalMissing',
  no_hours: 'supplierDuesNoHours',
  no_supplier_po: 'supplierDuesNoSupplierPo',
}

export const SUPPLIER_STATUS_TONES: Readonly<
  Record<SupplierRowStatus, 'success' | 'warning' | 'neutral' | 'info'>
> = {
  ready: 'success',
  invoiced: 'info',
  not_approved: 'neutral',
  po_not_approved: 'warning',
  no_timesheet: 'warning',
  no_supplier_price: 'warning',
  additional_missing: 'warning',
  // Grey, as drawn (`498:53359`: U140 «بدون ساعات», U141 «بدون امر شراء»).
  no_hours: 'neutral',
  no_supplier_po: 'neutral',
}

/** A row can be ticked for «تسجيل فاتورة المورد» when nothing blocks it. */
export function canTick(row: SupplierWaitingRow): boolean {
  return rowStatus(row) === 'ready'
}

/**
 * A row can be ticked on «بانتظار الفوترة» (owner 2026-12-13, «طباعة
 * مستخلص»): a ready one, or one that waits only for the additional amount —
 * its «مستخلص» prints the basic row alone («مايظهر الاضافي اذا مافيه»). A
 * unit on a draft PO, with unapproved hours, held for a missing timesheet or
 * without a supplier price is not ticked. «تسجيل فاتورة المورد» still takes
 * the ready ones only (`canTick`).
 */
export function canSelect(row: SupplierWaitingRow): boolean {
  const status = rowStatus(row)
  return status === 'ready' || status === 'additional_missing'
}

/** The selection bar's actions: «تسجيل فاتورة المورد» and «تسجيل نقدي»
 *  (0256: ONE entry for the ticked units, «لا خليها حسب تحديد الموظف») need
 *  one supplier and every ticked row ready; «طباعة مستخلص» one supplier. */
export function selectionActions(rows: readonly SupplierWaitingRow[]): {
  register: 'ok' | 'mixed' | 'not_ready'
  print: 'ok' | 'mixed'
  cash: 'ok' | 'mixed' | 'not_ready'
} {
  const parties = new Set(rows.map(partyKeyOf))
  const mixed = parties.size > 1
  const ready = rows.every(canTick)
  return {
    register: mixed ? 'mixed' : ready ? 'ok' : 'not_ready',
    print: mixed ? 'mixed' : 'ok',
    cash: mixed ? 'mixed' : ready ? 'ok' : 'not_ready',
  }
}

/** The statuses «تسليم الكرت» refuses (0256, owner 2026-12-17, «طيب افتح
 *  زر تسليم الكرت للمعدات المعلقة»): hours not approved or not recorded, no
 *  supplier line, or already on a supplier invoice. A HELD month
 *  (no_timesheet, po_not_approved, no_supplier_price) is delivered like a
 *  ready one; the hold still keeps it off the «مستخلص» and an invoice. */
const NOT_DELIVERABLE: ReadonlySet<SupplierRowStatus> =
  new Set<SupplierRowStatus>([
    'invoiced',
    'not_approved',
    'no_hours',
    'no_supplier_po',
  ])

/** «تم التسليم» (0242, 0256): the menu item shows on a row not marked yet
 *  whose status allows it; the writer refuses the others
 *  (`card_month_not_deliverable`). */
export function canDeliver(row: SupplierWaitingRow): boolean {
  return !NOT_DELIVERABLE.has(rowStatus(row)) && !row.delivered_at
}

/** What the row's «خيارات» menu holds (owner 2026-12-15, «الفكرة منه يكون
 *  جامع تسليم الكرت وتعديل الساعات … اقصد قائمة منسدلة»), all of it under
 *  `purchasing.manage`: «تعديل ساعات المورد» on a month not on a supplier
 *  invoice, «تسليم الكرت» where the button stood (`canDeliver`), «تراجع عن
 *  التسليم» on a delivered month. `menu` is false when nothing is left: no
 *  button then. */
export interface SupplierRowActionSet {
  edit: boolean
  deliver: boolean
  undo: boolean
  menu: boolean
}

export function rowActions(
  row: SupplierWaitingRow,
  canManage: boolean,
): SupplierRowActionSet {
  const edit = canManage && !row.supplier_invoice_id
  const deliver = canManage && canDeliver(row)
  const undo = canManage && Boolean(row.delivered_at)
  return { edit, deliver, undo, menu: edit || deliver || undo }
}

/** The ticked rows the bar's «تم التسليم» marks: the ones not marked yet. */
export function deliveryTargets(rows: readonly SupplierWaitingRow[]): string[] {
  return rows.filter(canDeliver).map((row) => row.card_month_id)
}

/** The sales invoice page of the number in the column. */
export function salesInvoicePagePath(id: string): string {
  return `/sales/invoices/${id}`
}

// --- «مستخلص» (owner 2026-12-13) ---------------------------------------------------

/**
 * «سعر الوحدة» of a statement row (owner 2026-12-13, the approved drawing):
 * the price of ONE hour, or of one day for a day or week price, read from the
 * supplier price the due was computed with (`card_month_due`, 0185): an hour
 * or a day price is itself; a month price ÷ the month's effective standard
 * hours (the due is price × hours ÷ standard hours); a week price ÷ 7 (the
 * due is price × days ÷ 7). Rounded to two decimals for print only — the
 * row's amount is the stored due, never this × the quantity. NULL when there
 * is no price or a month price has no standard hours.
 */
export function statementUnitPrice(
  price: number | null,
  unit: SupplierRateUnit | null,
  standardHours: number | null,
): number | null {
  if (price === null) return null
  switch (unit) {
    case 'hour':
    case 'day':
      return round2(price)
    case 'month':
      return standardHours !== null && standardHours > 0
        ? round2(price / standardHours)
        : null
    case 'week':
      return round2(price / 7)
    default:
      return null
  }
}

/** The VAT of one statement row: its due × the rate, to the halala. */
export function statementRowVat(
  amount: number,
  rate: number = SUPPLIER_VAT_RATE,
): number {
  const cents = Math.sign(amount) * Math.round(Math.abs(amount) * 100)
  const vatCents = Math.sign(cents) * Math.round((Math.abs(cents) * rate) / 100)
  return vatCents / 100
}

/** One numbered row of the statement: a unit's basic work, or its additional
 *  work on a row of its own right after it, with the same unit data and no
 *  mark (owner 2026-12-13, «شيل كلمة دوام اضافي»). */
export interface StatementLine {
  key: string
  /** The unit's month record: its basic and additional rows share it, and
   *  a page break never separates them. */
  group: string
  /** 1, 2, 3 … across the basic and the additional rows. */
  number: number
  code: string | null
  type: string | null
  plate: string | null
  chassis: string | null
  additional: boolean
  /** 0244: the negative row of a month price under its unit's basic row
   *  (`491:48834`, «خصم سداد مبكر», or «خصم على الايجار» for «اخرى»); no
   *  unit, quantity or unit price. */
  discount: SupplierMonthPriceReason | null
  /** A day or week price: «الوحدة» is a day and the quantity is days. */
  days: boolean
  /** The supplier's figure («ساعات المورد», else the client's). */
  quantity: number | null
  unitPrice: number | null
  /** The stored due before VAT (`supplier_due_basic` / `_additional`). */
  amount: number
  vat: number
  total: number
}

export interface Statement {
  lines: StatementLine[]
  /** The sums of the table's columns, so the box is what a reader adding
   *  the table gets (owner 2026-12-13, on approving the drawing). */
  subtotal: number
  vat: number
  total: number
}

/**
 * The statement of the ticked rows, what the supplier sees (owner
 * 2026-12-13, the drawing approved the same day): one numbered row per unit
 * with the unit number, its type and plate or chassis, the unit (hour or
 * day), the SUPPLIER's figure, the unit price, the due before VAT, the VAT
 * of the row and its total; when the unit has additional work with an
 * amount, a second numbered row with the same unit data and the additional
 * figure («في الاضافي كمل الترقيم»). A unit that waits for the additional
 * amount prints its basic row only. The totals are the sums of the columns.
 * The client's figures, the deduction reasons and the notes are never part
 * of it.
 */
export function statementOf(rows: readonly SupplierWaitingRow[]): Statement {
  const lines: StatementLine[] = []
  for (const row of rows) {
    if (!canSelect(row)) continue
    const figures = rowFigures(row)
    const standardHours = toNumber(row.standard_hours)
    const unit = {
      group: row.card_month_id,
      code: row.equipment_code,
      type: row.equipment_type,
      plate: row.equipment_plate_number?.trim() || null,
      chassis: row.equipment_chassis_number?.trim() || null,
      days: figures.days,
    }
    const line = (
      key: string,
      additional: boolean,
      quantity: number | null,
      price: number | null,
      amount: number,
      discount: SupplierMonthPriceReason | null = null,
    ): StatementLine => {
      const vat = statementRowVat(amount)
      return {
        key,
        ...unit,
        number: lines.length + 1,
        additional,
        discount,
        quantity,
        unitPrice: statementUnitPrice(price, row.supplier_rate_unit, standardHours),
        amount,
        vat,
        total: round2(amount + vat),
      }
    }
    // 0244 «سعر الشهر» (owner 2026-12-13, the drawing `491:48834`): the
    // unit's row at the PO price, then a numbered negative row of the
    // discount («كمل الترقيم»); the two add up to the stored basic due.
    const monthPrice = shownMonthPrice(row)
    const discount = monthPrice ? toNumber(row.supplier_month_discount) : null
    const poDue = toNumber(row.supplier_due_basic_at_po_price)
    if (monthPrice && discount !== null && discount > 0 && poDue !== null) {
      lines.push(
        line(row.card_month_id, false, figures.supplier, monthPrice.poPrice, poDue),
      )
      lines.push(
        line(
          `${row.card_month_id}:discount`,
          false,
          null,
          null,
          -discount,
          row.supplier_month_price_reason === 'other' ? 'other' : 'early_payment',
        ),
      )
    } else
      lines.push(
        line(
          row.card_month_id,
          false,
          figures.supplier,
          toNumber(row.supplier_price),
          toNumber(row.supplier_due_basic) ?? 0,
        ),
      )
    const extraQuantity = figures.supplierAdditional ?? 0
    const extraDue = toNumber(row.supplier_due_additional)
    if (rowStatus(row) === 'ready' && extraQuantity > 0 && extraDue !== null) {
      // 0261 «ايجار الشهر للاضافي»: as the basic — the additional row at the
      // PO line's amount, then its numbered negative discount row, worded as
      // the basic one (owner 2026-12-20, «لاتضيف شي لسطر الخصم»).
      const monthAdditional = shownMonthAdditionalPrice(row)
      const extraDiscount = monthAdditional
        ? toNumber(row.supplier_month_additional_discount)
        : null
      const extraPoDue = toNumber(row.supplier_due_additional_at_po_price)
      if (monthAdditional && extraDiscount !== null && extraDiscount > 0 && extraPoDue !== null) {
        lines.push(
          line(
            `${row.card_month_id}:additional`,
            true,
            extraQuantity,
            monthAdditional.poPrice,
            extraPoDue,
          ),
        )
        lines.push(
          line(
            `${row.card_month_id}:additional-discount`,
            true,
            null,
            null,
            -extraDiscount,
            row.supplier_month_price_reason === 'other' ? 'other' : 'early_payment',
          ),
        )
      } else
        lines.push(
          line(
            `${row.card_month_id}:additional`,
            true,
            extraQuantity,
            toNumber(row.supplier_additional_amount),
            extraDue,
          ),
        )
    }
  }
  const sum = (pick: (line: StatementLine) => number) =>
    lines.reduce(
      (cents, line) => cents + Math.sign(pick(line)) * Math.round(Math.abs(pick(line)) * 100),
      0,
    ) / 100
  return {
    lines,
    subtotal: sum((line) => line.amount),
    vat: sum((line) => line.vat),
    total: sum((line) => line.total),
  }
}

/** The statement's page geometry in CSS pixels (96 per inch). */
export const STATEMENT_MM = 96 / 25.4

/**
 * Splits the statement's rows over A4 pages (owner 2026-12-13: «في الذيل
 * اقصد تحت اخر شي» — the company block at the bottom of the LAST page,
 * directly above the page line, however short the table is). Pure: the
 * sheet measures the parts once and passes their heights.
 *
 * - `page`: the height a page holds (its box minus its padding);
 * - `top`: what the first page shows above the table (the header and the
 *   supplier row, with their gaps);
 * - `head`: the table's header row, repeated on every page;
 * - `groups`: each unit's rows (a unit's basic and additional rows never
 *   part);
 * - `closing`: what follows the last row on the last page at the least
 *   (the totals box, the gaps and the footer).
 *
 * Returns the group indexes of each page. When the closing part does not fit
 * under the last rows, the last unit moves to a new page with it, so the
 * last page never holds the totals and the footer alone.
 */
export function paginateStatement(input: {
  page: number
  top: number
  head: number
  groups: readonly number[]
  closing: number
}): number[][] {
  const { page, top, head, groups, closing } = input
  const pages: number[][] = []
  let current: number[] = []
  let used = top + head
  groups.forEach((height, index) => {
    if (current.length > 0 && used + height > page) {
      pages.push(current)
      current = []
      used = head
    }
    current.push(index)
    used += height
  })
  if (used + closing > page) {
    if (current.length > 1) {
      const last = current.pop()!
      pages.push(current)
      current = [last]
    } else if (current.length === 1 && pages.length === 0) {
      // One unit under the header with no room left: the first page keeps
      // the header alone (a later page with one unit would not gain room).
      pages.push([])
    }
  }
  pages.push(current)
  return pages
}

/** The due a row shows: the total, else the basic alone while the
 *  additional amount is missing («من غير الاضافي» under it). */
export function shownDue(row: SupplierWaitingRow): {
  value: number | null
  withoutAdditional: boolean
} {
  const total = toNumber(row.supplier_due_total)
  if (row.blocked_reason === 'additional_missing' || total === null) {
    const basic = toNumber(row.supplier_due_basic)
    return {
      value: basic,
      withoutAdditional: basic !== null && row.blocked_reason === 'additional_missing',
    }
  }
  return { value: total, withoutAdditional: false }
}

// --- The selection ---------------------------------------------------------------------

export interface SupplierSelectionSummary {
  count: number
  /** The sum of the ticked rows' supplier due before VAT, in riyals. */
  total: number
  /** The distinct parties of the ticked rows. */
  parties: string[]
}

export function selectionSummary(
  rows: readonly SupplierWaitingRow[],
): SupplierSelectionSummary {
  let cents = 0
  const parties: string[] = []
  for (const row of rows) {
    // A row waiting for its additional amount counts its basic due.
    const amount = shownDue(row).value ?? 0
    cents += Math.sign(amount) * Math.round(Math.abs(amount) * 100)
    const key = partyKeyOf(row)
    if (!parties.includes(key)) parties.push(key)
  }
  return { count: rows.length, total: cents / 100, parties }
}

/** «2 معدة» in the owner's frame is said «معدتين», «3 معدات». */
export function unitsWords(count: number, lang: Language): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'unit' : 'units'}`
  if (count === 1) return 'معدة واحدة'
  if (count === 2) return 'معدتين'
  if (count >= 3 && count <= 10) return `${count} معدات`
  return `${count} معدة`
}

/** «موردين اثنين», «3 موردين», «11 مورد». */
export function suppliersWords(count: number, lang: Language): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'supplier' : 'suppliers'}`
  if (count === 1) return 'مورد واحد'
  if (count === 2) return 'موردين اثنين'
  if (count >= 3 && count <= 10) return `${count} موردين`
  return `${count} مورد`
}

/** «فاتورة واحدة», «فاتورتين», «3 فواتير», «11 فاتورة». */
export function invoicesWords(count: number, lang: Language): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'invoice' : 'invoices'}`
  if (count === 1) return 'فاتورة واحدة'
  if (count === 2) return 'فاتورتين'
  if (count >= 3 && count <= 10) return `${count} فواتير`
  return `${count} فاتورة`
}

/**
 * The hint of a payment card on the supplier page (`498:53359`): «3 معدات في
 * فاتورتين», «3 معدات في فاتورة واحدة»; one unit is «معدة واحدة» alone (its
 * one invoice goes without saying), none «0 معدة».
 */
export function unitsInInvoicesWords(
  units: number,
  invoices: number,
  lang: Language,
): string {
  if (units <= 1 || invoices < 1) return unitsWords(units, lang)
  return lang === 'en'
    ? `${unitsWords(units, lang)} in ${invoicesWords(invoices, lang)}`
    : `${unitsWords(units, lang)} في ${invoicesWords(invoices, lang)}`
}

/**
 * The unit word after a figure (owner 2026-12-13, «عمود الساعات, اكتب جنبه
 * ساعة او يوم او حسب الوحدة»): what the supplier price counts — hours for an
 * hour or month price, days for a day or week price. Arabic takes the plural
 * in the «few» range of `countForm` (src/lib/salesInvoices.ts: a whole
 * number whose last two digits are 3–10) and the singular otherwise.
 */
export function quantityUnit(
  value: number,
  days: boolean,
  lang: Language,
): string {
  if (lang === 'en')
    return days ? (value === 1 ? 'day' : 'days') : value === 1 ? 'hour' : 'hours'
  const lastTwo = Math.abs(value) % 100
  const plural = Number.isInteger(value) && lastTwo >= 3 && lastTwo <= 10
  return days ? (plural ? 'ايام' : 'يوم') : plural ? 'ساعات' : 'ساعة'
}

/** «ساعة» / «ساعات» / «يوم» / «ايام» after a figure, as one text. */
export function quantityWords(
  value: number,
  days: boolean,
  lang: Language,
): string {
  return `${formatFigure(value)} ${quantityUnit(value, days, lang)}`
}

/** A figure as typed: up to two decimals, no trailing zeros. */
export function formatFigure(value: number | null): string {
  if (value === null) return '—'
  return String(round2(value))
}

// --- The hover text of «معدلة» -----------------------------------------------------------

/**
 * The lines of the tooltip on the mark: on a unit that gave its deduction,
 * the reason with how much and where it went; on a unit that received, how
 * much came from which units; then purchasing's note.
 */
export function markLines(
  row: SupplierWaitingRow,
  t: (key: TranslationKey) => string,
  lang: Language,
): string[] {
  const figures = rowFigures(row)
  const lines: string[] = []
  const typed = typedFigures(row)
  const typedBase = typed.base === '' ? figures.client : Number(typed.base)
  const typedAdditional =
    typed.additional === '' ? figures.clientAdditional : Number(typed.additional)
  const parts = splitDeducted(
    figures.client,
    figures.clientAdditional,
    typedBase,
    typedAdditional,
  )
  const gave = parts.base + parts.additional
  // 0278: part of the basic paid as additional.
  if (parts.split > 0)
    lines.push(
      t('supplierFigMarkSplit').replace(
        '{quantity}',
        quantityWords(round2(parts.split), figures.days, lang),
      ),
    )
  if (row.supplier_figures_reason === 'fine' && gave > 0)
    lines.push(
      t('supplierFigMarkFine').replace(
        '{quantity}',
        quantityWords(round2(gave), figures.days, lang),
      ),
    )
  if (row.supplier_figures_reason === 'other_unit' && gave > 0)
    lines.push(
      t('supplierFigMarkGave')
        .replace('{quantity}', quantityWords(round2(gave), figures.days, lang))
        .replace('{code}', row.supplier_transfer_target_code ?? '—'),
    )
  const received = round2(figures.received + figures.receivedAdditional)
  if (received > 0)
    lines.push(
      t('supplierFigMarkReceived')
        .replace('{quantity}', quantityWords(received, figures.days, lang))
        .replace('{codes}', row.supplier_received_from ?? '—'),
    )
  const note = row.supplier_figures_note?.trim()
  if (note) lines.push(note)
  return lines
}

// --- The dialog «تعديل ساعات المورد» ------------------------------------------------------

export type SupplierFiguresReason = 'fine' | 'other_unit'
export const SUPPLIER_FIGURES_REASONS: readonly SupplierFiguresReason[] = [
  'fine',
  'other_unit',
]
export const SUPPLIER_FIGURES_REASON_LABEL_KEYS: Readonly<
  Record<SupplierFiguresReason, TranslationKey>
> = {
  fine: 'supplierFigReasonFine',
  other_unit: 'supplierFigReasonOtherUnit',
}

export const SUPPLIER_FIGURES_NOTE_MAX = 500
/** numeric(8,2) for hours, numeric(5,2) for days. */
export const SUPPLIER_HOURS_MAX = 999999.99
export const SUPPLIER_DAYS_MAX = 999.99

/** The dialog's fields (strings as typed) and what the rules compare. */
export interface SupplierFiguresFormValues {
  base: string
  additional: string
  reason: string
  target: string
  note: string
  /** The client's figures and the kind of quantity. */
  client_base: number | null
  client_additional: number | null
  has_additional: boolean
  days: boolean
  /** The picked unit's refusal, when the picked unit cannot receive. */
  target_blocked: string | null
}

/** A typed figure: '' → null, a number with up to two decimals, else NaN. */
export function parseFigure(text: string): number | null {
  const value = text.trim().replace(/[٠-٩]/g, (digit) =>
    String(digit.charCodeAt(0) - 0x0660),
  )
  if (value === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return Number.NaN
  return Number(value)
}

/** Whether every typed figure is empty: the save clears the unit's figures. */
export function isClearing(values: Pick<SupplierFiguresFormValues, 'base' | 'additional'>): boolean {
  return values.base.trim() === '' && values.additional.trim() === ''
}

/** What the typed figures move, per column (client − typed). */
export function movedParts(values: SupplierFiguresFormValues): {
  base: number
  additional: number
} {
  const safe = (value: number | null) =>
    value === null || Number.isNaN(value) ? null : value
  const base = safe(parseFigure(values.base))
  const additional = values.has_additional
    ? safe(parseFigure(values.additional))
    : null
  const parts = splitDeducted(
    values.client_base,
    values.client_additional,
    base,
    additional,
  )
  return { base: parts.base, additional: parts.additional }
}

/** The arguments of `set_card_month_supplier_figures`. */
export interface SupplierFiguresCall {
  p_month_id: string
  p_hours: number | null
  p_days: number | null
  p_additional_hours: number | null
  p_additional_days: number | null
  p_reason: SupplierFiguresReason | null
  p_target_month_id: string | null
  p_note: string | null
}

/**
 * What the save sends: the typed figures in the price's kind of quantity
 * (the other kind follows the client's), the reason and the unit only when a
 * figure is typed (every figure empty clears the unit's figures, no reason
 * needed), the note trimmed.
 */
export function supplierFiguresCall(
  monthId: string,
  values: SupplierFiguresFormValues,
): SupplierFiguresCall {
  const base = parseFigure(values.base)
  const additional = values.has_additional ? parseFigure(values.additional) : null
  const clearing = base === null && additional === null
  // 0278: «سبب الخصم» only when the total goes down (a split keeps it).
  const moved = movedParts(values)
  const reason = clearing || moved.base + moved.additional <= 0
    ? null
    : (SUPPLIER_FIGURES_REASONS as readonly string[]).includes(values.reason)
      ? (values.reason as SupplierFiguresReason)
      : null
  return {
    p_month_id: monthId,
    p_hours: values.days ? null : base,
    p_days: values.days ? base : null,
    p_additional_hours: values.days ? null : additional,
    p_additional_days: values.days ? additional : null,
    p_reason: reason,
    p_target_month_id:
      reason === 'other_unit' && isUuid(values.target) ? values.target : null,
    p_note: clearing ? null : values.note.trim() || null,
  }
}

/**
 * The receiving unit's basic supplier figure after the save (the hint line
 * «وتصير ساعات المورد عندها 325»): what it shows now, less what this unit
 * moves to it now when it is already the target, plus the typed move. Null
 * for a unit with no hours record.
 */
export function targetBaseAfter(
  candidate: SupplierTransferCandidate,
  days: boolean,
  currentlyMovedBase: number,
  movedBase: number,
): number | null {
  if (candidate.card_month_id === null) return null
  const now = days
    ? (toNumber(candidate.supplier_days) ?? toNumber(candidate.days) ?? 0)
    : (toNumber(candidate.supplier_hours) ?? toNumber(candidate.hours) ?? 0)
  return round2(
    now - (candidate.is_current_target ? currentlyMovedBase : 0) + movedBase,
  )
}

/** What this unit moves now, per column (its stored deduction, when it
 *  gives to another unit). */
export function currentlyMovedParts(row: SupplierWaitingRow): {
  base: number
  additional: number
} {
  if (row.supplier_figures_reason !== 'other_unit')
    return { base: 0, additional: 0 }
  const figures = rowFigures(row)
  const typed = typedFigures(row)
  const parts = splitDeducted(
    figures.client,
    figures.clientAdditional,
    typed.base === '' ? figures.client : Number(typed.base),
    typed.additional === '' ? figures.clientAdditional : Number(typed.additional),
  )
  return { base: parts.base, additional: parts.additional }
}

/** The badge of a unit that cannot receive, in the picker. */
export const CANDIDATE_BLOCKED_LABEL_KEYS: Readonly<
  Record<NonNullable<SupplierTransferCandidate['blocked_reason']>, TranslationKey>
> = {
  no_month_record: 'supplierFigTargetNoMonth',
  supplier_invoiced: 'supplierFigTargetInvoiced',
  price_kind: 'supplierFigTargetPriceKind',
}

/** The picker's option value of a candidate (a unit with no hours record
 *  has no month id: its card id with a prefix, never sent). */
export function candidateValue(candidate: SupplierTransferCandidate): string {
  return candidate.card_month_id ?? `card:${candidate.card_id}`
}

// --- Error tokens ---------------------------------------------------------------------

/**
 * Every stable token `set_card_month_supplier_figures` raises (and
 * `assert_purchasing_manage`'s) → its safe message. The raw database text is
 * never shown.
 */
export const SUPPLIER_FIGURES_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  purchasing_manage_required: 'supplierFigErrManage',
  card_month_not_found: 'supplierFigErrMonthGone',
  card_month_owned: 'supplierFigErrOwned',
  card_month_no_supplier_po: 'supplierFigErrNoPo',
  supplier_figures_invoiced: 'supplierFigErrInvoiced',
  supplier_figures_busy: 'supplierFigErrBusy',
  invalid_supplier_figures: 'supplierFigErrNumber',
  supplier_figures_above_client: 'supplierFigErrAboveClient',
  supplier_figures_total_above_client: 'supplierFigErrTotalAbove',
  supplier_figures_not_lower: 'supplierFigErrNotLower',
  supplier_figures_reason_required: 'supplierFigErrReasonRequired',
  supplier_figures_reason_without_deduction: 'supplierFigErrReasonNoDeduction',
  invalid_supplier_figures_reason: 'supplierFigErrReasonRequired',
  transfer_target_required: 'supplierFigErrTargetRequired',
  invalid_transfer_target: 'supplierFigErrTargetInvalid',
  transfer_target_not_found: 'supplierFigTargetNoMonth',
  transfer_target_mismatch: 'supplierFigErrTargetMismatch',
  transfer_target_price_kind: 'supplierFigTargetPriceKind',
  transfer_target_invoiced: 'supplierFigErrTargetInvoiced',
  invalid_note: 'supplierFigErrNoteTooLong',
}

export const SUPPLIER_FIGURES_ERROR_TOKENS: readonly string[] = Object.keys(
  SUPPLIER_FIGURES_ERROR_MESSAGES,
)

const TOKENS_LONGEST_FIRST = Object.entries(
  SUPPLIER_FIGURES_ERROR_MESSAGES,
).sort(([a], [b]) => b.length - a.length)

function errorText(error: PostgresLikeError): string {
  return [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/** The safe message of a refused save: the token's, else the fallback. */
export function supplierFiguresErrorMessage(
  error: PostgresLikeError | null | undefined,
  fallback: TranslationKey = 'supplierFigSaveFailed',
): TranslationKey {
  if (!error) return fallback
  const text = errorText(error)
  for (const [token, key] of TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return key
  if (error.code === '42501') return 'supplierFigErrManage'
  return fallback
}

/** The tokens the dialog shows under one of its fields (the longest first,
 *  so `invalid_supplier_figures` never answers for the reason's token). */
export const SUPPLIER_FIGURES_FIELD_RULES: readonly DatabaseFieldRule<SupplierFiguresFormValues>[] =
  [
    { on: 'raised', match: 'supplier_figures_reason_without_deduction', field: 'reason', key: 'supplierFigErrReasonNoDeduction' },
    { on: 'raised', match: 'invalid_supplier_figures_reason', field: 'reason', key: 'supplierFigErrReasonRequired' },
    { on: 'raised', match: 'supplier_figures_reason_required', field: 'reason', key: 'supplierFigErrReasonRequired' },
    { on: 'raised', match: 'supplier_figures_total_above_client', field: 'additional', key: 'supplierFigErrTotalAbove' },
    { on: 'raised', match: 'supplier_figures_above_client', field: 'base', key: 'supplierFigErrAboveClient' },
    { on: 'raised', match: 'supplier_figures_not_lower', field: 'base', key: 'supplierFigErrNotLower' },
    { on: 'raised', match: 'invalid_supplier_figures', field: 'base', key: 'supplierFigErrNumber' },
    { on: 'raised', match: 'transfer_target_required', field: 'target', key: 'supplierFigErrTargetRequired' },
    { on: 'raised', match: 'transfer_target_not_found', field: 'target', key: 'supplierFigTargetNoMonth' },
    { on: 'raised', match: 'transfer_target_mismatch', field: 'target', key: 'supplierFigErrTargetMismatch' },
    { on: 'raised', match: 'transfer_target_price_kind', field: 'target', key: 'supplierFigTargetPriceKind' },
    { on: 'raised', match: 'transfer_target_invoiced', field: 'target', key: 'supplierFigErrTargetInvoiced' },
    { on: 'raised', match: 'invalid_transfer_target', field: 'target', key: 'supplierFigErrTargetInvalid' },
    { on: 'raised', match: 'invalid_note', field: 'note', key: 'supplierFigErrNoteTooLong' },
  ]

// --- «ايجار الشهر» and «ايجار الشهر للاضافي» (0244 / 0261; the frames `490:48031` / `490:48101` / `490:48199`) ----------

/**
 * Owner 2026-12-13, «مرات الايجار الشهري للمورد يختلف في شهر من الشهور»,
 * «وشرط مايقدر يزيد الايجار, فقط ينقص»: one unit's supplier price for one
 * work month, strictly LOWER than its PO line's price, in that line's unit,
 * on the basic price only, with a reason from a list and an optional note.
 * Set in «تعديل ساعات المورد» through `set_card_month_supplier_price`;
 * empty = the PO price.
 */
export type SupplierMonthPriceReason = 'early_payment' | 'other'
export const SUPPLIER_MONTH_PRICE_REASONS: readonly SupplierMonthPriceReason[] = [
  'early_payment',
  'other',
]
export const SUPPLIER_MONTH_PRICE_REASON_LABEL_KEYS: Readonly<
  Record<SupplierMonthPriceReason, TranslationKey>
> = {
  early_payment: 'supplierPriceReasonEarly',
  other: 'supplierPriceReasonOther',
}
/** numeric(12,2) of `card_month_supplier_prices.price`. */
export const SUPPLIER_MONTH_PRICE_MAX = 9999999999.99

export interface SupplierMonthPriceFormValues {
  price: string
  /** 0261 «ايجار الشهر للاضافي» (owner 2026-12-20): strictly below the PO
   *  line's additional amount; shares the reason and the note. */
  additional_price: string
  reason: string
  note: string
  /** The PO line's current price (the field compares with it). */
  po_price: number | null
  /** The PO line's current additional amount (null = none: no field). */
  po_additional_amount: number | null
}

/** The month prices the row carries (prefilled), else empty. */
export function initialMonthPrice(
  row: SupplierWaitingRow,
): SupplierMonthPriceFormValues {
  const stored = toNumber(row.supplier_month_price)
  const storedAdditional = toNumber(row.supplier_month_additional_price)
  const any = stored !== null || storedAdditional !== null
  return {
    price: stored === null ? '' : String(stored),
    additional_price: storedAdditional === null ? '' : String(storedAdditional),
    reason: any ? (row.supplier_month_price_reason ?? '') : '',
    note: any ? (row.supplier_month_price_note ?? '') : '',
    po_price: toNumber(row.supplier_po_price ?? row.supplier_price),
    po_additional_amount: toNumber(
      row.supplier_po_additional_amount ?? row.supplier_additional_amount,
    ),
  }
}

/** A typed amount: '' → null, up to two decimals, Arabic digits and
 *  thousands commas accepted, else NaN. */
export function parseMonthPrice(text: string): number | null {
  const value = text
    .trim()
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/,/g, '')
  if (value === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(value)) return Number.NaN
  return Number(value)
}

/** A price as the drawing writes it in a hint: grouped, no zero decimals
 *  («14,500», «13,384.62»). */
export function formatPriceShort(value: number): string {
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 }).format(value)
}

/** The arguments of the 0261 `set_card_month_supplier_price` (five): both
 *  prices NULL clears; either may be sent alone. */
export interface SupplierMonthPriceCall {
  p_month_id: string
  p_price: number | null
  p_additional_price: number | null
  p_reason: SupplierMonthPriceReason | null
  p_note: string | null
}

export function supplierMonthPriceCall(
  monthId: string,
  values: SupplierMonthPriceFormValues,
): SupplierMonthPriceCall {
  const price = parseMonthPrice(values.price)
  const additional = parseMonthPrice(values.additional_price)
  const clearing = price === null && additional === null
  return {
    p_month_id: monthId,
    p_price: price === null || Number.isNaN(price) ? null : price,
    p_additional_price:
      additional === null || Number.isNaN(additional) ? null : additional,
    p_reason:
      !clearing &&
      (SUPPLIER_MONTH_PRICE_REASONS as readonly string[]).includes(values.reason)
        ? (values.reason as SupplierMonthPriceReason)
        : null,
    p_note: clearing ? null : values.note.trim() || null,
  }
}

/** Whether the save has a month price to send (the dialog's other part may
 *  be saved alone). */
export function monthPriceChanged(
  before: SupplierMonthPriceFormValues,
  after: SupplierMonthPriceFormValues,
): boolean {
  const a = supplierMonthPriceCall('', before)
  const b = supplierMonthPriceCall('', after)
  const setting = b.p_price !== null || b.p_additional_price !== null
  return (
    a.p_price !== b.p_price ||
    a.p_additional_price !== b.p_additional_price ||
    (setting && (a.p_reason !== b.p_reason || a.p_note !== b.p_note))
  )
}

/** `card_month_due` of 0172 / 0185 at one price, to the halala. */
export function supplierDueAt(
  price: number,
  unit: SupplierRateUnit | null,
  quantity: number | null,
  standardHours: number | null,
): number | null {
  if (quantity === null) return null
  switch (unit) {
    case 'hour':
    case 'day':
      return round2(price * quantity)
    case 'month':
      return standardHours !== null && standardHours > 0
        ? round2((price * quantity) / standardHours)
        : null
    case 'week':
      return round2((price * quantity) / 7)
    default:
      return null
  }
}

/**
 * The line under the price field (`490:48101`): «المستحق {due} بدل {po}
 * والخصم {discount}» — the basic due at the typed price and at the PO price
 * on the supplier's figure as typed in the same dialog (empty = the
 * client's), plus what other units moved to it. Null while the price is not
 * a valid lower one.
 */
export function monthPricePreview(
  row: SupplierWaitingRow,
  values: SupplierMonthPriceFormValues,
  typedBase: string,
): { due: number; poDue: number; discount: number } | null {
  const price = parseMonthPrice(values.price)
  const po = values.po_price
  if (price === null || Number.isNaN(price) || price <= 0 || po === null || price >= po)
    return null
  const figures = rowFigures(row)
  const typed = parseFigure(typedBase)
  const own = typed === null || Number.isNaN(typed) ? figures.client : typed
  if (own === null) return null
  const quantity = round2(own + figures.received)
  const standardHours = toNumber(row.standard_hours)
  const due = supplierDueAt(price, row.supplier_rate_unit, quantity, standardHours)
  const poDue = supplierDueAt(po, row.supplier_rate_unit, quantity, standardHours)
  if (due === null || poDue === null) return null
  return { due, poDue, discount: round2(poDue - due) }
}

/** The month price a list shows: the price the dues use and the PO price
 *  struck under it, only while a month price applies. */
export function shownMonthPrice(
  row: Pick<
    SupplierWaitingRow,
    'supplier_month_price_applied' | 'supplier_price' | 'supplier_po_price'
  >,
): { price: number; poPrice: number } | null {
  if (!row.supplier_month_price_applied) return null
  const price = toNumber(row.supplier_price)
  const poPrice = toNumber(row.supplier_po_price)
  if (price === null || poPrice === null || price >= poPrice) return null
  return { price, poPrice }
}

/**
 * 0261: the line under «ايجار الشهر للاضافي», as `monthPricePreview` — the
 * additional due at the typed price and at the PO line's additional amount
 * on the supplier's additional figure as typed in the same dialog (empty =
 * the client's), plus what other units moved to it. Null while the price is
 * not a valid lower one or there is no additional figure.
 */
export function monthAdditionalPricePreview(
  row: SupplierWaitingRow,
  values: SupplierMonthPriceFormValues,
  typedAdditional: string,
): { due: number; poDue: number; discount: number } | null {
  const price = parseMonthPrice(values.additional_price)
  const po = values.po_additional_amount
  if (price === null || Number.isNaN(price) || price <= 0 || po === null || price >= po)
    return null
  const figures = rowFigures(row)
  const typed = parseFigure(typedAdditional)
  const own = typed === null || Number.isNaN(typed) ? figures.clientAdditional : typed
  const quantity = round2((own ?? 0) + figures.receivedAdditional)
  if (quantity <= 0) return null
  const standardHours = toNumber(row.standard_hours)
  const due = supplierDueAt(price, row.supplier_rate_unit, quantity, standardHours)
  const poDue = supplierDueAt(po, row.supplier_rate_unit, quantity, standardHours)
  if (due === null || poDue === null) return null
  return { due, poDue, discount: round2(poDue - due) }
}

/** 0261: the month additional price a list shows (the amount the dues use
 *  and the PO line's amount struck under it), only while one applies. */
export function shownMonthAdditionalPrice(
  row: Pick<
    SupplierWaitingRow,
    | 'supplier_month_additional_applied'
    | 'supplier_additional_amount'
    | 'supplier_po_additional_amount'
  >,
): { price: number; poPrice: number } | null {
  if (!row.supplier_month_additional_applied) return null
  const price = toNumber(row.supplier_additional_amount)
  const poPrice = toNumber(row.supplier_po_additional_amount)
  if (price === null || poPrice === null || price >= poPrice) return null
  return { price, poPrice }
}

/** The refusals of `set_card_month_supplier_price` (0244 / 0261) as safe messages. */
export const SUPPLIER_MONTH_PRICE_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  purchasing_manage_required: 'supplierFigErrManage',
  card_month_not_found: 'supplierFigErrMonthGone',
  card_month_owned: 'supplierPriceErrOwned',
  card_month_no_supplier_po: 'supplierPriceErrNoPo',
  card_month_supplier_unpriced: 'supplierPriceErrUnpriced',
  supplier_month_price_invoiced: 'supplierPriceErrInvoiced',
  supplier_month_price_busy: 'supplierPriceErrBusy',
  supplier_month_price_invalid: 'supplierPriceErrNumber',
  supplier_month_price_not_lower: 'supplierPriceErrNotLower',
  supplier_month_price_reason_required: 'supplierPriceErrReasonRequired',
  supplier_month_price_reason_invalid: 'supplierPriceErrReasonRequired',
  invalid_note: 'supplierPriceErrNoteTooLong',
  // 0261 «ايجار الشهر للاضافي».
  supplier_month_additional_invalid: 'supplierPriceErrAdditionalNumber',
  supplier_month_additional_not_lower: 'supplierPriceErrAdditionalNotLower',
  supplier_month_additional_no_amount: 'supplierPriceErrAdditionalNoAmount',
}

const PRICE_TOKENS_LONGEST_FIRST = Object.entries(
  SUPPLIER_MONTH_PRICE_ERROR_MESSAGES,
).sort(([a], [b]) => b.length - a.length)

export function supplierMonthPriceErrorMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  if (!error) return 'supplierPriceSaveFailed'
  const text = errorText(error)
  for (const [token, key] of PRICE_TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return key
  if (error.code === '42501') return 'supplierFigErrManage'
  return 'supplierPriceSaveFailed'
}

/** The refusals the dialog shows under the price part's fields. */
export const SUPPLIER_MONTH_PRICE_FIELD_RULES: readonly DatabaseFieldRule<SupplierMonthPriceFormValues>[] =
  [
    { on: 'raised', match: 'supplier_month_price_reason_required', field: 'reason', key: 'supplierPriceErrReasonRequired' },
    { on: 'raised', match: 'supplier_month_price_reason_invalid', field: 'reason', key: 'supplierPriceErrReasonRequired' },
    { on: 'raised', match: 'supplier_month_price_not_lower', field: 'price', key: 'supplierPriceErrNotLower' },
    { on: 'raised', match: 'supplier_month_price_invalid', field: 'price', key: 'supplierPriceErrNumber' },
    { on: 'raised', match: 'invalid_note', field: 'note', key: 'supplierPriceErrNoteTooLong' },
    { on: 'raised', match: 'supplier_month_additional_not_lower', field: 'additional_price', key: 'supplierPriceErrAdditionalNotLower' },
    { on: 'raised', match: 'supplier_month_additional_invalid', field: 'additional_price', key: 'supplierPriceErrAdditionalNumber' },
    { on: 'raised', match: 'supplier_month_additional_no_amount', field: 'additional_price', key: 'supplierPriceErrAdditionalNoAmount' },
  ]

// =======================================================================================
// Stage 2 (owner «كمل», 2026-12-13): «الفواتير», «فاتورة مورد جديدة» and the
// invoice page — the frames `365:52233`, `365:54075` and `462:9435`.
// =======================================================================================

// --- URLs and tabs ---------------------------------------------------------------------

export const SUPPLIER_INVOICE_NEW_PATH = `${SUPPLIER_INVOICES_PATH}/new`

export function supplierInvoicePath(id: string): string {
  return `${SUPPLIER_INVOICES_PATH}/${encodeURIComponent(id)}`
}

// --- «الفواتير» --------------------------------------------------------------------------

/** One row of the view `supplier_invoice_list`. */
export interface SupplierInvoiceRow {
  id: string
  lessor_id: string | null
  owner_class: string | null
  lessor_name: string | null
  party_name: string | null
  invoice_number: string
  invoice_date: string
  supplier_amount: Amount
  vat_rate: Amount
  subtotal: Amount
  vat_amount: Amount
  total: Amount
  amount_difference: Amount
  has_file: boolean
  file_path: string | null
  file_name: string | null
  file_size: number | null
  file_type: string | null
  units: number
  projects: number
  month_from: string | null
  month_to: string | null
  months: number
  created_by: string | null
  created_by_name: string | null
  created_at: string
  updated_at: string
  /** 0246: the payment of the whole invoice. */
  payment_status: SupplierPaymentStatus
  paid_on: string | null
  paid_at: string | null
  paid_by_name: string | null
  hold_note: string | null
  held_at: string | null
  held_by_name: string | null
  /** 0256: tax, or a «نقدي» entry (absent on a row read before 0256). */
  kind?: SupplierInvoiceKind
}

/** 0256: a supplier's tax invoice, or a «نقدي» entry (owner 2026-12-17:
 *  one unit, a number given by the program, no VAT, no file). */
export type SupplierInvoiceKind = 'tax' | 'cash'

/** A «نقدي» entry (0256). */
export function isCashInvoice(invoice: { kind?: string | null }): boolean {
  return invoice.kind === 'cash'
}

// --- «السداد» (0246) ------------------------------------------------------------------

/**
 * The payment state of a supplier invoice (owner: «المفوتر بيكون له
 * حالاتين, مسدد او موقوف عن السداد لسبب», and the waiting state «بانتظار
 * السداد»: «اضفها»). Every unit of the invoice has its state («نعم»).
 */
export type SupplierPaymentStatus = 'unpaid' | 'paid' | 'held'

export const SUPPLIER_PAYMENT_STATUSES: readonly SupplierPaymentStatus[] = [
  'unpaid',
  'paid',
  'held',
]

export const SUPPLIER_PAYMENT_LABEL_KEYS: Readonly<
  Record<SupplierPaymentStatus, TranslationKey>
> = {
  unpaid: 'supplierPayUnpaid',
  paid: 'supplierPayPaid',
  held: 'supplierPayHeld',
}

/** The drawn badge colours: blue waiting, green paid, amber held. */
export const SUPPLIER_PAYMENT_TONE: Readonly<
  Record<SupplierPaymentStatus, 'info' | 'success' | 'warning'>
> = {
  unpaid: 'info',
  paid: 'success',
  held: 'warning',
}

/** A value read from the database as a known state (an unknown one reads
 *  as waiting, the default of every invoice). */
export function paymentStatusOf(
  value: string | null | undefined,
): SupplierPaymentStatus {
  return value === 'paid' || value === 'held' ? value : 'unpaid'
}

/** «ايقاف السداد»: the note is required, at most this many characters
 *  (0246 `supplier_invoices_hold_note_check`). */
export const SUPPLIER_HOLD_NOTE_MAX = 500

/**
 * What the payment state allows on the invoice page. A paid invoice is
 * frozen: its units cannot be added or removed and it cannot be deleted
 * (0246's guard, `supplier_invoice_paid`), since the payment is the whole
 * total; its header and its file stay editable. A held one stays fully
 * editable (a hold is usually what is missing on it).
 */
export function supplierPaymentActions(status: SupplierPaymentStatus) {
  return {
    pay: status === 'unpaid',
    hold: status === 'unpaid',
    undo: status === 'paid',
    editNote: status === 'held',
    release: status === 'held',
    changeUnits: status !== 'paid',
    remove: status !== 'paid',
  }
}

/** One row of `supplier_invoice_events` (0246), «سجل الفاتورة». */
export interface SupplierInvoiceEvent {
  id: string
  event_type: SupplierInvoiceEventType
  payload: Record<string, unknown> | null
  actor_name: string | null
  created_at: string
}

export type SupplierInvoiceEventType =
  | 'payment_paid'
  | 'payment_undone'
  | 'payment_held'
  | 'hold_note_changed'
  | 'hold_released'

export const SUPPLIER_INVOICE_EVENT_LABEL_KEYS: Readonly<
  Record<SupplierInvoiceEventType, TranslationKey>
> = {
  payment_paid: 'supplierPayEventPaid',
  payment_undone: 'supplierPayEventUndone',
  payment_held: 'supplierPayEventHeld',
  hold_note_changed: 'supplierPayEventNote',
  hold_released: 'supplierPayEventReleased',
}

/** The latest events the page shows. */
export const SUPPLIER_INVOICE_EVENTS_LIMIT = 20

/**
 * The short detail of an event: the payment date for a payment and its undo,
 * the note for a hold, a change of the note and a release (the note stays in
 * the log after the release, as the drawing says).
 */
export function supplierInvoiceEventDetail(
  event: Pick<SupplierInvoiceEvent, 'event_type' | 'payload'>,
  formatDay: (day: string) => string,
): string | null {
  const payload = event.payload ?? {}
  const text = (key: string) => {
    const value = payload[key]
    return typeof value === 'string' && value.trim() ? value.trim() : null
  }
  switch (event.event_type) {
    case 'payment_paid':
    case 'payment_undone': {
      const day = text('paid_on')
      return day ? formatDay(day) : null
    }
    default:
      return text('note')
  }
}

// --- «فاتورة مورد جديدة» --------------------------------------------------------------

/** The new-invoice page's parameters: the supplier, the month, and the
 *  units ticked on «بانتظار الفوترة» (comma-separated month record ids). */
export const SUPPLIER_NEW_PARAMS = {
  party: 'party',
  month: 'month',
  pick: 'pick',
} as const

/** At most this many picked ids travel in the URL (a page of 500). */
export const SUPPLIER_PICK_MAX = 500

export interface SupplierInvoiceNewQuery {
  party: string
  month: string | null
  pick: string[]
}

export function parseSupplierInvoiceNewQuery(params: {
  get(name: string): string | null
}): SupplierInvoiceNewQuery {
  const N = SUPPLIER_NEW_PARAMS
  const party = params.get(N.party) ?? ''
  const month = params.get(N.month) ?? ''
  const pick: string[] = []
  for (const id of (params.get(N.pick) ?? '').split(','))
    if (isUuid(id) && !pick.includes(id) && pick.length < SUPPLIER_PICK_MAX)
      pick.push(id)
  return {
    party:
      isUuid(party) || isSupplierOwnerClass(classOfPartyValue(party))
        ? party
        : '',
    month: MONTH_KEY.test(month) ? month : null,
    pick,
  }
}

/** «تسجيل فاتورة المورد» from the selection bar: the page of the one
 *  supplier of the ticked rows, their month and the rows themselves. */
export function supplierInvoiceNewHref(input: {
  party?: string
  month?: string | null
  pick?: readonly string[]
}): string {
  const N = SUPPLIER_NEW_PARAMS
  const params = new URLSearchParams()
  if (input.party) params.set(N.party, input.party)
  if (input.month) params.set(N.month, input.month)
  const pick = (input.pick ?? []).filter(isUuid).slice(0, SUPPLIER_PICK_MAX)
  if (pick.length) params.set(N.pick, pick.join(','))
  const text = params.toString()
  return text ? `${SUPPLIER_INVOICE_NEW_PATH}?${text}` : SUPPLIER_INVOICE_NEW_PATH
}

// --- Amounts -----------------------------------------------------------------------------

/** The VAT rate a new invoice gets (the column's default, 15). */
export const SUPPLIER_VAT_RATE = 15
export const SUPPLIER_INVOICE_NUMBER_MAX = 50
export const SUPPLIER_AMOUNT_MAX = 999999999999.99

/** The totals the database freezes: the sum of the amounts (in halalas),
 *  the VAT rounded to two decimals, both. */
export function invoiceTotals(
  amounts: readonly Amount[],
  rate: number = SUPPLIER_VAT_RATE,
): { subtotal: number; vat: number; total: number } {
  let cents = 0
  for (const amount of amounts) {
    const value = toNumber(amount) ?? 0
    cents += Math.sign(value) * Math.round(Math.abs(value) * 100)
  }
  const subtotal = cents / 100
  const vat = round2((subtotal * rate) / 100)
  return { subtotal, vat, total: round2(subtotal + vat) }
}

/** An amount as typed: empty → null; Arabic digits and thousands commas are
 *  read; a negative, a third decimal or text → NaN. */
export function parseAmount(text: string): number | null {
  const plain = text
    .replace(/[٠-٩]/g, (digit) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(digit)))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '')
  if (!plain) return null
  if (!/^\d+(\.\d{1,2})?$/.test(plain)) return Number.NaN
  return Number(plain)
}

/** The supplier's amount against the computed invoice TOTAL with VAT (owner
 *  2026-12-14, «مبلغ الفاتورة حسب المورد خليه الاجمالي مع الضريبة»): the
 *  supplier types the total his paper shows. */
export type SupplierAmountComparison =
  | { kind: 'none' }
  | { kind: 'equal' }
  | { kind: 'more' | 'less'; value: number }

export function compareSupplierAmount(
  supplierAmount: Amount,
  total: Amount,
): SupplierAmountComparison {
  const supplier = toNumber(supplierAmount)
  if (supplier === null || Number.isNaN(supplier)) return { kind: 'none' }
  const difference = round2(supplier - (toNumber(total) ?? 0))
  if (difference === 0) return { kind: 'equal' }
  return difference > 0
    ? { kind: 'more', value: difference }
    : { kind: 'less', value: -difference }
}

/** «186,123.09»: two decimals, thousands commas, Latin digits. */
export function formatAmount(value: number): string {
  const sign = value < 0 ? '-' : ''
  const [whole, fraction] = Math.abs(value).toFixed(2).split('.')
  return `${sign}${whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',')}.${fraction}`
}

// --- The form and the calls ----------------------------------------------------------

export interface SupplierInvoiceFormValues {
  party: string
  month: string
  invoice_number: string
  invoice_date: string
  supplier_amount: string
  /** The ticked unit-months (the list's own error). */
  rows: string
  file: string
}

export interface CreateSupplierInvoiceCall {
  p_lessor_id: string | null
  p_owner_class: string | null
  p_number: string
  p_date: string
  p_supplier_amount: number | null
  p_month_ids: string[]
}

export function createSupplierInvoiceCall(
  values: Pick<
    SupplierInvoiceFormValues,
    'party' | 'invoice_number' | 'invoice_date' | 'supplier_amount'
  >,
  monthIds: readonly string[],
): CreateSupplierInvoiceCall {
  const party = partyFilterArgs(values.party)
  const amount = parseAmount(values.supplier_amount)
  return {
    p_lessor_id: party.p_lessor_id,
    p_owner_class: party.p_owner_class,
    p_number: values.invoice_number.trim(),
    p_date: values.invoice_date,
    p_supplier_amount: amount === null || Number.isNaN(amount) ? null : amount,
    p_month_ids: [...monthIds],
  }
}

export interface UpdateSupplierInvoiceCall {
  p_invoice_id: string
  p_number: string
  p_date: string
  p_supplier_amount: number | null
  p_clear_supplier_amount: boolean
}

/** The edit: an emptied amount is cleared (`p_clear_supplier_amount`), a
 *  typed one sent, an amount never typed stays empty. */
export function updateSupplierInvoiceCall(
  invoiceId: string,
  values: Pick<
    SupplierInvoiceFormValues,
    'invoice_number' | 'invoice_date' | 'supplier_amount'
  >,
): UpdateSupplierInvoiceCall {
  const amount = parseAmount(values.supplier_amount)
  const typed = amount !== null && !Number.isNaN(amount)
  return {
    p_invoice_id: invoiceId,
    p_number: values.invoice_number.trim(),
    p_date: values.invoice_date,
    p_supplier_amount: typed ? amount : null,
    p_clear_supplier_amount: !typed,
  }
}

/** Whether the edit changes the header at all. */
export function headerChanged(
  invoice: Pick<SupplierInvoiceRow, 'invoice_number' | 'invoice_date' | 'supplier_amount'>,
  values: Pick<
    SupplierInvoiceFormValues,
    'invoice_number' | 'invoice_date' | 'supplier_amount'
  >,
): boolean {
  const amount = parseAmount(values.supplier_amount)
  const stored = toNumber(invoice.supplier_amount)
  return (
    values.invoice_number.trim() !== invoice.invoice_number ||
    values.invoice_date !== invoice.invoice_date ||
    (amount === null ? null : amount) !== stored
  )
}

/** The typed text of a stored amount (the edit dialog's start). */
export function amountText(value: Amount): string {
  const number = toNumber(value)
  return number === null ? '' : String(number)
}

// --- The lines of an invoice ---------------------------------------------------------

/** One frozen line of `supplier_invoice_lines` with its unit and project. */
export interface SupplierInvoiceLine {
  id: string
  card_month_id: string
  equipment_card_id: string
  month: string
  equipment_code: string | null
  company_id: string
  project_id: string
  supplier_po_id: string | null
  supplier_po_number: string | null
  rate_unit: SupplierRateUnit | null
  price: Amount
  standard_hours: number | null
  hours: Amount
  days: Amount
  additional_hours: Amount
  additional_days: Amount
  additional_amount: Amount
  amount_basic: Amount
  amount_additional: Amount
  amount: Amount
  /** 0244, frozen when the month was added: the PO line's price, the month
   *  price and its reason (NULL without one; `price` is then the PO price),
   *  and the basic due at the PO price. NULL on lines added before 0244. */
  po_price?: Amount
  month_price?: Amount
  month_price_reason?: SupplierMonthPriceReason | null
  amount_basic_at_po_price?: Amount
  /** 0261, frozen likewise: the PO line's additional amount, «ايجار الشهر
   *  للاضافي» (NULL without one; its reason is `month_price_reason`) and the
   *  additional due at the PO amount. NULL on lines added before 0261. */
  po_additional_amount?: Amount
  month_additional_price?: Amount
  amount_additional_at_po_price?: Amount
  equipment: { type: string | null; plate_number: string | null } | null
  project: { name_ar: string | null; name_en: string | null } | null
}

/** The basic figure of a line (days for a day or week price). */
export function lineQuantity(line: Pick<SupplierInvoiceLine, 'rate_unit' | 'hours' | 'days' | 'additional_hours' | 'additional_days'>): {
  basic: number | null
  additional: number
  inDays: boolean
} {
  const inDays = takesDays(line.rate_unit)
  return {
    basic: toNumber(inDays ? line.days : line.hours),
    additional: toNumber(inDays ? line.additional_days : line.additional_hours) ?? 0,
    inDays,
  }
}

/** The total hours of the lines priced by hours (a day price counts days). */
export function linesHours(lines: readonly SupplierInvoiceLine[]): number {
  let cents = 0
  for (const line of lines)
    if (!takesDays(line.rate_unit))
      cents += Math.round((toNumber(line.hours) ?? 0) * 100)
  return cents / 100
}

// --- Error tokens of the invoice writers ----------------------------------------------

/**
 * Every stable token `create_supplier_invoice`, `update_supplier_invoice`,
 * `add_supplier_invoice_months`, `remove_supplier_invoice_months`,
 * `delete_supplier_invoice` and `set_supplier_invoice_file` raise (with
 * their internal helpers and `assert_purchasing_manage`) → its safe message.
 */
export const SUPPLIER_INVOICE_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  purchasing_manage_required: 'supplierInvErrManage',
  invalid_party: 'supplierInvErrParty',
  invalid_owner_class: 'supplierInvErrParty',
  invalid_lessor: 'supplierInvErrParty',
  supplier_invoice_internal_party: 'supplierInvErrInternal',
  invalid_invoice_number: 'supplierInvErrNumber',
  supplier_invoice_number_taken: 'supplierInvErrNumberTaken',
  invalid_invoice_date: 'supplierInvErrDate',
  invalid_supplier_amount: 'supplierInvErrAmount',
  supplier_invoice_not_found: 'supplierInvErrNotFound',
  invalid_items: 'supplierInvErrNoUnits',
  card_month_not_found: 'supplierInvErrMonthGone',
  card_month_already_supplier_invoiced: 'supplierInvErrAlreadyInvoiced',
  card_month_not_approved: 'supplierInvErrNotApproved',
  card_month_owned: 'supplierInvErrOwned',
  card_month_no_supplier_po: 'supplierInvErrNoPo',
  supplier_invoice_party_mismatch: 'supplierInvErrPartyMismatch',
  supplier_po_not_approved: 'supplierInvErrPoDraft',
  card_month_no_timesheet: 'supplierInvErrNoTimesheet',
  card_month_supplier_unpriced: 'supplierInvErrUnpriced',
  supplier_additional_amount_missing: 'supplierInvErrAdditionalMissing',
  card_month_not_on_supplier_invoice: 'supplierInvErrNotOnInvoice',
  supplier_invoice_empty: 'supplierInvErrEmpty',
  invalid_file: 'supplierInvErrFile',
  // 0246: a paid invoice is frozen (DETAIL = its number).
  supplier_invoice_paid: 'supplierInvErrPaid',
  // 0256: «نقدي» keeps its program number, no file, no amount.
  supplier_invoice_kind_fixed: 'supplierCashErrFixed',
  supplier_cash_number_fixed: 'supplierCashErrFixed',
  supplier_cash_no_file: 'supplierCashErrFixed',
  supplier_cash_no_amount: 'supplierCashErrFixed',
}

/** The refusals after which the list of units is read again (another user
 *  changed a month meanwhile). */
export const SUPPLIER_INVOICE_STALE_TOKENS: readonly string[] = [
  'card_month_not_found',
  'card_month_already_supplier_invoiced',
  'card_month_not_approved',
  'supplier_po_not_approved',
  'card_month_no_timesheet',
  'card_month_supplier_unpriced',
  'supplier_additional_amount_missing',
  'card_month_not_on_supplier_invoice',
]

const INVOICE_TOKENS_LONGEST_FIRST = Object.entries(
  SUPPLIER_INVOICE_ERROR_MESSAGES,
).sort(([a], [b]) => b.length - a.length)

/** The token a refusal carries, or null. */
export function supplierInvoiceErrorToken(
  error: PostgresLikeError | null | undefined,
): string | null {
  if (!error) return null
  const text = errorText(error)
  for (const [token] of INVOICE_TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return token
  return null
}

/**
 * Every stable token `set_card_month_supplier_delivered` (0242) raises (and
 * `assert_purchasing_manage`'s) → its safe message.
 */
export const SUPPLIER_DELIVERED_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  purchasing_manage_required: 'supplierDelivErrManage',
  invalid_delivered: 'supplierDelivErrItems',
  invalid_items: 'supplierDelivErrItems',
  card_month_not_found: 'supplierDelivErrMonthGone',
  card_month_supplier_invoiced: 'supplierDelivErrInvoiced',
  card_month_owned: 'supplierDelivErrOwned',
  card_month_no_supplier_po: 'supplierDelivErrNoPo',
  card_month_not_deliverable: 'supplierDelivErrNotDeliverable',
}

const DELIVERED_TOKENS_LONGEST_FIRST = Object.entries(
  SUPPLIER_DELIVERED_ERROR_MESSAGES,
).sort(([a], [b]) => b.length - a.length)

/** The safe message of a refused «تم التسليم»: the token's, else the fallback. */
export function supplierDeliveredErrorMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  if (!error) return 'supplierDelivFailed'
  const text = errorText(error)
  for (const [token, key] of DELIVERED_TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return key
  if (error.code === '42501') return 'supplierDelivErrManage'
  return 'supplierDelivFailed'
}

/** The safe message of a refused write: the token's, else the fallback. */
export function supplierInvoiceErrorMessage(
  error: PostgresLikeError | null | undefined,
  fallback: TranslationKey = 'supplierInvSaveFailed',
): TranslationKey {
  const token = supplierInvoiceErrorToken(error)
  if (token) return SUPPLIER_INVOICE_ERROR_MESSAGES[token]
  if (error?.code === '42501') return 'supplierInvErrManage'
  return fallback
}

/**
 * The text of a refused invoice write: the token's message, and for a paid
 * invoice (0246 `supplier_invoice_paid`) the invoice's number from the
 * DETAIL («الفاتورة LB-0311 مسددة، تراجع عن السداد اول»).
 */
export function supplierInvoiceErrorText(
  error: PostgresLikeError | null | undefined,
  t: (key: TranslationKey) => string,
  fallback: TranslationKey = 'supplierInvSaveFailed',
): string {
  const key = supplierInvoiceErrorMessage(error, fallback)
  return withInvoiceNumber(t(key), error)
}

/** Fills «{number}» from the refusal's DETAIL, or drops it when absent. */
export function withInvoiceNumber(
  text: string,
  error: PostgresLikeError | null | undefined,
): string {
  if (!text.includes('{number}')) return text
  const number = (error?.details ?? '').trim()
  return number
    ? text.replace('{number}', `\u2066${number}\u2069`)
    : text.replace(/\s*\{number\}/, '')
}

// --- Error tokens of the payment writers (0246) ----------------------------------------

/**
 * Every stable token `set_supplier_invoice_paid`, `undo_supplier_invoice_paid`,
 * `set_supplier_invoice_hold` and `release_supplier_invoice_hold` raise →
 * its safe message.
 */
export const SUPPLIER_PAYMENT_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  purchasing_manage_required: 'supplierPayErrManage',
  supplier_invoice_not_found: 'supplierInvErrNotFound',
  invalid_payment_date: 'supplierPayErrDate',
  supplier_invoice_already_paid: 'supplierPayErrAlreadyPaid',
  supplier_invoice_on_hold: 'supplierPayErrOnHold',
  supplier_invoice_not_paid: 'supplierPayErrNotPaid',
  hold_note_required: 'supplierPayErrNoteRequired',
  invalid_hold_note: 'supplierPayErrNoteLong',
  supplier_invoice_not_held: 'supplierPayErrNotHeld',
}

/** The tokens a payment dialog shows under its field. */
export const SUPPLIER_PAYMENT_FIELD_TOKENS: Readonly<
  Record<string, 'paid_on' | 'note'>
> = {
  invalid_payment_date: 'paid_on',
  hold_note_required: 'note',
  invalid_hold_note: 'note',
}

const PAYMENT_TOKENS_LONGEST_FIRST = Object.entries(
  SUPPLIER_PAYMENT_ERROR_MESSAGES,
).sort(([a], [b]) => b.length - a.length)

/** The token of a refused payment write, or null. */
export function supplierPaymentErrorToken(
  error: PostgresLikeError | null | undefined,
): string | null {
  if (!error) return null
  const text = errorText(error)
  for (const [token] of PAYMENT_TOKENS_LONGEST_FIRST)
    if (text.includes(token)) return token
  return null
}

/** The safe message of a refused payment write: the token's, else the
 *  fallback. */
export function supplierPaymentErrorMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  const token = supplierPaymentErrorToken(error)
  if (token) return SUPPLIER_PAYMENT_ERROR_MESSAGES[token]
  if (error?.code === '42501') return 'supplierPayErrManage'
  return 'supplierPayFailed'
}

/** The month record a refusal names in its DETAIL (the unit it is about). */
export function refusedMonthId(
  error: PostgresLikeError | null | undefined,
): string | null {
  const detail = (error?.details ?? '').trim()
  return isUuid(detail) ? detail : null
}

/** The tokens a form shows under one of its fields (the longest first). */
export const SUPPLIER_INVOICE_FIELD_RULES: readonly DatabaseFieldRule<SupplierInvoiceFormValues>[] =
  [
    { on: 'raised', match: 'supplier_invoice_internal_party', field: 'party', key: 'supplierInvErrInternal' },
    { on: 'raised', match: 'supplier_invoice_number_taken', field: 'invoice_number', key: 'supplierInvErrNumberTaken' },
    { on: 'raised', match: 'invalid_supplier_amount', field: 'supplier_amount', key: 'supplierInvErrAmount' },
    { on: 'raised', match: 'invalid_invoice_number', field: 'invoice_number', key: 'supplierInvErrNumber' },
    { on: 'raised', match: 'invalid_invoice_date', field: 'invoice_date', key: 'supplierInvErrDate' },
    { on: 'raised', match: 'invalid_owner_class', field: 'party', key: 'supplierInvErrParty' },
    { on: 'raised', match: 'invalid_lessor', field: 'party', key: 'supplierInvErrParty' },
    { on: 'raised', match: 'invalid_party', field: 'party', key: 'supplierInvErrParty' },
    { on: 'raised', match: 'invalid_items', field: 'rows', key: 'supplierInvErrNoUnits' },
    { on: 'raised', match: 'invalid_file', field: 'file', key: 'supplierInvErrFile' },
  ]
