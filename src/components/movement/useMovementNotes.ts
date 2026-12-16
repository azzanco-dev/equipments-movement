import { useEffect, useMemo, useState } from 'react'
import {
  movementNoteVisitsSignature,
  type MovementNoteVisit,
  type MovementVisitNotes,
} from '@/lib/movementNotes'
import {
  fetchCardNoteVisits,
  fetchMovementNotes,
} from '@/lib/movementNotesData'

const NONE: ReadonlyMap<string, MovementVisitNotes> = new Map()

/**
 * The movement notes of the visits a page already shows, by the visit's key
 * (`MovementNoteMark`). Read AFTER the rows, beside them: it never blocks or
 * breaks the list — a failed read is simply no mark (no error state, no
 * toast), and the answer for a previous page is dropped (aborted).
 */
export function useMovementNotes(
  visits: readonly MovementNoteVisit[],
): ReadonlyMap<string, MovementVisitNotes> {
  const signature = movementNoteVisitsSignature(visits)
  // The visits as of this signature (a new array each render is not a change).
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const stable = useMemo(() => visits, [signature])
  const [state, setState] = useState<{
    signature: string
    notes: ReadonlyMap<string, MovementVisitNotes>
  }>({ signature: '', notes: NONE })

  useEffect(() => {
    if (stable.length === 0) return
    const controller = new AbortController()
    fetchMovementNotes(stable, controller.signal)
      .then((notes) => {
        if (!controller.signal.aborted) setState({ signature, notes })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ signature, notes: NONE })
      })
    return () => controller.abort()
  }, [stable, signature])

  return state.signature === signature ? state.notes : NONE
}

/**
 * The same for rows that know only their card (a supplier PO line, a rental
 * contract line, a row of `purchasing_po_units`): one read of the cards'
 * visits (`fetchCardNoteVisits`), then the notes; keyed by card id.
 */
export function useCardMovementNotes(
  cardIds: readonly (string | null | undefined)[],
): ReadonlyMap<string, MovementVisitNotes> {
  const signature = [...new Set(cardIds.filter(Boolean) as string[])]
    .sort()
    .join(',')
  const [state, setState] = useState<{
    signature: string
    notes: ReadonlyMap<string, MovementVisitNotes>
  }>({ signature: '', notes: NONE })

  useEffect(() => {
    if (!signature) return
    const controller = new AbortController()
    fetchCardNoteVisits(signature.split(','), controller.signal)
      .then((visits) => fetchMovementNotes(visits, controller.signal))
      .then((notes) => {
        if (!controller.signal.aborted) setState({ signature, notes })
      })
      .catch(() => {
        if (!controller.signal.aborted) setState({ signature, notes: NONE })
      })
    return () => controller.abort()
  }, [signature])

  return state.signature === signature ? state.notes : NONE
}
