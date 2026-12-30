import { supabase } from '@/lib/supabase'
import { SupabaseLoadError } from '@/lib/supabaseResult'

/**
 * The admin home's «نسبة اكتمال مستندات المعدات» (owner 2026-12-29): one call
 * of `home_document_completeness` (0307; on this branch
 * `supabase/takween/t0004_home_document_completeness.sql`). It counts ENTRY, not validity: an
 * expired document is entered. Only the documents a unit needs count.
 */
export interface DocumentCompleteness {
  /** Units of the fleet that need documents. */
  units: number
  /** Of them, the units with a file for every document they need. */
  completeUnits: number
  requiredDocuments: number
  enteredDocuments: number
}

/** null for a missing row or number: a failure, never a 0. */
export function documentCompletenessOf(
  row: unknown,
): DocumentCompleteness | null {
  if (!row || typeof row !== 'object') return null
  const source = row as Record<string, unknown>
  const result = {
    units: source.units,
    completeUnits: source.complete_units,
    requiredDocuments: source.required_documents,
    enteredDocuments: source.entered_documents,
  }
  return Object.values(result).every((value) => typeof value === 'number')
    ? (result as DocumentCompleteness)
    : null
}

/**
 * A whole-number share that reads 100 only when nothing is left and 0 only
 * when nothing is done (rounding would call 534 of 535 complete). null for an
 * empty total: there is no share to show.
 */
export function completenessPercent(
  done: number,
  total: number,
): number | null {
  if (total <= 0) return null
  if (done <= 0) return 0
  if (done >= total) return 100
  return Math.min(99, Math.max(1, Math.round((done / total) * 100)))
}

export async function fetchDocumentCompleteness(
  signal: AbortSignal,
): Promise<DocumentCompleteness> {
  const { data, error } = await supabase
    .rpc('home_document_completeness')
    .abortSignal(signal)
  const result = error
    ? null
    : documentCompletenessOf(Array.isArray(data) ? data[0] : data)
  if (!result) throw new SupabaseLoadError()
  return result
}
