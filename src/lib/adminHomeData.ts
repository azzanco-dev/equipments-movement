/**
 * The only place the admin home talks to PostgreSQL.
 *
 * Every section calls one database function (migrations 0094 / 0095 / 0101 /
 * 0107), or one narrow read of a security_invoker view or table, and gets a
 * parsed, typed result back, so no component ever sees a raw
 * PostgREST row and no raw PostgreSQL error text can reach the interface: each
 * loader throws a plain `Error` and the section renders its own translated
 * failure with a retry.
 *
 * The paginated tables (the fleet mini tables, availability by type) take a
 * page descriptor rather than a limit: pages are 1-based here and in the
 * pagination control, and `pageOffset` (in `adminHomeStats`) is the single
 * place that turns one into the database's 0-based OFFSET.
 */
import { saudiDayEnd, saudiDayStart } from '@/lib/saudiTime'
import { supabase } from '@/lib/supabase'
import type { OpenProjectVisit } from '@/lib/adminHomeV2'
import {
  fleetEquipmentRpcArgs,
  fleetOwnerArgument,
  homeOwnerArgument,
  pageOffset,
  ownerFilterArgument,
  parseAvailabilityCategoryPage,
  parseCategoryTypeRows,
  parseDailySeries,
  parseFleetState,
  parseFleetEquipmentPage,
  parseOwnerStateMatrix,
  parseYearlySeries,
  type AdminHomeOwner,
  type AdminHomePage,
  type AvailabilityCategoryRow,
  type CategoryTypeRow,
  type DailyMovementCount,
  type FleetEquipmentRow,
  type FleetListState,
  type FleetSortKey,
  type FleetState,
  type OwnerStateMatrix,
  type WorkshopPurposeFilter,
  type YearlyMovementCount,
} from '@/lib/adminHomeStats'

/** What a paginated section asks for. `owners` that is `null` or empty means
 *  the three home owners (`homeOwnerArgument`); it never means every owner. */
export interface AdminHomePageRequest {
  owners: string[] | null
  /** 1-based, like the pagination control. */
  page: number
  pageSize: number
}

/** The database caps a search term itself; this only keeps a pathological
 *  value out of the request and turns "nothing typed" into no search. */
function searchArgument(search: string | null | undefined): string | null {
  const term = (search ?? '').trim().slice(0, 80)
  return term === '' ? null : term
}

/**
 * Raw PostgreSQL / PostgREST messages must never reach the user, so the
 * details stay in the console for an admin debugging a page and the caller
 * only learns that the section failed.
 */
function fail(section: string, error: unknown): never {
  // A request cancelled by its own AbortController (filter change, unmount,
  // React's development double-effect) is not a failure worth logging; the
  // hook already ignores the rejection for an aborted signal.
  if (!isAbortError(error)) {
    console.error(`admin home: ${section} failed`, error)
  }
  throw new Error(section)
}

function isAbortError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as {
    name?: unknown
    code?: unknown
    message?: unknown
  }
  return (
    candidate.name === 'AbortError' ||
    candidate.code === 20 ||
    candidate.code === '20' ||
    (typeof candidate.message === 'string' &&
      candidate.message.startsWith('AbortError'))
  )
}

export async function fetchFleetState(
  owners: AdminHomeOwner[],
  signal: AbortSignal,
): Promise<FleetState> {
  const { data, error } = await supabase
    .rpc('get_admin_fleet_state', { p_owners: fleetOwnerArgument(owners) })
    .abortSignal(signal)
  if (error) fail('fleetState', error)
  return parseFleetState(data)
}

/**
 * One page of the active equipment in one fleet state (migration 0107):
 * inside a site, in the workshop (optionally one purpose chip), or available
 * (the latest movement is an exit, or it never moved). The total is the
 * database's `count(*) OVER ()`, so the page count is right even on the last
 * page. `sort` (wave 16, migration 0121) is sent as `p_sort` only when it is
 * an allowlisted, non-default order.
 */
export async function fetchFleetEquipment(
  params: AdminHomePageRequest & {
    state: FleetListState
    /** Only with `workshop`; `all` sends no purpose filter. */
    purpose?: WorkshopPurposeFilter
    /** `null` or absent: the default order (latest movement first). */
    sort?: FleetSortKey | null
  },
  signal: AbortSignal,
): Promise<AdminHomePage<FleetEquipmentRow>> {
  const { data, error } = await supabase
    .rpc('get_admin_fleet_equipment', fleetEquipmentRpcArgs(params))
    .abortSignal(signal)
  if (error) fail('fleetEquipment', error)
  return parseFleetEquipmentPage(data)
}

/**
 * The recorder name of a handful of movements (the foreman of an available
 * unit's last site exit), from `movement_log_search` (security_invoker, so RLS
 * decides). One request limited to the given ids, selecting only id and name.
 * Never throws: a failed lookup returns an empty map and the caller shows "—".
 */
export async function fetchMovementRecorderNames(
  movementIds: ReadonlyArray<string>,
  signal: AbortSignal,
): Promise<Map<string, string>> {
  const names = new Map<string, string>()
  const ids = Array.from(new Set(movementIds.filter(Boolean)))
  if (ids.length === 0) return names
  try {
    const { data, error } = await supabase
      .from('movement_log_search')
      .select('id, supervisor_name')
      .in('id', ids)
      .abortSignal(signal)
    if (error) return names
    for (const row of (data ?? []) as Array<{
      id?: string | null
      supervisor_name?: string | null
    }>) {
      if (row.id && row.supervisor_name) names.set(row.id, row.supervisor_name)
    }
  } catch {
    // The foreman column is secondary; the table must still render.
  }
  return names
}

/**
 * One page of «التوفر حسب التصنيف» (0274): per equipment category, the
 * active units of the chosen owners. Unlike the other home blocks the owners
 * are any of the five (owner 2026-12-22, «اضف للفلتر تكوين والملاك
 * الاخرين») and an empty selection is every owner (`ownerFilterArgument`).
 * The search (category or type name) is the database's.
 */
export async function fetchAvailabilityByCategory(
  params: AdminHomePageRequest & { search: string | null },
  signal: AbortSignal,
): Promise<AdminHomePage<AvailabilityCategoryRow>> {
  const { data, error } = await supabase
    .rpc('get_admin_availability_by_category', {
      p_owners: ownerFilterArgument(params.owners),
      p_search: searchArgument(params.search),
      p_limit: params.pageSize,
      p_offset: pageOffset(params.page, params.pageSize),
    })
    .abortSignal(signal)
  if (error) fail('availability', error)
  return parseAvailabilityCategoryPage(data)
}

/**
 * The types of one category row when it opens (0275), with their counts,
 * largest first; they sum to the row. `categoryId` null is «بدون تصنيف».
 */
export async function fetchCategoryTypes(
  params: {
    categoryId: string | null
    owners: string[] | null
    search: string | null
  },
  signal: AbortSignal,
): Promise<CategoryTypeRow[]> {
  const { data, error } = await supabase
    .rpc('get_admin_category_types', {
      p_category_id: params.categoryId,
      p_owners: ownerFilterArgument(params.owners),
      p_search: searchArgument(params.search),
    })
    .abortSignal(signal)
  if (error) fail('availability', error)
  return parseCategoryTypeRows(data)
}

export async function fetchEntriesSeries(
  fromKey: string,
  toKey: string,
  owners: AdminHomeOwner[],
  context: 'site' | 'workshop' | null,
  signal: AbortSignal,
): Promise<DailyMovementCount[]> {
  const { data, error } = await supabase
    .rpc('get_admin_entries_series', {
      // Saudi day bounds (UTC+03:00), never the browser's midnight.
      p_from: saudiDayStart(fromKey),
      p_to: saudiDayEnd(toKey),
      p_owners: homeOwnerArgument(owners),
      p_context: context,
    })
    .abortSignal(signal)
  if (error) fail('entriesSeries', error)
  return parseDailySeries(data)
}

/**
 * The سنة view. It is a separate database function rather than a longer daily
 * range because five years of days is far past the 400-day cap
 * `get_admin_entries_series` enforces, and raising that cap would hand every
 * caller an unbounded payload.
 */
export async function fetchEntriesYearly(
  years: number,
  owners: AdminHomeOwner[],
  context: 'site' | 'workshop' | null,
  signal: AbortSignal,
): Promise<YearlyMovementCount[]> {
  const { data, error } = await supabase
    .rpc('get_admin_entries_yearly', {
      p_years: years,
      p_owners: homeOwnerArgument(owners),
      p_context: context,
    })
    .abortSignal(signal)
  if (error) fail('entriesYearly', error)
  return parseYearlySeries(data)
}

/**
 * «يحتاج انتباهك» › «اوامر شراء موردين بانتظار الاعتماد»: the draft supplier
 * POs with every line priced, in ONE pass (0280
 * `supplier_pos_awaiting_approval_count`, owner 2026-12-23 «ابدأ
 * بالرئيسية»). It replaced a head count filtered by the computed column
 * `unpriced_count = 0`, which ran once per draft PO (about 0.9 ms each); the
 * number is the same. While the function is not in the database yet
 * (PGRST202: the owner's local site before the apply) the old head count
 * answers. Throws on a failed read, never reads it as zero.
 */
export async function fetchAwaitingApprovalCount(
  signal: AbortSignal,
): Promise<number> {
  const { data, error } = await supabase
    .rpc('supplier_pos_awaiting_approval_count')
    .abortSignal(signal)
  if (!error) return typeof data === 'number' ? data : Number(data ?? 0)
  if ((error as { code?: string }).code !== 'PGRST202')
    fail('awaitingApproval', error)
  const { count, error: countError } = await supabase
    .from('supplier_pos')
    .select('id', { count: 'exact', head: true })
    .eq('approval_status', 'draft')
    .eq('unpriced_count', 0)
    .abortSignal(signal)
  if (countError) fail('awaitingApproval', countError)
  return count ?? 0
}

/** The same snapshot over EVERY owner (`p_owners` NULL), for the owner
 *  totals cards (owner 2026-10-29), not limited to the home's three; or over
 *  the given owners («حالات المتبقي»'s filter; empty = every owner). */
export async function fetchAllOwnersStateMatrix(
  signal: AbortSignal,
  owners: readonly AdminHomeOwner[] = [],
): Promise<OwnerStateMatrix> {
  const { data, error } = await supabase
    .rpc('get_admin_owner_state_matrix', {
      p_owners: owners.length ? [...owners] : null,
    })
    .abortSignal(signal)
  if (error) fail('ownerStateMatrix', error)
  return parseOwnerStateMatrix(data)
}

/** One unit of «حالات المتبقي»'s Excel export (owner 2026-10-29: «تصدير
 *  اكسل، الاعمدة بيانات المعدة، تاريخ الدخول، والحالة»). */
export interface RestUnitRow {
  id: string
  code: string
  type: string
  owner: string
  /** A `FLEET_STATES` value other than `inside_site`. */
  state: string
  /** The latest movement: the workshop entry, or the exit that made the
   *  unit available; null for a unit that never moved. */
  since: string | null
  plate: string | null
  chassis: string | null
  lessor: string | null
}

/**
 * One page of the active units outside a project (`admin_equipment_state`,
 * security_invoker), of the given owners (empty = every owner), by state then
 * code, with the plate, chassis and supplier added from `equipment` for those
 * ids only. Throws on a failed read; never loads a whole table at once.
 */
export async function fetchRestUnitsPage(
  owners: readonly AdminHomeOwner[],
  page: number,
  pageSize: number,
  signal: AbortSignal,
): Promise<{ rows: RestUnitRow[]; total: number }> {
  let query = supabase
    .from('admin_equipment_state')
    .select('id,code,type,ownership_status,state,last_movement_at', {
      count: 'exact',
    })
    .eq('is_active', true)
    .eq('status', 'active')
    .neq('state', 'inside_site')
    .order('state')
    .order('code')
    .range((page - 1) * pageSize, page * pageSize - 1)
    .abortSignal(signal)
  if (owners.length) query = query.in('ownership_status', [...owners])
  const { data, count, error } = await query
  if (error) fail('restUnits', error)
  const base = (data ?? []) as {
    id: string
    code: string
    type: string
    ownership_status: string
    state: string
    last_movement_at: string | null
  }[]
  const details = new Map<
    string,
    { plate: string | null; chassis: string | null; lessor: string | null }
  >()
  if (base.length) {
    const { data: units, error: unitsError } = await supabase
      .from('equipment')
      .select('id,plate_number,chassis_number,lessor:lessors(name)')
      .in(
        'id',
        base.map((row) => row.id),
      )
      .abortSignal(signal)
    if (unitsError) fail('restUnits', unitsError)
    for (const unit of (units ?? []) as unknown as {
      id: string
      plate_number: string | null
      chassis_number: string | null
      lessor: { name: string | null } | null
    }[])
      details.set(unit.id, {
        plate: unit.plate_number,
        chassis: unit.chassis_number,
        lessor: unit.lessor?.name ?? null,
      })
  }
  return {
    total: count ?? 0,
    rows: base.map((row) => ({
      id: row.id,
      code: row.code,
      type: row.type,
      owner: row.ownership_status,
      state: row.state,
      since: row.last_movement_at,
      plate: details.get(row.id)?.plate ?? null,
      chassis: details.get(row.id)?.chassis ?? null,
      lessor: details.get(row.id)?.lessor ?? null,
    })),
  }
}

/** The read cap of the open project visits. The open visits are at most one
 *  per unit of the fleet, so the cap is never reached in practice; when it
 *  is, the card says the figures are partial. */
export const OPEN_PROJECT_VISITS_CAP = 2000

/**
 * «المشاريع الاكثر معدات» (owner 2026-11-09): the open project visits of
 * `movement_visits` (RLS of the movements), only the project columns, in ONE
 * bounded read; `topProjects` groups them.
 */
export async function fetchOpenProjectVisits(
  signal: AbortSignal,
): Promise<{ rows: OpenProjectVisit[]; capped: boolean }> {
  const { data, error } = await supabase
    .from('movement_visits')
    .select('entry_id, project_id, project_name_ar, project_name_en')
    .eq('movement_context', 'site')
    .eq('is_open', true)
    .order('entry_id')
    .limit(OPEN_PROJECT_VISITS_CAP)
    .abortSignal(signal)
  if (error) fail('openProjectVisits', error)
  const rows = (data ?? []) as {
    project_id: string | null
    project_name_ar: string | null
    project_name_en: string | null
  }[]
  return {
    capped: rows.length >= OPEN_PROJECT_VISITS_CAP,
    rows: rows.map((row) => ({
      projectId: row.project_id,
      nameAr: row.project_name_ar,
      nameEn: row.project_name_en,
    })),
  }
}

/** One row of «اخر الحركات». */
export interface LatestMovementRow {
  id: string
  type: 'entry' | 'exit'
  context: 'site' | 'workshop'
  recordedAt: string
  code: string
  equipmentType: string | null
  driverFullName: string | null
  driverName: string | null
  projectNameAr: string | null
  projectNameEn: string | null
}

/** Rows of «اخر الحركات». */
export const LATEST_MOVEMENTS_LIMIT = 7

/**
 * The latest movements (`movement_log_search`, RLS of the movements), in the
 * log's deterministic order: newest `recorded_at`, then `id`.
 */
export async function fetchLatestMovements(
  signal: AbortSignal,
  limit = LATEST_MOVEMENTS_LIMIT,
): Promise<LatestMovementRow[]> {
  const { data, error } = await supabase
    .from('movement_log_search')
    .select(
      'id, movement_type, movement_context, recorded_at, equipment_code, equipment_type, driver_full_name, driver_name, project_name_ar, project_name_en',
    )
    .order('recorded_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(limit)
    .abortSignal(signal)
  if (error) fail('latestMovements', error)
  return (
    (data ?? []) as {
      id: string
      movement_type: 'entry' | 'exit'
      movement_context: 'site' | 'workshop'
      recorded_at: string
      equipment_code: string | null
      equipment_type: string | null
      driver_full_name: string | null
      driver_name: string | null
      project_name_ar: string | null
      project_name_en: string | null
    }[]
  ).map((row) => ({
    id: row.id,
    type: row.movement_type,
    context: row.movement_context,
    recordedAt: row.recorded_at,
    code: row.equipment_code ?? '—',
    equipmentType: row.equipment_type,
    driverFullName: row.driver_full_name,
    driverName: row.driver_name,
    projectNameAr: row.project_name_ar,
    projectNameEn: row.project_name_en,
  }))
}

/**
 * Open workshop visits «خارج الخدمة» that entered before `cutoff` (a Saudi
 * day), for the chosen owners (empty = every owner): the line under «الورشة
 * حسب الغرض». The same rule as the «يحتاج انتباهك» item.
 */
export async function fetchLongOutOfServiceCount(
  cutoff: string,
  owners: readonly AdminHomeOwner[],
  signal: AbortSignal,
): Promise<number> {
  let query = supabase
    .from('movement_visits')
    .select('entry_id', { count: 'exact', head: true })
    .eq('movement_context', 'workshop')
    .eq('is_open', true)
    .eq('workshop_purpose', 'out_of_service')
    .lt('entry_at', cutoff)
    .abortSignal(signal)
  if (owners.length) query = query.in('equipment_ownership_status', [...owners])
  const { count, error } = await query
  if (error) fail('longOutOfService', error)
  return count ?? 0
}
