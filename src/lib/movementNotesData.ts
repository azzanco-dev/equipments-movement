import {
  matchMovementNotes,
  movementNoteUnitIds,
  type MovementNoteLog,
  type MovementNoteVisit,
  type MovementVisitNotes,
} from '@/lib/movementNotes'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'

/** The columns the match needs, nothing more. */
export const MOVEMENT_NOTES_SELECT =
  'id,equipment_id,movement_type,recorded_at,notes'

/** The card facts that name a card's visit (`sales_equipment_cards`). */
export const CARD_NOTE_VISITS_SELECT = 'card_id,equipment_id,entry_log_id,exit_at'

/** Ids per `in` list: a page holds up to 500 rows, and a URL of 500 ids is
 *  too long for some proxies; a normal page (20–100 rows) is one read. */
const IDS_PER_READ = 150

function chunks<T>(items: readonly T[], size: number): T[][] {
  const out: T[][] = []
  for (let index = 0; index < items.length; index += size)
    out.push(items.slice(index, index + size))
  return out
}

/**
 * The movement notes of the visits of a page already shown (owner
 * 2026-12-16): ONE read of `entry_exit_logs` — the page's units, site
 * movements, a note — matched in the browser (`matchMovementNotes`). Read
 * through the movements' RLS; a failed read throws (`unwrapRows`) and the
 * caller shows no mark.
 */
export async function fetchMovementNotes(
  visits: readonly MovementNoteVisit[],
  signal?: AbortSignal,
): Promise<Map<string, MovementVisitNotes>> {
  const unitIds = movementNoteUnitIds(visits)
  if (unitIds.length === 0) return new Map()
  const logs: MovementNoteLog[] = []
  for (const ids of chunks(unitIds, IDS_PER_READ)) {
    let query = supabase
      .from('entry_exit_logs')
      .select(MOVEMENT_NOTES_SELECT)
      .in('equipment_id', ids)
      .eq('movement_context', 'site')
      .not('notes', 'is', null)
    if (signal) query = query.abortSignal(signal)
    logs.push(...unwrapRows<MovementNoteLog>(await query))
  }
  return matchMovementNotes(visits, logs)
}

interface CardNoteVisitRow {
  card_id: string
  equipment_id: string | null
  entry_log_id: string | null
  exit_at: string | null
}

/**
 * The visits of cards known only by id (the supplier PO lines, the rental
 * contract lines, «حسب المعدات» of the PO list): one read of
 * `sales_equipment_cards` for the entry id and the exit time, keyed by card
 * id. The view needs `sales.view` or `purchasing.view`, as these pages do.
 */
export async function fetchCardNoteVisits(
  cardIds: readonly string[],
  signal?: AbortSignal,
): Promise<MovementNoteVisit[]> {
  const ids = [...new Set(cardIds.filter(Boolean))].sort()
  if (ids.length === 0) return []
  const visits: MovementNoteVisit[] = []
  for (const part of chunks(ids, IDS_PER_READ)) {
    let query = supabase
      .from('sales_equipment_cards')
      .select(CARD_NOTE_VISITS_SELECT)
      .in('card_id', part)
    if (signal) query = query.abortSignal(signal)
    for (const row of unwrapRows<CardNoteVisitRow>(await query))
      visits.push({
        key: row.card_id,
        equipmentId: row.equipment_id,
        entryLogId: row.entry_log_id,
        exitAt: row.exit_at,
      })
  }
  return visits
}
