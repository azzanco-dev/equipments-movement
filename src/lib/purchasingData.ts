import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { TranslationKey } from '@/i18n/translations'
import type { CompanyProjectSource } from '@/lib/companyProject'
import type { PostgresLikeError } from '@/lib/formValidation'
import type {
  ExistingUnitPo,
  SupplierPoApprovalStatus,
  SupplierPoCreateLine,
  SupplierPoEventType,
  SupplierPoFormValues,
  SupplierPoOwnerClass,
  SupplierPoRateUnit,
} from '@/lib/purchasing'
import {
  SUPPLIER_PO_CLASS_OPTION_PREFIX,
  SUPPLIER_PO_NEW_OWNER_CLASSES,
  SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS,
  isSupplierPoOwnerClass,
  isSupplierPoRateUnit,
  supplierPoAdditionalAmountPatch,
  supplierPoAdditionalAmountValue,
  supplierPoEquipmentPayload,
  supplierPoSupplierLabel,
} from '@/lib/purchasing'
import { addDaysToDateKey } from '@/lib/calendar'
import { localizedName } from '@/lib/localizedName'
import { saudiDateKey, saudiDayStart } from '@/lib/saudiTime'
import {
  latestVisitPerUnitDay,
  defaultVisitsSince,
  recentVisitOrClause,
  type SiteVisitState,
} from '@/lib/siteVisits'
import type { Language } from '@/i18n/translations'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import type { OwnershipStatus } from '@/lib/types'

/**
 * purchasing-screens — the DATA side of the real purchasing screens
 * (migration 0136): the rows the screens select, the four write functions
 * they call, and the small derivations on top of them. Every read goes
 * through PostgREST with the signed-in user's token (RLS: `purchasing.view`),
 * every write through the SECURITY DEFINER functions of 0136 (RLS has no
 * insert / update policy on the purchasing tables), so the database stays
 * authoritative. The pure labels and the token → field mapping live in
 * `src/lib/purchasing.ts`.
 */

// --- Rows --------------------------------------------------------------------

export interface NamedRef {
  id: string
  name_ar: string | null
  name_en: string | null
}

export interface LessorRef {
  id: string
  name: string | null
  is_internal?: boolean
  /** 0175: printed under the supplier's name on the PO PDF when set. */
  tax_number?: string | null
  commercial_register?: string | null
}

/** `supplier_pos` with its embeds and the line count. */
export interface SupplierPoRow {
  id: string
  po_number: string
  lessor_id: string | null
  /** 0138: the party when it is an owner class, not a lessor row. */
  owner_class: string | null
  is_internal: boolean
  company_id: string
  project_id: string
  /** The PO's one date (0189: no open / closed state, no closing). */
  start_date: string
  /** 0160: draft until approved; an approved PO is locked. */
  approval_status: SupplierPoApprovalStatus
  approved_at: string | null
  approved_by: string | null
  notes: string | null
  created_by: string | null
  created_at: string
  lessor: LessorRef | null
  company: NamedRef | null
  project: NamedRef | null
  /** PostgREST count embed: `supplier_po_equipment(count)`. */
  supplier_po_equipment?: { count: number }[] | null
  /** 0138: the computed column `unpriced_count(supplier_pos)`. */
  unpriced_count?: number | null
  /** 0146: the PO's latest change (its row or any line), list only. */
  updated_at?: string | null
}

/** The unit behind a line, as the add dialog and the page need it. */
export interface PurchasingUnit {
  id: string
  code: string
  type: string
  plate_number: string | null
  chassis_number: string | null
  ownership_status: OwnershipStatus
  lessor: LessorRef | null
}

/** The card behind a line (`equipment_cards`), with its unit embedded. A
 *  card has no period since 0189: it is the unit's visit (`entry_log_id`). */
export interface EquipmentCardRef {
  id: string
  equipment_id: string
  /** 0137: the site entry that brought the unit (set by the database). */
  entry_log_id?: string | null
  /** The visit's entry movement, for its date on the PO page's line (owner
   *  2026-11-14). NULL when the reader may not read the movement (RLS). */
  entry?: {
    recorded_at?: string
    /** 0227 (the contract page's lines): «ترقيم الشركة» of the entry. */
    contractor_equipment_code?: string | null
  } | null
  equipment: PurchasingUnit | null
}

/** `supplier_po_equipment` joined through its card. */
export interface SupplierPoLineRow {
  id: string
  supplier_po_id: string
  equipment_card_id: string
  /** NULL since 0138 while the price is still to be entered. */
  price: number | null
  /** 0157: the price is per month or per day (default month). */
  rate_unit: SupplierPoRateUnit
  /** Owner 2026-12-09 «ايجار الدوام الاضافي» of this unit, in its own
   *  `rate_unit`; null = none. */
  additional_shift_amount: number | null
  note: string | null
  created_at: string
  updated_at: string
  card: EquipmentCardRef | null
}

export interface SupplierPoEventRow {
  id: string
  supplier_po_id: string
  event_type: SupplierPoEventType
  payload: Record<string, unknown> | null
  actor_id: string | null
  created_at: string
  /** 0141: insertion order within one created_at. */
  seq?: number | null
}

/** One line of the equipment page's purchasing card: the line with its PO. */
/**
 * One site visit of a unit (migration 0188, `purchasing_site_visits`; the
 * open visits were `purchasing_site_units`, 0147): the visit, open or closed,
 * the PO of the visit (0189: through the visit's own card, else a PO of that
 * company and project that started on or before its entry day), else the
 * draft PO of its party there that it can join.
 */
export interface SiteUnitRow {
  entry_id: string
  equipment_id: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  equipment_ownership_status: OwnershipStatus | null
  equipment_lessor_id: string | null
  equipment_lessor_name: string | null
  company_id: string | null
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  entry_supervisor_id: string | null
  entry_supervisor_name: string | null
  entry_at: string
  contractor_equipment_code: string | null
  supplier_po_id: string | null
  po_number: string | null
  has_po: boolean
  // The view's `party_po_id` / `party_po_number` (the party's draft PO of
  // that day) are not selected any more: the ticket's button always opens a
  // new PO (owner 2026-11-12).
  // The view's client columns (0169) are not selected here any more: the
  // client stub left the tickets on 2026-11-04 (owner).
  /** 0188: 'inside' while the visit is open, else 'exited'. */
  visit_state: SiteVisitState
  exit_at: string | null
  /** 0188: the purpose of the site exit (0111), NULL while inside. */
  exit_purpose: string | null
  /** 0192: when the visit's ENTRY was registered in the system (the «الانشاء»
   *  of the visits table), as opposed to `entry_at`, the movement's date. */
  entry_created_at: string | null
  /** 0195 (nested workshop stays): the visit is open AND the unit has an open
   *  workshop visit now. A missing value counts as false. */
  in_workshop?: boolean | null
}

/** 0188: the view of «المعدات في المشاريع», every site visit. */
export const SITE_VISITS_VIEW = 'purchasing_site_visits'

/** Only what the «المعدات في المشاريع» tiles show and the add needs. */
export const SITE_UNITS_SELECT =
  'entry_id,equipment_id,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,equipment_lessor_id,equipment_lessor_name,company_id,company_name_ar,company_name_en,project_id,project_name_ar,project_name_en,entry_supervisor_id,entry_supervisor_name,entry_at,contractor_equipment_code,supplier_po_id,po_number,has_po,visit_state,exit_at,exit_purpose,entry_created_at,in_workshop'

/**
 * One unit on a supplier PO (migration 0167, `purchasing_po_units`): a line
 * flattened with its PO, the PO's company and project and the unit. The
 * «حسب المعدات» view of the PO list.
 */
export interface PoUnitRow {
  line_id: string
  /** NULL while the price is still to be entered (0138). */
  price: number | null
  /** 0157: the LINE's price unit. */
  rate_unit: SupplierPoRateUnit
  line_note: string | null
  line_created_at: string
  updated_at: string
  is_priced: boolean
  supplier_po_id: string
  po_number: string
  approval_status: SupplierPoApprovalStatus
  start_date: string
  lessor_id: string | null
  owner_class: string | null
  party_class: string
  lessor_name: string | null
  lessor_is_internal: boolean | null
  company_id: string | null
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string | null
  project_name_ar: string | null
  project_name_en: string | null
  equipment_id: string
  equipment_code: string | null
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  equipment_ownership_status: OwnershipStatus | null
  /** 0189: the line's card (2026-12-16: the movement-note mark reads the
   *  card's visit through it). */
  equipment_card_id?: string | null
}

/** Only what the «حسب المعدات» table shows and its row opens. */
export const PO_UNITS_SELECT =
  'line_id,price,rate_unit,line_note,line_created_at,updated_at,is_priced,supplier_po_id,po_number,approval_status,start_date,lessor_id,owner_class,party_class,lessor_name,lessor_is_internal,company_id,company_name_ar,company_name_en,project_id,project_name_ar,project_name_en,equipment_id,equipment_code,equipment_type,equipment_plate_number,equipment_chassis_number,equipment_ownership_status,equipment_card_id'

export interface EquipmentPurchasingRow extends SupplierPoLineRow {
  po: SupplierPoRow | null
}

// --- Selects -----------------------------------------------------------------

const NAMED = 'id,name_ar,name_en'

export const SUPPLIER_PO_SELECT = `id,po_number,lessor_id,owner_class,is_internal,company_id,project_id,start_date,approval_status,approved_at,approved_by,notes,created_by,created_at,unpriced_count,lessor:lessors(id,name,tax_number,commercial_register),company:companies(${NAMED}),project:projects(${NAMED})`

/** The list adds the line count (one embedded count per row). */
export const SUPPLIER_PO_LIST_SELECT = `${SUPPLIER_PO_SELECT},updated_at,supplier_po_equipment(count)`

export const PURCHASING_UNIT_SELECT =
  'id,code,type,plate_number,chassis_number,ownership_status,lessor:lessors(id,name,is_internal)'

export const SUPPLIER_PO_LINE_SELECT = `id,supplier_po_id,equipment_card_id,price,rate_unit,additional_shift_amount,note,created_at,updated_at,card:equipment_cards(id,equipment_id,entry_log_id,entry:entry_exit_logs(recorded_at),equipment:equipment(${PURCHASING_UNIT_SELECT}))`

export const SUPPLIER_PO_EVENT_SELECT =
  'id,supplier_po_id,event_type,payload,actor_id,created_at,seq'

/** The equipment page shows the unit's lines with their POs, the latest
 *  start date first. */
export const EQUIPMENT_PURCHASING_SELECT = `id,supplier_po_id,equipment_card_id,price,rate_unit,additional_shift_amount,note,created_at,updated_at,card:equipment_cards!inner(id,equipment_id,equipment:equipment(${PURCHASING_UNIT_SELECT})),po:supplier_pos(${SUPPLIER_PO_SELECT})`

/** The equipment page shows this many purchasing lines at most. */
export const EQUIPMENT_PURCHASING_LIMIT = 10

// --- Derivations ---------------------------------------------------------------

/** The line count of a list row (0 when the embed is missing). */
export function supplierPoLineCount(row: SupplierPoRow): number {
  return row.supplier_po_equipment?.[0]?.count ?? 0
}

/** `is_internal_equipment(id)` as the client can see it: an Al-Azani unit, or
 *  a unit of a lessor marked `is_internal`. Such a unit costs 0 on a PO. */
export function isInternalUnit(
  unit: Pick<PurchasingUnit, 'ownership_status' | 'lessor'> | null | undefined,
): boolean {
  if (!unit) return false
  return (
    unit.ownership_status === 'alazani' || Boolean(unit.lessor?.is_internal)
  )
}

/** The supplier NAME of a line (owner 2026-10-19): the unit's own supplier
 *  when it has one, else the PO's; «العزاني» for an Al-Azani unit. */
export function lineSupplierName(
  unit: PurchasingUnit | null | undefined,
  po: Pick<SupplierPoRow, 'is_internal' | 'lessor'>,
  t: (key: TranslationKey) => string,
): string {
  if (!unit) return '—'
  if (unit.ownership_status === 'alazani') return t('supplierPoOwnerAlazani')
  return unit.lessor?.name?.trim() || supplierPoSupplierLabel(po, t)
}

/** The PO row as the shared company / project cell reads it. */
export function supplierPoCompanyProject(
  po: Pick<SupplierPoRow, 'company_id' | 'project_id' | 'company' | 'project'>,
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

/** The party of a PO as the loaders filter by it. */
export type SupplierPoParty =
  | { lessor_id: string; owner_class: null }
  | { lessor_id: null; owner_class: SupplierPoOwnerClass }

export function supplierPoParty(
  po: Pick<SupplierPoRow, 'lessor_id' | 'owner_class'>,
): SupplierPoParty | null {
  if (isSupplierPoOwnerClass(po.owner_class))
    return { lessor_id: null, owner_class: po.owner_class }
  if (po.lessor_id) return { lessor_id: po.lessor_id, owner_class: null }
  return null
}

/** The days from the PO start date to today (Saudi calendar days), >= 0. */
export function daysSinceDateKey(dateKey: string, todayKey: string): number {
  const start = Date.parse(`${dateKey}T00:00:00+03:00`)
  const today = Date.parse(`${todayKey}T00:00:00+03:00`)
  if (Number.isNaN(start) || Number.isNaN(today)) return 0
  return Math.max(0, Math.round((today - start) / 86_400_000))
}

/** A short rendered detail of an event, from its payload (the code and the
 *  price, or the old → new price), or null when the payload has none. */
export function supplierPoEventDetail(
  event: Pick<SupplierPoEventRow, 'event_type' | 'payload'>,
  codeOf: (equipmentId: string) => string | null,
  formatPrice: (value: unknown) => string,
  formatDay: (value: string) => string = (value) => value,
  formatUnit: (unit: SupplierPoRateUnit) => string = (unit) => unit,
  /** 0292: «رجعت اسعار عقود التاجير مسودة: 2» on a PO return. */
  formatCardsReturned: (count: number) => string = (count) => String(count),
): string | null {
  const payload = event.payload ?? {}
  const code =
    typeof payload.equipment_id === 'string'
      ? codeOf(payload.equipment_id)
      : null
  // 0157: a change of the price unit, «شهري → يومي».
  const unitChange =
    isSupplierPoRateUnit(payload.old_rate_unit as string | null) &&
    isSupplierPoRateUnit(payload.new_rate_unit as string | null) &&
    payload.old_rate_unit !== payload.new_rate_unit
      ? `${formatUnit(payload.old_rate_unit as SupplierPoRateUnit)} → ${formatUnit(payload.new_rate_unit as SupplierPoRateUnit)}`
      : null
  const addedUnit = isSupplierPoRateUnit(payload.rate_unit as string | null)
    ? formatUnit(payload.rate_unit as SupplierPoRateUnit)
    : null
  switch (event.event_type) {
    case 'created':
      return typeof payload.po_number === 'string' ? payload.po_number : null
    // 0190: the number issued at this approval (older events carry none).
    case 'approved':
      return typeof payload.po_number === 'string' && payload.po_number
        ? payload.po_number
        : null
    // 0142: the start date change when there was one (a notes-only change
    // shows the label alone).
    case 'updated':
      return typeof payload.old_start_date === 'string' &&
        typeof payload.new_start_date === 'string' &&
        payload.old_start_date !== payload.new_start_date
        ? `${formatDay(payload.old_start_date)} → ${formatDay(payload.new_start_date)}`
        : null
    case 'line_updated':
      return [code, unitChange].filter(Boolean).join(' · ') || null
    // 0149: the line is gone from the page, so the payload carries the code.
    // 0187: «A282 · 1,450 · شهري · the note» when the removal names them.
    case 'equipment_removed': {
      const removedCode =
        code ??
        (typeof payload.equipment_code === 'string'
          ? payload.equipment_code
          : null)
      const priced = payload.price !== null && payload.price !== undefined
      const note =
        typeof payload.note === 'string' && payload.note.trim()
          ? payload.note.trim()
          : null
      return (
        [
          removedCode,
          priced ? formatPrice(payload.price) : null,
          priced ? addedUnit : null,
          note,
        ]
          .filter(Boolean)
          .join(' · ') || null
      )
    }
    case 'equipment_added':
      return [code, formatPrice(payload.price), addedUnit]
        .filter(Boolean)
        .join(' · ')
    case 'price_changed':
      return [
        code,
        `${formatPrice(payload.old_price)} → ${formatPrice(payload.new_price)}`,
        unitChange,
      ]
        .filter(Boolean)
        .join(' · ')
    // 0174 / 0189: the note of a return to draft, when one was written.
    // 0292: and the count of the cards whose pricing it returned, when any
    // (older events carry none).
    case 'approval_returned': {
      const note =
        typeof payload.note === 'string' && payload.note.trim()
          ? payload.note.trim()
          : null
      const cards =
        typeof payload.cards_returned === 'number' && payload.cards_returned > 0
          ? formatCardsReturned(payload.cards_returned)
          : null
      return [note, cards].filter(Boolean).join(' · ') || null
    }
    // 0173: the one-off renumbering, «SPO260046 → PO-2026100046».
    case 'renumbered':
      return typeof payload.old_number === 'string' &&
        typeof payload.new_number === 'string'
        ? `${payload.old_number} → ${payload.new_number}`
        : null
    default:
      return null
  }
}

// --- Reads ---------------------------------------------------------------------

/** The open-visit columns the purchasing pickers read. */
const VISIT_SEARCH_FIELDS = [
  'equipment_code',
  'equipment_type_search',
  'equipment_plate_number',
  'equipment_plate_digits',
] as const

const VISIT_SELECT =
  'entry_id,equipment_id,equipment_code,equipment_type,equipment_plate_number,entry_at,exit_at,company_id,company_name_ar,company_name_en,project_id,project_name_ar,project_name_en'

/** One site visit of a party's unit (`movement_visits`), open or closed
 *  (0188: `exit_at` NULL while inside). */
export interface PartyVisit {
  entry_id: string
  equipment_id: string
  equipment_code: string
  equipment_type: string | null
  equipment_plate_number: string | null
  entry_at: string
  exit_at: string | null
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
}

/** The site visits of the party's units, open or closed (0188): the party's
 *  lessor, or the party's owner class, on `movement_visits` (RLS of the
 *  movements). Each caller bounds the closed ones (a window or a day). */
function partySiteVisits(party: SupplierPoParty) {
  const base = supabase
    .from('movement_visits')
    .select(VISIT_SELECT)
    .eq('movement_context', 'site')
  return party.owner_class
    ? base.eq('equipment_ownership_status', party.owner_class)
    : base.eq('equipment_lessor_id', party.lessor_id)
}

/**
 * The party picker of «امر شراء جديد» (0138): the four fixed owner classes
 * first (matched by their label), then the lessors by server-side search.
 */
export function partyOptionLoader(
  loadLessors: (query: string) => Promise<AsyncSearchSelectOption[]>,
  t: (key: TranslationKey) => string,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  // 0252: no Al-Azani class on a new PO (alazani_card_only).
  const classes: AsyncSearchSelectOption[] = SUPPLIER_PO_NEW_OWNER_CLASSES.map(
    (owner) => ({
      value: `${SUPPLIER_PO_CLASS_OPTION_PREFIX}${owner}`,
      label: t(SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS[owner]),
    }),
  )
  return async (query) => {
    const text = query.trim().toLowerCase()
    const matching = text
      ? classes.filter((option) => option.label.toLowerCase().includes(text))
      : classes
    const lessors = await loadLessors(query)
    return [...matching, ...lessors.slice(0, 20 - matching.length)]
  }
}

/** A page of the party's visits; the loop below reads them all. */
export const PARTY_VISITS_PAGE = 500

/** The party's visits, grouped: the companies (and under each, the
 *  projects) where the party has units inside now OR that they left within
 *  the last 60 Saudi days (0188, owner 2026-11-09), one visit per unit,
 *  project and entry day (`latestVisitPerUnitDay`). `sinceDay` widens the
 *  window back to an older Saudi day (the preset of a ticket whose visit is
 *  older). ALL of them, read page by page by equipment code then entry
 *  (owner 2026-10-31, «لما اختار معدة معينة ماتكون ظاهرة ضمن المعدات
 *  المتاحة»: a single request capped at 200 dropped units). */
export async function fetchPartyVisits(
  party: SupplierPoParty,
  options: { sinceDay?: string | null } = {},
): Promise<PartyVisit[]> {
  const recent = defaultVisitsSince()
  const preset = options.sinceDay ? saudiDayStart(options.sinceDay) : null
  const since = preset && preset < recent ? preset : recent
  const rows: PartyVisit[] = []
  for (let from = 0; ; from += PARTY_VISITS_PAGE) {
    const page = unwrapRows<PartyVisit>(
      await partySiteVisits(party)
        .or(recentVisitOrClause(since))
        .order('equipment_code')
        .order('entry_id')
        .range(from, from + PARTY_VISITS_PAGE - 1),
    )
    rows.push(...page)
    if (page.length < PARTY_VISITS_PAGE) return latestVisitPerUnitDay(rows)
  }
}

/** Distinct companies of some visits, as picker options. */
export function visitCompanyOptions(
  visits: readonly PartyVisit[],
  lang: Language,
): AsyncSearchSelectOption[] {
  const seen = new Map<string, AsyncSearchSelectOption>()
  for (const visit of visits)
    if (!seen.has(visit.company_id))
      seen.set(visit.company_id, {
        value: visit.company_id,
        label: localizedName(
          lang,
          visit.company_name_ar,
          visit.company_name_en,
        ),
      })
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, lang))
}

/** Distinct projects of one company among some visits. */
export function visitProjectOptions(
  visits: readonly PartyVisit[],
  companyId: string,
  lang: Language,
): AsyncSearchSelectOption[] {
  const seen = new Map<string, AsyncSearchSelectOption>()
  for (const visit of visits)
    if (visit.company_id === companyId && !seen.has(visit.project_id))
      seen.set(visit.project_id, {
        value: visit.project_id,
        label: localizedName(
          lang,
          visit.project_name_ar,
          visit.project_name_en,
        ),
      })
  return [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, lang))
}

/** A static option list as a picker loader (substring match on the label). */
export function staticOptionLoader(
  options: readonly AsyncSearchSelectOption[],
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    const text = query.trim().toLowerCase()
    return (
      text
        ? options.filter((option) => option.label.toLowerCase().includes(text))
        : [...options]
    ).slice(0, 20)
  }
}

/** 0148 (owner 2026-10-25): the Saudi day a unit entered, as a date key —
 *  every unit of one PO entered on the same day, the PO's start date. */
export function visitEntryDay(visit: Pick<PartyVisit, 'entry_at'>): string {
  return saudiDateKey(visit.entry_at)
}

/** An option of the unit picker that also carries its visit's entry id. */
export interface EquipmentVisitOption extends AsyncSearchSelectOption {
  entryLogId: string
}

/**
 * «اضافة معدة» (owner rules 2026-10-19/20/25, migrations 0137/0138/0148,
 * 0188, 0194): only the party's units with a site visit of the PO's company
 * and project — inside now or exited (0188, owner 2026-11-09) — that entered
 * on `entryDay` when given (the day the PO's units share, 2026-11-14; the
 * start date is free), one option per unit, first 20 by code;
 * an exited visit is marked with `exitedLabel`. Without a start date the
 * closed visits of the last 60 Saudi days. The database re-checks every rule
 * in `add_supplier_po_equipment`.
 */
export function equipmentAtProjectOptionLoader(
  party: SupplierPoParty,
  companyId: string,
  projectId: string,
  options: {
    excludeEquipmentIds?: readonly string[]
    entryDay?: string
    exitedLabel?: string
  } = {},
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  const excluded = options.excludeEquipmentIds ?? []
  const nextDay = options.entryDay
    ? addDaysToDateKey(options.entryDay, 1)
    : null
  return async (query) => {
    let request = partySiteVisits(party)
      .eq('company_id', companyId)
      .eq('project_id', projectId)
      .order('equipment_code')
      // The open visit of a unit first, then its latest exit (0188).
      .order('exit_at', { ascending: false, nullsFirst: true })
      .limit(20)
    // 0148: only the units that entered on the PO's start date, inside now
    // or exited (0188); without one, the default window (since 1 August 2026).
    if (options.entryDay && nextDay)
      request = request
        .gte('entry_at', saudiDayStart(options.entryDay))
        .lt('entry_at', saudiDayStart(nextDay))
    else request = request.or(recentVisitOrClause())
    // Units already on the PO are not offered again (owner 2026-10-22).
    if (excluded.length)
      request = request.not('equipment_id', 'in', `(${excluded.join(',')})`)
    const searchFilter = buildSearchFilter(VISIT_SEARCH_FIELDS, query)
    if (searchFilter) request = request.or(searchFilter)
    const seen = new Set<string>()
    return unwrapRows<PartyVisit>(await request)
      .filter((visit) => {
        // One option per unit: its open visit, else its latest exit.
        if (seen.has(visit.equipment_id)) return false
        seen.add(visit.equipment_id)
        return true
      })
      .map((visit): EquipmentVisitOption => ({
        value: visit.equipment_id,
        // 0194: the visit the unit joins the PO through.
        entryLogId: visit.entry_id,
        label: visit.equipment_code,
        description: [
          visit.equipment_type,
          visit.equipment_plate_number,
          visit.exit_at ? options.exitedLabel : null,
        ]
          .filter(Boolean)
          .join(' · '),
      }))
  }
}

/** The unit behind a picked option, with its owner and supplier, so the
 *  dialog can lock the price of an internal one at 0. */
export async function fetchPurchasingUnit(
  equipmentId: string,
): Promise<PurchasingUnit | null> {
  const { data, error } = await supabase
    .from('equipment')
    .select(PURCHASING_UNIT_SELECT)
    .eq('id', equipmentId)
    .maybeSingle()
  if (error) return null
  return (data as unknown as PurchasingUnit | null) ?? null
}

// --- Writes (the four functions of 0136) --------------------------------------------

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

/** `create_supplier_po` (0138): the party (a lessor OR an owner class), the
 *  PO and its equipment in one call; returns the new PO id. */
export async function createSupplierPo(
  values: SupplierPoFormValues,
  lines: readonly SupplierPoCreateLine[] = [],
): Promise<RpcResult<string>> {
  return asResult<string>(
    await supabase.rpc('create_supplier_po', {
      p_lessor_id: values.lessor_id || null,
      p_owner_class: values.owner_class || null,
      p_company_id: values.company_id,
      p_project_id: values.project_id,
      p_start_date: values.start_date,
      p_notes: values.notes.trim() || null,
      // Owner 2026-12-09: each item carries its own «ايجار الدوام الاضافي»
      // (a JSON number) only when the unit has one.
      p_equipment: supplierPoEquipmentPayload(lines),
    }),
  )
}

/** `add_supplier_po_equipment`: returns the new line id. */
export async function addSupplierPoEquipment(input: {
  poId: string
  equipmentId: string
  /** Optional since 0138 (null = «تحتاج سعر»). */
  price: number | null
  /** 0157: per month or per day. */
  rateUnit: SupplierPoRateUnit
  note: string
  /** 0194: the visit's entry the unit joins through; sent only when known. */
  entryLogId?: string | null
  /** Owner 2026-12-09: the unit's «ايجار الدوام الاضافي» as typed (blank =
   *  none); sent only when there is one. */
  additionalShiftAmount?: string
}): Promise<RpcResult<string>> {
  const additional = supplierPoAdditionalAmountValue(
    input.additionalShiftAmount ?? '',
  )
  return asResult<string>(
    await supabase.rpc('add_supplier_po_equipment', {
      p_po_id: input.poId,
      p_equipment_id: input.equipmentId,
      p_price: input.price,
      p_note: input.note.trim() || null,
      p_rate_unit: input.rateUnit,
      ...(input.entryLogId ? { p_entry_log_id: input.entryLogId } : {}),
      ...(additional !== null ? { p_additional_shift_amount: additional } : {}),
    }),
  )
}

/** `update_supplier_po_equipment_price`. */
export async function updateSupplierPoEquipmentPrice(input: {
  lineId: string
  price: number
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_supplier_po_equipment_price', {
      p_line_id: input.lineId,
      p_price: input.price,
    }),
  )
}

/** `update_supplier_po_equipment` (0142/0157): the price (null = unpriced),
 *  the note and the price unit of a DRAFT PO's line in one call; owner
 *  2026-12-09: the unit's additional-shift amount, sent only when it changed
 *  (a new value, or the clear flag when the field was emptied). */
export async function updateSupplierPoEquipment(input: {
  lineId: string
  price: number | null
  rateUnit: SupplierPoRateUnit
  note: string
  /** The field as typed (blank = none). */
  additionalShiftAmount: string
  /** The line's amount before the edit. */
  currentAdditionalShiftAmount: number | string | null
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_supplier_po_equipment', {
      p_line_id: input.lineId,
      p_price: input.price,
      p_note: input.note.trim() || null,
      p_rate_unit: input.rateUnit,
      ...supplierPoAdditionalAmountPatch(
        input.additionalShiftAmount,
        input.currentAdditionalShiftAmount,
      ),
    }),
  )
}

/** `set_supplier_po_line_additional_amount` (owner 2026-12-09): the one way
 *  to change an APPROVED PO's unit amount (a draft's too); blank clears. */
export async function setSupplierPoLineAdditionalAmount(input: {
  lineId: string
  /** The field as typed (blank = none). */
  additionalShiftAmount: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('set_supplier_po_line_additional_amount', {
      p_line_id: input.lineId,
      p_amount: supplierPoAdditionalAmountValue(input.additionalShiftAmount),
    }),
  )
}

/** What `remove_supplier_po_equipment` (0187) did with the line's card. */
export interface RemovedSupplierPoLine {
  line_id: string
  card_id: string
  /** True when the card had no other use and went with the line. */
  card_deleted: boolean
}

/** `remove_supplier_po_equipment` (0187): removes a line from a draft PO
 *  with an optional note (the event `equipment_removed`). */
export async function removeSupplierPoEquipment(input: {
  lineId: string
  note: string
}): Promise<RpcResult<RemovedSupplierPoLine>> {
  return asResult<RemovedSupplierPoLine>(
    await supabase.rpc('remove_supplier_po_equipment', {
      p_line_id: input.lineId,
      p_note: input.note.trim() || null,
    }),
  )
}

/** `update_supplier_po` (0142): the start date and the notes of a PO (the
 *  additional-shift amount lives on each unit since 2026-12-09). */
export async function updateSupplierPo(input: {
  poId: string
  startDate: string
  notes: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('update_supplier_po', {
      p_po_id: input.poId,
      p_start_date: input.startDate,
      p_notes: input.notes.trim() || null,
    }),
  )
}

/** `approve_supplier_po` (0160): a draft PO becomes approved and locked;
 *  the database checks the permission, the creator and the prices. */
export async function approveSupplierPo(
  poId: string,
): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('approve_supplier_po', { p_po_id: poId }),
  )
}

/** `return_supplier_po_approval` (0189, «رجوع للتعديل»): an APPROVED PO
 *  goes back to draft with an optional note, so it can be changed — the way
 *  to change an approved PO now that a PO is never closed. The database
 *  checks `purchasing.approve`. */
export async function returnSupplierPoApproval(input: {
  poId: string
  note: string
}): Promise<RpcResult<null>> {
  return asResult<null>(
    await supabase.rpc('return_supplier_po_approval', {
      p_po_id: input.poId,
      p_note: input.note.trim() || null,
    }),
  )
}

/** What `delete_supplier_po` (0193) removed. */
export interface DeletedSupplierPo {
  po_id: string
  po_number: string
  line_count: number
  cards_deleted: number
}

/** `delete_supplier_po` (0193): deletes a DRAFT PO that still carries its
 *  draft reference, with its lines (and the cards nothing else uses). The
 *  database checks `purchasing.manage`, the draft state and the number. */
export async function deleteSupplierPo(
  poId: string,
): Promise<RpcResult<DeletedSupplierPo>> {
  return asResult<DeletedSupplierPo>(
    await supabase.rpc('delete_supplier_po', { p_po_id: poId }),
  )
}

/**
 * The duplicate warning's read (owner 2026-11-11): the party's lines on
 * `purchasing_po_units` in one company and project — optionally without one
 * PO and for one unit. Newest start date first, bounded; THROWS on a failed
 * query, so a failed check is never «no existing PO».
 */
export async function fetchExistingUnitPos(
  party: SupplierPoParty,
  companyId: string,
  projectId: string,
  options: { excludePoId?: string; equipmentId?: string } = {},
  signal?: AbortSignal,
): Promise<ExistingUnitPo[]> {
  let request = supabase
    .from('purchasing_po_units')
    .select('equipment_id,supplier_po_id,po_number,start_date,approval_status')
    .eq('company_id', companyId)
    .eq('project_id', projectId)
  request = party.owner_class
    ? request.eq('owner_class', party.owner_class)
    : request.eq('lessor_id', party.lessor_id)
  if (options.excludePoId)
    request = request.neq('supplier_po_id', options.excludePoId)
  if (options.equipmentId)
    request = request.eq('equipment_id', options.equipmentId)
  request = request
    .order('start_date', { ascending: false })
    .order('po_number', { ascending: false })
    .limit(1000)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows<ExistingUnitPo>(await request)
}
