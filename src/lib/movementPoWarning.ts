import type { SupabaseClient } from '@supabase/supabase-js'
import { unwrapRows } from '@/lib/supabaseResult'
import type { MovementEditValues } from '@/lib/movementAdmin'

/**
 * The warning before the admin saves an edit of a movement that has a
 * purchase order (owner 2026-12-10, «في حال بعدل حركة عليها امر شراء, عطني
 * dialog تحذير انه عليها امر شراء برقمه وهل انت متاكد»).
 *
 * A movement is tied to a PO through the equipment card of its project visit:
 * the card keeps the visit's ENTRY (`equipment_cards.entry_log_id`) and sits
 * on a supplier PO line and / or a rental-contract line. The ENTRY itself is
 * locked by 0193 / 0194 (`guard_movement_with_po`); the EXIT of that visit is
 * not locked, but it ends the period the PO is billed for, so it warns too.
 * A workshop movement never has a card.
 */

/** The PO numbers of one visit, as the screens show them. */
export interface MovementPoNumbers {
  /** Supplier PO: the official number, or the draft reference (`DRAFT-0558`). */
  supplier: string[]
  /** Rental contract: its reference, else its internal number (0227). */
  client: string[]
}

/** What the warning dialog shows; null = save without a warning. */
export type MovementPoWarning =
  | ({ kind: 'linked' } & MovementPoNumbers)
  /** The read failed: warn without numbers rather than skip the warning. */
  | { kind: 'unknown' }

/**
 * The ENTRY whose card may sit on a PO: the row itself for a project entry,
 * the entry it closes for a project exit; null for a workshop row or an exit
 * whose entry is not known.
 */
export function movementPoEntryId(input: {
  movementId: string
  movementType: string | null | undefined
  movementContext: string | null | undefined
  /** The paired movement on the page: the entry of an exit. */
  linkedEntryId: string | null | undefined
}): string | null {
  if (input.movementContext === 'workshop') return null
  if (input.movementType === 'entry') return input.movementId
  if (input.movementType === 'exit') return input.linkedEntryId ?? null
  return null
}

const distinct = (values: (string | null | undefined)[]) => {
  const out: string[] = []
  for (const value of values) {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text && !out.includes(text)) out.push(text)
  }
  return out
}

/**
 * Reads the PO numbers of a visit's cards from `sales_equipment_cards`
 * (security_invoker: purchasing.view / sales.view for each side, movements
 * RLS for the entry), only the two number columns. Throws on a failed query
 * so the caller warns instead of treating the failure as «no PO».
 */
export async function loadMovementPoNumbers(
  client: SupabaseClient,
  entryLogId: string,
): Promise<MovementPoNumbers> {
  const rows = unwrapRows(
    await client
      .from('sales_equipment_cards')
      .select('supplier_po_number,client_po_number')
      .eq('entry_log_id', entryLogId)
      .limit(20),
  ) as { supplier_po_number: string | null; client_po_number: string | null }[]
  return {
    supplier: distinct(rows.map((row) => row.supplier_po_number)),
    client: distinct(rows.map((row) => row.client_po_number)),
  }
}

/**
 * Whether the edit changes what 0193 / 0194 lock on an ENTRY with a PO: the
 * unit, the company, the project, or (with a supplier PO) the day. The
 * database refuses such a save with `movement_on_po` and its message names
 * the PO, so no «are you sure» is shown in front of that refusal.
 */
export function movementEditHitsPoLock(
  values: MovementEditValues,
  initial: MovementEditValues,
  options: { isEntry: boolean; hasSupplierPo: boolean },
): boolean {
  if (!options.isEntry) return false
  if (
    values.equipment_id !== initial.equipment_id ||
    values.company_id !== initial.company_id ||
    values.project_id !== initial.project_id
  )
    return true
  return options.hasSupplierPo && values.movement_date !== initial.movement_date
}

/**
 * The warning for one save press: `numbers` is the read's result, or null
 * when the read failed. No PO → null (save as before).
 */
export function movementPoWarningFor(
  numbers: MovementPoNumbers | null,
  edit: {
    values: MovementEditValues
    initial: MovementEditValues
    isEntry: boolean
  },
): MovementPoWarning | null {
  if (!numbers) return { kind: 'unknown' }
  if (!numbers.supplier.length && !numbers.client.length) return null
  if (
    movementEditHitsPoLock(edit.values, edit.initial, {
      isEntry: edit.isEntry,
      hasSupplierPo: numbers.supplier.length > 0,
    })
  )
    return null
  return { kind: 'linked', ...numbers }
}
