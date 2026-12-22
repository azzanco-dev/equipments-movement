import type { RpcResult } from '@/lib/purchasingData'
import {
  CARD_MONTH_BATCH_LIMIT,
  CARD_MONTH_SLOTS_SELECT,
} from '@/lib/salesData'
import { monthStartOf, type MonthKey } from '@/lib/sales'
import {
  HOURS_DEFAULT_SORT,
  HOURS_SORT_DEFAULT_DIRECTION,
  hoursSortOrders,
  type HoldReasonRow,
  type HoursAttentionRow,
  type HoursHubRow,
  type HoursSaveItem,
  type HoursSlotRow,
  type HoursSort,
  type HoursSortDirection,
  type HoursUnitMatch,
  type HoursUnitRow,
} from '@/lib/operationsHours'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'

/**
 * The calls of the «ساعات التشغيل» hub (migration 0225): the three readers
 * (`sales_hours_hub`, `sales_hours_attention`, `sales_hours_rows`), the
 * project panel's slots with the 0225 trailing columns, the hold reasons
 * and the writers. Every RPC is called with its named parameters; a reader
 * throws on a failed query, a writer returns `{ error }` (the screen maps the
 * token, never the raw text).
 */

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

/** The 0225 columns the panel reads after the slot columns (with the 0232
 *  note and entry, and the 0235 way and fixed amount of the contract's
 *  additional shift). */
export const HOURS_SLOT_0225_SELECT =
  'status,display_status,additional_hours,additional_days,record_standard_hours,month_standard_hours,proposed_standard_hours,effective_standard_hours,card_rate_unit,effective_client_price,effective_client_price_unit,client_price_source,client_additional_mode,client_additional_pct,client_additional_amount,client_due_basic,client_due_additional,client_due_total,additional_pct_missing,hold_id,hold_reason_id,hold_reason_code,hold_reason_name_ar,hold_reason_name_en,hold_note,held_at,usual_quantity,quantity_unusual,pending_note,entry_log_id,equipment_lessor_name'

export const HOLD_REASONS_SELECT = 'id,code,name_ar,name_en,requires_note,sort'

// --- Reads -------------------------------------------------------------------------

/** `sales_hours_hub(p_month)`: one row per company + project of the month. */
export async function fetchHoursHub(
  month: MonthKey,
  signal?: AbortSignal,
): Promise<HoursHubRow[]> {
  let request = supabase.rpc('sales_hours_hub', {
    p_month: monthStartOf(month),
  })
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoursHubRow>(await request)
}

/** `sales_hours_attention(p_month)`: «يحتاج انتباهك», one row. */
export async function fetchHoursAttention(
  month: MonthKey,
  signal?: AbortSignal,
): Promise<HoursAttentionRow | null> {
  let request = supabase.rpc('sales_hours_attention', {
    p_month: monthStartOf(month),
  })
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoursAttentionRow>(await request)[0] ?? null
}

/** `sales_hours_rows(p_month)`: the per-unit rows of the month. */
export async function fetchHoursRows(
  month: MonthKey,
  signal?: AbortSignal,
): Promise<HoursUnitRow[]> {
  let request = supabase.rpc('sales_hours_rows', {
    p_month: monthStartOf(month),
  })
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoursUnitRow>(await request)
}

/** The panel: the slots of one company + project + month with the 0225
 *  columns (`sales_card_month_slots`, computed on read, always filtered),
 *  in the chosen sort (owner 2026-12-22; «اخر تعديل» newest first by
 *  default) over the 0273 columns, the card id last. */
export async function fetchHoursSlots(
  input: {
    companyId: string
    projectId: string
    month: MonthKey
    sort?: HoursSort
    direction?: HoursSortDirection
  },
  signal?: AbortSignal,
): Promise<HoursSlotRow[]> {
  const sort = input.sort ?? HOURS_DEFAULT_SORT
  let request = supabase
    .from('sales_card_month_slots')
    .select(`${CARD_MONTH_SLOTS_SELECT},${HOURS_SLOT_0225_SELECT}`)
    .eq('company_id', input.companyId)
    .eq('project_id', input.projectId)
    .eq('month', monthStartOf(input.month))
  for (const order of hoursSortOrders(
    sort,
    input.direction ?? HOURS_SORT_DEFAULT_DIRECTION[sort],
  ))
    request = request.order(order.column, {
      ascending: order.ascending,
      nullsFirst: order.nullsFirst,
    })
  request = request.limit(CARD_MONTH_BATCH_LIMIT)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoursSlotRow>(await request)
}

/** The columns a search by equipment reads: no more than the list needs. */
export const HOURS_UNIT_SEARCH_SELECT =
  'card_id,equipment_code,company_id,project_id,contractor_equipment_code'
/** The fields a search by equipment matches (the view's code and plate,
 *  and since 0227 «ترقيم الشركة» of the card's entry). */
export const HOURS_UNIT_SEARCH_FIELDS = [
  'equipment_code',
  'equipment_plate_number',
  'contractor_equipment_code',
] as const
/** The first / best matches of a search by equipment. */
export const HOURS_UNIT_SEARCH_LIMIT = 20

/** The hub's search by equipment (owner 2026-12-07): the units of the month
 *  whose code, plate or «ترقيم الشركة» matches, SERVER-side over `sales_card_month_slots`
 *  (filtered by the month, at most 20). Throws on a failed query. */
export async function searchHoursUnits(
  month: MonthKey,
  query: string,
  signal?: AbortSignal,
): Promise<HoursUnitMatch[]> {
  const filter = buildSearchFilter(HOURS_UNIT_SEARCH_FIELDS, query)
  if (!filter) return []
  let request = supabase
    .from('sales_card_month_slots')
    .select(HOURS_UNIT_SEARCH_SELECT)
    .eq('month', monthStartOf(month))
    .or(filter)
    .order('equipment_code', { ascending: true })
    .order('card_id', { ascending: true })
    .limit(HOURS_UNIT_SEARCH_LIMIT)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoursUnitMatch>(await request)
}

/** The active hold reasons, by `sort`. */
export async function fetchHoldReasons(
  signal?: AbortSignal,
): Promise<HoldReasonRow[]> {
  let request = supabase
    .from('billing_hold_reasons')
    .select(HOLD_REASONS_SELECT)
    .eq('is_active', true)
    .order('sort', { ascending: true })
    .limit(50)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<HoldReasonRow>(await request)
}

// --- Writes ------------------------------------------------------------------------

/** `record_equipment_card_months` (0225): «حفظ N» in ONE transaction, with
 *  the project's standard hours of the month stored first when given. */
export async function saveHoursMonth(input: {
  month: MonthKey
  items: readonly HoursSaveItem[]
  companyId: string
  projectId: string
  standardHours: number | null
}): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('record_equipment_card_months', {
      p_month: monthStartOf(input.month),
      p_items: input.items.map((item) => ({
        card_id: item.card_id,
        hours: item.hours,
        days: item.days,
        additional_hours: item.additional_hours,
        additional_days: item.additional_days,
        note: item.note,
        ...(item.hours === null ? {} : { submit: item.submit ?? false }),
      })),
      p_company_id: input.companyId,
      p_project_id: input.projectId,
      p_standard_hours: input.standardHours,
    }),
  )
}

/** `set_project_month_standard_hours`: returns how many records changed. */
export async function setProjectMonthStandardHours(input: {
  companyId: string
  projectId: string
  month: MonthKey
  standardHours: number
}): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('set_project_month_standard_hours', {
      p_company_id: input.companyId,
      p_project_id: input.projectId,
      p_month: monthStartOf(input.month),
      p_standard_hours: input.standardHours,
    }),
  )
}

/** `submit_card_months` (sales.manage): draft → under review. */
export async function submitCardMonths(
  monthIds: readonly string[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('submit_card_months', { p_month_ids: [...monthIds] }),
  )
}

/** `approve_card_months` (sales.approve): under review → ready. */
export async function approveCardMonths(
  monthIds: readonly string[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('approve_card_months', { p_month_ids: [...monthIds] }),
  )
}

/** `return_card_months` (sales.approve): ready → under review. */
export async function returnCardMonths(
  monthIds: readonly string[],
  note: string | null = null,
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('return_card_months', {
      p_month_ids: [...monthIds],
      p_note: note,
    }),
  )
}

/** `hold_card_month` (sales.approve): returns the hold id. */
export async function holdCardMonth(input: {
  cardId: string
  month: MonthKey
  reasonId: string
  note: string | null
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('hold_card_month', {
      p_card_id: input.cardId,
      p_month: monthStartOf(input.month),
      p_reason_id: input.reasonId,
      p_note: input.note,
    }),
  )
}

/** `release_card_month_hold` (sales.approve). */
export async function releaseCardMonthHold(input: {
  cardId: string
  month: MonthKey
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('release_card_month_hold', {
      p_card_id: input.cardId,
      p_month: monthStartOf(input.month),
    }),
  )
}

/** The invoice of an invoiced month (0236, owner 2026-12-09: «بدال كلمة
 *  جاهزة للفوترة, يصير بدالها رقم الفاتورة وقابل انه يضغط عليها»). */
export interface HoursMonthInvoice {
  id: string
  number: string
}

/** The sales invoice of each given month record (`sales_invoice_lines`
 *  with its invoice), keyed by the month id. At most one line per month
 *  (a unique key), so the panel's invoiced months need ONE read. Throws on
 *  a failed query. */
export async function fetchHoursMonthInvoices(
  monthIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, HoursMonthInvoice>> {
  const found = new Map<string, HoursMonthInvoice>()
  if (!monthIds.length) return found
  let request = supabase
    .from('sales_invoice_lines')
    .select('card_month_id,invoice:sales_invoices(id,invoice_number)')
    .in('card_month_id', [...monthIds])
    .limit(monthIds.length)
  if (signal) request = request.abortSignal(signal)
  const rows = unwrapRows<{
    card_month_id: string
    invoice:
      | { id: string; invoice_number: string }
      | { id: string; invoice_number: string }[]
      | null
  }>(await request)
  for (const row of rows) {
    const invoice = Array.isArray(row.invoice) ? row.invoice[0] : row.invoice
    if (invoice)
      found.set(row.card_month_id, {
        id: invoice.id,
        number: invoice.invoice_number,
      })
  }
  return found
}
