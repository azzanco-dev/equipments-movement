import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { ListFilter } from '@/components/data-list/types'
import { applyListFilters } from '@/lib/applyListFilters'
import type { CompanyProjectSource } from '@/lib/companyProject'
import { rentalUnitsListConfig } from '@/lib/listConfigs'
import {
  type EquipmentCardRef,
  type NamedRef,
  PURCHASING_UNIT_SELECT,
  type RpcResult,
} from '@/lib/purchasingData'
import {
  monthStartOf,
  type CardMonthBatchItem,
  type CardPriceBatchItem,
  type CardPricingStatus,
  type ClientPoEventType,
  type ClientPoStatus,
  type EquipmentCardEventType,
  type SaleRateUnit,
} from '@/lib/sales'
import {
  NO_RENTAL_UNITS_CHIP_COUNTS,
  RENTAL_UNITS_CHIPS,
  applyRentalUnitsConditions,
  contractLineUpdateParams,
  rentalContractCreateParams,
  rentalContractUpdateParams,
  rentalLinkItemsPayload,
  rentalUnitsConditions,
  supplierPricesPayload,
  unitPricesPayload,
  type RentalContractFormValues,
  type RentalLinkItem,
  type RentalReferenceType,
  type RentalUnitsChip,
  type RentalUnitsChipCounts,
  type StoredRentalContract,
  type RentalShiftMode,
  rentalContractDisplayNumber,
  rentalShiftModeOf,
} from '@/lib/rentalContracts'
import {
  CARD_VISIT_LINES_SELECT,
  CARD_VISIT_MONTHS_SELECT,
  CARD_VISITS_LIMIT,
  sortCardVisits,
  type CardVisitLine,
  type CardVisitMonthMark,
} from '@/lib/cardVisits'
import { saudiDateKey, saudiDayStart } from '@/lib/saudiTime'
import { buildSearchFilter } from '@/lib/search'
import {
  rentalUnitsChipCountArgs,
  splitRentalUnitsChipSummary,
  type RentalUnitsChipSummary,
  type RentalUnitsChipSummaryRow,
} from '@/lib/rentalUnitsChipCounts'
import { recentVisitOrClause } from '@/lib/siteVisits'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import type { OwnershipStatus } from '@/lib/types'

/**
 * sales-screens — the DATA side of the sales phase-1 screens (migration
 * 0169): the rows the screens select, the five write functions they call
 * and the small derivations on top of them. Every read goes through
 * PostgREST with the signed-in user's token (RLS: `sales.view`; the
 * supplier side of a card needs `purchasing.view`), every write through the
 * SECURITY DEFINER functions of 0169 (RLS has no insert / update policy on
 * the sales tables), so the database stays authoritative. The pure labels
 * and the token → field mapping live in `src/lib/sales.ts`.
 *
 * Phase 2 («كروت التشغيل», migration 0172) adds, at the end: the rows of
 * `sales_card_months` / `sales_card_month_slots` and `equipment_card_events`,
 * the bounded reads of the batch screen and the three month functions.
 */

// --- Rows --------------------------------------------------------------------

/** `client_pos` with its embeds and, on the list, the line count. */
export interface ClientPoRow {
  id: string
  /** The reference number («الرقم المرجعي»): the client's own document
   *  number, as received; NULL = none (optional since 0227). Show
   *  `po_number ?? contract_number` (`rentalContractDisplayNumber`). */
  po_number: string | null
  /** 0227: the internal number (`RC260001`), set by the database. */
  contract_number: string
  company_id: string
  project_id: string
  issue_date: string
  expiry_date: string | null
  standard_hours: number
  status: ClientPoStatus
  closed_at: string | null
  closed_by: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  /** The computed column `unpriced_count(client_pos)`. */
  unpriced_count?: number | null
  company: NamedRef | null
  project: NamedRef | null
  /** PostgREST count embed: `client_po_equipment(count)`. */
  client_po_equipment?: { count: number }[] | null
}

/** `client_po_equipment` joined through its card. */
export interface ClientPoLineRow {
  id: string
  client_po_id: string
  equipment_card_id: string
  /** NULL while the sale price is still to be entered. */
  price: number | null
  rate_unit: SaleRateUnit
  standard_hours: number
  /** The contract quantity in the line's unit, or NULL (no ceiling). */
  quantity: number | null
  note: string | null
  created_at: string
  updated_at: string
  card: EquipmentCardRef | null
}

export interface ClientPoEventRow {
  id: string
  client_po_id: string
  event_type: ClientPoEventType
  payload: Record<string, unknown> | null
  actor_id: string | null
  /** The actor's name as it was when the event was written. */
  actor_name: string | null
  created_at: string
  /** Insertion order within one created_at. */
  seq?: number | null
}

/** One line of the equipment page's sales card: the line with its PO. */
export interface EquipmentSalesRow extends ClientPoLineRow {
  po: ClientPoRow | null
}

/**
 * One «كرت المعدة» with both sides (`sales_equipment_cards`): the unit, the
 * company and project, the entry it was created from (its visit; a card has
 * no period and no open / ended state since 0189), the client PO line (the
 * open PO's first, else the latest) and the supplier PO line (the line of
 * the card's latest supplier PO).
 */
export interface SalesEquipmentCardRow {
  card_id: string
  equipment_id: string
  company_id: string
  project_id: string
  rate_unit: string
  standard_hours: number
  note: string | null
  entry_log_id: string | null
  entry_at: string | null
  created_at: string
  updated_at: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  equipment_ownership_status: OwnershipStatus | null
  equipment_lessor_id: string | null
  equipment_lessor_name: string | null
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  client_line_id: string | null
  client_po_id: string | null
  /** The contract's reference, else its internal number (0227). */
  client_po_number: string | null
  /** 0227: the contract's internal number (`RC…`). */
  client_po_internal_number: string | null
  client_po_status: ClientPoStatus | null
  client_price: number | null
  client_rate_unit: SaleRateUnit | null
  client_standard_hours: number | null
  client_quantity: number | null
  has_client_po: boolean
  supplier_line_id: string | null
  supplier_po_id: string | null
  supplier_po_number: string | null
  supplier_price: number | null
  /** 0185: any of the four units (the purchasing type still names two). */
  supplier_rate_unit: SaleRateUnit | null
  has_supplier_po: boolean
  // 0174: the card's pricing approval.
  pricing_status: CardPricingStatus
  pricing_approved_at: string | null
  pricing_approved_by: string | null
  pricing_approved_by_name: string | null
  supplier_po_approval_status: string | null
  // 0223: the client price is the rental contract line's (legacy card price
  // only for a card with no contract line), never the legacy card_* columns.
  /** The card's price unit (purchasing's). */
  card_rate_unit: SaleRateUnit
  effective_client_price: number | null
  effective_client_price_unit: SaleRateUnit | null
  /** 'contract' | 'card' | null (no price anywhere). */
  client_price_source: 'contract' | 'card' | null
  effective_margin: number | null
  effective_margin_pct: number | null
  /** 0227: «ترقيم الشركة» of the card's entry movement; NULL when none. */
  contractor_equipment_code: string | null
  /** 0252: the site visits the card holds (1 for a supplier card; an
   *  Al-Azani card may hold several returns to the same company + project). */
  visits_count: number | null
}

/** The pricing columns of `sales_equipment_cards`: the approval (0174) and
 *  the 0223 EFFECTIVE client price, unit, source and margin. */
export const CARD_PRICING_COLUMNS =
  'pricing_status,pricing_approved_at,pricing_approved_by,pricing_approved_by_name,supplier_po_approval_status,card_rate_unit,effective_client_price,effective_client_price_unit,client_price_source,effective_margin,effective_margin_pct'

/** Every column of the view the cards list and the card page show. */
export const EQUIPMENT_CARDS_SELECT = `card_id,equipment_id,company_id,project_id,rate_unit,standard_hours,note,entry_log_id,entry_at,created_at,updated_at,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,equipment_lessor_id,equipment_lessor_name,company_name_ar,company_name_en,project_name_ar,project_name_en,client_line_id,client_po_id,client_po_number,client_po_status,client_price,client_rate_unit,client_standard_hours,client_quantity,has_client_po,supplier_line_id,supplier_po_id,supplier_po_number,supplier_price,supplier_rate_unit,has_supplier_po,${CARD_PRICING_COLUMNS},client_po_internal_number,contractor_equipment_code,visits_count`

/**
 * One wide card of «كروت المعدات», a page of «العمليات والتشغيل» (owner
 * 2026-12-06): the unit, the company and project, the visit (the entry and,
 * since 0189, the exit that closes it), the supplier PO, the rental contract
 * (the client PO) and — read only (owner «الاول», 2026-12-06) — the money the
 * view already serves: the card's client price («ايجار العميل») with its
 * unit, the supplier line's price with its unit, the margin and the pricing
 * status. Nothing is written from this page.
 */
export type OperationsCardRow = Pick<
  SalesEquipmentCardRow,
  | 'card_id'
  | 'equipment_id'
  | 'company_id'
  | 'project_id'
  | 'entry_at'
  | 'equipment_code'
  | 'equipment_type'
  | 'equipment_plate_number'
  | 'equipment_chassis_number'
  | 'equipment_ownership_status'
  | 'equipment_lessor_name'
  | 'company_name_ar'
  | 'company_name_en'
  | 'project_name_ar'
  | 'project_name_en'
  | 'client_po_id'
  | 'client_po_number'
  | 'client_po_internal_number'
  | 'has_client_po'
  | 'supplier_line_id'
  | 'supplier_po_id'
  | 'supplier_po_number'
  | 'supplier_rate_unit'
  | 'supplier_price'
  | 'card_rate_unit'
  | 'effective_client_price'
  | 'effective_client_price_unit'
  | 'effective_margin'
  | 'effective_margin_pct'
  | 'pricing_status'
  | 'contractor_equipment_code'
  | 'visits_count'
> & {
  /** 0189: the exit that closes the card's entry; NULL while inside. */
  exit_at: string | null
  /** The card's entry movement (2026-12-16: the movement-note mark). */
  entry_log_id?: string | null
}

/** Only what the wide card shows: the read-only money columns, with the
 *  0223 EFFECTIVE client price (contract line first). */
export const OPERATIONS_CARDS_SELECT =
  'card_id,equipment_id,company_id,project_id,entry_at,exit_at,entry_log_id,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,equipment_lessor_name,company_name_ar,company_name_en,project_name_ar,project_name_en,client_po_id,client_po_number,has_client_po,supplier_line_id,supplier_po_id,supplier_po_number,supplier_rate_unit,supplier_price,card_rate_unit,effective_client_price,effective_client_price_unit,effective_margin,effective_margin_pct,pricing_status,client_po_internal_number,contractor_equipment_code,visits_count'

/** The movement facts of a card's entry (`movement_visits`). */
export interface CardVisitRow {
  entry_id: string
  exit_id: string | null
  entry_at: string
  exit_at: string | null
  is_open: boolean
  entry_supervisor_name: string | null
  driver_full_name: string | null
  driver_name: string | null
}

export const CARD_VISIT_SELECT =
  'entry_id,exit_id,entry_at,exit_at,is_open,entry_supervisor_name,driver_full_name,driver_name'

// --- Selects -----------------------------------------------------------------

const NAMED = 'id,name_ar,name_en'

export const CLIENT_PO_SELECT = `id,po_number,contract_number,company_id,project_id,issue_date,expiry_date,standard_hours,status,closed_at,closed_by,notes,created_by,created_at,updated_at,unpriced_count,company:companies(${NAMED}),project:projects(${NAMED})`

/** The list adds the line count (one embedded count per row). */
export const CLIENT_PO_LIST_SELECT = `${CLIENT_PO_SELECT},client_po_equipment(count)`

/** 0227: the card's entry carries «ترقيم الشركة» (the purchasing line's
 *  embed; NULL when the reader may not read the movement). */
export const CLIENT_PO_LINE_SELECT = `id,client_po_id,equipment_card_id,price,rate_unit,standard_hours,quantity,note,created_at,updated_at,card:equipment_cards(id,equipment_id,entry_log_id,entry:entry_exit_logs(contractor_equipment_code),equipment:equipment(${PURCHASING_UNIT_SELECT}))`

export const CLIENT_PO_EVENT_SELECT =
  'id,client_po_id,event_type,payload,actor_id,actor_name,created_at,seq'

/** The equipment page shows the unit's lines with their POs, the latest
 *  issue date first. */
export const EQUIPMENT_SALES_SELECT = `id,client_po_id,equipment_card_id,price,rate_unit,standard_hours,quantity,note,created_at,updated_at,card:equipment_cards!inner(id,equipment_id,equipment:equipment(${PURCHASING_UNIT_SELECT})),po:client_pos(${CLIENT_PO_SELECT})`

/** The equipment page shows this many sales lines at most. */
export const EQUIPMENT_SALES_LIMIT = 10

// --- Derivations ---------------------------------------------------------------

/** The line count of a list row (0 when the embed is missing). */
export function clientPoLineCount(row: ClientPoRow): number {
  return row.client_po_equipment?.[0]?.count ?? 0
}

/** The PO row as the shared company / project cell reads it. */
export function clientPoCompanyProject(
  po: Pick<ClientPoRow, 'company_id' | 'project_id' | 'company' | 'project'>,
): CompanyProjectSource {
  return {
    company_id: po.company_id,
    company_name_ar: po.company?.name_ar ?? null,
    company_name_en: po.company?.name_en ?? null,
    project_id: po.project_id,
    project_name_ar: po.project?.name_ar ?? null,
    project_name_en: po.project?.name_en ?? null,
  }
}

// --- Reads ---------------------------------------------------------------------

// --- Writes (the five functions of 0169) --------------------------------------------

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

/** `update_client_po`: the dates and the notes of an open PO. */
export async function updateClientPo(input: {
  poId: string
  issueDate: string
  /** Empty = no expiry. */
  expiryDate: string
  notes: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_client_po', {
      p_client_po_id: input.poId,
      p_issue_date: input.issueDate,
      p_expiry_date: input.expiryDate || null,
      p_notes: input.notes.trim() || null,
    }),
  )
}

/** `update_client_po_equipment`: the price (null = unpriced), the unit,
 *  the standard hours, the quantity (null = no ceiling) and the note. */
export async function updateClientPoEquipment(input: {
  lineId: string
  price: number | null
  rateUnit: SaleRateUnit
  standardHours: number | null
  quantity: number | null
  note: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_client_po_equipment', {
      p_line_id: input.lineId,
      p_price: input.price,
      p_rate_unit: input.rateUnit,
      p_standard_hours: input.standardHours,
      p_quantity: input.quantity,
      p_note: input.note.trim() || null,
    }),
  )
}

/** `close_client_po`. */
export async function closeClientPo(poId: string): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('close_client_po', { p_client_po_id: poId }),
  )
}

// ===================================================================================
// Phase 2 — «كروت التشغيل»: the months of a card (migration 0172)
// ===================================================================================

// --- Rows --------------------------------------------------------------------

/**
 * One month of a card as both 0172 views expose it: the record (null while
 * a slot is not recorded), the card and unit facts of `sales_equipment_cards`,
 * both PO lines and the computed amounts. `slot_id`, `recorded` and
 * `month_id` exist on `sales_card_month_slots` only.
 */
export interface CardMonthSlotRow {
  slot_id: string
  /** The first day of the Saudi month. */
  month: string
  recorded: boolean
  month_id: string | null
  hours: number | string | null
  /** 0185: the recorded days (NULL while not recorded or none). */
  days: number | string | null
  /** 0185: the distinct Saudi days of the month the unit was inside the
   *  card's company and project (0 without the movement rights). */
  presence_days: number | null
  note: string | null
  card_id: string
  equipment_id: string
  company_id: string
  project_id: string
  /** 0189: the card's visit (it has no period): the entry and the exit that
   *  closes it, NULL while the unit is inside. */
  entry_at: string | null
  exit_at: string | null
  standard_hours: number
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  equipment_ownership_status: OwnershipStatus | null
  owned: boolean
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  client_line_id: string | null
  client_po_id: string | null
  client_po_number: string | null
  client_price: number | string | null
  client_rate_unit: SaleRateUnit | null
  client_standard_hours: number | null
  supplier_line_id: string | null
  supplier_po_id: string | null
  supplier_po_number: string | null
  supplier_price: number | string | null
  /** 0185: any of the four units (the purchasing type still names two). */
  supplier_rate_unit: SaleRateUnit | null
  due_standard_hours: number | null
  client_due: number | string | null
  supplier_due: number | string | null
  margin: number | string | null
  /** 0227: the contract's internal number (`client_po_number` falls back
   *  to it). */
  client_po_internal_number: string | null
  /** 0227: «ترقيم الشركة» of the card's entry movement. */
  contractor_equipment_code: string | null
}

/** The slot columns the «الشهور» list and the batch screen show. */
export const CARD_MONTH_SLOTS_SELECT =
  'slot_id,month,recorded,month_id,hours,days,presence_days,note,card_id,equipment_id,company_id,project_id,entry_at,exit_at,standard_hours,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,owned,company_name_ar,company_name_en,project_name_ar,project_name_en,client_line_id,client_po_id,client_po_number,client_price,client_rate_unit,client_standard_hours,supplier_line_id,supplier_po_id,supplier_po_number,supplier_price,supplier_rate_unit,due_standard_hours,client_due,supplier_due,margin,client_po_internal_number,contractor_equipment_code'

/** One RECORDED month of a card (`sales_card_months`), as the card page
 *  lists it: the card's facts are already on the page, so only the record
 *  and its amounts are selected. */
export interface CardMonthRecordRow {
  id: string
  month: string
  hours: number | string
  /** 0185: the recorded days, or NULL. */
  days: number | string | null
  note: string | null
  created_by: string | null
  created_at: string
  updated_at: string
  card_id: string
  due_standard_hours: number | null
  client_due: number | string | null
  supplier_due: number | string | null
  margin: number | string | null
}

export const CARD_MONTHS_SELECT =
  'id,month,hours,days,note,created_by,created_at,updated_at,card_id,due_standard_hours,client_due,supplier_due,margin'

/** The months of one card the page shows at most (ten years). */
export const CARD_MONTHS_LIMIT = 120

/** A pending slot of the card page: the month and the exit of the card's
 *  visit (0189; the running month of a unit still inside is «جاري», not
 *  «بانتظار»). */
export interface CardPendingSlotRow {
  slot_id: string
  month: string
  recorded: boolean
  exit_at: string | null
  /** 0185: the dialog prefills the days of a new month with it. */
  presence_days: number | null
}

export const CARD_PENDING_SLOTS_SELECT =
  'slot_id,month,recorded,exit_at,presence_days'

/** `equipment_card_events`: the card's own append-only audit (0172). */
export interface EquipmentCardEventRow {
  id: string
  seq: number
  equipment_card_id: string
  event_type: EquipmentCardEventType
  payload: Record<string, unknown> | null
  actor_id: string | null
  /** The actor's name as it was when the event was written. */
  actor_name: string | null
  created_at: string
}

export const EQUIPMENT_CARD_EVENT_SELECT =
  'id,seq,equipment_card_id,event_type,payload,actor_id,actor_name,created_at'

/** A company and project a card sits in (the batch screen's pickers). */
export interface CardPlaceRow {
  card_id: string
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
}

export const CARD_PLACES_SELECT =
  'card_id,company_id,company_name_ar,company_name_en,project_id,project_name_ar,project_name_en'

/** At most this many cards feed the batch screen's pickers. */
export const CARD_PLACES_LIMIT = 1000

/** At most this many cards of one project and month in the batch table. */
export const CARD_MONTH_BATCH_LIMIT = 500

// --- Reads -------------------------------------------------------------------

/**
 * The companies and projects the batch screen offers: the cards whose unit
 * is INSIDE now plus the cards whose unit left on or after `sinceDay` (the
 * first day of the oldest month preset, so a unit that left last month still
 * takes its late timesheet), one bounded read; the dialog groups them into
 * companies → projects. 0189: by the card's visit (`exit_at`), the card
 * having no period of its own any more.
 */
export async function fetchCardPlaces(
  sinceDay: string,
  signal?: AbortSignal,
): Promise<CardPlaceRow[]> {
  let request = supabase
    .from('sales_equipment_cards')
    .select(CARD_PLACES_SELECT)
    .or(recentVisitOrClause(saudiDayStart(sinceDay)))
    .order('company_id')
    .order('project_id')
    .order('card_id')
    .limit(CARD_PLACES_LIMIT)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<CardPlaceRow>(await request)
}

/** The Saudi day of the earliest entry of any card (0189: the card's visit;
 *  it was the card's own start day): where the month pickers stop. */
export async function fetchEarliestCardDay(
  signal?: AbortSignal,
): Promise<string | null> {
  let request = supabase
    .from('sales_equipment_cards')
    .select('entry_at')
    .not('entry_at', 'is', null)
    .order('entry_at', { ascending: true })
    .limit(1)
  if (signal) request = request.abortSignal(signal)
  const rows = unwrapRows<{ entry_at: string }>(await request)
  return rows[0]?.entry_at ? saudiDateKey(rows[0].entry_at) : null
}

/**
 * The batch screen's rows: every card of one company and project covering
 * one month (`sales_card_month_slots`, computed on read, so always filtered
 * by company + project + month), by equipment code.
 */
export async function fetchCardMonthSlots(
  input: { companyId: string; projectId: string; month: string },
  signal?: AbortSignal,
): Promise<CardMonthSlotRow[]> {
  let request = supabase
    .from('sales_card_month_slots')
    .select(CARD_MONTH_SLOTS_SELECT)
    .eq('company_id', input.companyId)
    .eq('project_id', input.projectId)
    .eq('month', monthStartOf(input.month))
    .order('equipment_code', { ascending: true })
    .order('card_id', { ascending: true })
    .limit(CARD_MONTH_BATCH_LIMIT)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<CardMonthSlotRow>(await request)
}

// --- Writes (the three functions of 0172) ------------------------------------------

/** `record_equipment_card_month`: the upsert of ONE month; returns the
 *  record id. `month` is a month key (YYYY-MM). */
export async function recordEquipmentCardMonth(input: {
  cardId: string
  month: string
  hours: number
  /** 0185: null = no days. */
  days: number | null
  note: string
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('record_equipment_card_month', {
      p_card_id: input.cardId,
      p_month: monthStartOf(input.month),
      p_hours: input.hours,
      p_note: input.note.trim() || null,
      p_days: input.days,
    }),
  )
}

/** `record_equipment_card_months`: one project's month in ONE transaction
 *  (a refused item refuses the whole batch with its own token); returns the
 *  number of items recorded. */
export async function recordEquipmentCardMonths(
  month: string,
  items: readonly CardMonthBatchItem[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('record_equipment_card_months', {
      p_month: monthStartOf(month),
      p_items: items.map((item) => ({
        card_id: item.card_id,
        hours: item.hours,
        days: item.days,
        note: item.note?.trim() || null,
      })),
    }),
  )
}

/** `delete_equipment_card_month`. */
export async function deleteEquipmentCardMonth(input: {
  cardId: string
  month: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('delete_equipment_card_month', {
      p_card_id: input.cardId,
      p_month: monthStartOf(input.month),
    }),
  )
}

// --- Card pricing (the four functions of 0174) ----------------------------------------------

/** `set_equipment_card_client_prices`: the «اسعار المعدات» save in ONE
 *  transaction (a refused item refuses the whole batch with its own token);
 *  returns the number of items processed. */
export async function setEquipmentCardClientPrices(
  items: readonly CardPriceBatchItem[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('set_equipment_card_client_prices', {
      p_items: items.map((item) => ({
        card_id: item.card_id,
        price: item.price,
        rate_unit: item.rate_unit,
      })),
    }),
  )
}

/** `approve_equipment_card_pricing` (sales.approve): approves the card and,
 *  when it was the PO's last draft card, the supplier PO. */
export async function approveEquipmentCardPricing(
  cardId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('approve_equipment_card_pricing', { p_card_id: cardId }),
  )
}

/** `return_equipment_card_pricing` (sales.approve): back to draft, the
 *  approved supplier PO too. */
export async function returnEquipmentCardPricing(input: {
  cardId: string
  note: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('return_equipment_card_pricing', {
      p_card_id: input.cardId,
      p_note: input.note.trim() || null,
    }),
  )
}

// ===================================================================================
// Stage 2 — «عقود التاجير» (/sales/contracts, migrations 0222–0224)
// ===================================================================================
//
// Everything below, and since package E the card selects
// (`EQUIPMENT_CARDS_SELECT`, `OPERATIONS_CARDS_SELECT`), read or call what
// 0222–0224 add, so they fail until the owner applies them (no fallback, by
// the lead's rule).

/**
 * One wide card of «حسب المعدات» (`sales_equipment_cards`, always on a
 * supplier PO line): the unit, its place and visit, the supplier side, the
 * rental contract, and the 0223 EFFECTIVE client price with its margin —
 * never the legacy `card_client_price*` / `card_margin*` nor the approver.
 */
export interface RentalUnitRow {
  card_id: string
  equipment_id: string
  company_id: string
  project_id: string
  entry_at: string | null
  /** 0189: the exit that closes the card's entry; NULL while inside. */
  exit_at: string | null
  /** The card's entry movement (2026-12-16: the movement-note mark). */
  entry_log_id?: string | null
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  equipment_ownership_status: OwnershipStatus | null
  equipment_lessor_id: string | null
  equipment_lessor_name: string | null
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  /** The open contract's line first, else the latest (closed) one. */
  client_line_id: string | null
  client_po_id: string | null
  /** The contract's reference number, else its internal number (0227). */
  client_po_number: string | null
  /** 0227: the contract's internal number (`RC…`). */
  client_po_internal_number: string | null
  client_po_status: ClientPoStatus | null
  /** On an OPEN contract. */
  has_client_po: boolean
  supplier_line_id: string | null
  supplier_po_id: string | null
  supplier_po_number: string | null
  supplier_price: number | null
  supplier_rate_unit: SaleRateUnit | null
  pricing_status: CardPricingStatus
  supplier_po_approval_status: string | null
  /** 0184: the latest change of the card or either PO (default sort). */
  last_modified_at: string
  // 0223
  /** The card's price unit (purchasing's), the unit of every price typed. */
  card_rate_unit: SaleRateUnit
  /** The client line's price when the card has one (even NULL), else the
   *  legacy card price. */
  effective_client_price: number | null
  effective_client_price_unit: SaleRateUnit | null
  /** Where the effective price comes from; null = no price anywhere. */
  client_price_source: 'contract' | 'card' | null
  effective_margin: number | null
  effective_margin_pct: number | null
  /** 0227: «ترقيم الشركة» of the card's entry movement; NULL when none. */
  contractor_equipment_code: string | null
}

/** Only what the wide card of «حسب المعدات» shows and links. */
export const RENTAL_UNITS_SELECT =
  'card_id,equipment_id,company_id,project_id,entry_at,exit_at,entry_log_id,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,equipment_lessor_id,equipment_lessor_name,company_name_ar,company_name_en,project_name_ar,project_name_en,client_line_id,client_po_id,client_po_number,client_po_status,has_client_po,supplier_line_id,supplier_po_id,supplier_po_number,supplier_price,supplier_rate_unit,pricing_status,supplier_po_approval_status,last_modified_at,card_rate_unit,effective_client_price,effective_client_price_unit,client_price_source,effective_margin,effective_margin_pct,client_po_internal_number,contractor_equipment_code'

const RENTAL_UNITS_FILTER_KEYS = new Set(
  rentalUnitsListConfig.filterFields.map((field) => field.key),
)

/** The list state «حسب المعدات» reads (from `useDataListState(…, 'u')`
 *  and the URL's chip and toggle). */
export interface RentalUnitsQuery {
  search: string
  filters: ListFilter[]
  chip: RentalUnitsChip
  noContract: boolean
}

/** One query for the rows and for every chip's count: the search and the
 *  filters, then the base condition, the chip and the toggle. `head` reads
 *  no row, only the count. */
function rentalUnitsQuery(
  columns: string,
  head: boolean,
  state: RentalUnitsQuery,
  count = true,
) {
  let query = supabase
    .from('sales_equipment_cards')
    .select(columns, count ? { count: 'exact', head } : { head })
  const searchFilter = buildSearchFilter(
    rentalUnitsListConfig.searchFields,
    state.search,
  )
  if (searchFilter) query = query.or(searchFilter)
  query = applyListFilters(query, state.filters, RENTAL_UNITS_FILTER_KEYS)
  return applyRentalUnitsConditions(
    query,
    rentalUnitsConditions(state.chip, state.noContract),
  )
}

/**
 * One page of «حسب المعدات», sorted on the server (the sort key, then the
 * unit code and the card id: deterministic paging). A failed read THROWS
 * (`SupabaseLoadError`): the page shows its error state, never an empty
 * list. Since 0257 the page's own read asks NO count (`count: false`): its
 * total is the chosen chip's number from `fetchRentalUnitsChipSummary`;
 * «تحديد الكل» still asks it (its 500 cap). `total` is `null` without it.
 */
export async function fetchRentalUnitsPage(
  input: RentalUnitsQuery & {
    sort: string
    direction: 'asc' | 'desc'
    page: number
    pageSize: number
    signal?: AbortSignal
    count?: boolean
  },
): Promise<{ rows: RentalUnitRow[]; total: number | null }> {
  const count = input.count ?? true
  let request = rentalUnitsQuery(RENTAL_UNITS_SELECT, false, input, count)
    .order(input.sort, {
      ascending: input.direction === 'asc',
      nullsFirst: false,
    })
    .order('equipment_code', { ascending: true })
    .order('card_id', { ascending: true })
    .range((input.page - 1) * input.pageSize, input.page * input.pageSize - 1)
  if (input.signal) request = request.abortSignal(input.signal)
  const result = await request
  const rows = unwrapRows<RentalUnitRow>({
    data: result.data as unknown as RentalUnitRow[] | null,
    error: result.error,
  })
  return { rows, total: count ? (result.count ?? 0) : null }
}

/**
 * The exact count of one chip under the search, the filters and the toggle
 * (a head-only read): the pager's total when the chips' read failed. Throws
 * on a failure.
 */
export async function countRentalUnits(
  input: RentalUnitsQuery & { signal?: AbortSignal },
): Promise<number> {
  let request = rentalUnitsQuery('card_id', true, input)
  if (input.signal) request = request.abortSignal(input.signal)
  const { count, error } = await request
  if (error) throw error
  return count ?? 0
}

/**
 * Every chip's number under the search and the filters, both without and
 * with the toggle «بدون عقد تاجير», in ONE read: 0257
 * `rental_units_chip_counts` (owner 2026-12-19). When the URL holds a filter
 * shape the function does not take (`rentalUnitsChipCountArgs` is null), the
 * separate counts of before (`fetchRentalUnitsChipCounts`, twice). Throws on
 * a failed read: the chips then show no number, never 0.
 */
export async function fetchRentalUnitsChipSummary(input: {
  search: string
  filters: ListFilter[]
  signal?: AbortSignal
}): Promise<RentalUnitsChipSummary> {
  const args = rentalUnitsChipCountArgs(input.search, input.filters)
  if (!args) {
    const [all, noContract] = await Promise.all([
      fetchRentalUnitsChipCounts({ ...input, noContract: false }),
      fetchRentalUnitsChipCounts({ ...input, noContract: true }),
    ])
    return { all, noContract }
  }
  let request = supabase.rpc('rental_units_chip_counts', { ...args })
  if (input.signal) request = request.abortSignal(input.signal)
  const rows = unwrapRows<RentalUnitsChipSummaryRow>(
    (await request) as unknown as {
      data: RentalUnitsChipSummaryRow[] | null
      error: unknown
    },
  )
  if (!rows[0]) throw new Error('rental_units_chip_counts returned no row')
  return splitRentalUnitsChipSummary(rows[0])
}

/**
 * The chips' counts under the current search, filters and toggle: one
 * head-only count per chip (no row is read). A failed count is `null` (no
 * number shown, never 0); it never throws. Since 0257 only the fallback of
 * `fetchRentalUnitsChipSummary`.
 */
export async function fetchRentalUnitsChipCounts(
  input: Omit<RentalUnitsQuery, 'chip'> & { signal?: AbortSignal },
): Promise<RentalUnitsChipCounts> {
  const entries = await Promise.all(
    RENTAL_UNITS_CHIPS.map(async (chip) => {
      try {
        let request = rentalUnitsQuery('card_id', true, { ...input, chip })
        if (input.signal) request = request.abortSignal(input.signal)
        const { count, error } = await request
        return [chip, error ? null : (count ?? null)] as const
      } catch {
        return [chip, null] as const
      }
    }),
  )
  return { ...NO_RENTAL_UNITS_CHIP_COUNTS, ...Object.fromEntries(entries) }
}

/**
 * The cards that can join a contract (the link side of the contract page):
 * the cards of the contract's company and project on NO open contract, the
 * first 20 by code, searched on the server. No supplier line is required
 * (the database does not ask for one). Throws on a failed read.
 */
export async function fetchLinkableCards(input: {
  companyId: string
  projectId: string
  search?: string
  limit?: number
}): Promise<RentalUnitRow[]> {
  let request = supabase
    .from('sales_equipment_cards')
    .select(RENTAL_UNITS_SELECT)
    .eq('company_id', input.companyId)
    .eq('project_id', input.projectId)
    .eq('has_client_po', false)
    .order('equipment_code', { ascending: true })
    .order('card_id', { ascending: true })
    .limit(input.limit ?? 20)
  const searchFilter = buildSearchFilter(
    [
      'equipment_code',
      'equipment_plate_digits',
      'equipment_chassis_number',
      'contractor_equipment_code',
    ],
    input.search ?? '',
  )
  if (searchFilter) request = request.or(searchFilter)
  const result = await request
  return unwrapRows<RentalUnitRow>({
    data: result.data as unknown as RentalUnitRow[] | null,
    error: result.error,
  })
}

/**
 * «عقد مسجل من قبل» in the link dialog: the OPEN contracts of one company
 * and project, the newest start first, first 20, searched by reference
 * number and internal number (0227) on the server. The option's label is
 * the reference, else the internal number (the type shows only in the
 * form). Throws on a failed read (`unwrapRows`).
 */
/** An open contract's option, with its extra-shift percentage (0222) and,
 *  since 0235, its way and fixed amount. */
export interface RentalContractOption extends AsyncSearchSelectOption {
  additionalShiftPct: number | null
  additionalShiftMode: RentalShiftMode
  additionalShiftAmount: number | null
}

export function openRentalContractsOptionLoader(
  companyId: string,
  projectId: string,
): (query: string) => Promise<RentalContractOption[]> {
  return async (query) => {
    let request = supabase
      .from('client_pos')
      .select(
        'id,po_number,contract_number,issue_date,additional_shift_pct,additional_shift_mode,additional_shift_amount',
      )
      .eq('company_id', companyId)
      .eq('project_id', projectId)
      .eq('status', 'open')
      .order('issue_date', { ascending: false })
      .order('id', { ascending: true })
      .limit(20)
    const searchFilter = buildSearchFilter(
      ['po_number', 'contract_number'],
      query,
    )
    if (searchFilter) request = request.or(searchFilter)
    return unwrapRows<{
      id: string
      po_number: string | null
      contract_number: string
      issue_date: string
      additional_shift_pct: number | string | null
      additional_shift_mode: string | null
      additional_shift_amount: number | string | null
    }>(await request).map((row) => ({
      value: row.id,
      label: rentalContractDisplayNumber(row),
      description: row.issue_date,
      additionalShiftPct:
        row.additional_shift_pct === null
          ? null
          : Number(row.additional_shift_pct),
      additionalShiftMode: rentalShiftModeOf(row.additional_shift_mode),
      additionalShiftAmount:
        row.additional_shift_amount === null
          ? null
          : Number(row.additional_shift_amount),
    }))
  }
}

/** The contract page's row: the old select plus the two 0222 columns. */
export interface RentalContractRow extends ClientPoRow {
  /** 0222; NULL on the contracts recorded before (decision 5). */
  reference_type: RentalReferenceType | null
  /** 0222: «نسبة ايجار الدوام الاضافي %», 0–100, or NULL (always NULL in
   *  the way `amount`). */
  additional_shift_pct: number | null
  /** 0235: the way of «ايجار الدوام الاضافي». */
  additional_shift_mode: RentalShiftMode
  /** 0235: ONE fixed amount for every unit, in each unit's rent unit, or
   *  NULL (always NULL in the way `pct`). */
  additional_shift_amount: number | null
}

/** A NEW constant: `CLIENT_PO_SELECT` stays as it is for the live pages
 *  (its list select is unchanged too). `expiry_date` stays read: the edit
 *  wrapper sends it back unchanged. */
export const RENTAL_CONTRACT_SELECT = `${CLIENT_PO_SELECT},reference_type,additional_shift_pct,additional_shift_mode,additional_shift_amount`

/** The contract page's row; null when it does not exist (or is not
 *  readable); throws on a failed read. */
export async function fetchRentalContract(
  contractId: string,
): Promise<RentalContractRow | null> {
  const result = await supabase
    .from('client_pos')
    .select(RENTAL_CONTRACT_SELECT)
    .eq('id', contractId)
    .limit(1)
  return (
    unwrapRows<RentalContractRow>({
      data: result.data as unknown as RentalContractRow[] | null,
      error: result.error,
    })[0] ?? null
  )
}

// --- Writes of «عقود التاجير» (named parameters of 0223) ---------------------------

/** `set_equipment_card_client_prices`: the typed rent values in ONE
 *  transaction, each with the CARD's unit (sales never picks a unit); an
 *  open contract line gets the price, else the card. Returns the count. */
export async function saveUnitPrices(
  items: readonly {
    cardId: string
    /** null = no price. */
    price: number | null
    cardRateUnit: SaleRateUnit
  }[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('set_equipment_card_client_prices', {
      p_items: unitPricesPayload(items),
    }),
  )
}

/** `set_supplier_po_line_prices` (0310): the typed supplier prices in ONE
 *  transaction, each on its supplier PO line (`purchasing.manage`; a line of
 *  an approved PO or card is refused). Returns the count. */
export async function saveSupplierPrices(
  items: readonly {
    lineId: string
    /** null = no price. */
    price: number | null
    rateUnit: SaleRateUnit
  }[],
): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('set_supplier_po_line_prices', {
      p_items: supplierPricesPayload(items),
    }),
  )
}

/** `create_client_po` for «عقد تاجير جديد», with the selected cards
 *  (`p_cards`) or without; returns the new contract's id. */
export async function createRentalContract(input: {
  companyId: string
  projectId: string
  values: RentalContractFormValues
  cards?: readonly RentalLinkItem[]
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('create_client_po', rentalContractCreateParams(input)),
  )
}

/** `link_cards_to_client_po`: the cards onto an OPEN contract of their
 *  company and project; returns the number linked. */
export async function linkCardsToContract(input: {
  contractId: string
  items: readonly RentalLinkItem[]
}): Promise<RpcResult<number>> {
  return asResult<number>(
    await supabase.rpc('link_cards_to_client_po', {
      p_client_po_id: input.contractId,
      p_items: rentalLinkItemsPayload(input.items),
    }),
  )
}

/** `update_client_po` from the edit form: the stored expiry goes back
 *  unchanged (see `rentalContractUpdateParams`). */
export async function updateRentalContract(input: {
  stored: StoredRentalContract
  values: RentalContractFormValues
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc(
      'update_client_po',
      rentalContractUpdateParams(input.stored, input.values),
    ),
  )
}

/** `update_client_po_equipment` for one contract line: always the current
 *  price, quantity and note; never the unit nor the standard hours. */
export async function updateContractLine(input: {
  lineId: string
  price: number | null
  quantity: number | null
  note: string
  /** 0252: an Al-Azani card's unit (never for a supplier card). */
  rateUnit?: SaleRateUnit | null
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc(
      'update_client_po_equipment',
      contractLineUpdateParams(input),
    ),
  )
}

/** `remove_client_po_equipment`: a unit off an open contract. */
export async function removeContractLine(
  lineId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('remove_client_po_equipment', { p_line_id: lineId }),
  )
}

// ===================================================================================
// 0252 — «الزيارات» of a card and «فصل في كرت جديد»
// ===================================================================================

/** The visits of a card, the card's recorded months, and whether each read
 *  failed (the section shows its own error state, never an empty list). */
export interface CardVisitsRead {
  visits: CardVisitLine[]
  months: CardVisitMonthMark[]
  failed: boolean
}

/**
 * The visits the card holds (`equipment_card_visits`, read like the card)
 * with each visit's facts from `movement_visits` (NULL for a reader who may
 * not read the movement), in the chain's order, and the card's recorded
 * months with their invoice state (`sales_card_months`).
 */
export async function fetchCardVisits(
  cardId: string,
  signal?: AbortSignal,
): Promise<CardVisitsRead> {
  let linksRequest = supabase
    .from('equipment_card_visits')
    .select('entry_log_id')
    .eq('equipment_card_id', cardId)
    .limit(CARD_VISITS_LIMIT)
  let monthsRequest = supabase
    .from('sales_card_months')
    .select(CARD_VISIT_MONTHS_SELECT)
    .eq('card_id', cardId)
    .order('month', { ascending: true })
    .limit(CARD_MONTHS_LIMIT)
  if (signal) {
    linksRequest = linksRequest.abortSignal(signal)
    monthsRequest = monthsRequest.abortSignal(signal)
  }
  const [links, months] = await Promise.all([linksRequest, monthsRequest])
  const ids = ((links.data as { entry_log_id: string }[] | null) ?? []).map(
    (row) => row.entry_log_id,
  )
  let facts: CardVisitLine[] = []
  let factsFailed = false
  if (ids.length > 0) {
    let factsRequest = supabase
      .from('movement_visits')
      .select(CARD_VISIT_LINES_SELECT)
      .in('entry_id', ids)
      .limit(CARD_VISITS_LIMIT)
    if (signal) factsRequest = factsRequest.abortSignal(signal)
    const result = await factsRequest
    factsFailed = Boolean(result.error)
    facts = (result.data as unknown as CardVisitLine[] | null) ?? []
  }
  const byId = new Map(facts.map((visit) => [visit.entry_id, visit]))
  return {
    visits: sortCardVisits(
      ids.map(
        (id) =>
          byId.get(id) ?? {
            entry_id: id,
            entry_at: null,
            exit_at: null,
            is_open: false,
            contractor_equipment_code: null,
          },
      ),
    ),
    months: (months.data as unknown as CardVisitMonthMark[] | null) ?? [],
    failed: Boolean(links.error || months.error) || factsFailed,
  }
}

/** `split_equipment_card` (sales.manage): the visit and every later one go
 *  to a new card; returns the new card's id. */
export async function splitEquipmentCard(input: {
  cardId: string
  entryLogId: string
}): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('split_equipment_card', {
      p_card_id: input.cardId,
      p_entry_log_id: input.entryLogId,
    }),
  )
}
