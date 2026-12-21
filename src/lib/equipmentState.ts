import type { BadgeTone } from '@/components/ui/Badge'
import type { TranslationKey } from '@/i18n/translations'

/**
 * wave 20 (migration 0125): the one equipment state, derived from the unit's
 * LATEST movement across both contexts, and the three workshop purposes.
 *
 * The database is the source of truth: `equipment_state_from_movement()` is
 * the single SQL definition, served as `admin_equipment_state.equipment_state`
 * and as the `equipment_state(equipment)` computed field.
 * `equipmentStateFromMovement` below mirrors it for the one screen that reads
 * the latest movement through `get_last_movement` (the inquiry, which foremen
 * use and whose RLS would hide part of the chain from a computed field);
 * tests/wave20State.test.cjs keeps the two in step.
 *
 * The «جديدة» mark is separate from the state. Since migration 0129 (owner
 * decision 2026-10-14, EM-236) it means the equipment ROW was created within
 * the last `EQUIPMENT_NEW_DAYS` days (`equipment_new_window()` in SQL, read
 * by the `equipment_is_new` computed field and `admin_equipment_state.is_new`),
 * no longer "no movement yet". `isEquipmentNew` mirrors it for the inquiry.
 */

/** Days after its creation during which an equipment is marked «جديدة».
 *  Mirrors `public.equipment_new_window()` (0129); tests keep the two equal. */
export const EQUIPMENT_NEW_DAYS = 7

/**
 * Mirror of `equipment_is_new(equipment)` (0129): the row was created within
 * `EQUIPMENT_NEW_DAYS` days of `now`. A missing or unreadable `created_at` is
 * not new.
 */
export function isEquipmentNew(
  createdAt: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!createdAt) return false
  const created = Date.parse(createdAt)
  if (Number.isNaN(created)) return false
  return created >= now - EQUIPMENT_NEW_DAYS * 24 * 60 * 60 * 1000
}

/** The workshop entry purposes, in the order every menu and filter lists
 *  them. */
export const WORKSHOP_PURPOSES = [
  'maintenance',
  'parking',
  'out_of_service',
] as const
export type WorkshopPurpose = (typeof WORKSHOP_PURPOSES)[number]

export function isWorkshopPurpose(value: unknown): value is WorkshopPurpose {
  return (
    typeof value === 'string' &&
    (WORKSHOP_PURPOSES as readonly string[]).includes(value)
  )
}

/** An unknown or missing purpose reads as "not classified" (`null`). */
export function workshopPurposeOrNull(value: unknown): WorkshopPurpose | null {
  return isWorkshopPurpose(value) ? value : null
}

export const WORKSHOP_PURPOSE_LABEL_KEYS: Record<
  WorkshopPurpose,
  TranslationKey
> = {
  maintenance: 'maintenancePurpose',
  parking: 'parkingPurpose',
  out_of_service: 'workshopPurposeOutOfService',
}

/** Translation key of a purpose label, or `null` when it is not one. */
export function workshopPurposeLabelKey(value: unknown): TranslationKey | null {
  return isWorkshopPurpose(value) ? WORKSHOP_PURPOSE_LABEL_KEYS[value] : null
}

/** Badge tone of a purpose: maintenance warning, parking info, out of
 *  service danger (light red with dark readable text). */
export function workshopPurposeTone(purpose: WorkshopPurpose): BadgeTone {
  if (purpose === 'maintenance') return 'warning'
  if (purpose === 'parking') return 'info'
  return 'danger'
}

/** The six values of the derived state, in the order filters list them. */
export const EQUIPMENT_STATES = [
  'working',
  'available',
  'maintenance',
  'parking',
  'out_of_service',
  'unclassified',
] as const
export type EquipmentState = (typeof EQUIPMENT_STATES)[number]

export function isEquipmentState(value: unknown): value is EquipmentState {
  return (
    typeof value === 'string' &&
    (EQUIPMENT_STATES as readonly string[]).includes(value)
  )
}

/** An unknown value is dropped (`null`) rather than shown. */
export function parseEquipmentState(value: unknown): EquipmentState | null {
  return isEquipmentState(value) ? value : null
}

/** The three workshop states plus «غير مصنفة»: the unit is in the workshop. */
export function isWorkshopState(state: EquipmentState): boolean {
  return (
    state === 'maintenance' ||
    state === 'parking' ||
    state === 'out_of_service' ||
    state === 'unclassified'
  )
}

/** The movement fields the state depends on. */
export interface StateMovement {
  movement_type?: string | null
  movement_context?: string | null
  workshop_purpose?: string | null
}

/**
 * Mirror of `equipment_state_from_movement()` (0125): site ENTRY = working;
 * any EXIT = available; workshop ENTRY = its purpose, or unclassified; no
 * movement = available.
 */
export function equipmentStateFromMovement(
  latest: StateMovement | null | undefined,
): EquipmentState {
  if (!latest || !latest.movement_type) return 'available'
  if (latest.movement_type !== 'entry') return 'available'
  if (latest.movement_context === 'workshop')
    return workshopPurposeOrNull(latest.workshop_purpose) ?? 'unclassified'
  return 'working'
}

/** The two open visits of a unit (`get_equipment_presence`, nested workshop stays). */
export interface StatePresence {
  workshop_open?: boolean | null
  workshop_purpose?: string | null
  site_open?: boolean | null
}

/**
 * Mirror of the state rule of the nested workshop stays (2026-11-14): an open
 * workshop visit decides first (its purpose, or unclassified), else an open
 * project visit is `working`, else `available`. A unit inside the workshop
 * whose project visit is open is counted in the workshop.
 */
export function equipmentStateFromPresence(
  presence: StatePresence | null | undefined,
): EquipmentState {
  if (!presence) return 'available'
  if (presence.workshop_open)
    return workshopPurposeOrNull(presence.workshop_purpose) ?? 'unclassified'
  if (presence.site_open) return 'working'
  return 'available'
}

export const EQUIPMENT_STATE_LABEL_KEYS: Record<
  EquipmentState,
  TranslationKey
> = {
  working: 'equipmentStateWorking',
  available: 'equipmentStateAvailable',
  maintenance: 'equipmentStateMaintenance',
  parking: 'equipmentStateParking',
  out_of_service: 'equipmentStateOutOfService',
  unclassified: 'equipmentStateUnclassified',
}

/** Badge tone of a state: green while working, the purpose colors in the
 *  workshop, neutral when available or not classified. */
export function equipmentStateTone(state: EquipmentState): BadgeTone {
  if (state === 'working') return 'success'
  if (isWorkshopPurpose(state)) return workshopPurposeTone(state)
  return 'neutral'
}

/**
 * The one state line: «تعمل», «متاحة», «متاحة · جديدة», and inside the
 * workshop the purpose ALONE («صيانة», «وقوف», «خارج الخدمة») — the words
 * «في الورشة» are written only for a stay with no purpose yet (owner
 * 2026-12-21, «يكفي الحالة واذا مافي حالة يكون in the workshop»; before it
 * every workshop state read «في الورشة · وقوف»). `null` (an unknown or
 * missing state) is a dash.
 */
export function equipmentStateText(
  t: (key: TranslationKey) => string,
  state: EquipmentState | null | undefined,
  isNew?: boolean | null,
): string {
  if (!state) return '—'
  if (state === 'unclassified') return t('equipmentStateInWorkshop')
  const label = t(EQUIPMENT_STATE_LABEL_KEYS[state])
  if (state === 'available' && isNew)
    return `${label} · ${t('equipmentStateNew')}`
  return label
}
