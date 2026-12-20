import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { FilterBarAsyncField } from '@/components/data-list/FilterBar'
import type { Language, TranslationKey } from '@/i18n/translations'
import type { PostgresLikeError } from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import {
  isSalesInvoiceFileType,
  isStorageSizeRefusal,
  salesInvoiceFileError,
  salesInvoiceFileName,
  salesInvoiceFilePath,
} from '@/lib/salesInvoices'
import {
  chipFilter,
  supplierDuesArgs,
  supplierDuesOrder,
  splitSupplierDuesSummary,
  type SupplierDuesArgs,
  type SupplierDuesChip,
  type SupplierDuesCounts,
  type SupplierDuesInvoicedChip,
  type SupplierDuesRow,
  type SupplierDuesStats,
  type SupplierDuesSummaryRow,
  type SupplierDuesTab,
} from '@/lib/supplierDues'
import {
  classOfPartyValue,
  isSupplierOwnerClass,
  isUuid,
  PARTY_CLASS_PREFIX,
  partyFilterArgs,
  SUPPLIER_PICK_MAX,
  type CreateSupplierInvoiceCall,
  type SupplierInvoiceEvent,
  type SupplierInvoiceLine,
  type SupplierInvoiceRow,
  SUPPLIER_INVOICE_EVENTS_LIMIT,
  type UpdateSupplierInvoiceCall,
  SUPPLIER_OWNER_CLASSES,
  SUPPLIER_OWNER_CLASS_LABEL_KEYS,
  type SupplierFiguresCall,
  type SupplierMonthPriceCall,
  type SupplierTransferCandidate,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'

/**
 * «فواتير الموردين» (0239) and «استحقاقات وفواتير الموردين» (0245) — the
 * DATA side: the page's two tabs over `supplier_dues_units` with its chip
 * counts (`supplier_dues_counts`) and its summary strip
 * (`supplier_dues_stats`), the search, the order and the page applied on
 * top by PostgREST (the view's gate: `purchasing.view`); the new invoice
 * page's units over `supplier_invoice_waiting_units`; the dialog's units
 * over `supplier_transfer_candidates(month)`; the selectors of the filters;
 * and the calls of the SECURITY DEFINER writers. Every read throws on a
 * failure, so a screen shows its error state, never an empty list.
 */

export type RpcResult<T> =
  { data: T; error: null } | { data: null; error: PostgresLikeError }

/** The waiting list's columns the screen reads. */
const WAITING_SELECT = [
  'card_month_id',
  'card_id',
  'month',
  'lessor_id',
  'owner_class',
  'party_name',
  'equipment_id',
  'equipment_code',
  'equipment_type',
  'equipment_plate_number',
  'equipment_chassis_number',
  'company_id',
  'company_name_ar',
  'company_name_en',
  'project_id',
  'project_name_ar',
  'project_name_en',
  'contractor_equipment_code',
  'supplier_po_id',
  'supplier_po_number',
  'supplier_po_approval_status',
  'status',
  'display_status',
  'hold_reason_code',
  'hold_reason_name_ar',
  'hold_reason_name_en',
  'hold_note',
  'hours',
  'days',
  'additional_hours',
  'additional_days',
  'supplier_hours',
  'supplier_days',
  'supplier_additional_hours',
  'supplier_additional_days',
  'supplier_figures_set',
  'supplier_figures_differ',
  'supplier_figures_note',
  'supplier_figures_reason',
  'supplier_transfer_target_month_id',
  'supplier_transfer_target_code',
  'supplier_received_hours',
  'supplier_received_days',
  'supplier_received_additional_hours',
  'supplier_received_additional_days',
  'supplier_received_from',
  'supplier_price',
  'supplier_rate_unit',
  'standard_hours',
  'supplier_additional_amount',
  'supplier_due_basic',
  'supplier_due_additional',
  'supplier_due_total',
  'blocked_reason',
  'supplier_invoice_id',
  'supplier_invoice_number',
  // 0244 «سعر الشهر»: both readers carry these names (the new-invoice page
  // reads supplier_invoice_waiting_units, the page supplier_dues_units).
  'supplier_po_price',
  'supplier_month_price',
  'supplier_month_price_reason',
  'supplier_month_price_note',
  'supplier_month_price_applied',
  'supplier_month_price_updated_at',
  'supplier_month_price_updated_by_name',
  'supplier_due_basic_at_po_price',
  'supplier_month_discount',
  // 0261 «ايجار الشهر للاضافي»: both readers carry these names too.
  'supplier_po_additional_amount',
  'supplier_month_additional_price',
  'supplier_month_additional_applied',
  'supplier_due_additional_at_po_price',
  'supplier_month_additional_discount',
].join(',')

// --- «استحقاقات وفواتير الموردين», stage 3 (0245) ---------------------------------------

/** The columns of `supplier_dues_unit_months` the page reads: the old
 *  reader's, then 0245's own (the delivery mark and the sales invoice come
 *  with the row, no second read). */
const DUES_SELECT = [
  WAITING_SELECT,
  'invoiced_amount',
  'row_id',
  'recorded',
  'has_supplier_po',
  'supplier_invoiced',
  'due_state',
  'due_amount',
  'due_without_additional',
  'can_select',
  'can_invoice',
  'can_deliver',
  'not_delivered',
  'delivered_at',
  'delivered_by_name',
  'sales_invoice_id',
  'sales_invoice_number',
  'sales_invoice_file_path',
  'operations_note',
  'supplier_invoice_date',
  'supplier_invoice_subtotal',
  'supplier_invoice_vat_amount',
  'supplier_invoice_total',
  'supplier_invoice_supplier_amount',
  'supplier_invoice_file_path',
  // 0246: the payment of the row's supplier invoice.
  'supplier_invoice_payment_status',
  'supplier_invoice_paid_on',
  'supplier_invoice_hold_note',
  // 0256: tax («المفوتر») or cash («نقدي»).
  'supplier_invoice_kind',
].join(',')

/** What the list, the counts and the export read: the month, the filters'
 *  arrays and the search. */
export interface SupplierDuesScope {
  /** The first day of the work month, `YYYY-MM-01`. */
  monthStart: string
  args: SupplierDuesArgs
  search: string
}

export interface SupplierDuesRequest extends SupplierDuesScope {
  tab: SupplierDuesTab
  /** The chip of «بانتظار الفوترة». */
  chip: SupplierDuesChip
  /** The payment chip of «المفوتر» or «نقدي» (0246); absent = «الكل». */
  invoicedChip?: SupplierDuesInvoicedChip
  sort: string
  direction: 'asc' | 'desc'
  /** «تحديد الكل»: only the rows that can be ticked (0245 `can_select`),
   *  filtered on the server so the 500 cap counts tickable rows only (the
   *  lead's review of stage 3, 2026-12-15: November already had 369 rows
   *  without hours on «الكل»). */
  selectableOnly?: boolean
}

function duesRpc(
  scope: SupplierDuesScope,
  options: { count?: 'exact'; head?: boolean } = {},
) {
  return supabase.rpc(
    'supplier_dues_units',
    {
      p_month: scope.monthStart,
      ...scope.args,
      p_search: scope.search.trim() || null,
    },
    options,
  )
}

/** The tab and the chip as PostgREST filters on the reader. */
function duesQuery(
  request: Omit<SupplierDuesRequest, 'sort' | 'direction'>,
  options: { count?: 'exact'; head?: boolean } = {},
) {
  let query = duesRpc(request, options).eq(
    'supplier_invoiced',
    request.tab !== 'waiting',
  )
  // 0256: «المفوتر» the tax invoices, «نقدي» the cash entries.
  if (request.tab === 'invoiced')
    query = query.eq('supplier_invoice_kind', 'tax')
  if (request.tab === 'cash') query = query.eq('supplier_invoice_kind', 'cash')
  const filter = request.tab === 'waiting' ? chipFilter(request.chip) : null
  if (filter) query = query.eq(filter.column, filter.value)
  if (
    request.tab !== 'waiting' &&
    request.invoicedChip &&
    request.invoicedChip !== 'all'
  )
    query = query.eq('supplier_invoice_payment_status', request.invoicedChip)
  if (request.selectableOnly) query = query.eq('can_select', true)
  return query
}

/** The order of `supplierDuesOrder`: the chosen sort's columns, then the
 *  unit code, then `row_id` (the reader's own order), so a page never
 *  repeats or skips a row. */
function ordered<Q extends { order: (column: string, options: object) => Q }>(
  query: Q,
  sort: string,
  direction: 'asc' | 'desc',
): Q {
  let next = query
  for (const { column, ascending, nullsFirst } of supplierDuesOrder(
    sort,
    direction,
  ))
    next = next.order(column, { ascending, nullsFirst })
  return next
}

/**
 * One page of a tab over `supplier_dues_units` (0245; the view's gate:
 * `purchasing.view`). Since 0249 the page's own read asks NO count: its
 * total is the summary's count of the open tab and chip
 * (`supplierDuesTotal`). `count: true` adds the exact count for the reads
 * that need it on their own: «تحديد الكل» (its 500 cap), the export's
 * pages, and the pager's fallback when the summary failed. Throws on a
 * failure, so the page shows its error state, never an empty list.
 */
export async function fetchSupplierDuesPage(
  request: SupplierDuesRequest & { page: number; pageSize: number },
  signal?: AbortSignal,
  options: { count?: boolean } = {},
): Promise<{ rows: SupplierDuesRow[]; count: number | null }> {
  const from = (request.page - 1) * request.pageSize
  let query = ordered(
    duesQuery(request, options.count ? { count: 'exact' } : {}).select(
      DUES_SELECT,
    ),
    request.sort,
    request.direction,
  ).range(from, from + request.pageSize - 1)
  if (signal) query = query.abortSignal(signal)
  const { data, error, count } = await query
  if (error) throw error
  return {
    rows: (data ?? []) as unknown as SupplierDuesRow[],
    count: options.count ? (count ?? 0) : null,
  }
}

/**
 * The chips, the tab counts and the strip in ONE read,
 * `supplier_dues_summary` (0249): the counts under the month, the filters
 * and the search, the figures under the month and the filters only (the
 * database's rule, as the two functions it replaces on this page). Throws
 * on a failure.
 */
export async function fetchSupplierDuesSummary(
  scope: SupplierDuesScope,
  signal?: AbortSignal,
): Promise<{ counts: SupplierDuesCounts; stats: SupplierDuesStats }> {
  let query = supabase.rpc('supplier_dues_summary', {
    p_month: scope.monthStart,
    ...scope.args,
    p_search: scope.search.trim() || null,
  })
  if (signal) query = query.abortSignal(signal)
  const rows = unwrapRows<SupplierDuesSummaryRow>(
    (await query) as unknown as {
      data: SupplierDuesSummaryRow[] | null
      error: unknown
    },
  )
  return splitSupplierDuesSummary(rows[0])
}

/**
 * When each hours record was first saved («تاريخ تقييد الساعات», owner
 * 2026-12-20: the tooltip on the hours of «فواتير الموردين»), by record id,
 * a hundred ids per read. `equipment_card_months` is readable with
 * `purchasing.view` (0172), so no reader changes. Throws on a failed read;
 * the page then shows the hours without the tooltip.
 */
export async function fetchCardMonthsRecordedAt(
  ids: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const recordedAt = new Map<string, string>()
  for (let from = 0; from < ids.length; from += 100) {
    let query = supabase
      .from('equipment_card_months')
      .select('id, created_at')
      .in('id', ids.slice(from, from + 100))
    if (signal) query = query.abortSignal(signal)
    const rows = unwrapRows<{ id: string; created_at: string }>(
      (await query) as unknown as {
        data: { id: string; created_at: string }[] | null
        error: unknown
      },
    )
    for (const row of rows) recordedAt.set(row.id, row.created_at)
  }
  return recordedAt
}

/**
 * Unit-months of the month read again by their record ids, a hundred at a
 * time, in the list's default order: «تحديد الكل»'s fresh figures are not
 * needed here, but «طباعة مستخلص» and «المحدد فقط» need them. Only rows
 * with a record have an id. Throws on any failed read.
 */
export async function fetchSupplierDuesByMonthIds(
  monthStart: string,
  ids: readonly string[],
): Promise<SupplierDuesRow[]> {
  const rows: SupplierDuesRow[] = []
  const scope: SupplierDuesScope = {
    monthStart,
    args: supplierDuesArgs([]),
    search: '',
  }
  for (let from = 0; from < ids.length; from += 100) {
    const chunk = unwrapRows<SupplierDuesRow>(
      (await duesRpc(scope)
        .in('card_month_id', ids.slice(from, from + 100))
        .select(DUES_SELECT)) as unknown as {
        data: SupplierDuesRow[] | null
        error: unknown
      },
    )
    rows.push(...chunk)
  }
  return rows.sort(
    (a, b) =>
      (a.equipment_code ?? '').localeCompare(b.equipment_code ?? '') ||
      a.row_id.localeCompare(b.row_id),
  )
}

/** `set_card_month_supplier_delivered` (0242): sets (true) or removes
 *  (false) «تم التسليم» of the months; how many changed (a repeat is 0). */
export async function setSupplierDelivered(
  monthIds: readonly string[],
  delivered: boolean,
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('set_card_month_supplier_delivered', {
      p_month_ids: [...monthIds],
      p_delivered: delivered,
    }),
  )
}

/** The supplier on the «مستخلص» (owner 2026-12-13): the name and the bank
 *  account the payment goes to («اسحب الايبان حق المورد على اساس انه الي
 *  بيتحول عليه»), printed beside the name when an IBAN is stored. An owner
 *  class has no lessor row, so no bank account. */
export interface StatementSupplier {
  name: string | null
  bank_name: string | null
  iban: string | null
}

export async function fetchStatementSupplier(
  lessorId: string,
): Promise<StatementSupplier | null> {
  const { data, error } = await supabase
    .from('lessors')
    .select('name,bank_name,iban')
    .eq('id', lessorId)
    .maybeSingle()
  if (error) throw error
  return (data as StatementSupplier | null) ?? null
}

/** The units the dialog offers for «تعويض معدة اخرى». */
export async function fetchSupplierTransferCandidates(
  monthId: string,
  signal?: AbortSignal,
): Promise<SupplierTransferCandidate[]> {
  let query = supabase.rpc('supplier_transfer_candidates', {
    p_month_id: monthId,
  })
  if (signal) query = query.abortSignal(signal)
  return unwrapRows<SupplierTransferCandidate>(await query)
}

/** Saves «ساعات المورد» of one unit-month. True when something changed. */
/** «ايجار الشهر» and «ايجار الشهر للاضافي» (0244 / 0261, the five-argument
 *  writer): sets, changes or clears (both NULL) one month's lower supplier
 *  price and additional price; returns whether anything changed. */
export async function setCardMonthSupplierPrice(
  call: SupplierMonthPriceCall,
): Promise<RpcResult<boolean>> {
  const { data, error } = await supabase.rpc(
    'set_card_month_supplier_price',
    call,
  )
  if (error)
    return {
      data: null,
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      },
    }
  return { data: data === true, error: null }
}

export async function setCardMonthSupplierFigures(
  call: SupplierFiguresCall,
): Promise<RpcResult<boolean>> {
  const { data, error } = await supabase.rpc(
    'set_card_month_supplier_figures',
    call,
  )
  if (error)
    return {
      data: null,
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      },
    }
  return { data: data === true, error: null }
}

// --- The filters' selectors ------------------------------------------------------------

/**
 * The supplier filter: the three owner classes first (matched by their
 * label; the owned «العزاني» units never come here), then the lessors by
 * server-side search, 20 at most.
 */
export function supplierPartyOptionLoader(
  t: (key: TranslationKey) => string,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    const text = query.trim().toLowerCase()
    const classes = SUPPLIER_OWNER_CLASSES.map((owner) => ({
      value: `${PARTY_CLASS_PREFIX}${owner}`,
      label: t(SUPPLIER_OWNER_CLASS_LABEL_KEYS[owner]),
    })).filter((option) => !text || option.label.toLowerCase().includes(text))
    let request = supabase
      .from('lessors')
      .select('id,name')
      .order('name')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(['name'], query)
    if (searchFilter) request = request.or(searchFilter)
    const lessors = unwrapRows<{ id: string; name: string }>(await request)
    return [
      ...classes,
      ...lessors
        .slice(0, 20 - classes.length)
        .map((lessor) => ({ value: lessor.id, label: lessor.name })),
    ]
  }
}

type NamedRow = { id: string; name_ar: string | null; name_en: string | null }

/** The names of the filters restored from the URL (one bounded read each). */
export async function fetchFilterNames(
  ids: { party: string; companyId: string; projectId: string },
  lang: Language,
  t: (key: TranslationKey) => string,
): Promise<{ party: string; company: string; project: string }> {
  const names = { party: '', company: '', project: '' }
  const ownerClass = ids.party.startsWith(PARTY_CLASS_PREFIX)
    ? ids.party.slice(PARTY_CLASS_PREFIX.length)
    : null
  const tasks: Promise<void>[] = []
  if (ownerClass !== null) {
    const key =
      SUPPLIER_OWNER_CLASS_LABEL_KEYS[
        ownerClass as keyof typeof SUPPLIER_OWNER_CLASS_LABEL_KEYS
      ]
    if (key) names.party = t(key)
  } else if (ids.party)
    tasks.push(
      (async () => {
        const { data } = await supabase
          .from('lessors')
          .select('name')
          .eq('id', ids.party)
          .maybeSingle()
        names.party = (data as { name?: string } | null)?.name ?? ''
      })(),
    )
  // A project by its id alone (never through company_projects), so a pair
  // the cards hold without a link row is restored too.
  const named = async (table: 'companies' | 'projects', id: string) => {
    const { data } = await supabase
      .from(table)
      .select('id,name_ar,name_en')
      .eq('id', id)
      .maybeSingle()
    const row = data as NamedRow | null
    return row ? localizedName(lang, row.name_ar, row.name_en) : ''
  }
  if (ids.companyId)
    tasks.push(
      named('companies', ids.companyId).then((name) => {
        names.company = name
      }),
    )
  if (ids.projectId)
    tasks.push(
      named('projects', ids.projectId).then((name) => {
        names.project = name
      }),
    )
  await Promise.all(tasks)
  return names
}

// =======================================================================================
// Stage 2: «الفواتير», «فاتورة مورد جديدة», the invoice page.
// =======================================================================================

function asResult<T>(result: {
  data: unknown
  error: {
    code?: string
    message: string
    details?: string
    hint?: string
  } | null
}): RpcResult<T> {
  if (result.error)
    return {
      data: null,
      error: {
        code: result.error.code,
        message: result.error.message,
        details: result.error.details,
        hint: result.error.hint,
      },
    }
  return { data: result.data as T, error: null }
}

/** The view's columns «الفواتير» and the invoice page read. */
const INVOICE_SELECT = [
  'id',
  'lessor_id',
  'owner_class',
  'lessor_name',
  'party_name',
  'invoice_number',
  'invoice_date',
  'supplier_amount',
  'vat_rate',
  'subtotal',
  'vat_amount',
  'total',
  'amount_difference',
  'has_file',
  'file_path',
  'file_name',
  'file_size',
  'file_type',
  'units',
  'projects',
  'month_from',
  'month_to',
  'months',
  'created_by',
  'created_by_name',
  'created_at',
  'updated_at',
  // 0246: the payment.
  'payment_status',
  'paid_on',
  'paid_at',
  'paid_by_name',
  'hold_note',
  'held_at',
  'held_by_name',
  // 0256: tax | cash («نقدي»).
  'kind',
].join(',')

// --- The Excel export (owner 2026-12-14, the dialogs `510:67131` / `510:68433`) ---

/** The export's count: the unit rows of the tab the export will walk. */
export async function countSupplierDues(
  request: SupplierDuesRequest,
  signal?: AbortSignal,
): Promise<number> {
  // A POST with one row and the exact count, never `head: true`: a head-only
  // RPC is a HEAD request whose arguments go in the URL, where supabase-js
  // writes a null filter as the text «null» (p_lessor_ids=null is not a
  // uuid[]), so PostgREST answered 400 and the dialog read «تعذر حساب عدد
  // السجلات» (owner 2026-12-20).
  let query = duesQuery(request, { count: 'exact' }).select('row_id').limit(1)
  if (signal) query = query.abortSignal(signal)
  const { error, count } = await query
  if (error) throw error
  return count ?? 0
}

/** One page of the export, in the list's order. Throws on any failed read
 *  (the export never writes a short file). */
export async function fetchSupplierDuesExportPage(
  request: SupplierDuesRequest,
  page: number,
  pageSize: number,
): Promise<{ rows: SupplierDuesRow[]; total: number }> {
  const result = await fetchSupplierDuesPage(
    { ...request, page, pageSize },
    undefined,
    { count: true },
  )
  return { rows: result.rows, total: result.count ?? 0 }
}

// --- The supplier filter of the dialog -------------------------------------------------

/**
 * The dialog's supplier field (`501:58886`): the owner classes and the
 * lessors in one multi-select (`supplierPartyOptionLoader`), and the names
 * of the values restored from the URL (an owner class by its label, the
 * lessors in one bounded `in` read; a failed read leaves them unnamed).
 */
export function supplierPartyFilter(
  t: (key: TranslationKey) => string,
): FilterBarAsyncField {
  return {
    loadOptions: supplierPartyOptionLoader(t),
    resolveOptions: async (values) => {
      const options: AsyncSearchSelectOption[] = []
      const lessors: string[] = []
      for (const value of values) {
        const ownerClass = classOfPartyValue(value)
        if (ownerClass === null) {
          if (isUuid(value) && lessors.length < 100) lessors.push(value)
        } else if (isSupplierOwnerClass(ownerClass))
          options.push({
            value,
            label: t(SUPPLIER_OWNER_CLASS_LABEL_KEYS[ownerClass]),
          })
      }
      if (lessors.length) {
        const { data } = await supabase
          .from('lessors')
          .select('id,name')
          .in('id', lessors)
        for (const lessor of (data ?? []) as { id: string; name: string }[])
          options.push({ value: lessor.id, label: lessor.name })
      }
      return options
    },
  }
}

const LINE_SELECT = [
  'id',
  'card_month_id',
  'equipment_card_id',
  'month',
  'equipment_code',
  'company_id',
  'project_id',
  'supplier_po_id',
  'supplier_po_number',
  'rate_unit',
  'price',
  'standard_hours',
  'hours',
  'days',
  'additional_hours',
  'additional_days',
  'additional_amount',
  'amount_basic',
  'amount_additional',
  'amount',
  // 0244: the frozen PO price, month price and reason, and the basic due at
  // the PO price (NULL on lines added before 0244 or with no month price).
  'po_price',
  'month_price',
  'month_price_reason',
  'amount_basic_at_po_price',
  // 0261: the frozen PO additional amount, month additional price and the
  // additional due at the PO amount.
  'po_additional_amount',
  'month_additional_price',
  'amount_additional_at_po_price',
  'equipment:equipment_id(type,plate_number)',
  'project:project_id(name_ar,name_en)',
].join(',')

export interface SupplierInvoiceDetailData {
  invoice: SupplierInvoiceRow
  lines: SupplierInvoiceLine[]
}

/** The invoice page: its header (null when it does not exist or is not
 *  readable) and its frozen lines. Throws on a failed read. */
export async function fetchSupplierInvoice(
  id: string,
  signal?: AbortSignal,
): Promise<SupplierInvoiceDetailData | null> {
  let head = supabase
    .from('supplier_invoice_list')
    .select(INVOICE_SELECT)
    .eq('id', id)
  let lines = supabase
    .from('supplier_invoice_lines')
    .select(LINE_SELECT)
    .eq('invoice_id', id)
    .order('equipment_code', { ascending: true, nullsFirst: false })
    .order('month', { ascending: true })
    .order('id', { ascending: true })
  if (signal) {
    head = head.abortSignal(signal)
    lines = lines.abortSignal(signal)
  }
  const [headResult, lineRows] = await Promise.all([
    head.maybeSingle(),
    lines.then((result) =>
      unwrapRows<SupplierInvoiceLine>(
        result as unknown as {
          data: SupplierInvoiceLine[] | null
          error: unknown
        },
      ),
    ),
  ])
  if (headResult.error) throw headResult.error
  if (!headResult.data) return null
  return {
    invoice: headResult.data as unknown as SupplierInvoiceRow,
    lines: lineRows,
  }
}

/** The header of one invoice alone (the payment actions of «المفوتر»'s
 *  rows): null when it does not exist or is not readable. Throws on a
 *  failed read. */
export async function fetchSupplierInvoiceHead(
  id: string,
): Promise<SupplierInvoiceRow | null> {
  const { data, error } = await supabase
    .from('supplier_invoice_list')
    .select(INVOICE_SELECT)
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  return (data as unknown as SupplierInvoiceRow | null) ?? null
}

/**
 * The unit-months of one supplier and one month that are on no supplier
 * invoice («فاتورة مورد جديدة», «اضافة معدات»): every one, ready or not, so
 * the page names why a unit waits; at most `SUPPLIER_PICK_MAX` rows.
 */
export async function fetchPartyWaitingRows(
  party: string,
  monthStart: string,
  signal?: AbortSignal,
): Promise<SupplierWaitingRow[]> {
  const args = partyFilterArgs(party)
  let query = supabase
    .rpc('supplier_invoice_waiting_units', {
      p_month: monthStart,
      p_lessor_id: args.p_lessor_id,
      p_owner_class: args.p_owner_class,
      p_company_id: null,
      p_project_id: null,
    })
    .is('supplier_invoice_id', null)
    .select(WAITING_SELECT)
    .order('equipment_code', { ascending: true, nullsFirst: false })
    .order('card_month_id', { ascending: true })
    .limit(SUPPLIER_PICK_MAX)
  if (signal) query = query.abortSignal(signal)
  return unwrapRows<SupplierWaitingRow>(
    (await query) as unknown as {
      data: SupplierWaitingRow[] | null
      error: unknown
    },
  )
}

/** `create_supplier_invoice`: the new invoice's id. */
export async function createSupplierInvoice(
  call: CreateSupplierInvoiceCall,
): Promise<RpcResult<string>> {
  return asResult<string>(await supabase.rpc('create_supplier_invoice', call))
}

/** `create_supplier_cash_entry` (0256, «تسجيل نقدي»): ONE «نقدي» entry for
 *  the ticked units of one supplier, on one date («لا خليها حسب تحديد
 *  الموظف»); the entry's id. */
export async function createSupplierCashEntry(
  monthIds: readonly string[],
  date: string,
): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('create_supplier_cash_entry', {
      p_month_ids: [...monthIds],
      p_date: date,
    }),
  )
}

/** `update_supplier_invoice`: the number, the date, the supplier's amount. */
export async function updateSupplierInvoice(
  call: UpdateSupplierInvoiceCall,
): Promise<RpcResult<null>> {
  return asResult<null>(await supabase.rpc('update_supplier_invoice', call))
}

/** `add_supplier_invoice_months`: how many months went on the invoice. */
export async function addSupplierInvoiceMonths(
  invoiceId: string,
  monthIds: readonly string[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('add_supplier_invoice_months', {
      p_invoice_id: invoiceId,
      p_month_ids: [...monthIds],
    }),
  )
}

/** `remove_supplier_invoice_months`: the months wait again. */
export async function removeSupplierInvoiceMonths(
  invoiceId: string,
  monthIds: readonly string[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('remove_supplier_invoice_months', {
      p_invoice_id: invoiceId,
      p_month_ids: [...monthIds],
    }),
  )
}

// --- «السداد» (0246) -----------------------------------------------------------------

/** «تسجيل السداد»: the whole invoice paid on a day (not after today). */
export async function setSupplierInvoicePaid(
  invoiceId: string,
  paidOn: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('set_supplier_invoice_paid', {
      p_invoice_id: invoiceId,
      p_paid_on: paidOn,
    }),
  )
}

/** «التراجع عن السداد»: back to «المتبقي للسداد». */
export async function undoSupplierInvoicePaid(
  invoiceId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('undo_supplier_invoice_paid', {
      p_invoice_id: invoiceId,
    }),
  )
}

/** «ايقاف السداد» with its note, and «تعديل الملاحظة» while held. */
export async function setSupplierInvoiceHold(
  invoiceId: string,
  note: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('set_supplier_invoice_hold', {
      p_invoice_id: invoiceId,
      p_note: note,
    }),
  )
}

/** «الغاء الايقاف»: back to «المتبقي للسداد» (the note stays in the log). */
export async function releaseSupplierInvoiceHold(
  invoiceId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('release_supplier_invoice_hold', {
      p_invoice_id: invoiceId,
    }),
  )
}

/** «سجل الفاتورة»: the latest events, newest first. Throws on a failure. */
export async function fetchSupplierInvoiceEvents(
  invoiceId: string,
  signal?: AbortSignal,
): Promise<SupplierInvoiceEvent[]> {
  let query = supabase
    .from('supplier_invoice_events')
    .select('id,event_type,payload,actor_name,created_at')
    .eq('invoice_id', invoiceId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(SUPPLIER_INVOICE_EVENTS_LIMIT)
  if (signal) query = query.abortSignal(signal)
  return unwrapRows<SupplierInvoiceEvent>(
    (await query) as unknown as {
      data: SupplierInvoiceEvent[] | null
      error: unknown
    },
  )
}

export const SUPPLIER_INVOICE_BUCKET = 'supplier-invoices'

/** Best effort: an object no row stores any more is harmless if left. */
async function removeObject(path: string | null | undefined) {
  if (!path) return
  try {
    await supabase.storage.from(SUPPLIER_INVOICE_BUCKET).remove([path])
  } catch {
    // Left behind: unreferenced.
  }
}

/** `delete_supplier_invoice` (its months wait again), then its file. */
export async function deleteSupplierInvoice(
  id: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('delete_supplier_invoice', { p_invoice_id: id }),
  )
  if (result.error) return result
  await removeObject(result.data)
  return { data: null, error: null }
}

/** Why a file could not be stored: its own rule, or the refusal to map. */
export class SupplierInvoiceFileError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly error: PostgresLikeError | null = null,
  ) {
    super(key)
    this.name = 'SupplierInvoiceFileError'
  }
}

/**
 * Stores a picked file on an invoice that exists: uploads it to
 * `<invoice id>/<file>` (the 0239 storage rule), records it through
 * `set_supplier_invoice_file`, then removes the file it replaced. A refused
 * record removes the upload again; the Storage service's size refusal has
 * its own message (as the sales invoices). Throws `SupplierInvoiceFileError`.
 */
export async function uploadSupplierInvoiceFile(
  invoiceId: string,
  file: File,
): Promise<void> {
  const ruleError = salesInvoiceFileError(file)
  if (ruleError) throw new SupplierInvoiceFileError(ruleError)
  const path = salesInvoiceFilePath(invoiceId, file, Date.now().toString(36))
  const uploaded = await supabase.storage
    .from(SUPPLIER_INVOICE_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploaded.error)
    throw new SupplierInvoiceFileError(
      isStorageSizeRefusal(uploaded.error)
        ? 'salesInvoiceErrFileSize'
        : 'salesInvoiceErrUploadFailed',
    )
  const result = asResult<string | null>(
    await supabase.rpc('set_supplier_invoice_file', {
      p_invoice_id: invoiceId,
      p_path: path,
      p_name: salesInvoiceFileName(file.name),
      p_size: file.size,
      p_type: isSalesInvoiceFileType(file.type) ? file.type : null,
    }),
  )
  if (result.error) {
    await removeObject(path)
    throw new SupplierInvoiceFileError(
      'salesInvoiceErrUploadFailed',
      result.error,
    )
  }
  await removeObject(result.data)
}

/** Takes the file off an invoice, then removes its object. */
export async function clearSupplierInvoiceFile(
  invoiceId: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('set_supplier_invoice_file', {
      p_invoice_id: invoiceId,
      p_path: null,
    }),
  )
  if (result.error) return result
  await removeObject(result.data)
  return { data: null, error: null }
}

/**
 * Opens the invoice's private file in a new tab through a five-minute link.
 * The tab is opened by the click itself, so no pop-up blocker stops it.
 * Returns false when the link could not be made.
 */
export async function openSupplierInvoiceFile(path: string): Promise<boolean> {
  const tab = typeof window === 'undefined' ? null : window.open('', '_blank')
  try {
    const { data, error } = await supabase.storage
      .from(SUPPLIER_INVOICE_BUCKET)
      .createSignedUrl(path, 300)
    if (error || !data?.signedUrl) throw new Error('supplier_invoice_file_url')
    if (tab) {
      tab.opener = null
      tab.location.href = data.signedUrl
    } else window.open(data.signedUrl, '_blank', 'noopener')
    return true
  } catch {
    tab?.close()
    return false
  }
}
