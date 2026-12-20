import type { RpcResult } from '@/lib/purchasingData'
import { monthStartOf, type MonthKey } from '@/lib/sales'
import type {
  ForemanHoursCounts,
  ForemanHoursOption,
  ForemanHoursRow,
  ForemanSaveItem,
  ForemanSort,
  ForemanSortDirection,
  ForemanStatus,
} from '@/lib/foremanHours'
import { foremanCountsOf } from '@/lib/foremanHours'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'

/**
 * The reads and writes of the foremen's hours (migration 0251). Every read
 * throws on a failed query (the page shows its error state, never an empty
 * list); the writes return the error so the page can map its token.
 */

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

/** `foreman_hours_units`: one page of the caller's units of the month. */
export async function fetchForemanHoursUnits(
  input: {
    month: MonthKey
    companyId: string | null
    projectId: string | null
    search: string
    status: ForemanStatus | null
    page: number
    pageSize: number
    sort: ForemanSort
    direction: ForemanSortDirection
  },
  signal?: AbortSignal,
): Promise<{ rows: ForemanHoursRow[]; total: number }> {
  let request = supabase.rpc('foreman_hours_units', {
    p_month: monthStartOf(input.month),
    p_company_id: input.companyId,
    p_project_id: input.projectId,
    p_search: input.search.trim() || null,
    p_status: input.status,
    p_limit: input.pageSize,
    p_offset: Math.max(0, input.page - 1) * input.pageSize,
    p_sort: input.sort,
    p_direction: input.direction,
  })
  if (signal) request = request.abortSignal(signal)
  const rows = unwrapRows<ForemanHoursRow>(await request)
  return { rows, total: rows.length ? Number(rows[0].total_count) : 0 }
}

/** One row read again after its save (the autosave, owner 2026-12-20):
 *  `foreman_hours_units` narrowed to the row's month, company, project and
 *  code, then the row picked by its card (a code search also matches longer
 *  codes). Null when the row is no longer his; throws on a failed query. */
export async function fetchForemanHoursRow(
  row: Pick<ForemanHoursRow, 'card_id' | 'month' | 'company_id' | 'project_id' | 'equipment_code'>,
): Promise<ForemanHoursRow | null> {
  const rows = unwrapRows<ForemanHoursRow>(
    await supabase.rpc('foreman_hours_units', {
      p_month: monthStartOf(row.month.slice(0, 7)),
      p_company_id: row.company_id,
      p_project_id: row.project_id,
      p_search: row.equipment_code,
      p_status: null,
      p_limit: 500,
      p_offset: 0,
    }),
  )
  return rows.find((candidate) => candidate.card_id === row.card_id) ?? null
}

/** `foreman_hours_counts`: the chips' counts for the same filter. */
export async function fetchForemanHoursCounts(
  input: { month: MonthKey; companyId: string | null; projectId: string | null; search: string },
  signal?: AbortSignal,
): Promise<ForemanHoursCounts> {
  let request = supabase.rpc('foreman_hours_counts', {
    p_month: monthStartOf(input.month),
    p_company_id: input.companyId,
    p_project_id: input.projectId,
    p_search: input.search.trim() || null,
  })
  if (signal) request = request.abortSignal(signal)
  return foremanCountsOf(unwrapRows<Record<string, number | string | null>>(await request)[0] ?? null)
}

/** `foreman_hours_options`: his assigned company + project pairs of the month. */
export async function fetchForemanHoursOptions(
  month: MonthKey,
  signal?: AbortSignal,
): Promise<ForemanHoursOption[]> {
  let request = supabase.rpc('foreman_hours_options', { p_month: monthStartOf(month) })
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<ForemanHoursOption>(await request)
}

/** `foreman_record_card_months`: one transaction; the page sends one row at
 *  a time when the foreman leaves its field. */
export async function saveForemanHours(
  month: MonthKey,
  items: readonly ForemanSaveItem[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('foreman_record_card_months', {
      p_month: monthStartOf(month),
      p_items: items,
    }),
  )
}

// --- The sales side --------------------------------------------------------------

/** `return_card_months_to_foreman` (sales.approve): back to the foreman. */
export async function returnCardMonthsToForeman(
  monthIds: readonly string[],
  reason: string,
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('return_card_months_to_foreman', {
      p_month_ids: [...monthIds],
      p_reason: reason,
    }),
  )
}

/** What the sales hours page shows of a month a foreman sent: who and when,
 *  the figure he sent and, while returned, the reason. */
export interface ForemanMark {
  monthId: string
  enteredBy: string | null
  enteredByName: string | null
  enteredAt: string | null
  returnReason: string | null
}

/** The foreman marks of the given month records (read through the table's
 *  sales.view policy; the names through profile_names). Throws on failure. */
export async function fetchForemanMarks(
  monthIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, ForemanMark>> {
  const marks = new Map<string, ForemanMark>()
  const ids = [...new Set(monthIds.filter(Boolean))]
  if (!ids.length) return marks
  let request = supabase
    .from('equipment_card_months')
    .select('id,foreman_entered_by,foreman_entered_at,return_reason')
    .in('id', ids)
    .not('foreman_entered_by', 'is', null)
  if (signal) request = request.abortSignal(signal)
  const rows = unwrapRows<{
    id: string
    foreman_entered_by: string | null
    foreman_entered_at: string | null
    return_reason: string | null
  }>(await request)
  const people = [...new Set(rows.map((r) => r.foreman_entered_by).filter((v): v is string => !!v))]
  const names = new Map<string, string>()
  if (people.length) {
    let namesRequest = supabase.from('profile_names').select('id,full_name').in('id', people)
    if (signal) namesRequest = namesRequest.abortSignal(signal)
    for (const p of unwrapRows<{ id: string; full_name: string | null }>(await namesRequest))
      if (p.full_name) names.set(p.id, p.full_name)
  }
  for (const r of rows)
    marks.set(r.id, {
      monthId: r.id,
      enteredBy: r.foreman_entered_by,
      enteredByName: r.foreman_entered_by ? (names.get(r.foreman_entered_by) ?? null) : null,
      enteredAt: r.foreman_entered_at,
      returnReason: r.return_reason,
    })
  return marks
}
