import type { ListFilter } from '@/components/data-list/types'

/**
 * The equipment list's state filter and sort through the view
 * `equipment_state_rows` (migration 0281, owner 2026-12-23, «ابدأ
 * بالرئيسية»): the computed relationship `equipment_state_row(equipment)`
 * is embedded `!inner` and filtered / ordered by its `equipment_state`, so
 * PostgreSQL computes every unit's state in one plan instead of running the
 * computed field `equipment_state` once per unit for the page and again for
 * the count (695 ms against 18 ms for one page, measured 2026-12-23). The
 * rows and their order are the same: the view's state is the computed
 * field's rule word for word, under the same RLS (0248).
 */

/** The computed field the list's filter and sort are written with. */
export const STATE_FIELD = 'equipment_state'
/** The computed relationship of 0281. */
export const STATE_ROW = 'equipment_state_row'
/** The embed added to the list's select when the state filters or sorts. */
export const STATE_ROW_EMBED = `${STATE_ROW}!inner(${STATE_FIELD})`
/** The embedded column a filter targets. */
export const STATE_ROW_COLUMN = `${STATE_ROW}.${STATE_FIELD}`
/** The order key of a to-one embedded column. */
export const STATE_ROW_ORDER = `${STATE_ROW}(${STATE_FIELD})`

/** The operators the list's state filter offers (`listConfigs.ts`). */
const STATE_OPERATORS = new Set(['eq', 'neq', 'in', 'not_in'])

export interface EquipmentStatePlan {
  /** Filter and sort through the embed; false = the computed field as before. */
  viaStateRow: boolean
  /** The state filters to put on the embed (an empty value is skipped). */
  stateFilters: ListFilter[]
  /** Every other filter, for `applyListFilters` as before. */
  otherFilters: ListFilter[]
}

/**
 * Whether the list reads the state through the embed: when a state filter
 * applies or the sort is the state. A state filter with an operator the
 * select does not offer (only a hand-made URL) keeps the computed field, so
 * nothing about such a list changes.
 */
export function equipmentStatePlan(
  filters: readonly ListFilter[],
  sort: string,
  allowedFields: ReadonlySet<string>,
): EquipmentStatePlan {
  const stateFilters: ListFilter[] = []
  const otherFilters: ListFilter[] = []
  for (const filter of filters) {
    if (filter.field === STATE_FIELD && allowedFields.has(STATE_FIELD))
      stateFilters.push(filter)
    else otherFilters.push(filter)
  }
  const applied = stateFilters.filter((filter) => filter.value)
  if (applied.some((filter) => !STATE_OPERATORS.has(filter.operator)))
    return { viaStateRow: false, stateFilters: [], otherFilters: [...filters] }
  const viaStateRow = applied.length > 0 || sort === STATE_FIELD
  return viaStateRow
    ? { viaStateRow, stateFilters: applied, otherFilters }
    : { viaStateRow, stateFilters: [], otherFilters: [...filters] }
}

type StateQuery = {
  eq: (column: string, value: string) => StateQuery
  neq: (column: string, value: string) => StateQuery
  in: (column: string, values: string[]) => StateQuery
  not: (column: string, operator: string, value: string) => StateQuery
}

/**
 * The state filters on the embedded column, with the meaning
 * `applyListFilters` gives them on the computed field. The state is never
 * NULL (`equipment_state_from_presence` always answers), so the «no value»
 * option of an `in` list (its `or(is.null, ...)` there) matches nothing; kept
 * here as a literal value, it matches nothing too.
 */
export function applyStateRowFilters<T>(
  source: T,
  filters: readonly ListFilter[],
): T {
  let query = source as unknown as StateQuery
  for (const filter of filters) {
    if (!filter.value) continue
    const values = filter.value
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
    switch (filter.operator) {
      case 'eq':
        query = query.eq(STATE_ROW_COLUMN, filter.value)
        break
      case 'neq':
        query = query.neq(STATE_ROW_COLUMN, filter.value)
        break
      case 'in':
        query = query.in(STATE_ROW_COLUMN, values)
        break
      case 'not_in':
        query = query.not(STATE_ROW_COLUMN, 'in', `(${values.join(',')})`)
        break
    }
  }
  return query as unknown as T
}

/** PostgREST's answers while 0281 is not in the database yet: no such
 *  relationship (PGRST200) or an order it cannot parse (PGRST100). */
export function isMissingStateRow(error: unknown): boolean {
  const code = (error as { code?: string } | null)?.code
  return code === 'PGRST200' || code === 'PGRST100'
}
