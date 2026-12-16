import type { TranslationKey } from '@/i18n/translations'
import { fieldErrors, required, type FieldErrors } from '@/lib/formValidation'
import { isExitPurpose } from '@/lib/exitPurpose'

// wave6-J3/J4 — client helpers for the admin actions on a movement detail
// page: the single correction dialog and the delete.
//
// The database is authoritative (migration 0105, `public.admin_update_movement`,
// and migrations 0104/0105, `public.admin_delete_movement`). These helpers only
// mirror its rules so the dialog can refuse obviously invalid input before the
// round trip, choose the right driver path, and map the API's stable error
// codes onto translation keys. Raw PostgreSQL or Supabase text must never
// reach the user.

/** Must stay in sync with the 1000-character check in migration 0105. */
export const MOVEMENT_NOTES_MAX_LENGTH = 1000

/** Must stay in sync with the 50-character check in migrations 0093/0105. */
export const MOVEMENT_CONTRACTOR_CODE_MAX_LENGTH = 50

/** Trimmed note, or `null` when the admin cleared the field. */
export function normalizeMovementNotes(value: string): string | null {
  return value.trim() || null
}

/** `true` when the value is accepted by the database check. */
export function isValidMovementNotes(value: string): boolean {
  const notes = normalizeMovementNotes(value)
  return notes === null || notes.length <= MOVEMENT_NOTES_MAX_LENGTH
}

/** The values the admin correction dialog edits. Ids are '' when empty. */
export interface MovementEditValues {
  equipment_id: string
  supervisor_id: string
  /** Local calendar day, `YYYY-MM-DD`. */
  movement_date: string
  company_id: string
  project_id: string
  contractor_code: string
  driver_id: string
  notes: string
  /**
   * 0186: the purpose of a SITE exit (`maintenance` / `work_completed`); ''
   * on every other row and on a legacy exit recorded without one.
   */
  exit_purpose: string
}

/** Visual order of the dialog, used to focus the first invalid field. */
export const MOVEMENT_EDIT_FIELD_ORDER = [
  'equipment_id',
  'supervisor_id',
  'movement_date',
  'company_id',
  'project_id',
  'contractor_code',
  'driver_id',
  'exit_purpose',
  'notes',
] as const satisfies readonly (keyof MovementEditValues)[]

/** `YYYY-MM-DD` of an instant in the browser's local time. */
export function localDateKey(instant: Date | string): string {
  const date = new Date(instant)
  const local = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 10)
}

/**
 * Per-field validation on submit (wave-6 pattern). No rule is new: every one
 * mirrors a check of `admin_update_movement` (migration 0105).
 */
export function validateMovementEdit(
  values: MovementEditValues,
  context: 'site' | 'workshop',
  now: Date = new Date(),
  /** wave-13-drivers: see `movementEditKeepsDriver`. */
  keepDriver = false,
  /** 0186: the row is a SITE exit, so its purpose is required. */
  siteExit = false,
): FieldErrors<MovementEditValues> {
  const site = context === 'site'
  const date = values.movement_date.trim()
  return fieldErrors<MovementEditValues>({
    equipment_id: required(
      values.equipment_id,
      'movementEditEquipmentRequired',
    ),
    supervisor_id: required(
      values.supervisor_id,
      'movementEditSupervisorRequired',
    ),
    movement_date: !date
      ? 'movementDateRequired'
      : date > localDateKey(now)
        ? 'movementEditFutureTime'
        : undefined,
    company_id: site
      ? required(values.company_id, 'movementEditCompanyRequired')
      : undefined,
    project_id: site
      ? required(values.project_id, 'movementEditProjectRequired')
      : undefined,
    contractor_code:
      site &&
      values.contractor_code.trim().length > MOVEMENT_CONTRACTOR_CODE_MAX_LENGTH
        ? 'contractorCodeTooLong'
        : undefined,
    driver_id:
      keepDriver && !values.driver_id.trim()
        ? 'movementEditDriverRequired'
        : undefined,
    exit_purpose: !siteExit
      ? undefined
      : !(values.exit_purpose ?? '').trim()
        ? 'exitPurposeRequired'
        : isExitPurpose(values.exit_purpose)
          ? undefined
          : 'exitPurposeInvalid',
    notes: isValidMovementNotes(values.notes)
      ? undefined
      : 'movementNotesTooLong',
  })
}

/**
 * The instant sent as `recorded_at`. The dialog edits the DAY only, like the
 * movement form: an unchanged day sends the stored instant untouched, and a
 * new day keeps the movement's original local time of day, so the relative
 * order of movements recorded that day is preserved. A result later than
 * `now` (today, but a later hour) is capped at `now`, since the database
 * rejects a future instant.
 */
export function movementEditRecordedAt(
  dateKey: string,
  originalRecordedAt: string,
  now: Date = new Date(),
): string {
  if (dateKey === localDateKey(originalRecordedAt)) return originalRecordedAt
  const [year, month, day] = dateKey.split('-').map(Number)
  const next = new Date(originalRecordedAt)
  next.setFullYear(year, month - 1, day)
  return (next.getTime() > now.getTime() ? now : next).toISOString()
}

/**
 * Normalized comparison of the dialog against the stored movement, so Save
 * stays disabled instead of writing an audit-free no-op. A cleared driver
 * counts as "no change": the database never removes a driver.
 */
export function movementEditUnchanged(
  values: MovementEditValues,
  initial: MovementEditValues,
): boolean {
  const same = (key: keyof MovementEditValues) =>
    (values[key] ?? '').trim() === (initial[key] ?? '').trim()
  return (
    same('equipment_id') &&
    same('supervisor_id') &&
    same('movement_date') &&
    same('company_id') &&
    same('project_id') &&
    same('contractor_code') &&
    same('exit_purpose') &&
    (!values.driver_id || same('driver_id')) &&
    normalizeMovementNotes(values.notes) ===
      normalizeMovementNotes(initial.notes)
  )
}

/**
 * wave-13-drivers (owner decision 2026-10-05): a SITE entry that has a driver
 * must keep one in the correction dialog. The database never removes a driver
 * (`admin_update_movement` treats NULL as "keep", and
 * `change_active_movement_driver` needs a real driver), so clearing the field
 * used to be dropped silently; it is now refused with a field message. A
 * legacy driverless entry is not forced to get one: the admin may still
 * correct its other fields, and may add a driver.
 */
export function movementEditKeepsDriver(params: {
  movementType: string
  movementContext: string | null | undefined
  currentDriverId: string | null | undefined
}): boolean {
  return (
    params.movementType === 'entry' &&
    (params.movementContext ?? 'site') === 'site' &&
    Boolean(params.currentDriverId)
  )
}

export type MovementDriverEditMode =
  'unsupported' | 'driver_change' | 'entry' | 'admin'

/**
 * Which path a driver correction takes:
 *   * `unsupported` — workshop movements are recorded without a driver;
 *   * `driver_change` — a site ENTRY whose visit is still open: the field
 *     shows the CURRENT driver (the latest change), corrected in place by
 *     `admin_correct_visit_driver` (0166, owner 2026-10-31; it was appended
 *     through `change_active_movement_driver` before);
 *   * `entry` — a site ENTRY of a closed visit: the field shows the entry
 *     driver, corrected by `admin_correct_visit_driver` so the change history
 *     after it stays consistent;
 *   * `admin` — an EXIT row, corrected in place by `admin_update_movement`.
 */
export function movementDriverEditMode(params: {
  movementType: string
  movementContext: string | null | undefined
  hasLaterMovement: boolean
}): MovementDriverEditMode {
  if ((params.movementContext ?? 'site') !== 'site') return 'unsupported'
  if (params.movementType === 'entry')
    return params.hasLaterMovement ? 'entry' : 'driver_change'
  return 'admin'
}

/** Whether the edit dialog corrects the driver through 0166. */
export function correctsVisitDriver(mode: MovementDriverEditMode): boolean {
  return mode === 'driver_change' || mode === 'entry'
}

/** Body of `PATCH /api/movements/:id` — the one admin correction call. */
export interface MovementEditPayload {
  equipment_id: string
  supervisor_id: string
  recorded_at: string
  company_id: string | null
  project_id: string | null
  contractor_equipment_code: string | null
  /** In-place driver correction only; null keeps the stored driver. */
  driver_id: string | null
  /** Always the full note: '' clears it (the database stores NULL). */
  notes: string
  /**
   * 0186: present only when the admin changed the purpose of a site exit;
   * absent keeps the stored purpose.
   */
  exit_purpose?: string
}

/**
 * Builds the API body. Only an EXIT row's driver is sent here; an entry's
 * driver goes through `admin_correct_visit_driver` (0166) so the visit's
 * change history stays consistent.
 */
export function buildMovementEditPayload(
  values: MovementEditValues,
  params: {
    context: 'site' | 'workshop'
    originalRecordedAt: string
    currentDriverId: string | null | undefined
    driverMode: MovementDriverEditMode
    /** 0186: the row is a SITE exit. */
    siteExit?: boolean
    /** 0186: the stored purpose, '' or null when there is none. */
    originalExitPurpose?: string | null
    now?: Date
  },
): MovementEditPayload {
  const site = params.context === 'site'
  const driverChanged =
    Boolean(values.driver_id) &&
    values.driver_id !== (params.currentDriverId ?? '')
  return {
    equipment_id: values.equipment_id,
    supervisor_id: values.supervisor_id,
    recorded_at: movementEditRecordedAt(
      values.movement_date,
      params.originalRecordedAt,
      params.now,
    ),
    company_id: site ? values.company_id || null : null,
    project_id: site ? values.project_id || null : null,
    contractor_equipment_code: site
      ? values.contractor_code.trim() || null
      : null,
    driver_id:
      site && driverChanged && params.driverMode === 'admin'
        ? values.driver_id
        : null,
    notes: normalizeMovementNotes(values.notes) ?? '',
    ...(params.siteExit &&
    isExitPurpose(values.exit_purpose) &&
    values.exit_purpose !== (params.originalExitPurpose ?? '')
      ? { exit_purpose: values.exit_purpose }
      : {}),
  }
}

const MOVEMENT_ADMIN_ERROR_KEYS: Record<string, TranslationKey> = {
  unauthorized: 'authError',
  access_denied: 'movementAdminAccessDenied',
  movement_not_found: 'movementNotFound',
  invalid_movement_payload: 'movementEditInvalidPayload',
  future_time: 'movementEditFutureTime',
  invalid_sequence: 'movementEditSequenceError',
  invalid_driver: 'movementAdminInvalidDriver',
  driver_not_supported: 'movementAdminDriverNotSupported',
  open_visit_driver_change: 'movementAdminOpenVisitDriver',
  contractor_code_too_long: 'contractorCodeTooLong',
  movement_notes_too_long: 'movementNotesTooLong',
  invalid_exit_purpose: 'exitPurposeInvalid',
  exit_purpose_not_allowed: 'movementEditExitPurposeNotAllowed',
  entry_has_later_exit: 'movementDeleteEntryHasExit',
  movement_not_last: 'movementDeleteNotLast',
  movement_on_po: 'movementEditOnPo',
  // 0238: the refusals of the edit that moves the entry's documents.
  movement_invoiced: 'movementEditInvoiced',
  movement_po_shared: 'movementEditPoShared',
  movement_contract_shared: 'movementEditContractShared',
  movement_po_other_supplier: 'movementEditPoOtherSupplier',
  movement_card_months_outside: 'movementEditCardMonthsOutside',
  // 0239: a card month on a supplier invoice, or in «تعويض معدة اخرى».
  card_month_supplier_invoiced: 'movementEditSupplierInvoiced',
  card_month_transfer_target: 'movementEditTransferTarget',
  card_month_transfer_source: 'movementEditTransferSource',
  // 0252: the entry's card holds other visits: split it first.
  card_has_other_visits: 'movementEditCardHasOtherVisits',
  movement_update_failed: 'movementEditFailed',
  movement_delete_failed: 'movementDeleteFailed',
}

/**
 * wave 18: the API codes of a failed correction that are about one field of
 * the dialog (`admin_update_movement`, 0108). Every other code — access, a
 * missing movement, a sequence conflict — stays a form-level message.
 */
const MOVEMENT_EDIT_FIELD_CODES: Record<string, keyof MovementEditValues> = {
  future_time: 'movement_date',
  invalid_driver: 'driver_id',
  driver_not_supported: 'driver_id',
  open_visit_driver_change: 'driver_id',
  contractor_code_too_long: 'contractor_code',
  movement_notes_too_long: 'notes',
  invalid_exit_purpose: 'exit_purpose',
}

export function movementEditFieldErrors(
  code: string | null | undefined,
): FieldErrors<MovementEditValues> | null {
  const field = code ? MOVEMENT_EDIT_FIELD_CODES[code] : undefined
  if (!field || !code) return null
  return {
    [field]: MOVEMENT_ADMIN_ERROR_KEYS[code],
  } as FieldErrors<MovementEditValues>
}

/**
 * Translation key for a failed admin edit or delete. `operation` picks the
 * generic fallback so an unknown code never shows the wrong message.
 */
export function movementAdminErrorKey(
  code: string | null | undefined,
  operation: 'update' | 'delete' = 'update',
): TranslationKey {
  const fallback: TranslationKey =
    operation === 'delete' ? 'movementDeleteFailed' : 'movementEditFailed'
  if (!code) return fallback
  // 0193: the entry sits on a PO; the edit and the delete read differently.
  if (code === 'movement_on_po')
    return operation === 'delete' ? 'movementDeleteOnPo' : 'movementEditOnPo'
  return MOVEMENT_ADMIN_ERROR_KEYS[code] ?? fallback
}

/**
 * The message of a failed admin edit or delete as text: the key's message,
 * and for `movement_on_po` (0193) the PO numbers of the API's
 * `po_numbers` put into its `{numbers}` place (LTR-isolated; numbers
 * that do not look like a PO number are dropped, and with none the
 * parenthesis goes too).
 */
export function movementAdminErrorText(
  t: (key: TranslationKey) => string,
  code: string | null | undefined,
  operation: 'update' | 'delete' = 'update',
  poNumbers?: readonly unknown[] | null,
): string {
  const text = t(movementAdminErrorKey(code, operation))
  if (!text.includes('{numbers}')) return text
  // 0238: the newer refusals also name contracts (RC260001), invoices and
  // months; `movement_on_po` keeps its PO-only pattern.
  const pattern =
    code === 'movement_on_po'
      ? /^[A-Z]+-[0-9]+$/
      : code === 'card_month_supplier_invoiced'
        ? /^[\p{L}\p{N}][\p{L}\p{N} ._/-]{0,49}$/u
        : /^[A-Za-z0-9][A-Za-z0-9-]{0,49}$/
  const numbers = (poNumbers ?? []).filter(
    (value): value is string =>
      typeof value === 'string' && pattern.test(value),
  )
  if (!numbers.length) return text.replace(' ({numbers})', '')
  return text.replace('{numbers}', '⁦' + numbers.join('⁩، ⁦') + '⁩')
}
