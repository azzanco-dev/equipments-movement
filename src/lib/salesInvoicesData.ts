import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { ListFilter } from '@/components/data-list/types'
import type { Language, TranslationKey } from '@/i18n/translations'
import { applyListFilters } from '@/lib/applyListFilters'
import type { PostgresLikeError } from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import {
  SALES_INVOICE_BUCKET,
  isStorageSizeRefusal,
  salesInvoiceFileError,
  salesInvoiceFileName,
  salesInvoiceFilePath,
  type HeldOutsideMonth,
  type InvoiceableMonth,
  type SalesInvoiceHoldItem,
  type SalesInvoiceHoldReason,
  type SalesInvoiceLine,
  type SalesInvoiceRow,
} from '@/lib/salesInvoices'
import { buildSearchFilter, COMPANY_PROJECT_SEARCH_FIELDS } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'

/**
 * «فواتير المبيعات» (0236) — the DATA side: the reads over
 * `sales_invoice_list`, `sales_invoice_summary()`, `sales_card_months`,
 * `sales_invoice_lines` and `billing_hold_reasons` with the signed-in user's
 * token (RLS: `sales.view` or `purchasing.view`), and the calls of the
 * SECURITY DEFINER writers (`sales.manage`; a hold or a release inside them
 * also `sales.approve`). Every read throws on a failure, so a screen shows its
 * error state, never an empty list. The file lives in the private bucket
 * `sales-invoices` at `<invoice id>/<file>`: uploaded first, then stored by
 * `set_sales_invoice_file`, whose returned path (the replaced file) is
 * removed; `delete_sales_invoice` returns the path the screen removes.
 */

export type RpcResult<T> =
  { data: T; error: null } | { data: null; error: PostgresLikeError }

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

// --- Selects -------------------------------------------------------------------------

/** The columns of `sales_invoice_list` the list and the page read. */
export const SALES_INVOICE_LIST_SELECT =
  'id,invoice_number,invoice_date,company_id,company_name_ar,company_name_en,vat_rate,subtotal,vat_amount,total,file_path,file_name,file_size,file_type,units,projects,project_id,project_name_ar,project_name_en,month_from,month_to,months,month_list,created_by_name,created_at,updated_at'

/** 0294: the typed and the calculated totals, read when the migration is
 *  applied (see `typedTotalReady`). */
export const SALES_INVOICE_TYPED_SELECT =
  'typed_total,calculated_subtotal,calculated_vat,calculated_total,total_difference'

/**
 * Whether the database has 0294's columns: unknown until a read answers,
 * then kept for the page's life. Before the migration is applied the reads
 * fall back to 0236's columns quietly and the screens hide the typed total
 * (rollout: the screen must not break before the migration).
 */
let typedTotalReady: boolean | null = null

/** A read refused because 0294's columns do not exist yet. */
function isMissingTypedColumn(error: { code?: string; message?: string } | null) {
  if (!error) return false
  return (
    error.code === '42703' ||
    /typed_total|calculated_(sub)?total|calculated_vat|total_difference/.test(
      error.message ?? '',
    )
  )
}

function listSelect(withTyped: boolean): string {
  return withTyped
    ? `${SALES_INVOICE_LIST_SELECT},${SALES_INVOICE_TYPED_SELECT}`
    : SALES_INVOICE_LIST_SELECT
}

/**
 * Runs a read of `sales_invoice_list` with 0294's columns, and once more
 * without them when the database does not have them yet.
 */
async function withTypedFallback<R extends { error: unknown }>(
  run: (select: string) => PromiseLike<R>,
): Promise<R> {
  if (typedTotalReady !== false) {
    const result = await run(listSelect(true))
    if (!isMissingTypedColumn(result.error as { code?: string; message?: string } | null)) {
      if (!result.error) typedTotalReady = true
      return result
    }
    typedTotalReady = false
  }
  return run(listSelect(false))
}

/** «فاتورة جديدة»: whether to offer the typed total (0294 applied). A failed
 *  probe hides the field without remembering the answer. */
export async function fetchTypedTotalReady(
  signal?: AbortSignal,
): Promise<boolean> {
  if (typedTotalReady !== null) return typedTotalReady
  let request = supabase.from('sales_invoices').select('typed_total').limit(1)
  if (signal) request = request.abortSignal(signal)
  const { error } = await request
  if (!error) {
    typedTotalReady = true
    return true
  }
  if (isMissingTypedColumn(error)) typedTotalReady = false
  return false
}

/** The columns of `sales_card_months` «فاتورة جديدة» reads. */
export const INVOICEABLE_MONTH_SELECT =
  'id,month,card_id,company_id,equipment_code,equipment_type,project_id,project_name_ar,project_name_en,hours,days,additional_hours,additional_days,card_rate_unit,effective_client_price,effective_client_price_unit,client_additional_mode,client_additional_pct,client_additional_amount,client_due_basic,client_due_additional,client_due_total,due_standard_hours,additional_pct_missing,display_status,hold_reason_id,hold_reason_name_ar,hold_reason_name_en,hold_note,client_po_id,client_po_number,contractor_equipment_code,equipment_lessor_name,equipment_ownership_status'

export const SALES_INVOICE_LINE_SELECT =
  'id,card_month_id,equipment_card_id,month,equipment_code,project_id,rate_unit,price,standard_hours,hours,days,additional_hours,additional_days,additional_mode,additional_pct,additional_amount,amount_basic,amount_additional,amount,equipment:equipment(type),project:projects(name_ar,name_en)'

export const HELD_OUTSIDE_SELECT =
  'id,card_id,month,equipment_code,equipment_type,project_name_ar,project_name_en,hours,hold_reason_name_ar,hold_reason_name_en,hold_note'

const HOLD_REASON_SELECT = 'id,code,name_ar,name_en,requires_note'

/** The most months «فاتورة جديدة» lists for one client. */
export const INVOICEABLE_MONTHS_LIMIT = 500

// --- The list ------------------------------------------------------------------------

export interface SalesInvoiceListQuery {
  search: string
  searchFields: readonly string[]
  /** The allowlisted filters the view applies itself (the company). */
  filters: ListFilter[]
  allowedFilterFields: ReadonlySet<string>
  /** Any of these projects / months (array overlap). */
  projectIds: string[]
  months: string[]
  sort: string
  direction: 'asc' | 'desc'
  page: number
  pageSize: number
}

/** One page of `sales_invoice_list`, searched, filtered and sorted in the
 *  database, with the count. */
export async function fetchSalesInvoicePage(
  query: SalesInvoiceListQuery,
  signal?: AbortSignal,
): Promise<{ rows: SalesInvoiceRow[]; count: number }> {
  const ascending = query.direction === 'asc'
  const { data, error, count } = await withTypedFallback((select) => {
    let request = supabase
      .from('sales_invoice_list')
      .select(select, { count: 'exact' })
      .order(query.sort, { ascending })
      .order('created_at', { ascending })
      .order('id', { ascending })
      .range((query.page - 1) * query.pageSize, query.page * query.pageSize - 1)
    const searchFilter = buildSearchFilter(query.searchFields, query.search)
    if (searchFilter) request = request.or(searchFilter)
    request = applyListFilters(
      request,
      query.filters,
      new Set(query.allowedFilterFields),
    )
    if (query.projectIds.length)
      request = request.overlaps('project_ids', query.projectIds)
    if (query.months.length)
      request = request.overlaps('month_list', query.months)
    if (signal) request = request.abortSignal(signal)
    return request
  })
  if (error) throw error
  return {
    rows: (data as unknown as SalesInvoiceRow[] | null) ?? [],
    count: count ?? 0,
  }
}

export interface SalesInvoiceSummary {
  ready_units: number
  ready_projects: number
  held_units: number
  invoiced_month_subtotal: number | string
  invoiced_month_invoices: number
}

/** The three figures over the list (`sales_invoice_summary()`). */
export async function fetchSalesInvoiceSummary(
  signal?: AbortSignal,
): Promise<SalesInvoiceSummary> {
  let request = supabase.rpc('sales_invoice_summary')
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  if (error) throw error
  const row = (Array.isArray(data) ? data[0] : data) as
    | SalesInvoiceSummary
    | null
    | undefined
  return (
    row ?? {
      ready_units: 0,
      ready_projects: 0,
      held_units: 0,
      invoiced_month_subtotal: 0,
      invoiced_month_invoices: 0,
    }
  )
}

// --- «فاتورة جديدة» -----------------------------------------------------------------

/**
 * The months a client can be invoiced for: `status` ready (a held one
 * included, `display_status` held), optionally of one project and one
 * month; or EXACTLY the given month records when the page was opened with
 * them (the hours page). Unit, then month order.
 */
export async function fetchInvoiceableMonths(
  input: {
    companyId: string | null
    projectId?: string | null
    month?: string | null
    monthIds?: readonly string[]
  },
  signal?: AbortSignal,
): Promise<InvoiceableMonth[]> {
  let request = supabase
    .from('sales_card_months')
    .select(INVOICEABLE_MONTH_SELECT)
    .eq('status', 'ready')
  if (input.companyId) request = request.eq('company_id', input.companyId)
  if (input.monthIds && input.monthIds.length)
    request = request.in('id', input.monthIds.slice(0, INVOICEABLE_MONTHS_LIMIT))
  else {
    if (input.projectId) request = request.eq('project_id', input.projectId)
    if (input.month) request = request.eq('month', input.month)
  }
  request = request
    .order('equipment_code', { ascending: true })
    .order('month', { ascending: true })
    .order('id', { ascending: true })
    .limit(INVOICEABLE_MONTHS_LIMIT)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<InvoiceableMonth>(
    (await request) as unknown as {
      data: InvoiceableMonth[] | null
      error: unknown
    },
  )
}

/** The projects and months a client has ready, for the two filters of
 *  «فاتورة جديدة» (bounded: one client's ready months). */
export async function fetchInvoiceableScopes(
  companyId: string,
  signal?: AbortSignal,
): Promise<{
  projects: { id: string; name_ar: string | null; name_en: string | null }[]
  months: string[]
}> {
  let request = supabase
    .from('sales_card_months')
    .select('project_id,project_name_ar,project_name_en,month')
    .eq('status', 'ready')
    .eq('company_id', companyId)
    .order('month', { ascending: false })
    .limit(INVOICEABLE_MONTHS_LIMIT)
  if (signal) request = request.abortSignal(signal)
  const rows = unwrapRows(
    (await request) as unknown as {
      data:
        | {
            project_id: string
            project_name_ar: string | null
            project_name_en: string | null
            month: string
          }[]
        | null
      error: unknown
    },
  )
  const projects = new Map<
    string,
    { id: string; name_ar: string | null; name_en: string | null }
  >()
  const months = new Set<string>()
  for (const row of rows) {
    if (!projects.has(row.project_id))
      projects.set(row.project_id, {
        id: row.project_id,
        name_ar: row.project_name_ar,
        name_en: row.project_name_en,
      })
    months.add(row.month)
  }
  return {
    projects: Array.from(projects.values()).sort((a, b) =>
      (a.name_ar ?? '').localeCompare(b.name_ar ?? '', 'ar'),
    ),
    months: Array.from(months).sort().reverse(),
  }
}

/** The active hold reasons, by `sort`. */
export async function fetchSalesInvoiceHoldReasons(
  signal?: AbortSignal,
): Promise<SalesInvoiceHoldReason[]> {
  let request = supabase
    .from('billing_hold_reasons')
    .select(HOLD_REASON_SELECT)
    .eq('is_active', true)
    .order('sort', { ascending: true })
    .limit(50)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<SalesInvoiceHoldReason>(
    (await request) as unknown as {
      data: SalesInvoiceHoldReason[] | null
      error: unknown
    },
  )
}

/** The client selector: the first 20 companies matching, server-side. */
export async function loadSalesInvoiceCompanies(
  query: string,
  lang: Language,
): Promise<AsyncSearchSelectOption[]> {
  let request = supabase
    .from('companies')
    .select('id,name_ar,name_en')
    .order(lang === 'ar' ? 'name_ar' : 'name_en')
    .order('id')
    .limit(20)
  const searchFilter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
  if (searchFilter) request = request.or(searchFilter)
  const rows = unwrapRows(
    (await request) as unknown as {
      data: { id: string; name_ar: string | null; name_en: string | null }[] | null
      error: unknown
    },
  )
  return rows.map((row) => ({
    value: row.id,
    label: localizedName(lang, row.name_ar, row.name_en),
  }))
}

/** The name of one company (a client given by the URL). */
export async function fetchSalesInvoiceCompany(
  id: string,
  lang: Language,
): Promise<AsyncSearchSelectOption | null> {
  const { data, error } = await supabase
    .from('companies')
    .select('id,name_ar,name_en')
    .eq('id', id)
    .maybeSingle()
  if (error) throw error
  const row = data as {
    id: string
    name_ar: string | null
    name_en: string | null
  } | null
  return row
    ? { value: row.id, label: localizedName(lang, row.name_ar, row.name_en) }
    : null
}

// --- The invoice page ------------------------------------------------------------------

export interface SalesInvoiceDetailData {
  invoice: SalesInvoiceRow
  lines: SalesInvoiceLine[]
}

/** The invoice (its list row) and its lines; null when no row is
 *  readable. Throws when a read fails. */
export async function fetchSalesInvoice(
  id: string,
  signal?: AbortSignal,
): Promise<SalesInvoiceDetailData | null> {
  const head = withTypedFallback((select) => {
    let request = supabase
      .from('sales_invoice_list')
      .select(select)
      .eq('id', id)
    if (signal) request = request.abortSignal(signal)
    return request.maybeSingle()
  })
  let lines = supabase
    .from('sales_invoice_lines')
    .select(SALES_INVOICE_LINE_SELECT)
    .eq('invoice_id', id)
    .order('equipment_code', { ascending: true })
    .order('month', { ascending: true })
    .order('id', { ascending: true })
    .limit(1000)
  if (signal) lines = lines.abortSignal(signal)
  const [headResult, linesResult] = await Promise.all([head, lines])
  if (headResult.error) throw headResult.error
  if (linesResult.error) throw linesResult.error
  if (!headResult.data) return null
  return {
    invoice: headResult.data as unknown as SalesInvoiceRow,
    lines: (linesResult.data as unknown as SalesInvoiceLine[] | null) ?? [],
  }
}

/** The held months of a client in the given months, not invoiced
 *  («معدات خارج هذه الفاتورة»). */
export async function fetchHeldOutsideMonths(
  companyId: string,
  months: readonly string[],
  signal?: AbortSignal,
): Promise<HeldOutsideMonth[]> {
  if (!months.length) return []
  let request = supabase
    .from('sales_card_months')
    .select(HELD_OUTSIDE_SELECT)
    .eq('company_id', companyId)
    .eq('display_status', 'held')
    .in('month', months.slice(0, 24))
    .order('equipment_code', { ascending: true })
    .order('month', { ascending: true })
    .order('id', { ascending: true })
    .limit(50)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HeldOutsideMonth>(
    (await request) as unknown as {
      data: HeldOutsideMonth[] | null
      error: unknown
    },
  )
}

// --- Writes ----------------------------------------------------------------------------

/** `create_sales_invoice`: returns the new invoice's id. The typed total
 *  (0294) is sent only when one is typed, so the call stays 0236's
 *  otherwise. */
export async function createSalesInvoice(input: {
  companyId: string
  invoiceNumber: string
  invoiceDate: string
  monthIds: string[]
  holds: SalesInvoiceHoldItem[]
  typedTotal?: number | null
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('create_sales_invoice', {
      p_company_id: input.companyId,
      p_invoice_number: input.invoiceNumber.trim(),
      p_invoice_date: input.invoiceDate,
      p_month_ids: input.monthIds,
      p_holds: input.holds,
      ...(input.typedTotal != null ? { p_typed_total: input.typedTotal } : {}),
    }),
  )
}

/** `update_sales_invoice`: the number, the date and, when `typedTotal` is
 *  given (0294; null = back to the calculated total), the typed total. */
export async function updateSalesInvoice(input: {
  id: string
  invoiceNumber: string
  invoiceDate: string
  typedTotal?: number | null
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_sales_invoice', {
      p_invoice_id: input.id,
      p_invoice_number: input.invoiceNumber.trim(),
      p_invoice_date: input.invoiceDate,
      ...(input.typedTotal !== undefined
        ? { p_typed_total: input.typedTotal, p_set_typed_total: true }
        : {}),
    }),
  )
}

/** Best effort: an object no row stores any more is harmless if left. */
async function removeObject(path: string | null | undefined) {
  if (!path) return
  try {
    await supabase.storage.from(SALES_INVOICE_BUCKET).remove([path])
  } catch {
    // Left behind: unreferenced.
  }
}

/** `delete_sales_invoice`, then its file's object. */
export async function deleteSalesInvoice(
  id: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('delete_sales_invoice', { p_invoice_id: id }),
  )
  if (result.error) return result
  await removeObject(result.data)
  return { data: null, error: null }
}

/** Why a file could not be stored: its own rule, or the refusal to map. */
export class SalesInvoiceFileError extends Error {
  constructor(
    readonly key: TranslationKey,
    readonly error: PostgresLikeError | null = null,
  ) {
    super(key)
    this.name = 'SalesInvoiceFileError'
  }
}

/**
 * Stores a picked file on an invoice: uploads it to `<invoice id>/<file>`,
 * records it through `set_sales_invoice_file`, then removes the file it
 * replaced. A refused record removes the upload again. Throws
 * `SalesInvoiceFileError`.
 */
export async function uploadSalesInvoiceFile(
  invoiceId: string,
  file: File,
): Promise<void> {
  const ruleError = salesInvoiceFileError(file)
  if (ruleError) throw new SalesInvoiceFileError(ruleError)
  const path = salesInvoiceFilePath(
    invoiceId,
    file,
    Date.now().toString(36),
  )
  const uploaded = await supabase.storage
    .from(SALES_INVOICE_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploaded.error)
    throw new SalesInvoiceFileError(
      isStorageSizeRefusal(uploaded.error)
        ? 'salesInvoiceErrFileSize'
        : 'salesInvoiceErrUploadFailed',
    )
  const result = asResult<string | null>(
    await supabase.rpc('set_sales_invoice_file', {
      p_invoice_id: invoiceId,
      p_path: path,
      p_name: salesInvoiceFileName(file.name),
      p_size: file.size,
      p_type: file.type,
    }),
  )
  if (result.error) {
    await removeObject(path)
    throw new SalesInvoiceFileError('salesInvoiceErrUploadFailed', result.error)
  }
  await removeObject(result.data)
}

/** Takes the file off an invoice, then removes its object. */
export async function clearSalesInvoiceFile(
  invoiceId: string,
): Promise<RpcResult<null>> {
  const result = asResult<string | null>(
    await supabase.rpc('set_sales_invoice_file', {
      p_invoice_id: invoiceId,
      p_path: null,
    }),
  )
  if (result.error) return result
  await removeObject(result.data)
  return { data: null, error: null }
}

/** A link to the invoice's file for five minutes (the bucket is private). */
export async function salesInvoiceFileUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage
    .from(SALES_INVOICE_BUCKET)
    .createSignedUrl(path, 300)
  if (error || !data?.signedUrl) throw new Error('sales_invoice_file_url')
  return data.signedUrl
}

/**
 * Opens the file in a new tab. The tab is opened by the click itself, so no
 * pop-up blocker stops it; the signed link arrives a moment later. Returns
 * false when the link could not be made.
 */
export async function openSalesInvoiceFile(path: string): Promise<boolean> {
  const tab = typeof window === 'undefined' ? null : window.open('', '_blank')
  try {
    const url = await salesInvoiceFileUrl(path)
    if (tab) {
      tab.opener = null
      tab.location.href = url
    } else window.open(url, '_blank', 'noopener')
    return true
  } catch {
    tab?.close()
    return false
  }
}
