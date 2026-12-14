import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { Language, TranslationKey } from '@/i18n/translations'
import type { PostgresLikeError } from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import { buildSearchFilter, COMPANY_PROJECT_SEARCH_FIELDS } from '@/lib/search'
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
  PARTY_CLASS_PREFIX,
  partyFilterArgs,
  SUPPLIER_PICK_MAX,
  type CreateSupplierInvoiceCall,
  type SupplierInvoiceLine,
  type SupplierInvoiceRow,
  type SupplierInvoiceSort,
  type UpdateSupplierInvoiceCall,
  SUPPLIER_OWNER_CLASSES,
  SUPPLIER_OWNER_CLASS_LABEL_KEYS,
  type SupplierFiguresCall,
  type SupplierTransferCandidate,
  type SupplierWaitingRow,
  type SupplierWaitingSort,
} from '@/lib/supplierInvoices'
import type { SupplierInvoicedExportRow } from '@/lib/supplierInvoicesExport'

/**
 * «فواتير الموردين» (0239) — the DATA side: «بانتظار الفوترة» over
 * `supplier_invoice_waiting_units(month, lessor, owner_class, company,
 * project)` with the search, the order and the page applied on top by
 * PostgREST (RLS: `purchasing.view`), the dialog's units over
 * `supplier_transfer_candidates(month)`, the selectors of the filters, and
 * the call of the SECURITY DEFINER `set_card_month_supplier_figures`
 * (`purchasing.manage`). Every read throws on a failure, so a screen shows
 * its error state, never an empty list.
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
].join(',')

/** The search box matches the unit code, the plate and «ترقيم الشركة». */
export const SUPPLIER_WAITING_SEARCH_FIELDS = [
  'equipment_code',
  'equipment_plate_number',
  'contractor_equipment_code',
] as const

export interface SupplierWaitingRequest {
  /** The first day of the work month, `YYYY-MM-01`. */
  monthStart: string
  search: string
  party: string
  companyId: string
  projectId: string
  sort: SupplierWaitingSort
  direction: 'asc' | 'desc'
  page: number
  pageSize: number
}

/**
 * One page of «بانتظار الفوترة»: the unit-months of the month not on a
 * supplier invoice yet, with the exact count of the filtered list.
 */
export async function fetchSupplierWaitingPage(
  request: SupplierWaitingRequest,
  signal?: AbortSignal,
): Promise<{
  rows: SupplierWaitingRow[]
  count: number
  /** The sales invoice numbers could not be read (the column says so). */
  salesInvoicesFailed: boolean
  /** The «تم التسليم» marks could not be read (the column says so). */
  deliveriesFailed: boolean
}> {
  const party = partyFilterArgs(request.party)
  let filters = supabase
    .rpc(
      'supplier_invoice_waiting_units',
      {
        p_month: request.monthStart,
        p_lessor_id: party.p_lessor_id,
        p_owner_class: party.p_owner_class,
        p_company_id: request.companyId || null,
        p_project_id: request.projectId || null,
      },
      { count: 'exact' },
    )
    // «بانتظار الفوترة»: a month already on a supplier invoice is done.
    .is('supplier_invoice_id', null)
  const searchFilter = buildSearchFilter(
    SUPPLIER_WAITING_SEARCH_FIELDS,
    request.search,
  )
  if (searchFilter) filters = filters.or(searchFilter)
  const ascending = request.direction === 'asc'
  let query = filters
    .select(WAITING_SELECT)
    .order(request.sort, { ascending, nullsFirst: false })
    .order('equipment_code', { ascending: true })
    .order('card_month_id', { ascending: true })
  const from = (request.page - 1) * request.pageSize
  query = query.range(from, from + request.pageSize - 1)
  if (signal) query = query.abortSignal(signal)
  const { data, error, count } = await query
  if (error) throw error
  const rows = (data ?? []) as unknown as SupplierWaitingRow[]
  let salesInvoicesFailed = false
  try {
    await attachSalesInvoices(rows, signal)
  } catch {
    if (signal?.aborted) throw new Error('aborted')
    salesInvoicesFailed = true
  }
  let deliveriesFailed = false
  try {
    await attachDeliveries(rows, signal)
  } catch {
    if (signal?.aborted) throw new Error('aborted')
    deliveriesFailed = true
  }
  return { rows, count: count ?? 0, salesInvoicesFailed, deliveriesFailed }
}

/**
 * «تم التسليم» (0242; owner 2026-12-13): the marks of the page's months, read
 * beside the list from `card_month_supplier_deliveries` (RLS:
 * `purchasing.view`), then the pressers' names from `profile_names`. A failed
 * name read leaves the name out; a failed mark read throws.
 */
export async function attachDeliveries(
  rows: SupplierWaitingRow[],
  signal?: AbortSignal,
): Promise<void> {
  for (const row of rows) {
    row.delivered_at = null
    row.delivered_by_name = null
  }
  if (!rows.length) return
  let query = supabase
    .from('card_month_supplier_deliveries')
    .select('card_month_id,created_by,created_at')
    .in(
      'card_month_id',
      rows.map((row) => row.card_month_id),
    )
  if (signal) query = query.abortSignal(signal)
  const marks = unwrapRows<{
    card_month_id: string
    created_by: string | null
    created_at: string
  }>(
    (await query) as unknown as {
      data: { card_month_id: string; created_by: string | null; created_at: string }[] | null
      error: unknown
    },
  )
  if (!marks.length) return
  const names = new Map<string, string>()
  const people = [...new Set(marks.map((mark) => mark.created_by).filter(Boolean))] as string[]
  if (people.length) {
    let who = supabase.from('profile_names').select('id,full_name').in('id', people)
    if (signal) who = who.abortSignal(signal)
    const { data } = await who
    for (const person of (data ?? []) as { id: string; full_name: string | null }[])
      if (person.full_name) names.set(person.id, person.full_name)
  }
  const byMonth = new Map(marks.map((mark) => [mark.card_month_id, mark]))
  for (const row of rows) {
    const mark = byMonth.get(row.card_month_id)
    if (!mark) continue
    row.delivered_at = mark.created_at
    row.delivered_by_name = mark.created_by ? (names.get(mark.created_by) ?? null) : null
  }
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

/**
 * «فاتورة المبيعات» (owner 2026-12-13, «اضف عمود رقم فاتورة المبيعات»): the
 * sales invoice (0236) each month of the page is on, read in one query from
 * `sales_invoice_lines` with its invoice — RLS lets `sales.view` OR
 * `purchasing.view` read both tables, so a purchasing user sees the number.
 * Only the months invoiced to the client are asked for. Sets the three
 * fields (id, number, the file path) on the rows in place; throws when the
 * read fails.
 */
export async function attachSalesInvoices(
  rows: SupplierWaitingRow[],
  signal?: AbortSignal,
): Promise<void> {
  const ids = rows
    .filter((row) => row.status === 'invoiced')
    .map((row) => row.card_month_id)
  for (const row of rows) {
    row.sales_invoice_id = null
    row.sales_invoice_number = null
    row.sales_invoice_file_path = null
  }
  if (!ids.length) return
  let query = supabase
    .from('sales_invoice_lines')
    .select('card_month_id,invoice:invoice_id(id,invoice_number,file_path)')
    .in('card_month_id', ids)
  if (signal) query = query.abortSignal(signal)
  const lines = unwrapRows<{
    card_month_id: string
    invoice: { id: string; invoice_number: string; file_path: string | null } | null
  }>(
    (await query) as unknown as {
      data:
        | {
            card_month_id: string
            invoice: { id: string; invoice_number: string; file_path: string | null } | null
          }[]
        | null
      error: unknown
    },
  )
  const byMonth = new Map(lines.map((line) => [line.card_month_id, line.invoice]))
  for (const row of rows) {
    const invoice = byMonth.get(row.card_month_id)
    if (!invoice) continue
    row.sales_invoice_id = invoice.id
    row.sales_invoice_number = invoice.invoice_number
    row.sales_invoice_file_path = invoice.file_path
  }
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

/** The company filter: every company, searched by name, 20 at most. */
export function companyOptionLoader(
  lang: Language,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    let request = supabase
      .from('companies')
      .select('id,name_ar,name_en')
      .order(lang === 'ar' ? 'name_ar' : 'name_en')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
    if (searchFilter) request = request.or(searchFilter)
    return unwrapRows<NamedRow>(await request).map((row) => ({
      value: row.id,
      label: localizedName(lang, row.name_ar, row.name_en),
    }))
  }
}

/**
 * The project filter: the projects of the chosen company only (the frame:
 * «المشروع يتبع الشركة»), searched by name, 20 at most — the projects where
 * that company's units actually are: a project with at least one
 * `equipment_cards` row of the company (an inner embed through the card's
 * one `project_id` key, one card per project, so 20 rows are 20 projects;
 * RLS of the cards: `purchasing.view` or `sales.view`). NOT
 * `company_projects`: company and project are independent selections at
 * entry and that link table never restricts them (AGENTS.md); on production
 * 30 of the 84 company / project pairs of the cards had no link row
 * (2026-12-13), so it would hide real pairs.
 */
export function companyProjectOptionLoader(
  lang: Language,
  companyId: string,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    if (!companyId) return []
    let request = supabase
      .from('projects')
      .select('id,name_ar,name_en,equipment_cards!project_id!inner(id)')
      .eq('equipment_cards.company_id', companyId)
      .limit(1, { foreignTable: 'equipment_cards' })
      .order(lang === 'ar' ? 'name_ar' : 'name_en')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
    if (searchFilter) request = request.or(searchFilter)
    // The map reads only the three name fields, which drops the embed.
    return unwrapRows<NamedRow>(await request).map((row) => ({
      value: row.id,
      label: localizedName(lang, row.name_ar, row.name_en),
    }))
  }
}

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
  error: { code?: string; message: string; details?: string; hint?: string } | null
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
].join(',')

/** The search of «الفواتير»: the supplier's number or the supplier. */
export const SUPPLIER_INVOICE_SEARCH_FIELDS = [
  'invoice_number',
  'party_name',
] as const

export interface SupplierInvoiceListRequest {
  /** The first day of the work month the invoices cover, `YYYY-MM-01`. */
  monthStart: string
  search: string
  party: string
  sort: SupplierInvoiceSort
  direction: 'asc' | 'desc'
  page: number
  pageSize: number
}

/**
 * One page of «الفواتير» over the view `supplier_invoice_list` (RLS:
 * `purchasing.view`): the invoices with a unit of the month (`month_list`
 * contains it), of one supplier if chosen, searched, sorted and paged by
 * PostgREST, with the exact count.
 */
export async function fetchSupplierInvoicePage(
  request: SupplierInvoiceListRequest,
  signal?: AbortSignal,
): Promise<{ rows: SupplierInvoiceRow[]; count: number }> {
  let query = supabase
    .from('supplier_invoice_list')
    .select(INVOICE_SELECT, { count: 'exact' })
    .contains('month_list', [request.monthStart])
  const party = partyFilterArgs(request.party)
  if (party.p_lessor_id) query = query.eq('lessor_id', party.p_lessor_id)
  else if (party.p_owner_class)
    query = query.eq('owner_class', party.p_owner_class)
  const searchFilter = buildSearchFilter(
    SUPPLIER_INVOICE_SEARCH_FIELDS,
    request.search,
  )
  if (searchFilter) query = query.or(searchFilter)
  const ascending = request.direction === 'asc'
  query = query
    .order(request.sort, { ascending, nullsFirst: false })
    .order('created_at', { ascending: false })
    .order('id', { ascending: true })
  const from = (request.page - 1) * request.pageSize
  query = query.range(from, from + request.pageSize - 1)
  if (signal) query = query.abortSignal(signal)
  const { data, error, count } = await query
  if (error) throw error
  return {
    rows: (data ?? []) as unknown as SupplierInvoiceRow[],
    count: count ?? 0,
  }
}

// --- The Excel export (owner 2026-12-14, the dialogs `510:67131` / `510:68433`) ---

/** The search of the export of «الفواتير»: the invoice's number or the
 *  supplier, as the tab's own search box. */
export const SUPPLIER_INVOICED_EXPORT_SEARCH_FIELDS = [
  'supplier_invoice_number',
  'party_name',
] as const

/** What one export reads: the month, and for the current scope the tab's
 *  search and filters (all empty for «كل السجلات»). */
export interface SupplierMonthUnitsRequest {
  monthStart: string
  /** «الفواتير» (units on a supplier invoice) or «بانتظار الفوترة». */
  invoiced: boolean
  search: string
  party: string
  companyId: string
  projectId: string
  sort: SupplierWaitingSort
  direction: 'asc' | 'desc'
}

/** The month's unit rows of one tab over `supplier_invoice_waiting_units`,
 *  filtered as the tab filters them. */
function monthUnitsQuery(
  request: SupplierMonthUnitsRequest,
  options: { count?: 'exact'; head?: boolean } = {},
) {
  const party = partyFilterArgs(request.party)
  let query = supabase.rpc(
    'supplier_invoice_waiting_units',
    {
      p_month: request.monthStart,
      p_lessor_id: party.p_lessor_id,
      p_owner_class: party.p_owner_class,
      p_company_id: request.companyId || null,
      p_project_id: request.projectId || null,
    },
    options,
  )
  query = request.invoiced
    ? query.not('supplier_invoice_id', 'is', null)
    : query.is('supplier_invoice_id', null)
  const searchFilter = buildSearchFilter(
    request.invoiced
      ? SUPPLIER_INVOICED_EXPORT_SEARCH_FIELDS
      : SUPPLIER_WAITING_SEARCH_FIELDS,
    request.search,
  )
  return searchFilter ? query.or(searchFilter) : query
}

/** The export's count: the unit rows the export will walk. */
export async function countSupplierMonthUnits(
  request: SupplierMonthUnitsRequest,
  signal?: AbortSignal,
): Promise<number> {
  let query = monthUnitsQuery(request, { count: 'exact', head: true })
  if (signal) query = query.abortSignal(signal)
  const { error, count } = await query
  if (error) throw error
  return count ?? 0
}

/** Attaches the sales invoices and the delivery marks a hundred rows at a
 *  time; a failed read THROWS (the export never writes a short file). */
async function attachExportFacts(rows: SupplierWaitingRow[]): Promise<void> {
  for (let from = 0; from < rows.length; from += 100) {
    const chunk = rows.slice(from, from + 100)
    await attachSalesInvoices(chunk)
    await attachDeliveries(chunk)
  }
}

/** The supplier invoices of the rows, by id, for «الفواتير». */
async function invoicesOf(
  rows: readonly SupplierWaitingRow[],
): Promise<Map<string, SupplierInvoiceRow>> {
  const ids = [
    ...new Set(
      rows
        .map((row) => row.supplier_invoice_id)
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  const found = new Map<string, SupplierInvoiceRow>()
  for (let from = 0; from < ids.length; from += 100) {
    const invoices = unwrapRows<SupplierInvoiceRow>(
      (await supabase
        .from('supplier_invoice_list')
        .select(INVOICE_SELECT)
        .in('id', ids.slice(from, from + 100))) as unknown as {
        data: SupplierInvoiceRow[] | null
        error: unknown
      },
    )
    for (const invoice of invoices) found.set(invoice.id, invoice)
  }
  return found
}

/** One page of the export: the rows in the list's order with their sales
 *  invoice, delivery mark and (for «الفواتير») supplier invoice. Throws on
 *  any failed read. */
export async function fetchSupplierMonthUnitsPage(
  request: SupplierMonthUnitsRequest,
  page: number,
  pageSize: number,
): Promise<{ rows: SupplierInvoicedExportRow[]; total: number }> {
  const ascending = request.direction === 'asc'
  const from = (page - 1) * pageSize
  const { data, error, count } = await monthUnitsQuery(request, {
    count: 'exact',
  })
    .select(WAITING_SELECT)
    .order(request.invoiced ? 'equipment_code' : request.sort, {
      ascending: request.invoiced ? true : ascending,
      nullsFirst: false,
    })
    .order('equipment_code', { ascending: true })
    .order('card_month_id', { ascending: true })
    .range(from, from + pageSize - 1)
  if (error) throw error
  const rows = (data ?? []) as unknown as SupplierWaitingRow[]
  await attachExportFacts(rows)
  const invoices = request.invoiced ? await invoicesOf(rows) : new Map()
  return {
    rows: rows.map((row) => ({
      ...row,
      invoice: row.supplier_invoice_id
        ? (invoices.get(row.supplier_invoice_id) ?? null)
        : null,
    })),
    total: count ?? 0,
  }
}

/** «المحدد فقط»: the ticked unit-months of the month, read again a hundred
 *  at a time, in the list's default order. Throws on any failed read. */
export async function fetchSupplierMonthUnitsByIds(
  monthStart: string,
  ids: readonly string[],
): Promise<SupplierWaitingRow[]> {
  const rows: SupplierWaitingRow[] = []
  for (let from = 0; from < ids.length; from += 100) {
    const chunk = unwrapRows<SupplierWaitingRow>(
      (await supabase
        .rpc('supplier_invoice_waiting_units', {
          p_month: monthStart,
          p_lessor_id: null,
          p_owner_class: null,
          p_company_id: null,
          p_project_id: null,
        })
        .in('card_month_id', ids.slice(from, from + 100))
        .select(WAITING_SELECT)) as unknown as {
        data: SupplierWaitingRow[] | null
        error: unknown
      },
    )
    rows.push(...chunk)
  }
  await attachExportFacts(rows)
  return rows.sort(
    (a, b) =>
      (a.equipment_code ?? '').localeCompare(b.equipment_code ?? '') ||
      a.card_month_id.localeCompare(b.card_month_id),
  )
}

/** How many invoices the month has (the other tab's count). */
export async function countSupplierInvoices(
  monthStart: string,
  signal?: AbortSignal,
): Promise<number> {
  let query = supabase
    .from('supplier_invoice_list')
    .select('id', { count: 'exact', head: true })
    .contains('month_list', [monthStart])
  if (signal) query = query.abortSignal(signal)
  const { error, count } = await query
  if (error) throw error
  return count ?? 0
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
        result as unknown as { data: SupplierInvoiceLine[] | null; error: unknown },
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
    (await query) as unknown as { data: SupplierWaitingRow[] | null; error: unknown },
  )
}

/** `create_supplier_invoice`: the new invoice's id. */
export async function createSupplierInvoice(
  call: CreateSupplierInvoiceCall,
): Promise<RpcResult<string>> {
  return asResult<string>(await supabase.rpc('create_supplier_invoice', call))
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
