import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import type { Language, TranslationKey } from '@/i18n/translations'
import type { PostgresLikeError } from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import { buildSearchFilter, COMPANY_PROJECT_SEARCH_FIELDS } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import {
  PARTY_CLASS_PREFIX,
  partyFilterArgs,
  SUPPLIER_OWNER_CLASSES,
  SUPPLIER_OWNER_CLASS_LABEL_KEYS,
  type SupplierFiguresCall,
  type SupplierTransferCandidate,
  type SupplierWaitingRow,
  type SupplierWaitingSort,
} from '@/lib/supplierInvoices'

/**
 * «فواتير الموردين» (0239) — the DATA side: «بانتظار الفوترة» over
 * `supplier_invoice_waiting_units(month, lessor, owner_class, company,
 * project)` with the search, the order and the page applied on top by
 * PostgREST (RLS: `purchasing.view`), the dialog's units over
 * `supplier_transfer_candidates(month)`, the selectors of the filters, and
 * the call of the SECURITY DEFINER `set_card_month_supplier_figures`
 * (`purchasing.manage`). Every read throws on a failure, so a screen shows
 * its error state, never an empty list.
 */

export type RpcResult<T> =
  { data: T; error: null } | { data: null; error: PostgresLikeError }

/** The waiting list's columns the screen reads. */
const WAITING_SELECT = [
  'card_month_id',
  'card_id',
  'month',
  'lessor_id',
  'owner_class',
  'party_name',
  'equipment_id',
  'equipment_code',
  'equipment_type',
  'equipment_plate_number',
  'equipment_chassis_number',
  'company_id',
  'company_name_ar',
  'company_name_en',
  'project_id',
  'project_name_ar',
  'project_name_en',
  'contractor_equipment_code',
  'supplier_po_id',
  'supplier_po_number',
  'supplier_po_approval_status',
  'status',
  'display_status',
  'hold_reason_code',
  'hold_reason_name_ar',
  'hold_reason_name_en',
  'hold_note',
  'hours',
  'days',
  'additional_hours',
  'additional_days',
  'supplier_hours',
  'supplier_days',
  'supplier_additional_hours',
  'supplier_additional_days',
  'supplier_figures_set',
  'supplier_figures_differ',
  'supplier_figures_note',
  'supplier_figures_reason',
  'supplier_transfer_target_month_id',
  'supplier_transfer_target_code',
  'supplier_received_hours',
  'supplier_received_days',
  'supplier_received_additional_hours',
  'supplier_received_additional_days',
  'supplier_received_from',
  'supplier_price',
  'supplier_rate_unit',
  'supplier_additional_amount',
  'supplier_due_basic',
  'supplier_due_additional',
  'supplier_due_total',
  'blocked_reason',
  'supplier_invoice_id',
  'supplier_invoice_number',
].join(',')

/** The search box matches the unit code, the plate and «ترقيم الشركة». */
export const SUPPLIER_WAITING_SEARCH_FIELDS = [
  'equipment_code',
  'equipment_plate_number',
  'contractor_equipment_code',
] as const

export interface SupplierWaitingRequest {
  /** The first day of the work month, `YYYY-MM-01`. */
  monthStart: string
  search: string
  party: string
  companyId: string
  projectId: string
  sort: SupplierWaitingSort
  direction: 'asc' | 'desc'
  page: number
  pageSize: number
}

/**
 * One page of «بانتظار الفوترة»: the unit-months of the month not on a
 * supplier invoice yet, with the exact count of the filtered list.
 */
export async function fetchSupplierWaitingPage(
  request: SupplierWaitingRequest,
  signal?: AbortSignal,
): Promise<{ rows: SupplierWaitingRow[]; count: number }> {
  const party = partyFilterArgs(request.party)
  let filters = supabase
    .rpc(
      'supplier_invoice_waiting_units',
      {
        p_month: request.monthStart,
        p_lessor_id: party.p_lessor_id,
        p_owner_class: party.p_owner_class,
        p_company_id: request.companyId || null,
        p_project_id: request.projectId || null,
      },
      { count: 'exact' },
    )
    // «بانتظار الفوترة»: a month already on a supplier invoice is done.
    .is('supplier_invoice_id', null)
  const searchFilter = buildSearchFilter(
    SUPPLIER_WAITING_SEARCH_FIELDS,
    request.search,
  )
  if (searchFilter) filters = filters.or(searchFilter)
  const ascending = request.direction === 'asc'
  let query = filters
    .select(WAITING_SELECT)
    .order(request.sort, { ascending, nullsFirst: false })
    .order('equipment_code', { ascending: true })
    .order('card_month_id', { ascending: true })
  const from = (request.page - 1) * request.pageSize
  query = query.range(from, from + request.pageSize - 1)
  if (signal) query = query.abortSignal(signal)
  const { data, error, count } = await query
  if (error) throw error
  return {
    rows: (data ?? []) as unknown as SupplierWaitingRow[],
    count: count ?? 0,
  }
}

/** The units the dialog offers for «تعويض معدة اخرى». */
export async function fetchSupplierTransferCandidates(
  monthId: string,
  signal?: AbortSignal,
): Promise<SupplierTransferCandidate[]> {
  let query = supabase.rpc('supplier_transfer_candidates', {
    p_month_id: monthId,
  })
  if (signal) query = query.abortSignal(signal)
  return unwrapRows<SupplierTransferCandidate>(await query)
}

/** Saves «ساعات المورد» of one unit-month. True when something changed. */
export async function setCardMonthSupplierFigures(
  call: SupplierFiguresCall,
): Promise<RpcResult<boolean>> {
  const { data, error } = await supabase.rpc(
    'set_card_month_supplier_figures',
    call,
  )
  if (error)
    return {
      data: null,
      error: {
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      },
    }
  return { data: data === true, error: null }
}

// --- The filters' selectors ------------------------------------------------------------

/**
 * The supplier filter: the three owner classes first (matched by their
 * label; the owned «العزاني» units never come here), then the lessors by
 * server-side search, 20 at most.
 */
export function supplierPartyOptionLoader(
  t: (key: TranslationKey) => string,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    const text = query.trim().toLowerCase()
    const classes = SUPPLIER_OWNER_CLASSES.map((owner) => ({
      value: `${PARTY_CLASS_PREFIX}${owner}`,
      label: t(SUPPLIER_OWNER_CLASS_LABEL_KEYS[owner]),
    })).filter((option) => !text || option.label.toLowerCase().includes(text))
    let request = supabase
      .from('lessors')
      .select('id,name')
      .order('name')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(['name'], query)
    if (searchFilter) request = request.or(searchFilter)
    const lessors = unwrapRows<{ id: string; name: string }>(await request)
    return [
      ...classes,
      ...lessors
        .slice(0, 20 - classes.length)
        .map((lessor) => ({ value: lessor.id, label: lessor.name })),
    ]
  }
}

type NamedRow = { id: string; name_ar: string | null; name_en: string | null }

/** The company filter: every company, searched by name, 20 at most. */
export function companyOptionLoader(
  lang: Language,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    let request = supabase
      .from('companies')
      .select('id,name_ar,name_en')
      .order(lang === 'ar' ? 'name_ar' : 'name_en')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
    if (searchFilter) request = request.or(searchFilter)
    return unwrapRows<NamedRow>(await request).map((row) => ({
      value: row.id,
      label: localizedName(lang, row.name_ar, row.name_en),
    }))
  }
}

/**
 * The project filter: the projects of the chosen company only (the frame:
 * «المشروع يتبع الشركة»), searched by name, 20 at most — the projects where
 * that company's units actually are: a project with at least one
 * `equipment_cards` row of the company (an inner embed through the card's
 * one `project_id` key, one card per project, so 20 rows are 20 projects;
 * RLS of the cards: `purchasing.view` or `sales.view`). NOT
 * `company_projects`: company and project are independent selections at
 * entry and that link table never restricts them (AGENTS.md); on production
 * 30 of the 84 company / project pairs of the cards had no link row
 * (2026-12-13), so it would hide real pairs.
 */
export function companyProjectOptionLoader(
  lang: Language,
  companyId: string,
): (query: string) => Promise<AsyncSearchSelectOption[]> {
  return async (query) => {
    if (!companyId) return []
    let request = supabase
      .from('projects')
      .select('id,name_ar,name_en,equipment_cards!project_id!inner(id)')
      .eq('equipment_cards.company_id', companyId)
      .limit(1, { foreignTable: 'equipment_cards' })
      .order(lang === 'ar' ? 'name_ar' : 'name_en')
      .order('id')
      .limit(20)
    const searchFilter = buildSearchFilter(COMPANY_PROJECT_SEARCH_FIELDS, query)
    if (searchFilter) request = request.or(searchFilter)
    // The map reads only the three name fields, which drops the embed.
    return unwrapRows<NamedRow>(await request).map((row) => ({
      value: row.id,
      label: localizedName(lang, row.name_ar, row.name_en),
    }))
  }
}

/** The names of the filters restored from the URL (one bounded read each). */
export async function fetchFilterNames(
  ids: { party: string; companyId: string; projectId: string },
  lang: Language,
  t: (key: TranslationKey) => string,
): Promise<{ party: string; company: string; project: string }> {
  const names = { party: '', company: '', project: '' }
  const ownerClass = ids.party.startsWith(PARTY_CLASS_PREFIX)
    ? ids.party.slice(PARTY_CLASS_PREFIX.length)
    : null
  const tasks: Promise<void>[] = []
  if (ownerClass !== null) {
    const key =
      SUPPLIER_OWNER_CLASS_LABEL_KEYS[
        ownerClass as keyof typeof SUPPLIER_OWNER_CLASS_LABEL_KEYS
      ]
    if (key) names.party = t(key)
  } else if (ids.party)
    tasks.push(
      (async () => {
        const { data } = await supabase
          .from('lessors')
          .select('name')
          .eq('id', ids.party)
          .maybeSingle()
        names.party = (data as { name?: string } | null)?.name ?? ''
      })(),
    )
  // A project by its id alone (never through company_projects), so a pair
  // the cards hold without a link row is restored too.
  const named = async (table: 'companies' | 'projects', id: string) => {
    const { data } = await supabase
      .from(table)
      .select('id,name_ar,name_en')
      .eq('id', id)
      .maybeSingle()
    const row = data as NamedRow | null
    return row ? localizedName(lang, row.name_ar, row.name_en) : ''
  }
  if (ids.companyId)
    tasks.push(
      named('companies', ids.companyId).then((name) => {
        names.company = name
      }),
    )
  if (ids.projectId)
    tasks.push(
      named('projects', ids.projectId).then((name) => {
        names.project = name
      }),
    )
  await Promise.all(tasks)
  return names
}
