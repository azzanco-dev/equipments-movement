/**
 * The equipment list's filters beside the search (owner 2026-11-28, approved
 * in Figma «نموذج 4 صف كامل» and on the local preview): the pure mapping
 * between the row of controls and the unified list state of
 * `equipmentListConfig` (filters, sort, URL). No React here, so the rules can
 * be tested on their own.
 */
import type { ListFilter } from '@/components/data-list/types'
import type { OwnershipStatus } from '@/lib/types'

// ---------------------------------------------------------------- the owner
export const OWNER_FILTER_KEY = 'ownership_status'
export const EXTERNAL_OWNER: OwnershipStatus = 'external_supplier'
export const LIST_OWNERS: readonly OwnershipStatus[] = [
  'alazani',
  'takween',
  'third_party_f',
  'third_party_partnership_b',
  'external_supplier',
]

// ---------------------------------------------------------- the supplier
/** `equipment.lessor_id`, offered only while «مالك اخر» is picked. */
export const SUPPLIER_FILTER_KEY = 'lessor_id'

// ------------------------------------------------------- the asset status
export const STATUS_FILTER_KEY = 'status'
export type AssetStatusChoice = 'all' | 'active' | 'sold' | 'rental_ended'
export const ASSET_STATUS_CHOICES: readonly AssetStatusChoice[] = [
  'all',
  'active',
  'sold',
  'rental_ended',
]
/** A fresh visit lists the active units (a visible, removable default). */
export const DEFAULT_STATUS_FILTER: ListFilter = {
  id: 'default-status-active',
  field: STATUS_FILTER_KEY,
  operator: 'eq',
  value: 'active',
}

// ------------------------------------------- the role «مسؤول المعدات»
/**
 * Owner 2026-12-21: «اضف فلتر افتراضي لصفحة المعدات لدور مسؤول المعدات
 * ويكون على العزاني F B فقط». A user whose assigned role is
 * `equipment_officer` («مسؤول المعدات», seeded by 0126) opens the list on
 * these three owners, beside the active status. It is a default, not a
 * restriction: the drivers list's way (`listFilterState.ts`) — it applies
 * only without a `filters` URL parameter, shows in the owner select, and once
 * changed the URL keeps the user's own list. Any other role, an unknown one,
 * a missing one or a failed role load gets no owner default.
 */
export const EQUIPMENT_OFFICER_ROLE = 'equipment_officer'
export const EQUIPMENT_OFFICER_OWNERS: readonly OwnershipStatus[] = [
  'alazani',
  'third_party_f',
  'third_party_partnership_b',
]
export const DEFAULT_OFFICER_OWNER_FILTER: ListFilter = {
  id: 'default-owner-equipment-officer',
  field: OWNER_FILTER_KEY,
  operator: 'in',
  value: EQUIPMENT_OFFICER_OWNERS.join(','),
}

/** A fresh visit's filters for the signed-in user's role key. */
export function equipmentListDefaultFilters(
  roleKey: string | null | undefined,
): ListFilter[] {
  return roleKey === EQUIPMENT_OFFICER_ROLE
    ? [DEFAULT_OFFICER_OWNER_FILTER, DEFAULT_STATUS_FILTER]
    : [DEFAULT_STATUS_FILTER]
}

// ---------------------------------------------------------------- «جديدة»
export const NEW_FILTER_KEY = 'equipment_is_new'

// --------------------------------------------------- the operational state
export const STATE_FILTER_KEY = 'equipment_state'
export type StateChoice =
  'site' | 'maintenance' | 'parking' | 'out' | 'available'
/** One choice of the state select = these derived states (a workshop entry
 *  without a purpose counts with maintenance, as in the approved preview). */
export const STATE_CHOICE_VALUES: Readonly<
  Record<StateChoice, readonly string[]>
> = {
  site: ['working'],
  maintenance: ['maintenance', 'unclassified'],
  parking: ['parking'],
  out: ['out_of_service'],
  available: ['available'],
}
export const STATE_CHOICES = Object.keys(STATE_CHOICE_VALUES) as StateChoice[]

// ------------------------------------------------------------------ values
export interface EquipmentListFilterValues {
  owners: OwnershipStatus[]
  suppliers: string[]
  status: AssetStatusChoice
  state: StateChoice | null
  isNew: boolean
}

const valuesOf = (filter: ListFilter | undefined): string[] =>
  filter
    ? filter.value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : []

const find = (filters: readonly ListFilter[], field: string) =>
  filters.find((filter) => filter.field === field)

/** The controls' values for the list's filters (unknown shapes read empty). */
export function readEquipmentListFilters(
  filters: readonly ListFilter[],
): EquipmentListFilterValues {
  const owner = find(filters, OWNER_FILTER_KEY)
  const owners =
    owner && (owner.operator === 'in' || owner.operator === 'eq')
      ? (valuesOf(owner).filter((value) =>
          LIST_OWNERS.includes(value as OwnershipStatus),
        ) as OwnershipStatus[])
      : []
  const supplier = find(filters, SUPPLIER_FILTER_KEY)
  const suppliers =
    supplier && supplier.operator === 'in' ? valuesOf(supplier) : []
  const statusFilter = find(filters, STATUS_FILTER_KEY)
  const status: AssetStatusChoice =
    statusFilter &&
    statusFilter.operator === 'eq' &&
    ASSET_STATUS_CHOICES.includes(statusFilter.value as AssetStatusChoice)
      ? (statusFilter.value as AssetStatusChoice)
      : 'all'
  const stateFilter = find(filters, STATE_FILTER_KEY)
  return {
    owners,
    suppliers,
    status,
    state: stateFilter ? stateChoiceOf(stateFilter) : null,
    isNew: find(filters, NEW_FILTER_KEY)?.value === 'true',
  }
}

/** The choice a state filter stands for, or null when it is another shape. */
export function stateChoiceOf(filter: ListFilter): StateChoice | null {
  if (filter.operator !== 'in' && filter.operator !== 'eq') return null
  const picked = [...valuesOf(filter)].sort().join(',')
  return (
    STATE_CHOICES.find(
      (choice) => [...STATE_CHOICE_VALUES[choice]].sort().join(',') === picked,
    ) ?? null
  )
}

/** The list's filters for the controls' values. The supplier lives only
 *  while «مالك اخر» is picked; «الكل» of the asset status is no filter. */
export function writeEquipmentListFilters(
  values: EquipmentListFilterValues,
): ListFilter[] {
  const out: ListFilter[] = []
  if (values.owners.length)
    out.push({
      id: OWNER_FILTER_KEY,
      field: OWNER_FILTER_KEY,
      operator: 'in',
      value: values.owners.join(','),
    })
  if (values.state)
    out.push({
      id: STATE_FILTER_KEY,
      field: STATE_FILTER_KEY,
      operator: 'in',
      value: STATE_CHOICE_VALUES[values.state].join(','),
    })
  if (values.owners.includes(EXTERNAL_OWNER) && values.suppliers.length)
    out.push({
      id: SUPPLIER_FILTER_KEY,
      field: SUPPLIER_FILTER_KEY,
      operator: 'in',
      value: values.suppliers.join(','),
    })
  if (values.status !== 'all')
    out.push({
      id: STATUS_FILTER_KEY,
      field: STATUS_FILTER_KEY,
      operator: 'eq',
      value: values.status,
    })
  if (values.isNew)
    out.push({
      id: NEW_FILTER_KEY,
      field: NEW_FILTER_KEY,
      operator: 'eq',
      value: 'true',
    })
  return out
}

/** Whether anything differs from a fresh visit (the clear button shows);
 *  `freshOwners` are the owners of the user's default (none but for
 *  «مسؤول المعدات»), compared as a set. */
export function equipmentListFiltersActive(
  values: EquipmentListFilterValues,
  freshOwners: readonly OwnershipStatus[] = [],
): boolean {
  const sameOwners =
    values.owners.length === freshOwners.length &&
    freshOwners.every((owner) => values.owners.includes(owner))
  return (
    !sameOwners ||
    values.suppliers.length > 0 ||
    values.status !== 'active' ||
    values.state !== null ||
    values.isNew
  )
}

/** The same filters without the operational state: the base of the state
 *  select's counts. */
export function withoutStateFilter(
  filters: readonly ListFilter[],
): ListFilter[] {
  return filters.filter((filter) => filter.field !== STATE_FILTER_KEY)
}

// -------------------------------------------------------------------- sort
/** The sort fields of the site's sort menu, ascending or descending (owner
 *  2026-11-29: «رقم المعدة, نوع المعدة, الاحدث, الاقدم, اخر تعديل», then
 *  «سويها زي السورت الي في الموقع, فيه تنازلي وتصاعدي»: «الاحدث» is the
 *  date added descending, «الاقدم» the same ascending). Every key is in
 *  `equipmentListConfig.sortableFields`. */
export const EQUIPMENT_SORT_FIELDS = [
  'code',
  'type',
  'created_at',
  'updated_at',
] as const
export type EquipmentSortField = (typeof EQUIPMENT_SORT_FIELDS)[number]

// --------------------------------------------------------- the old ?edit=
/** `/equipment?edit=<id>` (the dialog of before) now opens the edit page. */
export function equipmentEditHref(id: string): string {
  return `/equipment/${encodeURIComponent(id)}/edit`
}
