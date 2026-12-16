/**
 * The notes of a visit's movements (owner 2026-12-16, «في العقود والكروت وpo
 * الموردين ابغى تظهر علامة تعجب رمادية في حال فيه ملاحظة في الدخولية او
 * الخروجية, ويظهر بالhover»): the pure matching behind `MovementNoteMark`.
 *
 * A visit is the unit's site ENTRY (`entryLogId`) and the EXIT that closed it
 * (`exitAt`, the view's `exit_at`; NULL while inside). The notes are read
 * beside the list (`movementNotesData.ts`, no migration) and matched here: the
 * entry note by the entry's id, the exit note by the same unit, an EXIT, and
 * the same instant as `exitAt` (compared as times, never as strings). A note
 * that is empty or only whitespace counts as none.
 */

/** One visit of a list row, keyed by the row (card id, line id …). */
export interface MovementNoteVisit {
  key: string
  equipmentId: string | null | undefined
  entryLogId: string | null | undefined
  exitAt: string | null | undefined
}

/** One noted site movement as `entry_exit_logs` serves it. */
export interface MovementNoteLog {
  id: string
  equipment_id: string
  movement_type: string
  recorded_at: string
  notes: string | null
}

/** The notes of one visit; null = none. */
export interface MovementVisitNotes {
  entry: string | null
  exit: string | null
}

/** The note as typed, or null when it is empty or only whitespace. */
export function cleanMovementNote(note: string | null | undefined): string | null {
  if (typeof note !== 'string') return null
  return note.trim() ? note : null
}

/** True when the visit has at least one note. */
export function hasMovementNotes(
  notes: MovementVisitNotes | null | undefined,
): notes is MovementVisitNotes {
  return Boolean(notes && (notes.entry || notes.exit))
}

function timeOf(value: string | null | undefined): number | null {
  if (!value) return null
  const time = Date.parse(value)
  return Number.isNaN(time) ? null : time
}

/**
 * The notes of every visit that has one, by the visit's key. Visits without
 * a note are left out of the map.
 */
export function matchMovementNotes(
  visits: readonly MovementNoteVisit[],
  logs: readonly MovementNoteLog[],
): Map<string, MovementVisitNotes> {
  const byId = new Map<string, MovementNoteLog>()
  const exitsByUnit = new Map<string, MovementNoteLog[]>()
  for (const log of logs) {
    byId.set(log.id, log)
    if (log.movement_type === 'exit') {
      const list = exitsByUnit.get(log.equipment_id) ?? []
      list.push(log)
      exitsByUnit.set(log.equipment_id, list)
    }
  }

  const result = new Map<string, MovementVisitNotes>()
  for (const visit of visits) {
    let entry: string | null = null
    if (visit.entryLogId) {
      const log = byId.get(visit.entryLogId)
      if (
        log &&
        log.movement_type === 'entry' &&
        (!visit.equipmentId || log.equipment_id === visit.equipmentId)
      )
        entry = cleanMovementNote(log.notes)
    }
    let exit: string | null = null
    const exitTime = timeOf(visit.exitAt)
    if (visit.equipmentId && exitTime !== null) {
      const log = (exitsByUnit.get(visit.equipmentId) ?? []).find(
        (candidate) => timeOf(candidate.recorded_at) === exitTime,
      )
      if (log) exit = cleanMovementNote(log.notes)
    }
    if (entry || exit) result.set(visit.key, { entry, exit })
  }
  return result
}

/** The visits of rows of `sales_equipment_cards` (keyed by card id). */
export function cardRowNoteVisits(
  rows: readonly {
    card_id: string
    equipment_id: string | null
    entry_log_id?: string | null
    exit_at: string | null
  }[],
): MovementNoteVisit[] {
  return rows.map((row) => ({
    key: row.card_id,
    equipmentId: row.equipment_id,
    entryLogId: row.entry_log_id ?? null,
    exitAt: row.exit_at,
  }))
}

/** The distinct unit ids of the visits (the read's `in` list). */
export function movementNoteUnitIds(
  visits: readonly MovementNoteVisit[],
): string[] {
  const ids = new Set<string>()
  for (const visit of visits)
    if (visit.equipmentId && (visit.entryLogId || visit.exitAt))
      ids.add(visit.equipmentId)
  return [...ids].sort()
}

/** A stable signature of the visits: the hooks read again only when it
 *  changes. */
export function movementNoteVisitsSignature(
  visits: readonly MovementNoteVisit[],
): string {
  return visits
    .map(
      (visit) =>
        `${visit.key}|${visit.equipmentId ?? ''}|${visit.entryLogId ?? ''}|${visit.exitAt ?? ''}`,
    )
    .join(';')
}
