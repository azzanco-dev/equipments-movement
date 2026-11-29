import { supabase } from '@/lib/supabase'
import { buildSearchFilter, NAME_SEARCH_FIELDS } from '@/lib/search'
import { unwrapRows } from '@/lib/supabaseResult'
import { AFAQY_UNIT_NAME_MAX } from '@/lib/afaqy'
import {
  equipmentSaveFieldErrors,
  type EquipmentFormValues,
} from '@/lib/equipmentForm'
import { isPreviousCodeError } from '@/lib/equipmentCodeHistory'
import type { FieldErrors } from '@/lib/formValidation'
import type { TranslationKey } from '@/i18n/translations'
import type { Equipment } from '@/lib/types'

/**
 * The reads and writes of the equipment add / edit pages (2026-11-28; they
 * replaced EquipmentFormDialog and keep its rules): the record read, the
 * selector loaders, the Afaqy link, the save in the dialog's order (the code
 * change through `admin_change_equipment_code` first, then the row) and the
 * database error → field / message mapping. RLS and the triggers decide.
 */

/** One unit for the edit page (the dialog's deep-link read). */
export const EQUIPMENT_EDIT_SELECT =
  '*,project:projects(id,name_ar,name_en),lessor:lessors(id,name)'

/** The unit to edit; null when it does not exist or RLS hides it. */
export async function fetchEquipmentForEdit(
  id: string,
  signal?: AbortSignal,
): Promise<Equipment | null> {
  let query = supabase
    .from('equipment')
    .select(EQUIPMENT_EDIT_SELECT)
    .eq('id', id)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query.maybeSingle()
  if (error) throw error
  return (data as Equipment | null) ?? null
}

/** The equipment types selector: the first / best 20, server-side search. */
export async function loadEquipmentTypeOptions(query: string) {
  let request = supabase
    .from('equipment_types')
    .select('name')
    .order('name')
    .limit(20)
  const searchFilter = buildSearchFilter(NAME_SEARCH_FIELDS, query)
  if (searchFilter) request = request.or(searchFilter)
  return unwrapRows(await request).map((item) => ({
    value: item.name,
    label: item.name,
  }))
}

/** The brands list (0218): the first / best 20, server-side search; throws
 *  on a failed read so the control shows its load error. */
export async function loadEquipmentBrandOptions(query: string) {
  let request = supabase
    .from('equipment_brands')
    .select('name')
    .order('name')
    .limit(20)
  const searchFilter = buildSearchFilter(NAME_SEARCH_FIELDS, query)
  if (searchFilter) request = request.or(searchFilter)
  return unwrapRows<{ name: string }>(await request).map((item) => ({
    value: item.name,
    label: item.name,
  }))
}

export const EQUIPMENT_BRAND_NAME_MAX = 60

/** A refused brand save, as a translation key for the dialog. */
export class EquipmentBrandError extends Error {
  constructor(readonly key: TranslationKey) {
    super(key)
  }
}

/** The list's spelling of a name, whatever its case (through the
 *  normalised search of the selector; null when the list lacks it). */
async function storedBrandName(name: string): Promise<string | null> {
  const wanted = name.toLowerCase()
  const options = await loadEquipmentBrandOptions(name)
  return (
    options.find((option) => option.value.trim().toLowerCase() === wanted)
      ?.value ?? null
  )
}

/**
 * Adds a brand to the list and returns the name to put on the unit. A name
 * the list already holds in another case («cat» for «CAT») is not added
 * again: the stored spelling comes back (owner «عشان ماتتكرر الاسماء»); the
 * database refuses a second spelling anyway (its lower-case unique index).
 */
export async function createEquipmentBrand(rawName: string): Promise<string> {
  const name = rawName.trim().replace(/\s+/g, ' ')
  if (!name) throw new EquipmentBrandError('eqBrandErrRequired')
  if (name.length > EQUIPMENT_BRAND_NAME_MAX)
    throw new EquipmentBrandError('eqBrandErrTooLong')
  let stored: string | null
  try {
    stored = await storedBrandName(name)
  } catch {
    throw new EquipmentBrandError('eqBrandErrSave')
  }
  if (stored) return stored
  const { data, error } = await supabase
    .from('equipment_brands')
    .insert({ name })
    .select('name')
  const saved = (data as { name: string }[] | null)?.[0]
  if (error?.code === '23505') {
    // added meanwhile by someone else: take the stored spelling
    const again = await storedBrandName(name).catch(() => null)
    if (again) return again
    throw new EquipmentBrandError('eqBrandErrExists')
  }
  if (error?.code === '42501' || (!error && !saved))
    throw new EquipmentBrandError('eqBrandErrNotAllowed')
  if (error || !saved) throw new EquipmentBrandError('eqBrandErrSave')
  return saved.name
}

/** The supplier selector («مالك اخر» only). */
export async function loadLessorOptions(query: string) {
  let request = supabase.from('lessors').select('id,name').order('name').limit(20)
  const searchFilter = buildSearchFilter(NAME_SEARCH_FIELDS, query)
  if (searchFilter) request = request.or(searchFilter)
  return unwrapRows(await request).map((lessor) => ({
    value: lessor.id,
    label: lessor.name,
  }))
}

// ---------------------------------------------------------------------------
// The Afaqy tracker link (wave 17)
// ---------------------------------------------------------------------------

/** The stored tracker link of a unit, read when the page opens. */
export type TrackerLink =
  | { state: 'loading' }
  | { state: 'error' }
  | { state: 'ready'; unitId: string | null; unitName: string | null }

export async function fetchTrackerLink(
  id: string,
  signal?: AbortSignal,
): Promise<{ unitId: string | null; unitName: string | null }> {
  let query = supabase
    .from('equipment')
    .select('tracker_unit_id,tracker_unit_name')
    .eq('id', id)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query.maybeSingle()
  if (error || !data) throw error ?? new Error('tracker_link_missing')
  const row = data as {
    tracker_unit_id: string | null
    tracker_unit_name: string | null
  }
  return { unitId: row.tracker_unit_id, unitName: row.tracker_unit_name }
}

/** The unique index of migration 0122: one unit per equipment. */
export function isTrackerUnitTaken(error: {
  code?: string | null
  message?: string | null
  details?: string | null
}): boolean {
  const text = [error.message, error.details].filter(Boolean).join(' ')
  return error.code === '23505' && text.includes('equipment_tracker_unit_id_key')
}

/**
 * The three link columns, sent only when the selection CHANGED after the
 * stored link was read (so a failed read never clears it).
 */
export function trackerFields(
  link: TrackerLink,
  unitId: string,
  label: string | null | undefined,
) {
  if (link.state !== 'ready' || unitId === (link.unitId ?? '')) return {}
  return unitId
    ? {
        tracker_unit_id: unitId,
        tracker_unit_name: (label ?? '').slice(0, AFAQY_UNIT_NAME_MAX) || null,
        tracker_linked_at: new Date().toISOString(),
      }
    : { tracker_unit_id: null, tracker_unit_name: null, tracker_linked_at: null }
}

// ---------------------------------------------------------------------------
// Save
// ---------------------------------------------------------------------------

/** Thrown when an update matched no row (the edit policy refused it). */
export const EQUIPMENT_NOT_UPDATED = 'equipment_not_updated'

export interface EquipmentSaveInput {
  /** null = a new unit. */
  equipmentId: string | null
  payload: Record<string, unknown>
  /** An existing unit's real code change: it goes first, with its reason. */
  codeChange: { code: string; reason: string } | null
}

/** A refused save, with whether the code change itself already went in. */
export class EquipmentSaveError extends Error {
  constructor(
    readonly cause: unknown,
    readonly codeSaved: boolean,
  ) {
    super('equipment_save_failed')
    this.name = 'EquipmentSaveError'
  }
}

/**
 * Saves the unit; returns its id. The code goes first through the admin RPC
 * that carries the reason to the history trigger, so a rejected code fails
 * before anything is written; the update then sends the same code and no
 * second history row is recorded. A new unit gets its id here, so the insert
 * needs no read-back.
 */
export async function saveEquipmentRecord(
  input: EquipmentSaveInput,
): Promise<string> {
  let codeSaved = false
  try {
    const payload = { ...input.payload }
    if (input.equipmentId && input.codeChange) {
      const { error } = await supabase.rpc('admin_change_equipment_code', {
        p_equipment_id: input.equipmentId,
        p_new_code: input.codeChange.code,
        p_reason: input.codeChange.reason.trim() || null,
      })
      if (error) throw error
      codeSaved = true
      payload.code = input.codeChange.code
    }
    if (input.equipmentId) {
      // Without `equipment.edit` the update policy matches no row and
      // PostgREST answers 204 with no error, so the returned rows are read:
      // an empty answer is a refusal, never a silent success.
      const { data, error } = await supabase
        .from('equipment')
        .update(payload)
        .eq('id', input.equipmentId)
        .select('id')
      if (error) throw error
      if (!data?.length) throw { code: EQUIPMENT_NOT_UPDATED }
      return input.equipmentId
    }
    const id = crypto.randomUUID()
    const { error } = await supabase.from('equipment').insert({ ...payload, id })
    if (error) throw error
    return id
  } catch (error) {
    throw new EquipmentSaveError(error, codeSaved)
  }
}

/** What the page shows for a refused save. */
export type EquipmentSaveOutcome =
  | { kind: 'fields'; errors: FieldErrors<EquipmentFormValues> }
  | { kind: 'tracker' }
  | { kind: 'form'; key: TranslationKey }
  /** The code is saved, the rest of the fields are not. */
  | { kind: 'codeSavedPartially' }

export function equipmentSaveOutcome(
  failure: unknown,
  isEdit: boolean,
): EquipmentSaveOutcome {
  const codeSaved = failure instanceof EquipmentSaveError && failure.codeSaved
  const raw = (failure instanceof EquipmentSaveError ? failure.cause : failure) as {
    code?: string | null
    message?: string | null
    details?: string | null
  } | null
  const error = raw ?? {}
  if (codeSaved) return { kind: 'codeSavedPartially' }
  if (isTrackerUnitTaken(error)) return { kind: 'tracker' }
  // A previous code of another unit (0114) has its own message; it is also
  // a 23505, so it is checked before the generic duplicate mapping.
  const attributed: FieldErrors<EquipmentFormValues> | null =
    isPreviousCodeError(error)
      ? { code: 'equipmentCodePreviouslyUsed' }
      : equipmentSaveFieldErrors(error)
  if (attributed) return { kind: 'fields', errors: attributed }
  if (error.code === EQUIPMENT_NOT_UPDATED || error.code === '42501')
    return {
      kind: 'form',
      key: isEdit ? 'equipmentEditNotAllowed' : 'equipmentCreateNotAllowed',
    }
  return { kind: 'form', key: 'saveFailed' }
}
