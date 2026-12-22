import type { ListFilter } from '@/components/data-list/types'
import { applyListFilters } from '@/lib/applyListFilters'
import type {
  ReceivableAllocationRow,
  ReceivableClientRow,
  ReceivableEventRow,
  ReceivableInvoiceChip,
  ReceivableItemRow,
  ReceivableProjectRow,
  ReceivablesBoard,
  ReceivableStatus,
} from '@/lib/receivables'
import { buildSearchFilter } from '@/lib/search'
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
): Promise<{ rows: ReceivableClientRow[]; count: number }> {
  const ascending = query.direction === 'asc'
  let request = supabase
    .from('receivable_client_list')
    .select(CLIENT_SELECT, { count: 'exact' })
    .order(query.sort, { ascending })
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

/** «سجل الحساب»: the latest events of one client + project line. */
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
      : request.eq('project_id', projectId)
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
