import type { SupabaseClient } from '@supabase/supabase-js'
import { unwrapRows } from '@/lib/supabaseResult'
import type { MovementEditValues } from '@/lib/movementAdmin'
import type { TranslationKey } from '@/i18n/translations'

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

/** One supplier PO of the visit, as the «what follows» lines need it (0238). */
export interface MovementSupplierPo {
  number: string
  approved: boolean
  /** `YYYY-MM-DD`, null when not read. */
  startDate: string | null
  /** The PO's line count; null when it could not be read. */
  lineCount: number | null
}

/** One rental contract of the visit (0238). */
export interface MovementClientPo {
  number: string
  lineCount: number | null
}

/** The PO numbers of one visit, as the screens show them. */
export interface MovementPoNumbers {
  /** Supplier PO: the official number, or the draft reference (`DRAFT-0558`). */
  supplier: string[]
  /** Rental contract: its reference, else its internal number (0227). */
  client: string[]
  /** 0238: the same POs with what decides what follows the movement. */
  supplierPos?: MovementSupplierPo[]
  clientPos?: MovementClientPo[]
}

/**
 * 0238: one «what follows» line of the warning: a translation key with a
 * `{value}` place, and the value (a name, a unit code or a `YYYY-MM-DD` day).
 */
export interface MovementPoFollowLine {
  key: TranslationKey
  value: string
  /** The value is a code or a date: shown in an LTR isolate. */
  kind: 'name' | 'code' | 'date'
}

/** What the warning dialog shows; null = save without a warning. */
export type MovementPoWarning =
  | ({ kind: 'linked'; follow?: MovementPoFollowLine[] } & MovementPoNumbers)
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
 * RLS for the entry): the two numbers and, for the «what follows» lines of
 * 0238, the supplier PO's id, approval and start date and the contract's id.
 * Throws on a failed query so the caller warns instead of treating the
 * failure as «no PO». The line count of each PO is read after it (a head
 * count per PO); a failed count leaves it unknown and only drops the lines
 * that depend on it.
 */
export async function loadMovementPoNumbers(
  client: SupabaseClient,
  entryLogId: string,
): Promise<MovementPoNumbers> {
  const rows = unwrapRows(
    await client
      .from('sales_equipment_cards')
      .select(MOVEMENT_PO_CARD_SELECT)
      .eq('entry_log_id', entryLogId)
      .limit(20),
  ) as {
    supplier_po_number: string | null
    client_po_number: string | null
    supplier_po_id?: string | null
    supplier_po_approval_status?: string | null
    supplier_po_start_date?: string | null
    client_po_id?: string | null
  }[]

  const lineCount = async (
    table: 'supplier_po_equipment' | 'client_po_equipment',
    column: 'supplier_po_id' | 'client_po_id',
    id: string | null | undefined,
  ): Promise<number | null> => {
    if (!id) return null
    try {
      const { count, error } = await client
        .from(table)
        .select('id', { count: 'exact', head: true })
        .eq(column, id)
      return error || typeof count !== 'number' ? null : count
    } catch {
      return null
    }
  }

  const supplierPos: MovementSupplierPo[] = []
  const clientPos: MovementClientPo[] = []
  for (const row of rows) {
    const supplier = row.supplier_po_number?.trim()
    if (supplier && !supplierPos.some((po) => po.number === supplier))
      supplierPos.push({
        number: supplier,
        approved: row.supplier_po_approval_status === 'approved',
        startDate: row.supplier_po_start_date ?? null,
        lineCount: await lineCount(
          'supplier_po_equipment',
          'supplier_po_id',
          row.supplier_po_id,
        ),
      })
    const contract = row.client_po_number?.trim()
    if (contract && !clientPos.some((po) => po.number === contract))
      clientPos.push({
        number: contract,
        lineCount: await lineCount(
          'client_po_equipment',
          'client_po_id',
          row.client_po_id,
        ),
      })
  }

  return {
    supplier: distinct(rows.map((row) => row.supplier_po_number)),
    client: distinct(rows.map((row) => row.client_po_number)),
    supplierPos,
    clientPos,
  }
}

/** The columns of `sales_equipment_cards` the warning reads. */
export const MOVEMENT_PO_CARD_SELECT =
  'supplier_po_number,client_po_number,supplier_po_id,supplier_po_approval_status,supplier_po_start_date,client_po_id'

/** The names the «what follows» lines put in their place. */
export interface MovementPoFollowLabels {
  company: string | null
  project: string | null
  /** The new unit's code. */
  equipmentCode: string | null
}

/**
 * 0238 (owner 2026-12-10, «والتعديل مفروض ينعكس عليهم كلهم»): what the
 * database moves with an edited project ENTRY, one line per changed fact,
 * mirroring `admin_update_movement`: the company and the project of a supplier
 * PO / contract that carries this unit only (one line), the unit of both, the
 * start date of a supplier PO with one line that started on the old entry
 * day. An EXIT moves no document: no line.
 */
export function movementPoFollowLines(
  numbers: MovementPoNumbers,
  edit: {
    values: MovementEditValues
    initial: MovementEditValues
    isEntry: boolean
  },
  labels: MovementPoFollowLabels,
): MovementPoFollowLine[] {
  if (!edit.isEntry) return []
  const { values, initial } = edit
  const lines: MovementPoFollowLine[] = []
  const supplierPos = numbers.supplierPos ?? []
  const clientPos = numbers.clientPos ?? []
  const companyChanged = values.company_id !== initial.company_id
  const projectChanged = values.project_id !== initial.project_id
  const unitChanged = values.equipment_id !== initial.equipment_id
  const dayChanged = values.movement_date !== initial.movement_date
  const single = (po: { lineCount: number | null }) => po.lineCount === 1

  if (supplierPos.length) {
    const alone = supplierPos.every(single)
    if (companyChanged && alone && labels.company)
      lines.push({ key: 'movementEditPoFollowCompany', value: labels.company, kind: 'name' })
    if (projectChanged && alone && labels.project)
      lines.push({ key: 'movementEditPoFollowProject', value: labels.project, kind: 'name' })
    if (unitChanged && labels.equipmentCode)
      lines.push({ key: 'movementEditPoFollowUnit', value: labels.equipmentCode, kind: 'code' })
    if (
      dayChanged &&
      values.movement_date &&
      supplierPos.some(
        (po) => single(po) && po.startDate === initial.movement_date,
      )
    )
      lines.push({ key: 'movementEditPoFollowStart', value: values.movement_date, kind: 'date' })
  }
  if (clientPos.length) {
    const alone = clientPos.every(single)
    if (companyChanged && alone && labels.company)
      lines.push({ key: 'movementEditContractFollowCompany', value: labels.company, kind: 'name' })
    if (projectChanged && alone && labels.project)
      lines.push({ key: 'movementEditContractFollowProject', value: labels.project, kind: 'name' })
    if (unitChanged && labels.equipmentCode)
      lines.push({ key: 'movementEditContractFollowUnit', value: labels.equipmentCode, kind: 'code' })
  }
  return lines
}

/**
 * The warning for one save press: `numbers` is the read's result, or null
 * when the read failed. No PO → null (save as before). Since 0238 every save
 * of a movement with a PO asks, the unit, company, project and day included:
 * the database moves the PO, the card and the contract with the entry.
 */
export function movementPoWarningFor(
  numbers: MovementPoNumbers | null,
  edit: {
    values: MovementEditValues
    initial: MovementEditValues
    isEntry: boolean
  },
  labels: MovementPoFollowLabels = {
    company: null,
    project: null,
    equipmentCode: null,
  },
): MovementPoWarning | null {
  if (!numbers) return { kind: 'unknown' }
  if (!numbers.supplier.length && !numbers.client.length) return null
  return {
    kind: 'linked',
    ...numbers,
    follow: movementPoFollowLines(numbers, edit, labels),
  }
}

/** The documents a saved edit took with it, for the success alert. */
export interface MovementFollowedDocuments {
  supplier: string[]
  client: string[]
}

/**
 * The PO / contract numbers the confirmed warning said would follow the
 * movement (owner 2026-12-10, «اضف alert باتمام عملية التعديل»): the supplier
 * numbers when a line about the PO was shown, the contract numbers when a
 * line about the contract was shown. Null when nothing followed (no warning,
 * an unknown read, or an edit that changes no document).
 */
export function movementFollowedDocuments(
  warning: MovementPoWarning | null,
): MovementFollowedDocuments | null {
  if (!warning || warning.kind !== 'linked' || !warning.follow?.length)
    return null
  const po = warning.follow.some((line) =>
    line.key.startsWith('movementEditPoFollow'),
  )
  const contract = warning.follow.some((line) =>
    line.key.startsWith('movementEditContractFollow'),
  )
  const supplier = po ? warning.supplier : []
  const client = contract ? warning.client : []
  if (!supplier.length && !client.length) return null
  return { supplier, client }
}
