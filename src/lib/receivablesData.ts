import type { ListFilter } from '@/components/data-list/types'
import { applyListFilters, EMPTY_FILTER_VALUE } from '@/lib/applyListFilters'
import {
  bandsOnDay,
  courtColumnMissing,
  RECEIVABLE_COURT_COLUMN,
} from '@/lib/receivables'
import type {
  AgedItem,
  LaterCredit,
  ReceivableAgeBand,
  ReceivableAllocationRow,
  ReceivableClientRow,
  ReceivableCourtMark,
  ReceivableCreditNoteRow,
  ReceivableEventRow,
  ReceivableInvoiceChip,
  ReceivableItemRow,
  ReceivableMonthColumnRow,
  ReceivablePaidDay,
  ReceivablePaymentListRow,
  ReceivableProjectRow,
  ReceivablesBoard,
  ReceivableStatus,
} from '@/lib/receivables'
import type { PostgresLikeError } from '@/lib/formValidation'
import type { MatchClient } from '@/lib/receivableMatch'
import type { AccountConfirmationRow } from '@/lib/accountConfirmation'
import type { TranslationKey } from '@/i18n/translations'
import {
  RECEIVABLE_BUCKET,
  receivableFileError,
  receivableFileName,
  receivableFilePath,
  type ReceivableFileKind,
  type ReceivablePaymentMethod,
  type ReceivableStatementRow,
} from '@/lib/receivables'
import { COMPANY_STATUS_COLUMN } from '@/lib/companyStatus'
import { buildSearchFilter, COMPANY_PROJECT_SEARCH_FIELDS } from '@/lib/search'
import { supabase } from '@/lib/supabase'

/**
 * The reads of «مديونيات العملاء» over the 0277 readers (security_invoker:
 * the 0276 RLS on receivables.view decides the rows). Every function THROWS
 * on a failed query, so a screen shows its error state, never an empty list.
 * Lists are searched, filtered, sorted and paged in the database.
 */

const ITEM_SELECT =
  'id, kind, company_id, company_name_ar, company_name_en, project_id, project_name_ar, project_name_en, sales_invoice_id, opening_balance_id, invoice_number, issue_date, work_month_from, work_month_to, amount_before_vat, vat_amount, total, paid, remaining, age_days, status, is_open, payments, last_paid_on, note, file_path, file_name, created_by_name, created_at'

const PROJECT_SELECT =
  'company_id, company_name_ar, company_name_en, project_id, project_name_ar, project_name_en, invoices, old_invoices, has_balance, total, paid, remaining, overdue, late_items, open_items, paid_invoices, oldest_open_age, oldest_open_number, last_paid_on'

const CLIENT_SELECT =
  'company_id, company_name_ar, company_name_en, projects, has_no_project, invoices, total, paid, remaining, overdue, late_items, open_items, oldest_open_age, last_paid_on'

/** `receivables_board()`: the figures of «لوحة». */
export async function fetchReceivablesBoard(
  signal?: AbortSignal,
): Promise<ReceivablesBoard> {
  let request = supabase.rpc('receivables_board')
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return data as ReceivablesBoard
}

export interface ReceivableListQuery {
  search: string
  searchFields: readonly string[]
  filters: ListFilter[]
  allowedFilterFields: Set<string>
  sort: string
  direction: 'asc' | 'desc'
  page: number
  pageSize: number
}

/** One page of «الفواتير» for a chip. */
export async function fetchReceivableItemPage(
  query: ReceivableListQuery & { chip: ReceivableInvoiceChip },
  signal?: AbortSignal,
): Promise<{ rows: ReceivableItemRow[]; count: number }> {
  const ascending = query.direction === 'asc'
  let request = supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT, { count: 'exact' })
    .order(query.sort, { ascending })
    .order('created_at', { ascending })
    .order('id', { ascending })
    .range((query.page - 1) * query.pageSize, query.page * query.pageSize - 1)
  if (query.chip !== 'all') request = request.eq('status', query.chip)
  const searchFilter = buildSearchFilter(query.searchFields, query.search)
  if (searchFilter) request = request.or(searchFilter)
  request = applyListFilters(request, query.filters, query.allowedFilterFields)
  if (signal) request = request.abortSignal(signal)
  const { data, error, count } = await request
  if (error) throw error
  return {
    rows: (data as unknown as ReceivableItemRow[] | null) ?? [],
    count: count ?? 0,
  }
}

const PAYMENT_SELECT =
  'id,company_id,company_name_ar,company_name_en,project_id,project_name_ar,project_name_en,amount,paid_on,method,reference,note,status,void_reason,file_path,file_name,created_by_name,created_at,shares'
/** 0302: the «السدادات» page also reads the lines a payment covers. */
const PAYMENT_PAGE_SELECT = `${PAYMENT_SELECT},lines,line_count`

/** One payment of `receivable_payment_list` with its shares («تعديل
 *  السداد»); null when it is gone. Throws on a failed query. */
export async function fetchReceivablePayment(
  paymentId: string,
): Promise<ReceivablePaymentListRow | null> {
  const { data, error } = await supabase
    .from('receivable_payment_list')
    .select(`${PAYMENT_SELECT},file_size`)
    .eq('id', paymentId)
    .maybeSingle()
  if (error) throw error
  return (data as unknown as ReceivablePaymentListRow | null) ?? null
}

/** «السدادات»: one page of `receivable_payment_list`, searched, filtered,
 *  sorted and paged in the database. Throws on a failed query.
 *
 *  0302: each row also carries the lines its shares sit on (`lines`), the
 *  project filter matches a payment touching ANY ticked project
 *  (`project_ids` overlap) and the search reads every line's name
 *  (`lines_search`). Until 0302 is applied (the columns are missing) the
 *  page is read again the way it was: the stored line only. */
export async function fetchReceivablePaymentPage(
  query: ReceivableListQuery,
  signal?: AbortSignal,
): Promise<{ rows: ReceivablePaymentListRow[]; count: number }> {
  const read = async (withLines: boolean) => {
    const ascending = query.direction === 'asc'
    let request = supabase
      .from('receivable_payment_list')
      .select(withLines ? PAYMENT_PAGE_SELECT : PAYMENT_SELECT, { count: 'exact' })
      .order(query.sort, { ascending })
      .order('created_at', { ascending })
      .order('id', { ascending })
      .range((query.page - 1) * query.pageSize, query.page * query.pageSize - 1)
    const searchFilter = buildSearchFilter(
      withLines ? paymentSearchFields(query.searchFields) : query.searchFields,
      query.search,
    )
    if (searchFilter) request = request.or(searchFilter)
    const projects = withLines
      ? query.filters.find(
          (filter) =>
            filter.field === 'project_id' &&
            filter.operator === 'in' &&
            query.allowedFilterFields.has('project_id'),
        )
      : undefined
    request = applyListFilters(
      request,
      projects ? query.filters.filter((filter) => filter !== projects) : query.filters,
      query.allowedFilterFields,
    )
    if (projects) {
      const ids = projects.value
        .split(',')
        .map((value) => value.trim())
        .filter((value) => value && value !== EMPTY_FILTER_VALUE)
      if (ids.length > 0) request = request.overlaps('project_ids', ids)
    }
    if (signal) request = request.abortSignal(signal)
    return request
  }
  let result = await read(true)
  if (result.error && paymentLinesMissing(result.error)) result = await read(false)
  const { data, error, count } = result
  if (error) throw error
  return {
    rows: (data as unknown as ReceivablePaymentListRow[] | null) ?? [],
    count: count ?? 0,
  }
}

/** 0302 not applied: the payment list has no `lines` columns yet. */
function paymentLinesMissing(error: { code?: string | null; message?: string | null }) {
  return (
    (error.code === '42703' || error.code === 'PGRST204' || error.code === 'PGRST100') &&
    /lines|line_count|project_ids/.test(error.message ?? '')
  )
}

/** 0302: the search reads every line's names instead of the stored one's. */
function paymentSearchFields(fields: readonly string[]): string[] {
  const kept = fields.filter(
    (field) => field !== 'project_name_ar' && field !== 'project_name_en',
  )
  return kept.length === fields.length ? [...fields] : [...kept, 'lines_search']
}

/** The counts of the chips of «الفواتير» under the same search and filters. */
export async function fetchReceivableChipCounts(
  query: Pick<
    ReceivableListQuery,
    'search' | 'searchFields' | 'filters' | 'allowedFilterFields'
  >,
  signal?: AbortSignal,
): Promise<Record<ReceivableInvoiceChip, number>> {
  const statuses: (ReceivableStatus | null)[] = [
    null,
    'unpaid',
    'partial',
    'late',
    'paid',
  ]
  const searchFilter = buildSearchFilter(query.searchFields, query.search)
  const counts = await Promise.all(
    statuses.map(async (status) => {
      let request = supabase
        .from('receivable_item_list')
        .select('id', { count: 'exact', head: true })
      if (status) request = request.eq('status', status)
      if (searchFilter) request = request.or(searchFilter)
      request = applyListFilters(
        request,
        query.filters,
        query.allowedFilterFields,
      )
      if (signal) request = request.abortSignal(signal)
      const { error, count } = await request
      if (error) throw error
      return count ?? 0
    }),
  )
  return {
    all: counts[0],
    unpaid: counts[1],
    partial: counts[2],
    late: counts[3],
    paid: counts[4],
  }
}

/** One page of the clients of «العملاء». */
export async function fetchReceivableClientPage(
  query: ReceivableListQuery,
  signal?: AbortSignal,
  // 0299's `has_units_inside` (the status, for the badge and the filter
  // «الحالة»); off until 0299 is applied (the caller reads again without it
  // on `companyStatusColumnMissing`).
  withStatus = false,
  // 0314's `in_court`, the same way (`courtColumnMissing`).
  withCourt = false,
): Promise<{ rows: ReceivableClientRow[]; count: number }> {
  const ascending = query.direction === 'asc'
  // «اخر سداد» shows DAYS: ascending is the fewest days, the latest date.
  const dateAscending = query.sort === 'last_paid_on' ? !ascending : ascending
  const columns = withStatus ? `${CLIENT_SELECT}, ${COMPANY_STATUS_COLUMN}` : CLIENT_SELECT
  let request = supabase
    .from('receivable_client_list')
    .select(withCourt ? `${columns}, ${RECEIVABLE_COURT_COLUMN}` : columns, {
      count: 'exact',
    })
    // A client with nothing open has no oldest age, one who never paid no
    // last payment day: last either way.
    .order(query.sort, { ascending: dateAscending, nullsFirst: false })
    .order('company_id', { ascending })
    .range((query.page - 1) * query.pageSize, query.page * query.pageSize - 1)
  const searchFilter = buildSearchFilter(query.searchFields, query.search)
  if (searchFilter) request = request.or(searchFilter)
  request = applyListFilters(request, query.filters, query.allowedFilterFields)
  if (signal) request = request.abortSignal(signal)
  const { data, error, count } = await request
  if (error) throw error
  return {
    rows: (data as unknown as ReceivableClientRow[] | null) ?? [],
    count: count ?? 0,
  }
}

/** Rows per request of `fetchReceivableBalances` (PostgREST answers 1000 at
 *  most). */
const BALANCES_PAGE = 500

/** «مطابقة الارصدة»: the remaining of EVERY client over all his projects,
 *  page after page. */
export async function fetchReceivableBalances(
  signal?: AbortSignal,
): Promise<MatchClient[]> {
  const rows: MatchClient[] = []
  for (;;) {
    let request = supabase
      .from('receivable_client_list')
      .select('company_id, company_name_ar, company_name_en, remaining')
      .order('company_id', { ascending: true })
      .range(rows.length, rows.length + BALANCES_PAGE - 1)
    if (signal) request = request.abortSignal(signal)
    const { data, error } = await request
    if (error) throw error
    const page = (data as MatchClient[] | null) ?? []
    rows.push(...page)
    if (page.length < BALANCES_PAGE) return rows
  }
}

/** The project lines of some clients (the open rows of «العملاء», the top
 *  project of a client), the largest remaining first, «بدون مشروع» last. */
export async function fetchReceivableProjects(
  companyIds: readonly string[],
  signal?: AbortSignal,
): Promise<ReceivableProjectRow[]> {
  if (companyIds.length === 0) return []
  let request = supabase
    .from('receivable_project_list')
    .select(PROJECT_SELECT)
    .in('company_id', [...companyIds])
    .order('remaining', { ascending: false })
    .order('project_id', { ascending: true, nullsFirst: false })
    .limit(500)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableProjectRow[] | null) ?? []
}

/** The figures of one client (the company page); null when he has no item. */
export async function fetchReceivableClient(
  companyId: string,
  signal?: AbortSignal,
): Promise<ReceivableClientRow | null> {
  let request = supabase
    .from('receivable_client_list')
    .select(CLIENT_SELECT)
    .eq('company_id', companyId)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request.maybeSingle()
  if (error) throw error
  return (data as unknown as ReceivableClientRow | null) ?? null
}

/** The figures of one client + project line; null when it has no item. */
export async function fetchReceivableProject(
  companyId: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<ReceivableProjectRow | null> {
  let request = supabase
    .from('receivable_project_list')
    .select(PROJECT_SELECT)
    .eq('company_id', companyId)
  request =
    projectId === null
      ? request.is('project_id', null)
      : request.eq('project_id', projectId)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request.maybeSingle()
  if (error) throw error
  return (data as unknown as ReceivableProjectRow | null) ?? null
}

/** The items of one client + project line (one account: bounded). */
export const ACCOUNT_ITEMS_LIMIT = 500

export async function fetchReceivableAccountItems(
  companyId: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<ReceivableItemRow[]> {
  let request = supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT)
    .eq('company_id', companyId)
    .order('issue_date', { ascending: true })
    .order('id', { ascending: true })
    .limit(ACCOUNT_ITEMS_LIMIT)
  request =
    projectId === null
      ? request.is('project_id', null)
      : request.eq('project_id', projectId)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableItemRow[] | null) ?? []
}

/** The payment shares on some items (the lines under their cards). */
export async function fetchReceivableAllocations(
  itemIds: readonly string[],
  signal?: AbortSignal,
): Promise<ReceivableAllocationRow[]> {
  if (itemIds.length === 0) return []
  let request = supabase
    .from('receivable_allocation_list')
    .select(
      'id, item_id, payment_id, amount, paid_on, method, reference, status, void_reason, file_path, file_name',
    )
    .in('item_id', [...itemIds])
    .order('paid_on', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableAllocationRow[] | null) ?? []
}

/**
 * The client's status «نشط» / «غير نشط» of the companies on screen (owner
 * 2026-12-24, «بدال عليه متاخر خليه نشط غير نشط»): 0289's stored column
 * `companies.has_units_inside`, read for these ids only. It throws on any
 * failure (0289 not applied, no read of companies): the caller then shows
 * no badge, never an error.
 */
export async function fetchCompanyStatuses(
  companyIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, boolean>> {
  const ids = [...new Set(companyIds)]
  if (ids.length === 0) return new Map()
  let request = supabase
    .from('companies')
    .select(`id, ${COMPANY_STATUS_COLUMN}`)
    .in('id', ids)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  const rows = (data as unknown as { id: string; has_units_inside?: boolean | null }[] | null) ?? []
  const statuses = new Map<string, boolean>()
  for (const row of rows)
    if (typeof row.has_units_inside === 'boolean')
      statuses.set(row.id, row.has_units_inside)
  return statuses
}

/** 0290: the credit notes on some items (the lines under their cards). A
 *  read of its own: before 0290 it fails alone and the page goes on. */
export async function fetchReceivableCreditNotes(
  itemIds: readonly string[],
  signal?: AbortSignal,
): Promise<ReceivableCreditNoteRow[]> {
  if (itemIds.length === 0) return []
  let request = supabase
    .from('receivable_credit_note_list')
    .select(
      'id, item_id, invoice_number, note_number, issued_on, amount, reason, status, void_reason, file_path, file_name',
    )
    .in('item_id', [...itemIds])
    .order('issued_on', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableCreditNoteRow[] | null) ?? []
}

/** 0314: the clients «في المحكمة» (few), for the badges. It throws before
 *  0314 is applied: the caller then shows no badge, never an error. */
export async function fetchReceivableCourtMarks(
  signal?: AbortSignal,
): Promise<ReceivableCourtMark[]> {
  let request = supabase
    .from('receivable_court_list')
    .select('company_id, note, marked_by_name, marked_at')
    .order('company_id', { ascending: true })
    .limit(1000)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableCourtMark[] | null) ?? []
}

/** «سجل الحساب»: the latest events of one client + project line, with the
 *  client's own «المحكمة» events (0314: they carry no project). */
export const ACCOUNT_EVENTS_LIMIT = 15

export async function fetchReceivableEvents(
  companyId: string,
  projectId: string | null,
  signal?: AbortSignal,
): Promise<ReceivableEventRow[]> {
  let request = supabase
    .from('receivable_event_list')
    .select(
      'id, event_type, item_id, payment_id, payload, actor_name, created_at',
    )
    .eq('company_id', companyId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(ACCOUNT_EVENTS_LIMIT)
  request =
    projectId === null
      ? request.is('project_id', null)
      : request.or(
          `project_id.eq.${projectId},event_type.in.(court_marked,court_cleared)`,
        )
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableEventRow[] | null) ?? []
}

/** The counts of the «العملاء» totals row: clients, projects and invoices
 *  (the opening balances' unlisted parts are not invoices). */
export async function fetchReceivableTotalsCounts(
  signal?: AbortSignal,
): Promise<{ clients: number; projects: number; invoices: number }> {
  const clientsRequest = supabase
    .from('receivable_client_list')
    .select('company_id', { count: 'exact', head: true })
  const projectsRequest = supabase
    .from('receivable_project_list')
    .select('company_id', { count: 'exact', head: true })
    .not('project_id', 'is', null)
  const invoicesRequest = supabase
    .from('receivable_item_list')
    .select('id', { count: 'exact', head: true })
    .neq('kind', 'balance')
  const [clients, projects, invoices] = await Promise.all(
    [clientsRequest, projectsRequest, invoicesRequest].map((request) =>
      signal ? request.abortSignal(signal) : request,
    ),
  )
  for (const result of [clients, projects, invoices])
    if (result.error) throw result.error
  return {
    clients: clients.count ?? 0,
    projects: projects.count ?? 0,
    invoices: invoices.count ?? 0,
  }
}

// --- Stage 3: the writes (0276 writers) -------------------------------------

export type RpcResult<T> =
  { data: T; error: null } | { data: null; error: PostgresLikeError }

function asResult<T>(result: {
  data: unknown
  error: PostgresLikeError | null
}): RpcResult<T> {
  if (result.error) return { data: null, error: result.error }
  return { data: result.data as T, error: null }
}

/** A client or project option of the dialogs' selectors. */
export interface ReceivableNamedRow {
  id: string
  name_ar: string | null
  name_en: string | null
}

const NAMED_LIMIT = 20

/** The clients (`companies`): the first 20 matches, searched in the
 *  database. Throws on a failed query. */
export async function searchReceivableClients(
  query: string,
): Promise<ReceivableNamedRow[]> {
  let request = supabase
    .from('companies')
    .select('id,name_ar,name_en')
    .order('name_ar')
    .order('id')
    .limit(NAMED_LIMIT)
  const filter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
  if (filter) request = request.or(filter)
  const { data, error } = await request
  if (error) throw error
  return (data as ReceivableNamedRow[] | null) ?? []
}

/**
 * The projects for a client's line: every project matching the search, the
 * client's own (`company_projects`) first, 20 at most. Not limited to the
 * client's links (2026-12-23, «اذا بحثت عن المشروع في الرصيد الافتتاحي مايظهر
 * المشروع»): the links are incomplete — an entry never needed one — and the
 * search used to look in them alone, and found nothing at all once a client
 * linked to none typed a name. Throws on a failed query.
 */
export async function searchReceivableProjects(
  companyId: string,
  query: string,
): Promise<ReceivableNamedRow[]> {
  const filter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
  let own = supabase
    .from('projects')
    .select('id,name_ar,name_en,company_projects!inner(company_id)')
    .eq('company_projects.company_id', companyId)
    .order('name_ar')
    .order('id')
    .limit(NAMED_LIMIT)
  let every = supabase
    .from('projects')
    .select('id,name_ar,name_en')
    .order('name_ar')
    .order('id')
    .limit(NAMED_LIMIT)
  if (filter) {
    own = own.or(filter)
    every = every.or(filter)
  }
  const [first, second] = await Promise.all([own, every])
  if (first.error) throw first.error
  if (second.error) throw second.error
  return mergeProjectMatches(
    (first.data as ReceivableNamedRow[] | null) ?? [],
    (second.data as ReceivableNamedRow[] | null) ?? [],
  )
}

/** The client's own matches first, then the other matches, each once, 20 at
 *  most. */
export function mergeProjectMatches(
  own: readonly ReceivableNamedRow[],
  every: readonly ReceivableNamedRow[],
): ReceivableNamedRow[] {
  const seen = new Set<string>()
  const merged: ReceivableNamedRow[] = []
  for (const { id, name_ar, name_en } of [...own, ...every]) {
    if (seen.has(id) || merged.length >= NAMED_LIMIT) continue
    seen.add(id)
    merged.push({ id, name_ar, name_en })
  }
  return merged
}

/** 0302, «تسجيل سداد» on the client: the open items of EVERY line of a
 *  client (his projects and «بدون مشروع»), oldest first, with the ones an
 *  edited payment covers (`alsoIds`) open or not. Throws on a failed query. */
export async function fetchReceivableClientOpenItems(
  companyId: string,
  alsoIds: readonly string[] = [],
): Promise<ReceivableItemRow[]> {
  let request = supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT)
    .eq('company_id', companyId)
  request =
    alsoIds.length > 0
      ? request.or(`is_open.eq.true,id.in.(${alsoIds.join(',')})`)
      : request.eq('is_open', true)
  const { data, error } = await request
    .order('issue_date', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(500)
  if (error) throw error
  return (data as unknown as ReceivableItemRow[] | null) ?? []
}

/** The open items of one client + project, oldest first (the payment
 *  picker). Throws on a failed query. */
export async function fetchReceivableOpenItems(
  companyId: string,
  projectId: string | null,
  /** «تعديل السداد»: the items the payment covers, open or not. */
  alsoIds: readonly string[] = [],
): Promise<ReceivableItemRow[]> {
  let request = supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT)
    .eq('company_id', companyId)
  request =
    alsoIds.length > 0
      ? request.or(`is_open.eq.true,id.in.(${alsoIds.join(',')})`)
      : request.eq('is_open', true)
  request = request
    .order('issue_date', { ascending: true })
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(500)
  request =
    projectId === null
      ? request.is('project_id', null)
      : request.eq('project_id', projectId)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableItemRow[] | null) ?? []
}

/** `save_receivable_invoice`: a typed («سابقة») invoice, new or changed,
 *  by its one total with the VAT inside (0286 `p_total`; no breakdown is
 *  sent: 0286 keeps a stored one while the total stays). */
export async function saveReceivableInvoice(input: {
  id: string | null
  companyId: string
  projectId: string
  invoiceNumber: string
  issueDate: string
  workMonth: string | null
  total: number
  note: string | null
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('save_receivable_invoice', {
      p_id: input.id,
      p_company_id: input.companyId,
      p_project_id: input.projectId,
      p_invoice_number: input.invoiceNumber,
      p_issue_date: input.issueDate,
      p_work_month: input.workMonth,
      p_note: input.note,
      p_total: input.total,
    }),
  )
}

/** `delete_receivable_invoice`, then its file's object. */
export async function deleteReceivableInvoice(
  id: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('delete_receivable_invoice', { p_id: id }),
  )
  if (result.error) return result
  await removeReceivableObject(result.data)
  return { data: null, error: null }
}

/** One opening balance of a company with the invoices listed under it,
 *  as `receivable_company_balances` (0282) and `receivable_item_list` give
 *  it. */
export interface ReceivableCompanyBalance {
  id: string
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  balance_date: string
  amount: number | string
  note: string | null
  file_path: string | null
  file_name: string | null
  file_size: number | null
  listed: number | string
  /** Posted shares on all its items: a balance with any is not deleted. */
  paid: number | string
  /** Posted shares on its unlisted part («من الرصيد»). */
  balance_paid: number | string
  invoices: number
  lines: ReceivableItemRow[]
}

/** The opening balances of a company with their listed invoices (0282).
 *  Throws on a failed read, 0282 not applied included. */
export async function fetchReceivableCompanyBalances(
  companyId: string,
): Promise<ReceivableCompanyBalance[]> {
  const { data, error } = await supabase.rpc('receivable_company_balances', {
    p_company_id: companyId,
  })
  if (error) throw error
  const balances = (data as Omit<ReceivableCompanyBalance, 'lines'>[] | null) ?? []
  const ids = balances.filter((row) => row.invoices > 0).map((row) => row.id)
  let listed: ReceivableItemRow[] = []
  if (ids.length > 0) {
    const lines = await supabase
      .from('receivable_item_list')
      .select(ITEM_SELECT)
      .in('opening_balance_id', ids)
      .eq('kind', 'old')
      .order('issue_date', { ascending: true })
      .order('id', { ascending: true })
      .limit(2000)
    if (lines.error) throw lines.error
    listed = (lines.data as unknown as ReceivableItemRow[] | null) ?? []
  }
  return balances.map((row) => ({
    ...row,
    lines: listed.filter((line) => line.opening_balance_id === row.id),
  }))
}

/** One invoice listed under a balance, as 0276's writer takes it. */
export interface ReceivableBalanceInvoiceInput {
  id: string | null
  invoice_number: string
  issue_date: string | null
  work_month: string | null
  total: number
}

/** One line of «رصيد افتتاحي»: an existing balance (id) or a new one of a
 *  project (null = «بدون مشروع»). */
export interface ReceivableBalanceLineInput {
  id: string | null
  projectId: string | null
  balanceDate: string
  amount: number
  note: string | null
  invoices: readonly ReceivableBalanceInvoiceInput[]
}

/** `save_receivable_company_balances` (0282): the whole dialog in one call,
 *  all or nothing; then the removed balances' file objects. Returns the
 *  balance of each line, in line order. */
export async function saveReceivableCompanyBalances(input: {
  companyId: string
  /** null = no total to match (a single line). */
  total: number | null
  lines: readonly ReceivableBalanceLineInput[]
  remove: readonly string[]
}): Promise<RpcResult<string[]>> {
  const result = asResult<{ ids: string[]; removed_files: string[] }>(
    await supabase.rpc('save_receivable_company_balances', {
      p_company_id: input.companyId,
      p_total: input.total,
      p_lines: input.lines.map((line) => ({
        ...(line.id ? { id: line.id } : { project_id: line.projectId }),
        balance_date: line.balanceDate,
        amount: line.amount,
        note: line.note,
        invoices: line.invoices.map((invoice) => ({
          ...(invoice.id ? { id: invoice.id } : {}),
          invoice_number: invoice.invoice_number,
          issue_date: invoice.issue_date,
          work_month: invoice.work_month,
          total: invoice.total,
        })),
      })),
      p_remove: [...input.remove],
    }),
  )
  if (result.error) return result
  for (const path of result.data.removed_files ?? []) await removeReceivableObject(path)
  return { data: result.data.ids ?? [], error: null }
}

/** `record_receivable_payment`: one amount over several items. */
export async function recordReceivablePayment(input: {
  companyId: string
  projectId: string | null
  amount: number
  paidOn: string
  method: ReceivablePaymentMethod
  reference: string | null
  note: string | null
  allocations: readonly { item_id: string; amount: number }[]
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('record_receivable_payment', {
      p_company_id: input.companyId,
      p_project_id: input.projectId,
      p_amount: input.amount,
      p_paid_on: input.paidOn,
      p_method: input.method,
      p_reference: input.reference,
      p_note: input.note,
      p_allocations: input.allocations,
    }),
  )
}

/** `update_receivable_payment` (0284): a posted payment's fields and
 *  spread; `data` is false when nothing changed (nothing was written). */
export async function updateReceivablePayment(input: {
  paymentId: string
  amount: number
  paidOn: string
  method: ReceivablePaymentMethod
  reference: string | null
  note: string | null
  allocations: readonly { item_id: string; amount: number }[]
}): Promise<RpcResult<boolean>> {
  return asResult<boolean>(
    await supabase.rpc('update_receivable_payment', {
      p_payment_id: input.paymentId,
      p_amount: input.amount,
      p_paid_on: input.paidOn,
      p_method: input.method,
      p_reference: input.reference,
      p_note: input.note,
      p_allocations: input.allocations,
    }),
  )
}

/** `void_receivable_payment`: voided with a reason, never deleted. */
export async function voidReceivablePayment(
  paymentId: string,
  reason: string,
): Promise<RpcResult<null>> {
  const result = asResult<null>(
    await supabase.rpc('void_receivable_payment', {
      p_payment_id: paymentId,
      p_reason: reason,
    }),
  )
  return result.error ? result : { data: null, error: null }
}

/** 0314 `mark_receivable_company_court`: the client is «في المحكمة». */
export async function markReceivableCompanyCourt(
  companyId: string,
  note: string | null,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('mark_receivable_company_court', {
      p_company_id: companyId,
      p_note: note,
    }),
  )
}

/** 0314 `clear_receivable_company_court`: back from «في المحكمة». */
export async function clearReceivableCompanyCourt(
  companyId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('clear_receivable_company_court', {
      p_company_id: companyId,
    }),
  )
}

/** 0290 `record_receivable_credit_note`: «اشعار دائن» on one invoice;
 *  returns the note id (its file follows through `uploadReceivableFile`). */
export async function recordReceivableCreditNote(input: {
  itemId: string
  noteNumber: string
  issuedOn: string
  amount: number
  reason: string
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('record_receivable_credit_note', {
      p_item_id: input.itemId,
      p_note_number: input.noteNumber,
      p_issued_on: input.issuedOn,
      p_amount: input.amount,
      p_reason: input.reason,
    }),
  )
}

/** 0290 `void_receivable_credit_note`: cancelled with a reason, never
 *  deleted. */
export async function voidReceivableCreditNote(
  creditNoteId: string,
  reason: string,
): Promise<RpcResult<null>> {
  const result = asResult<null>(
    await supabase.rpc('void_receivable_credit_note', {
      p_credit_note_id: creditNoteId,
      p_reason: reason,
    }),
  )
  return result.error ? result : { data: null, error: null }
}

/** Best effort: an object no row stores any more is harmless if left. */
async function removeReceivableObject(path: string | null | undefined) {
  if (!path) return
  try {
    await supabase.storage.from(RECEIVABLE_BUCKET).remove([path])
  } catch {
    // Left behind: unreferenced.
  }
}

const FILE_WRITER: Record<ReceivableFileKind, string> = {
  invoice: 'set_receivable_invoice_file',
  balance: 'set_receivable_balance_file',
  payment: 'set_receivable_payment_file',
  credit: 'set_receivable_credit_note_file',
}

/** Why a file could not be stored: its own rule, or a refusal. */
export class ReceivableFileError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly error: PostgresLikeError | null = null,
  ) {
    super(key)
    this.name = 'ReceivableFileError'
  }
}

/**
 * Stores a picked file on a row: uploads it to `<kind>/<row id>/<file>`,
 * records it through the kind's 0276 writer, then removes the file it
 * replaced. A refused record removes the upload again. Throws
 * `ReceivableFileError`.
 */
export async function uploadReceivableFile(
  kind: ReceivableFileKind,
  rowId: string,
  file: File,
): Promise<void> {
  const ruleError = receivableFileError(file)
  if (ruleError) throw new ReceivableFileError(ruleError)
  const path = receivableFilePath(kind, rowId, file, Date.now().toString(36))
  const uploaded = await supabase.storage
    .from(RECEIVABLE_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploaded.error) throw new ReceivableFileError('rcvErrUploadFailed')
  const result = asResult<string | null>(
    await supabase.rpc(FILE_WRITER[kind], {
      p_id: rowId,
      p_path: path,
      p_name: receivableFileName(file.name),
      p_size: file.size,
      p_type: file.type,
    }),
  )
  if (result.error) {
    await removeReceivableObject(path)
    throw new ReceivableFileError('rcvErrUploadFailed', result.error)
  }
  await removeReceivableObject(result.data)
}

/** Takes the file off a row, then removes its object. */
export async function clearReceivableFile(
  kind: ReceivableFileKind,
  rowId: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc(FILE_WRITER[kind], { p_id: rowId, p_path: null }),
  )
  if (result.error) return result
  await removeReceivableObject(result.data)
  return { data: null, error: null }
}

/**
 * Opens a stored file in a new tab through a five-minute signed link (the
 * bucket is private). The tab opens on the click itself, so no pop-up
 * blocker stops it. Returns false when the link could not be made.
 */
export async function openReceivableFile(path: string): Promise<boolean> {
  const tab = typeof window === 'undefined' ? null : window.open('', '_blank')
  try {
    const { data, error } = await supabase.storage
      .from(RECEIVABLE_BUCKET)
      .createSignedUrl(path, 300)
    if (error || !data?.signedUrl) throw new Error('receivable_file_url')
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

// --- Stage 4: «كشف حساب» ---------------------------------------------------

/** `receivable_statement` of a client + project (project null = «بدون
 *  مشروع»), from / to optional. Throws on a failed read. */
export async function fetchReceivableStatement(
  companyId: string,
  projectId: string | null,
  from: string | null,
  to: string | null,
): Promise<ReceivableStatementRow[]> {
  const { data, error } = await supabase.rpc('receivable_statement', {
    p_company_id: companyId,
    p_project_id: projectId,
    p_from: from,
    p_to: to,
  })
  if (error) throw error
  return (data as ReceivableStatementRow[] | null) ?? []
}

/** 0293 `receivable_company_statement`: «كشف حساب» of a whole company (its
 *  projects and «بدون مشروع» in one ledger), each row with its project.
 *  Throws on a failed read (also while 0293 is not applied). */
export async function fetchReceivableCompanyStatement(
  companyId: string,
  from: string | null,
  to: string | null,
): Promise<ReceivableStatementRow[]> {
  const { data, error } = await supabase.rpc('receivable_company_statement', {
    p_company_id: companyId,
    p_from: from,
    p_to: to,
  })
  if (error) throw error
  return (data as ReceivableStatementRow[] | null) ?? []
}

/** 0297 `issue_receivable_confirmation`: issues one «مصادقة حساب» (the
 *  number BC-<year>-<serial>, the balance read on the server for the date)
 *  and returns it. The whole client (`wholeCompany`) or one line (project
 *  null = «بدون مشروع»). Throws the database / PostgREST error as it came
 *  (`accountConfirmationErrorKey` reads it), also while 0297 is not applied. */
export async function issueAccountConfirmation(
  companyId: string,
  projectId: string | null,
  wholeCompany: boolean,
  balanceDate: string,
): Promise<AccountConfirmationRow> {
  const { data, error } = await supabase.rpc('issue_receivable_confirmation', {
    p_company_id: companyId,
    p_project_id: wholeCompany ? null : projectId,
    p_whole_company: wholeCompany,
    p_balance_date: balanceDate,
  })
  if (error) throw error
  if (!data) throw new Error('account_confirmation_empty')
  return data as AccountConfirmationRow
}

/** The open items of a whole company, for the ages under its statement
 *  (only what the ages need). Throws on a failed query. */
export async function fetchReceivableCompanyOpenAges(
  companyId: string,
): Promise<Pick<ReceivableItemRow, 'age_days' | 'remaining' | 'is_open'>[]> {
  const { data, error } = await supabase
    .from('receivable_item_list')
    .select('age_days, remaining, is_open')
    .eq('company_id', companyId)
    .eq('is_open', true)
    .limit(2000)
  if (error) throw error
  return (
    (data as Pick<ReceivableItemRow, 'age_days' | 'remaining' | 'is_open'>[] | null) ?? []
  )
}

/** Every row of a query, a page at a time (PostgREST caps one answer). */
async function readAllRows<T>(
  page: (first: number, last: number) => PromiseLike<{ data: unknown; error: unknown }>,
): Promise<T[]> {
  const size = 1000
  const rows: T[] = []
  for (;;) {
    const { data, error } = await page(rows.length, rows.length + size - 1)
    if (error) throw error
    const part = (data as T[] | null) ?? []
    rows.push(...part)
    if (part.length < size) return rows
  }
}

/**
 * The ages on a day, for a statement up to it: one line (`projectId`, null =
 * «بدون مشروع») or, with `wholeCompany`, every line of the company. Reads
 * the items issued up to the day, and the posted shares and credit notes
 * dated after it (a payment may cover several lines, so they are read for
 * the company and only those of the read items count).
 */
export async function fetchReceivableAgesOnDay(
  companyId: string,
  projectId: string | null,
  wholeCompany: boolean,
  day: string,
): Promise<Record<ReceivableAgeBand, number>> {
  const [items, shares, notes] = await Promise.all([
    readAllRows<AgedItem>((first, last) => {
      let request = supabase
        .from('receivable_item_list')
        .select('id, issue_date, remaining')
        .eq('company_id', companyId)
        .lte('issue_date', day)
      if (!wholeCompany)
        request =
          projectId === null
            ? request.is('project_id', null)
            : request.eq('project_id', projectId)
      return request.order('id').range(first, last)
    }),
    readAllRows<LaterCredit>((first, last) =>
      supabase
        .from('receivable_allocation_list')
        .select('item_id, amount')
        .eq('company_id', companyId)
        .eq('status', 'posted')
        .gt('paid_on', day)
        .order('id')
        .range(first, last),
    ),
    readAllRows<LaterCredit>((first, last) =>
      supabase
        .from('receivable_credit_note_list')
        .select('item_id, amount')
        .eq('company_id', companyId)
        .eq('status', 'posted')
        .gt('issued_on', day)
        .order('id')
        .range(first, last),
    ),
  ])
  return bandsOnDay(items, [...shares, ...notes], day)
}

// --- «نظرة عامة» (owner 2026-12-23) ----------------------------------------

/** The cards of «اقدم المديونيات» since 2026-12-24 (owner «ابغاها على
 *  مستوى الشركات»): the clients with an open item, the oldest open item
 *  first (then the larger remaining). The collectors' work list, so a client
 *  «في المحكمة» is left out (0314; every client until it is applied). */
export async function fetchReceivableOldestClients(
  limit: number,
  signal?: AbortSignal,
): Promise<ReceivableClientRow[]> {
  const read = async (leaveOutCourt: boolean) => {
    let request = supabase
      .from('receivable_client_list')
      .select(CLIENT_SELECT)
      .gt('open_items', 0)
      .order('oldest_open_age', { ascending: false, nullsFirst: false })
      .order('remaining', { ascending: false })
      .order('company_id', { ascending: true })
      .limit(limit)
    if (leaveOutCourt) request = request.eq(RECEIVABLE_COURT_COLUMN, false)
    if (signal) request = request.abortSignal(signal)
    return request
  }
  let result = await read(true)
  if (courtColumnMissing(result.error)) result = await read(false)
  const { data, error } = result
  if (error) throw error
  return (data as unknown as ReceivableClientRow[] | null) ?? []
}

/** 0279 `receivable_month_columns()`: the chart's thirteen columns. */
export async function fetchReceivableMonthColumns(
  signal?: AbortSignal,
): Promise<ReceivableMonthColumnRow[]> {
  let request = supabase.rpc('receivable_month_columns')
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as ReceivableMonthColumnRow[] | null) ?? []
}

/** The clients breakdown: every client with a remaining, the largest first
 *  (the clients are few; a ceiling keeps the read bounded). */
export const OVERVIEW_CLIENTS_LIMIT = 500

export async function fetchReceivableClientsWithRemaining(
  signal?: AbortSignal,
): Promise<ReceivableClientRow[]> {
  let request = supabase
    .from('receivable_client_list')
    .select(CLIENT_SELECT)
    .gt('remaining', 0)
    .order('remaining', { ascending: false })
    .order('company_id', { ascending: true })
    .limit(OVERVIEW_CLIENTS_LIMIT)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableClientRow[] | null) ?? []
}

/** «المسدد هذا الشهر»: at most this many posted payments in two months; a
 *  read that reaches it fails instead of showing a short sum. */
export const PAID_DAYS_LIMIT = 5000

/**
 * The posted payments from the first of last Saudi month (`from`), their
 * amount and day only (0277 `receivable_payment_list`; no new reader: the
 * card sums this month and the same days of last month in the browser).
 */
export async function fetchReceivablePaidDays(
  from: string,
  signal?: AbortSignal,
  /** One company only (the company page, 2026-12-24); all when absent. */
  companyId?: string,
): Promise<ReceivablePaidDay[]> {
  let request = supabase
    .from('receivable_payment_list')
    .select('amount,paid_on')
    .eq('status', 'posted')
    .gte('paid_on', from)
  if (companyId) request = request.eq('company_id', companyId)
  request = request
    .order('paid_on', { ascending: true })
    .order('id', { ascending: true })
    .limit(PAID_DAYS_LIMIT)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  const rows = (data as ReceivablePaidDay[] | null) ?? []
  if (rows.length >= PAID_DAYS_LIMIT) throw new Error('receivable_paid_days_limit')
  return rows
}
