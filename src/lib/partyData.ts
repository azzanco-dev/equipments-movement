import { supabase } from '@/lib/supabase'
import {
  CUSTOMER_NUMBER_COLUMN,
  customerNumberColumnMissing,
} from '@/lib/partyFields'
import type { TakenPartyNumbers } from '@/lib/partyImport'

/**
 * The tax numbers and CRs of a file that a stored supplier or client
 * already carries (EM-260, 0175), read for the import's duplicate check:
 * two bounded `in` reads on the partial unique indexes, never the whole
 * table. Throws on a failed read so the dialog shows its import error.
 */
export async function fetchTakenPartyNumbers(
  table: 'lessors' | 'companies',
  numbers: { tax_number: string[]; commercial_register: string[] },
): Promise<TakenPartyNumbers> {
  const taken: TakenPartyNumbers = {
    tax_number: new Set(),
    commercial_register: new Set(),
  }
  for (const field of ['tax_number', 'commercial_register'] as const) {
    const values = numbers[field]
    // PostgREST URLs stay short: 100 values per read.
    for (let i = 0; i < values.length; i += 100) {
      const { data, error } = await supabase
        .from(table)
        .select(field)
        .in(field, values.slice(i, i + 100))
      if (error) throw error
      for (const row of (data ?? []) as Record<string, string | null>[]) {
        const value = row[field]
        if (value) taken[field].add(value)
      }
    }
  }
  return taken
}

/** Rows per request (PostgREST answers 1000 at most). */
const CUSTOMER_NUMBERS_PAGE = 500

/**
 * «رقم العميل» (0315) by client id, of every client that has one. Empty
 * while 0315 is not applied; throws on any other failed read.
 */
export async function fetchCustomerNumbers(
  signal?: AbortSignal,
): Promise<Map<string, string>> {
  const numbers = new Map<string, string>()
  for (let from = 0; ; from += CUSTOMER_NUMBERS_PAGE) {
    let request = supabase
      .from('companies')
      .select(`id,${CUSTOMER_NUMBER_COLUMN}`)
      .not(CUSTOMER_NUMBER_COLUMN, 'is', null)
      .order('id', { ascending: true })
      .range(from, from + CUSTOMER_NUMBERS_PAGE - 1)
    if (signal) request = request.abortSignal(signal)
    const { data, error } = await request
    if (customerNumberColumnMissing(error)) return new Map()
    if (error) throw error
    const page =
      (data as unknown as { id: string; customer_number: string }[] | null) ?? []
    for (const row of page) numbers.set(row.id, row.customer_number)
    if (page.length < CUSTOMER_NUMBERS_PAGE) return numbers
  }
}
