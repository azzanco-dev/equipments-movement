import type { ListFilter } from '@/components/data-list/types'
import { applyListFilters } from '@/lib/applyListFilters'
import type {
  ReceivableAllocationRow,
  ReceivableClientRow,
  ReceivableEventRow,
  ReceivableInvoiceChip,
  ReceivableItemRow,
  ReceivableMonthColumnRow,
  ReceivableProjectRow,
  ReceivablesBoard,
  ReceivableStatus,
} from '@/lib/receivables'
import type { PostgresLikeError } from '@/lib/formValidation'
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
    // A client with nothing open has no oldest age: last either way.
    .order(query.sort, { ascending, nullsFirst: false })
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
 * The projects of a client (`company_projects`); a client linked to none
 * gets every project, so an old debt can still be placed. The first 20
 * matches. Throws on a failed query.
 */
export async function searchReceivableProjects(
  companyId: string,
  query: string,
): Promise<ReceivableNamedRow[]> {
  const filter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
  let linked = supabase
    .from('projects')
    .select('id,name_ar,name_en,company_projects!inner(company_id)')
    .eq('company_projects.company_id', companyId)
    .order('name_ar')
    .order('id')
    .limit(NAMED_LIMIT)
  if (filter) linked = linked.or(filter)
  const first = await linked
  if (first.error) throw first.error
  const rows = (first.data as ReceivableNamedRow[] | null) ?? []
  if (rows.length > 0 || filter) return rows.map(({ id, name_ar, name_en }) => ({ id, name_ar, name_en }))
  const { count, error: countError } = await supabase
    .from('company_projects')
    .select('project_id', { count: 'exact', head: true })
    .eq('company_id', companyId)
  if (countError) throw countError
  if ((count ?? 0) > 0) return []
  const all = await supabase
    .from('projects')
    .select('id,name_ar,name_en')
    .order('name_ar')
    .order('id')
    .limit(NAMED_LIMIT)
  if (all.error) throw all.error
  return (all.data as ReceivableNamedRow[] | null) ?? []
}

/** The open items of one client + project, oldest first (the payment
 *  picker). Throws on a failed query. */
export async function fetchReceivableOpenItems(
  companyId: string,
  projectId: string | null,
): Promise<ReceivableItemRow[]> {
  let request = supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT)
    .eq('company_id', companyId)
    .eq('is_open', true)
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

/** An opening balance and the invoices listed under it. */
export interface ReceivableOpeningBalance {
  id: string
  company_id: string
  project_id: string | null
  balance_date: string
  amount: number | string
  note: string | null
  file_path: string | null
  file_name: string | null
  file_size: number | null
  lines: ReceivableItemRow[]
}

/** The opening balance of a client + project, or null. Throws on a failed
 *  query. */
export async function fetchReceivableOpeningBalance(
  companyId: string,
  projectId: string | null,
): Promise<ReceivableOpeningBalance | null> {
  let request = supabase
    .from('receivable_opening_balances')
    .select('id,company_id,project_id,balance_date,amount,note,file_path,file_name,file_size')
    .eq('company_id', companyId)
  request =
    projectId === null
      ? request.is('project_id', null)
      : request.eq('project_id', projectId)
  const { data, error } = await request.maybeSingle()
  if (error) throw error
  if (!data) return null
  const balance = data as Omit<ReceivableOpeningBalance, 'lines'>
  const lines = await supabase
    .from('receivable_item_list')
    .select(ITEM_SELECT)
    .eq('opening_balance_id', balance.id)
    .eq('kind', 'old')
    .order('issue_date', { ascending: true })
    .order('id', { ascending: true })
    .limit(500)
  if (lines.error) throw lines.error
  return {
    ...balance,
    lines: (lines.data as unknown as ReceivableItemRow[] | null) ?? [],
  }
}

/** `save_receivable_invoice`: a typed («سابقة») invoice, new or changed. */
export async function saveReceivableInvoice(input: {
  id: string | null
  companyId: string
  projectId: string
  invoiceNumber: string
  issueDate: string
  workMonth: string | null
  amountBeforeVat: number
  vatAmount: number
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
      p_amount_before_vat: input.amountBeforeVat,
      p_vat_amount: input.vatAmount,
      p_note: input.note,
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

/** One invoice listed under an opening balance. */
export interface ReceivableBalanceLineInput {
  id: string | null
  invoice_number: string
  issue_date: string | null
  work_month: string | null
  total: number
}

/** `save_receivable_opening_balance`: the balance and its listed invoices,
 *  replaced as a whole. */
export async function saveReceivableOpeningBalance(input: {
  id: string | null
  companyId: string
  projectId: string | null
  balanceDate: string
  amount: number
  note: string | null
  lines: readonly ReceivableBalanceLineInput[]
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('save_receivable_opening_balance', {
      p_id: input.id,
      p_company_id: input.companyId,
      p_project_id: input.projectId,
      p_balance_date: input.balanceDate,
      p_amount: input.amount,
      p_note: input.note,
      p_lines: input.lines.map((line) => ({
        ...(line.id ? { id: line.id } : {}),
        invoice_number: line.invoice_number,
        issue_date: line.issue_date,
        work_month: line.work_month,
        total: line.total,
      })),
    }),
  )
}

/** One existing opening balance of a company, as
 *  `receivable_company_balances` (0282) gives it. */
export interface ReceivableCompanyBalanceRow {
  id: string
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  balance_date: string
  amount: number | string
  listed: number | string
  paid: number | string
  /** The least amount it may take: its listed invoices plus what is paid
   *  on its unlisted part. */
  min_amount: number | string
  invoices: number
}

/** The opening balances of a company (0282). Throws on a failed read,
 *  0282 not applied included. */
export async function fetchReceivableCompanyBalances(
  companyId: string,
): Promise<ReceivableCompanyBalanceRow[]> {
  const { data, error } = await supabase.rpc('receivable_company_balances', {
    p_company_id: companyId,
  })
  if (error) throw error
  return (data as ReceivableCompanyBalanceRow[] | null) ?? []
}

/** `save_receivable_company_balances` (0282): a company's balance split
 *  over its projects, all or nothing. Returns the balances written. */
export async function saveReceivableCompanyBalances(input: {
  companyId: string
  balanceDate: string
  total: number
  lines: readonly { project_id: string | null; amount: number }[]
}): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('save_receivable_company_balances', {
      p_company_id: input.companyId,
      p_balance_date: input.balanceDate,
      p_total: input.total,
      p_note: null,
      p_lines: input.lines.map((line) => ({
        project_id: line.project_id,
        amount: line.amount,
      })),
    }),
  )
}

/** `delete_receivable_opening_balance`, then its file's object. */
export async function deleteReceivableOpeningBalance(
  id: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('delete_receivable_opening_balance', { p_id: id }),
  )
  if (result.error) return result
  await removeReceivableObject(result.data)
  return { data: null, error: null }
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

// --- «نظرة عامة» (owner 2026-12-23) ----------------------------------------

/** The cards of «اقدم المديونيات»: the client + project lines with an open
 *  item, the oldest open item first (then the larger remaining). */
export async function fetchReceivableOldestAccounts(
  limit: number,
  signal?: AbortSignal,
): Promise<ReceivableProjectRow[]> {
  let request = supabase
    .from('receivable_project_list')
    .select(PROJECT_SELECT)
    .gt('open_items', 0)
    .order('oldest_open_age', { ascending: false, nullsFirst: false })
    .order('remaining', { ascending: false })
    .order('company_id', { ascending: true })
    .order('project_id', { ascending: true, nullsFirst: false })
    .limit(limit)
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  return (data as unknown as ReceivableProjectRow[] | null) ?? []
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
