import type { DataListConfig, ListFilter } from '@/components/data-list/types'
import { EMPTY_FILTER_VALUE } from '@/lib/applyListFilters'
import { addDaysToDateKey } from '@/lib/calendar'
import type {
  DocumentExpiry,
  DocumentState,
  DocumentTypeKey,
  RegistrationVariant,
} from '@/lib/equipmentDocuments'
import { isDateKey } from '@/lib/saudiTime'
import { searchTermParts } from '@/lib/search'
import type { OwnershipStatus } from '@/lib/types'

/**
 * «قائمة المستندات» (/equipment/documents, owner 2026-12-23, Figma «المعدات»
 * section 6): the pure rules between the URL, the row of filters and the
 * readers of migrations 0283 and 0288. No React and no client here; the calls
 * are in `equipmentDocumentListData.ts`.
 *
 * One rule holds the page together: the rows and every number (the four cards,
 * the totals) are read from ONE `DocumentListQuery`, so a card's units are
 * always the units of the rows it opens.
 */

export const EQUIPMENT_DOCUMENTS_PATH = '/equipment/documents'

// ------------------------------------------------------------------- the rows

/** A row of the view equipment_document_rows (0283). */
export interface EquipmentDocumentListRow {
  row_key: string
  equipment_id: string
  equipment_code: string
  equipment_type: string | null
  ownership_status: OwnershipStatus
  /** NULL = a named document («مستندات اخرى»). */
  document_type_id: string | null
  document_type_key: DocumentTypeKey | null
  document_name: string
  expiry: DocumentExpiry
  needed: boolean
  title: string | null
  document_id: string | null
  variant: RegistrationVariant | null
  issued_on: string | null
  expires_on: string | null
  storage_path: string | null
  file_name: string | null
  mime_type: string | null
  size_bytes: number | null
  uploaded_at: string | null
  document_updated_at: string | null
  state: DocumentState
  days_left: number | null
}

export const EQUIPMENT_DOCUMENT_ROW_SELECT =
  'row_key,equipment_id,equipment_code,equipment_type,ownership_status,document_type_id,document_type_key,document_name,expiry,needed,title,document_id,variant,issued_on,expires_on,storage_path,file_name,mime_type,size_bytes,uploaded_at,document_updated_at,state,days_left'

/** A row of equipment_document_missing_by_type (0283). */
export interface MissingByTypeRow {
  document_type_id: string
  document_type_key: DocumentTypeKey | null
  document_name: string
  expiry: DocumentExpiry
  document_position: number
  needed_count: number
  uploaded_count: number
  missing_count: number
}

// --------------------------------------------------------- the four cards

/**
 * The page's general filter (owner 2026-12-23, his picture «لوحة المعدات»):
 * four cards that count UNITS, and the only way to pick a state.
 *   expired / expiring  units with at least one such followed document;
 *   missing             units with at least one needed document with no file;
 *   complete            units whose every followed document is «ساري».
 */
export type DocumentsCard = 'expired' | 'expiring' | 'missing' | 'complete'
export const DOCUMENTS_CARDS: readonly DocumentsCard[] = [
  'expired',
  'expiring',
  'missing',
  'complete',
]

export interface DocumentsView {
  /** The pressed card; null = every uploaded document. */
  card: DocumentsCard | null
  /** The type whose units are open; only on «ناقصة». */
  typeId: string | null
}

const CARD_PARAM = 'state'
const TYPE_PARAM = 'type'
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** What the URL opens; an unknown value reads as no card. */
export function readDocumentsView(
  get: (name: string) => string | null,
): DocumentsView {
  const raw = get(CARD_PARAM)
  const card = DOCUMENTS_CARDS.find((item) => item === raw) ?? null
  const typeId = get(TYPE_PARAM)
  return {
    card,
    typeId: card === 'missing' && typeId && UUID.test(typeId) ? typeId : null,
  }
}

/** The query string with another view; the page goes back to the first. */
export function withDocumentsView(search: string, view: DocumentsView): string {
  const params = new URLSearchParams(search)
  const put = (name: string, value: string | null) =>
    value ? params.set(name, value) : params.delete(name)
  put(CARD_PARAM, view.card)
  put(TYPE_PARAM, view.card === 'missing' ? view.typeId : null)
  params.delete('page')
  return params.toString()
}

/** The states a view lists. Without a card: every document that has a file (a
 *  missing one is not a document, it is read under «ناقصة»). */
export function viewStates(view: DocumentsView): DocumentState[] {
  if (view.card === 'complete') return ['valid']
  return view.card ? [view.card] : ['expired', 'expiring', 'valid']
}

// ------------------------------------------------------------------ counts

/** The row of equipment_document_unit_counts (0288). */
export interface DocumentCounts {
  /** The number on each card. */
  units: Record<DocumentsCard, number>
  /** The rows behind them, for the paging. */
  documents: Record<'expired' | 'expiring' | 'valid' | 'complete', number>
}

/** null for a missing row or number: no number is shown, never a 0. */
export function documentCountsOf(row: unknown): DocumentCounts | null {
  if (!row || typeof row !== 'object') return null
  const source = row as Record<string, unknown>
  const counts = {
    units: {
      expired: source.expired_units,
      expiring: source.expiring_units,
      missing: source.missing_units,
      complete: source.complete_units,
    },
    documents: {
      expired: source.expired_documents,
      expiring: source.expiring_documents,
      valid: source.valid_documents,
      complete: source.complete_documents,
    },
  }
  return [
    ...Object.values(counts.units),
    ...Object.values(counts.documents),
  ].every((value) => typeof value === 'number')
    ? (counts as DocumentCounts)
    : null
}

/** How many rows the open list has; null on «ناقصة», whose lines and opened
 *  type take their numbers from the by-type read. */
export function viewTotal(
  { documents }: DocumentCounts,
  { card }: DocumentsView,
): number | null {
  if (card === 'missing') return null
  return card
    ? documents[card]
    : documents.expired + documents.expiring + documents.valid
}

// ----------------------------------------------------------------- filters

export const DOCUMENT_TYPE_FILTER = 'document_type_id'
export const DOCUMENT_OWNER_FILTER = 'ownership_status'
/** «خلال N يوم», kept as the number of days so a saved link stays relative. */
export const DOCUMENT_DAYS_FILTER = 'days_left'
export const DOCUMENT_EXPIRES_FILTER = 'expires_on'

/** «مالك اخر» has no documents, so it is not offered. */
export const DOCUMENT_OWNERS: readonly OwnershipStatus[] = [
  'alazani',
  'takween',
  'third_party_f',
  'third_party_partnership_b',
]

/** «مستندات اخرى» among the types (a NULL type). */
export const OTHER_DOCUMENTS = EMPTY_FILTER_VALUE

export type DocumentPeriod =
  | { kind: 'all' }
  | { kind: 'days'; days: number }
  | { kind: 'custom'; from: string; to: string }

/** The ready periods under each card: an expired document is in none of them,
 *  a unit is complete only when nothing ends within 30 days. */
export const DOCUMENT_PERIOD_DAYS: Readonly<
  Record<'all' | Exclude<DocumentsCard, 'missing'>, readonly number[]>
> = { all: [7, 14, 60, 90], expired: [], expiring: [7, 14], complete: [60, 90] }

export interface DocumentFilterValues {
  typeIds: string[]
  owners: OwnershipStatus[]
  period: DocumentPeriod
}

const valuesOf = (filter: ListFilter | undefined): string[] =>
  filter
    ? filter.value
        .split(',')
        .map((entry) => entry.trim())
        .filter(Boolean)
    : []

function readPeriod(filters: readonly ListFilter[]): DocumentPeriod {
  const days = filters.find((item) => item.field === DOCUMENT_DAYS_FILTER)
  if (days) {
    const count = Number(days.value)
    if (Number.isSafeInteger(count) && count > 0 && count <= 3650)
      return { kind: 'days', days: count }
  }
  const range = filters.find((item) => item.field === DOCUMENT_EXPIRES_FILTER)
  if (!range) return { kind: 'all' }
  const valid = (value: string | undefined) => (isDateKey(value) ? value : '')
  const from = range.operator === 'lte' ? '' : valid(range.value)
  const to =
    range.operator === 'lte'
      ? valid(range.value)
      : range.operator === 'between'
        ? valid(range.valueTo)
        : ''
  return from || to ? { kind: 'custom', from, to } : { kind: 'all' }
}

/** The controls' values for the list's filters (unknown shapes read empty). */
export function readDocumentFilters(
  filters: readonly ListFilter[],
): DocumentFilterValues {
  const find = (field: string) => filters.find((item) => item.field === field)
  return {
    typeIds: valuesOf(find(DOCUMENT_TYPE_FILTER)).filter(
      (value) => value === OTHER_DOCUMENTS || UUID.test(value),
    ),
    owners: valuesOf(find(DOCUMENT_OWNER_FILTER)).filter((value) =>
      DOCUMENT_OWNERS.includes(value as OwnershipStatus),
    ) as OwnershipStatus[],
    period: readPeriod(filters),
  }
}

/** The list's filters for the controls' values. */
export function writeDocumentFilters(
  values: DocumentFilterValues,
): ListFilter[] {
  const out: ListFilter[] = []
  const add = (filter: Omit<ListFilter, 'id'>) =>
    out.push({ id: filter.field, ...filter })
  if (values.typeIds.length)
    add({
      field: DOCUMENT_TYPE_FILTER,
      operator: 'in',
      value: values.typeIds.join(','),
    })
  if (values.owners.length)
    add({
      field: DOCUMENT_OWNER_FILTER,
      operator: 'in',
      value: values.owners.join(','),
    })
  const { period } = values
  if (period.kind === 'days')
    add({
      field: DOCUMENT_DAYS_FILTER,
      operator: 'lte',
      value: String(period.days),
    })
  if (period.kind === 'custom') {
    if (period.from && period.to)
      add({
        field: DOCUMENT_EXPIRES_FILTER,
        operator: 'between',
        value: period.from,
        valueTo: period.to,
      })
    else if (period.from)
      add({
        field: DOCUMENT_EXPIRES_FILTER,
        operator: 'gte',
        value: period.from,
      })
    else if (period.to)
      add({ field: DOCUMENT_EXPIRES_FILTER, operator: 'lte', value: period.to })
  }
  return out
}

/** Whether anything differs from a fresh visit (the X can be pressed).
 *  `freshOwners` = the owners the user's role opens on, compared as a set. */
export function documentFiltersActive(
  values: DocumentFilterValues,
  freshOwners: readonly OwnershipStatus[] = [],
): boolean {
  const sameOwners =
    values.owners.length === freshOwners.length &&
    freshOwners.every((owner) => values.owners.includes(owner))
  return (
    !sameOwners || values.typeIds.length > 0 || values.period.kind !== 'all'
  )
}

/** The expiry dates a period stands for, both ends included, '' = open.
 *  «خلال N يوم» starts today: an expired document is not in it. */
export function periodRange(
  period: DocumentPeriod,
  today: string,
): { from: string; to: string } {
  if (period.kind === 'days')
    return { from: today, to: addDaysToDateKey(today, period.days) ?? '' }
  if (period.kind === 'custom') return { from: period.from, to: period.to }
  return { from: '', to: '' }
}

// ------------------------------------------------- one query for everything

export interface DocumentListQuery {
  /** The sanitised term, '' = no search. */
  term: string
  /** Its normalised form, matched on `document_name_search`. */
  text: string
  /** Units whose PREVIOUS code matched the term. */
  previousIds: readonly string[]
  owners: readonly OwnershipStatus[]
  typeIds: readonly string[]
  from: string
  to: string
}

export function documentListQuery(
  search: string,
  previousIds: readonly string[],
  values: DocumentFilterValues,
  today: string,
): DocumentListQuery {
  const parts = searchTermParts(search)
  return {
    term: parts?.term ?? '',
    text: parts?.normalized ?? '',
    previousIds: parts ? previousIds : [],
    owners: values.owners,
    typeIds: values.typeIds,
    ...periodRange(values.period, today),
  }
}

/** The arguments the functions of 0283 and 0288 share. */
export function missingByTypeArgs(query: DocumentListQuery) {
  return {
    p_search: query.term || null,
    p_search_text: query.text || null,
    p_equipment_ids: query.previousIds.length ? [...query.previousIds] : null,
    p_owners: query.owners.length ? [...query.owners] : null,
    // A NULL element is «مستندات اخرى».
    p_type_ids: query.typeIds.length
      ? query.typeIds.map((id) => (id === OTHER_DOCUMENTS ? null : id))
      : null,
  }
}

/** The arguments of the two functions of 0288. */
export function documentCountArgs(query: DocumentListQuery) {
  return {
    ...missingByTypeArgs(query),
    p_expires_from: query.from || null,
    p_expires_to: query.to || null,
  }
}

/** The search of the rows: the same OR parts as the functions' p_search. */
export function documentSearchOr(query: DocumentListQuery): string | null {
  if (!query.term) return null
  const parts = [`equipment_code.ilike.%${query.term}%`]
  if (query.text) parts.push(`document_name_search.ilike.%${query.text}%`)
  if (query.previousIds.length)
    parts.push(`equipment_id.in.(${query.previousIds.join(',')})`)
  return parts.join(',')
}

// -------------------------------------------------------- the list's config

export const equipmentDocumentListConfig: DataListConfig = {
  id: 'equipmentDocuments',
  searchPlaceholder: 'eqDocsListSearch',
  searchFields: ['equipment_code', 'document_name_search'],
  // «الاقرب انتهاء» first: the longest expired, then what ends soonest.
  defaultSort: 'expires_on',
  defaultDirection: 'asc',
  filterFields: [
    {
      key: DOCUMENT_TYPE_FILTER,
      label: 'eqDocsListColDocument',
      type: 'select',
      operators: ['in'],
      multiple: true,
      options: [],
    },
    {
      key: DOCUMENT_OWNER_FILTER,
      label: 'ownershipStatus',
      type: 'select',
      operators: ['in'],
      multiple: true,
      options: [],
    },
    {
      key: DOCUMENT_DAYS_FILTER,
      label: 'eqDocsListPeriod',
      type: 'number',
      operators: ['lte'],
    },
    {
      key: DOCUMENT_EXPIRES_FILTER,
      label: 'eqDocsListPeriod',
      type: 'date',
      operators: ['between', 'gte', 'lte'],
    },
  ],
  sortableFields: [
    { key: 'expires_on', label: 'eqDocsListSortExpiry' },
    { key: 'equipment_code', label: 'eqListSortCode' },
    { key: 'document_name', label: 'eqDocsListSortDocument' },
    { key: 'uploaded_at', label: 'eqDocsListSortUploaded' },
  ],
}

// ---------------------------------------------------------------- the words

/** Arabic: one, two, three to ten, eleven and more. */
const AR_UNITS = {
  day: ['يوم', 'يومين', 'ايام', 'يوم'],
  month: ['شهر', 'شهرين', 'اشهر', 'شهر'],
  year: ['سنة', 'سنتين', 'سنوات', 'سنة'],
} as const

function amountWords(
  amount: number,
  unit: keyof typeof AR_UNITS,
  lang: 'ar' | 'en',
): string {
  if (lang === 'en') return `${amount} ${unit}${amount === 1 ? '' : 's'}`
  const [one, two, few, many] = AR_UNITS[unit]
  if (amount === 1) return one
  if (amount === 2) return two
  return `${amount} ${amount <= 10 ? few : many}`
}

/**
 * How far the expiry is, as the approved drawing writes it: what is left in
 * days («باقي يومين», «باقي 3 ايام»), what has passed in its largest whole
 * unit («من 5 اشهر», «من سنتين»). null without an expiry date.
 */
export function expiryWords(
  daysLeft: number | null,
  lang: 'ar' | 'en',
): string | null {
  if (daysLeft === null) return null
  if (daysLeft === 0) return lang === 'ar' ? 'ينتهي اليوم' : 'Expires today'
  if (daysLeft > 0) {
    const words = amountWords(daysLeft, 'day', lang)
    return lang === 'ar' ? `باقي ${words}` : `${words} left`
  }
  const passed = -daysLeft
  const words =
    passed >= 365
      ? amountWords(Math.floor(passed / 365), 'year', lang)
      : passed >= 30
        ? amountWords(Math.floor(passed / 30), 'month', lang)
        : amountWords(passed, 'day', lang)
  return lang === 'ar' ? `من ${words}` : `${words} ago`
}
