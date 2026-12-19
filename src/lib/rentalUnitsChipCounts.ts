import type { ListFilter } from '@/components/data-list/types'
import { EMPTY_FILTER_VALUE } from '@/lib/applyListFilters'
import {
  NO_RENTAL_UNITS_CHIP_COUNTS,
  type RentalUnitsChipCounts,
} from '@/lib/rentalContracts'
import { searchTermParts } from '@/lib/search'

/**
 * «عقود التاجير» › «حسب المعدات»: the chips' numbers in ONE read, 0257
 * `rental_units_chip_counts` (owner 2026-12-19, «ابدا في بطء حسب المعدات»),
 * instead of ten exact head counts over `sales_equipment_cards` per opening,
 * search or filter change. PURE: the arguments from the list state and the
 * split of the function's row; the call lives in `salesData.ts`.
 */

/** The four filters of `rentalUnitsListConfig` and their arguments. */
const FILTER_ARGS = {
  equipment_ownership_status: 'p_owner_classes',
  equipment_lessor_id: 'p_lessor_ids',
  company_id: 'p_company_ids',
  project_id: 'p_project_ids',
} as const

type FilterArg = (typeof FILTER_ARGS)[keyof typeof FILTER_ARGS]

export interface RentalUnitsChipCountArgs {
  p_search: string | null
  p_plate_digits: string | null
  p_owner_classes: (string | null)[] | null
  p_lessor_ids: (string | null)[] | null
  p_company_ids: (string | null)[] | null
  p_project_ids: (string | null)[] | null
}

/**
 * The function's arguments for the page's search and filters, reading them
 * exactly as the separate counts did (`buildSearchFilter` over
 * `rentalUnitsListConfig.searchFields`, then `applyListFilters` over its four
 * filter fields): the sanitised term and the compact plate digits; each «in»
 * filter's values split on commas, trimmed, with the «no value» option
 * (`EMPTY_FILTER_VALUE`) sent as a NULL element. A filter on another field is
 * ignored (as `applyListFilters` ignores it). `null` when the URL holds a
 * shape the function does not take (another operator, or the same field
 * twice): the caller then keeps the separate counts.
 */
export function rentalUnitsChipCountArgs(
  search: string,
  filters: readonly ListFilter[],
): RentalUnitsChipCountArgs | null {
  const term = searchTermParts(search)
  const args: RentalUnitsChipCountArgs = {
    p_search: term ? term.term : null,
    p_plate_digits: term ? term.plateDigits : null,
    p_owner_classes: null,
    p_lessor_ids: null,
    p_company_ids: null,
    p_project_ids: null,
  }
  const seen = new Set<FilterArg>()
  for (const filter of filters) {
    if (!Object.prototype.hasOwnProperty.call(FILTER_ARGS, filter.field)) continue
    const arg = FILTER_ARGS[filter.field as keyof typeof FILTER_ARGS]
    // `applyListFilters` skips an empty value (but for is_set / is_not_set).
    if (
      !filter.value &&
      filter.operator !== 'is_set' &&
      filter.operator !== 'is_not_set'
    )
      continue
    if (filter.operator !== 'in' || seen.has(arg)) return null
    seen.add(arg)
    args[arg] = filter.value
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean)
      .map((value) => (value === EMPTY_FILTER_VALUE ? null : value))
  }
  return args
}

/** The row of `rental_units_chip_counts`. */
export interface RentalUnitsChipSummaryRow {
  all_count: number | null
  no_client_price: number | null
  no_supplier_price: number | null
  pending: number | null
  approved: number | null
  no_contract_all_count: number | null
  no_contract_no_client_price: number | null
  no_contract_no_supplier_price: number | null
  no_contract_pending: number | null
  no_contract_approved: number | null
}

/** Both sets of chip numbers: under no toggle (`all`) and with «بدون عقد
 *  تاجير» (`noContract`). A missing row or value is `null` (no number), never
 *  0. */
export interface RentalUnitsChipSummary {
  all: RentalUnitsChipCounts
  noContract: RentalUnitsChipCounts
}

const value = (input: number | null | undefined): number | null =>
  typeof input === 'number' && Number.isFinite(input) ? input : null

export function splitRentalUnitsChipSummary(
  row: RentalUnitsChipSummaryRow | null | undefined,
): RentalUnitsChipSummary {
  if (!row)
    return {
      all: NO_RENTAL_UNITS_CHIP_COUNTS,
      noContract: NO_RENTAL_UNITS_CHIP_COUNTS,
    }
  return {
    all: {
      all: value(row.all_count),
      no_client_price: value(row.no_client_price),
      no_supplier_price: value(row.no_supplier_price),
      pending: value(row.pending),
      approved: value(row.approved),
    },
    noContract: {
      all: value(row.no_contract_all_count),
      no_client_price: value(row.no_contract_no_client_price),
      no_supplier_price: value(row.no_contract_no_supplier_price),
      pending: value(row.no_contract_pending),
      approved: value(row.no_contract_approved),
    },
  }
}
