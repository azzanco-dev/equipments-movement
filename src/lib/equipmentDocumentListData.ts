import {
  EQUIPMENT_DOCUMENT_ROW_SELECT,
  documentCountArgs,
  documentCountsOf,
  documentSearchOr,
  missingByTypeArgs,
  viewStates,
  type DocumentCounts,
  type DocumentListQuery,
  type DocumentsView,
  type EquipmentDocumentListRow,
  type MissingByTypeRow,
} from '@/lib/equipmentDocumentList'
import type { DocumentTypeKey } from '@/lib/equipmentDocuments'
import { fetchPreviousCodeMatchIds } from '@/lib/equipmentCodeHistory'
import { applyListFilters } from '@/lib/applyListFilters'
import { searchTermParts } from '@/lib/search'
import { supabase } from '@/lib/supabase'
import { SupabaseLoadError, unwrapRows } from '@/lib/supabaseResult'

/**
 * The reads of «قائمة المستندات» (migrations 0283 and 0288): the page's rows,
 * its numbers in one call, and «ناقصة» by type. All server-side; a failed read
 * throws `SupabaseLoadError` (never the raw error, never an empty list).
 */

/** Units whose previous code matches the search (none without a search). */
export async function fetchPreviousUnits(
  search: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const parts = searchTermParts(search)
  if (!parts) return []
  const { ids, error } = await fetchPreviousCodeMatchIds(
    supabase,
    parts.term,
    signal,
  )
  if (error) throw new SupabaseLoadError()
  return ids
}

export interface DocumentPageInput {
  query: DocumentListQuery
  view: DocumentsView
  sort: string
  direction: 'asc' | 'desc'
  /** Zero-based, both ends included (a PostgREST range). */
  from: number
  to: number
  signal?: AbortSignal
}

const TYPE_FIELD = new Set(['document_type_id'])

/** The rows of the view under the query, one or more states of it. */
function viewRequest(query: DocumentListQuery, view: DocumentsView) {
  let request = supabase
    .from('equipment_document_rows')
    .select(EQUIPMENT_DOCUMENT_ROW_SELECT)
    .in('state', viewStates(view))
  if (view.typeId) request = request.eq('document_type_id', view.typeId)
  if (query.owners.length)
    request = request.in('ownership_status', [...query.owners])
  if (query.typeIds.length)
    request = applyListFilters(
      request,
      [
        {
          id: 'type',
          field: 'document_type_id',
          operator: 'in',
          value: query.typeIds.join(','),
        },
      ],
      TYPE_FIELD,
    )
  // A missing document has no expiry, so the period never binds it (0283).
  if (view.card !== 'missing') {
    if (query.from) request = request.gte('expires_on', query.from)
    if (query.to) request = request.lte('expires_on', query.to)
  }
  const or = documentSearchOr(query)
  return or ? request.or(or) : request
}

/** The rows of complete units: a fact of the whole unit, so the database
 *  decides it, with the same filters as its arguments (0288). */
function completeRequest(query: DocumentListQuery) {
  return supabase
    .rpc('equipment_document_complete_rows', documentCountArgs(query))
    .select(EQUIPMENT_DOCUMENT_ROW_SELECT)
}

/** One range of the open list. No count: the total is `viewTotal`. */
export async function fetchDocumentRows({
  query,
  view,
  sort,
  direction,
  from,
  to,
  signal,
}: DocumentPageInput): Promise<EquipmentDocumentListRow[]> {
  const rows =
    view.card === 'complete' ? completeRequest(query) : viewRequest(query, view)
  let request = rows
    .order(sort, { ascending: direction === 'asc', nullsFirst: false })
    .order('row_key', { ascending: true })
    .range(from, to)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows(
    (await request) as unknown as {
      data: EquipmentDocumentListRow[] | null
      error: unknown
    },
  )
}

/** Every number of the page in one call. */
export async function fetchDocumentCounts(
  query: DocumentListQuery,
  signal?: AbortSignal,
): Promise<DocumentCounts> {
  let request = supabase.rpc(
    'equipment_document_unit_counts',
    documentCountArgs(query),
  )
  if (signal) request = request.abortSignal(signal)
  const { data, error } = await request
  const counts = error
    ? null
    : documentCountsOf(Array.isArray(data) ? data[0] : data)
  if (!counts) throw new SupabaseLoadError()
  return counts
}

/** «ناقصة»: one row per type with a missing document, most first. */
export async function fetchMissingByType(
  query: DocumentListQuery,
  signal?: AbortSignal,
): Promise<MissingByTypeRow[]> {
  let request = supabase.rpc(
    'equipment_document_missing_by_type',
    missingByTypeArgs(query),
  )
  if (signal) request = request.abortSignal(signal)
  return unwrapRows(
    (await request) as unknown as {
      data: MissingByTypeRow[] | null
      error: unknown
    },
  )
}

export interface DocumentTypeOption {
  id: string
  name: string
  key: DocumentTypeKey | null
  /** The largest file in bytes; null = no limit (0313). */
  max_file_bytes: number | null
}

/** The types of the filter «المستند» and the size limit of each, in their
 *  order (a handful of rows). */
export async function fetchDocumentTypeOptions(
  signal?: AbortSignal,
): Promise<DocumentTypeOption[]> {
  let request = supabase
    .from('equipment_document_types')
    .select('id,name,key,max_file_bytes')
    .order('position', { ascending: true })
    .order('name', { ascending: true })
    .limit(200)
  if (signal) request = request.abortSignal(signal)
  return unwrapRows(
    (await request) as unknown as {
      data: DocumentTypeOption[] | null
      error: unknown
    },
  )
}

/** At most this many rows in one file; 1,000 at a time. */
export const DOCUMENT_EXPORT_LIMIT = 10_000
const EXPORT_CHUNK = 1000

/**
 * Every row of the open list under its filters, for the export. The missing
 * rows of ALL types (the card «ناقصة» itself) come with the view's card and
 * no opened type. `capped` when the limit stopped the walk.
 */
export async function fetchAllDocumentRows(
  input: Omit<DocumentPageInput, 'from' | 'to'>,
): Promise<{ rows: EquipmentDocumentListRow[]; capped: boolean }> {
  const rows: EquipmentDocumentListRow[] = []
  while (rows.length < DOCUMENT_EXPORT_LIMIT) {
    const chunk = await fetchDocumentRows({
      ...input,
      from: rows.length,
      to: rows.length + EXPORT_CHUNK - 1,
    })
    rows.push(...chunk)
    if (chunk.length < EXPORT_CHUNK) return { rows, capped: false }
  }
  return { rows, capped: true }
}
