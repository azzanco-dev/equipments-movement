import type { RpcResult } from '@/lib/purchasingData'
import {
  ALLOWANCE_NAME_SUGGESTIONS,
  isAllowanceMissing,
  type MonthAllowance,
} from '@/lib/hoursAllowances'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'

/**
 * The calls of «اضافة بدل» (migration 0296). The allowances are read from
 * their own table, never through new columns of the hours views, so the
 * pages read as before while 0296 is not applied: the read then answers
 * `ready: false` and the screens show no allowance.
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

/** Cards per read (a URL of UUIDs stays short). */
export const ALLOWANCE_CARDS_CHUNK = 150
/** The most allowances one read returns (a few per unit-month). */
export const ALLOWANCE_READ_LIMIT = 2000

export const ALLOWANCE_SELECT = 'id,equipment_card_id,month,name,amount'

export interface AllowancesRead {
  /** false while 0296 is not applied: no allowance can exist yet. */
  ready: boolean
  rows: MonthAllowance[]
}

/**
 * The allowances of the given cards in the given months (first days,
 * `YYYY-MM-01`), in the order they were added. Throws on a failed query
 * other than the table missing before 0296.
 */
export async function fetchMonthAllowances(
  cardIds: readonly string[],
  months: readonly string[],
  signal?: AbortSignal,
): Promise<AllowancesRead> {
  const ids = [...new Set(cardIds.filter(Boolean))]
  const monthList = [...new Set(months.filter(Boolean).map((m) => m.slice(0, 10)))]
  if (!ids.length || !monthList.length) return { ready: true, rows: [] }
  const rows: MonthAllowance[] = []
  for (let i = 0; i < ids.length; i += ALLOWANCE_CARDS_CHUNK) {
    let request = supabase
      .from('equipment_card_month_allowances')
      .select(ALLOWANCE_SELECT)
      .in('equipment_card_id', ids.slice(i, i + ALLOWANCE_CARDS_CHUNK))
      .in('month', monthList)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .limit(ALLOWANCE_READ_LIMIT)
    if (signal) request = request.abortSignal(signal)
    const result = await request
    if (result.error && isAllowanceMissing(result.error))
      return { ready: false, rows: [] }
    for (const row of unwrapRows<{
      id: string
      equipment_card_id: string
      month: string
      name: string
      amount: number | string
    }>(result))
      rows.push({
        id: row.id,
        cardId: row.equipment_card_id,
        month: row.month.slice(0, 10),
        name: row.name,
        amount: Number(row.amount),
      })
  }
  return { ready: true, rows }
}

/** The allowance names used before, most used first, containing `search`
 *  (`card_month_allowance_names`, at most 20). Empty before 0296. Throws on
 *  any other failure. */
export async function fetchAllowanceNames(
  search: string,
  signal?: AbortSignal,
): Promise<string[]> {
  let request = supabase.rpc('card_month_allowance_names', {
    p_search: search.trim() || null,
  })
  if (signal) request = request.abortSignal(signal)
  const result = await request
  if (result.error && isAllowanceMissing(result.error)) return []
  return unwrapRows<{ name: string }>(result)
    .map((row) => row.name)
    .slice(0, ALLOWANCE_NAME_SUGGESTIONS)
}

/** `add_card_month_allowance` (hours.manage): returns the new id. */
export async function addMonthAllowance(input: {
  cardId: string
  month: string
  name: string
  amount: number
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('add_card_month_allowance', {
      p_card_id: input.cardId,
      p_month: input.month.slice(0, 10),
      p_name: input.name,
      p_amount: input.amount,
    }),
  )
}

/** `update_card_month_allowance` (hours.manage). */
export async function updateMonthAllowance(input: {
  id: string
  name: string
  amount: number
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_card_month_allowance', {
      p_allowance_id: input.id,
      p_name: input.name,
      p_amount: input.amount,
    }),
  )
}

/** `delete_card_month_allowance` (hours.manage). */
export async function deleteMonthAllowance(id: string): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('delete_card_month_allowance', { p_allowance_id: id }),
  )
}

/** A frozen allowance of a sales invoice line (`sales_invoice_line_allowances`). */
export interface InvoiceLineAllowance {
  id: string
  lineId: string
  name: string
  amount: number
}

/** The frozen allowances of a sales invoice, by line, in their order.
 *  Empty before 0296; throws on any other failure. */
export async function fetchInvoiceLineAllowances(
  invoiceId: string,
  signal?: AbortSignal,
): Promise<Map<string, InvoiceLineAllowance[]>> {
  const byLine = new Map<string, InvoiceLineAllowance[]>()
  let request = supabase
    .from('sales_invoice_line_allowances')
    .select('id,invoice_line_id,name,amount,sort')
    .eq('invoice_id', invoiceId)
    .order('invoice_line_id', { ascending: true })
    .order('sort', { ascending: true })
    .limit(ALLOWANCE_READ_LIMIT)
  if (signal) request = request.abortSignal(signal)
  const result = await request
  if (result.error && isAllowanceMissing(result.error)) return byLine
  for (const row of unwrapRows<{
    id: string
    invoice_line_id: string
    name: string
    amount: number | string
  }>(result)) {
    const item = {
      id: row.id,
      lineId: row.invoice_line_id,
      name: row.name,
      amount: Number(row.amount),
    }
    const list = byLine.get(row.invoice_line_id)
    if (list) list.push(item)
    else byLine.set(row.invoice_line_id, [item])
  }
  return byLine
}
