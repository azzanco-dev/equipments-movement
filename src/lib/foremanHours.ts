import type { TranslationKey } from '@/i18n/translations'
import type { BadgeTone } from '@/components/ui/Badge'
import { isValidFigure, normalisedNote, noteTooLong } from '@/lib/operationsHours'

/**
 * «ساعات التشغيل» of the foremen (migration 0251, owner 2026-12-16; the
 * approved Figma section «2ب · ساعات التشغيل للفورمان»): every unit of the
 * projects assigned to the foreman in one list, ONE figure per unit and
 * month by its price unit, the basic and the additional always open (his
 * «يظهر له الاساسي والاضافي لانه ممكن الPO ماوصل لسى»), a note, and a row
 * saved and sent for review when he leaves one of its fields (owner
 * 2026-12-20, «يحفظ لما يطلع من الخانة اعتمدها»; it replaced the
 * «ارسال للمراجعة» button). No price and no due anywhere.
 * Sales' word is final (his «الاولى»): an approved month is closed to him.
 * This file is pure (no runtime imports beyond pure helpers) so the node
 * tests can load it.
 */

/** The four states the foreman reads (`foreman_status` of 0251). */
export type ForemanStatus = 'pending' | 'returned' | 'review' | 'approved'

/** The column sort of `foreman_hours_units` (migration 0262, owner 2026-12-20,
 *  «فنبغى فرز للاعمدة»: the company's timesheets list the units by «ترقيم
 *  الشركة», so that is the default). Sorted on the server, naturally. */
export type ForemanSort = 'company_number' | 'code' | 'plate' | 'state'
export const FOREMAN_SORTS: readonly ForemanSort[] = ['company_number', 'code', 'plate', 'state']
export const FOREMAN_DEFAULT_SORT: ForemanSort = 'company_number'
export type ForemanSortDirection = 'asc' | 'desc'

export const FOREMAN_STATUSES: readonly ForemanStatus[] = [
  'pending',
  'returned',
  'review',
  'approved',
]

export const FOREMAN_STATUS_LABEL: Readonly<Record<ForemanStatus, TranslationKey>> = {
  pending: 'foremanHoursStatusPending',
  returned: 'foremanHoursStatusReturned',
  review: 'foremanHoursStatusReview',
  approved: 'foremanHoursStatusApproved',
}

/** Light tones only: grey, amber, blue, green (the hub's badges). */
export const FOREMAN_STATUS_TONE: Readonly<Record<ForemanStatus, BadgeTone>> = {
  pending: 'neutral',
  returned: 'warning',
  review: 'info',
  approved: 'success',
}

/** The page size the page opens on (owner 2026-12-16, «خليه يعرض اول شي 50 صف»). */
export const FOREMAN_HOURS_PAGE_SIZE = 50

export type ForemanRateUnit = 'month' | 'week' | 'day' | 'hour'

/** One unit-month of `foreman_hours_units`. */
export interface ForemanHoursRow {
  card_id: string
  month: string
  month_id: string | null
  updated_at: string | null
  foreman_status: ForemanStatus
  hours: number | string | null
  days: number | string | null
  additional_hours: number | string | null
  additional_days: number | string | null
  note: string | null
  foreman_hours: number | string | null
  foreman_days: number | string | null
  foreman_additional_hours: number | string | null
  foreman_additional_days: number | string | null
  return_reason: string | null
  card_rate_unit: ForemanRateUnit | null
  equipment_code: string
  equipment_type: string | null
  equipment_plate_number: string | null
  equipment_chassis_number: string | null
  contractor_equipment_code: string | null
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
  entry_at: string | null
  exit_at: string | null
  total_count: number | string
}

export interface ForemanHoursCounts {
  total: number
  pending: number
  returned: number
  review: number
  approved: number
}

export interface ForemanHoursOption {
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_id: string
  project_name_ar: string | null
  project_name_en: string | null
  units: number | string
}

/** What the foreman types on one row. */
export interface ForemanDraft {
  basic: string
  extra: string
  note: string
}

/** One item of `foreman_record_card_months`. */
export interface ForemanSaveItem {
  card_id: string
  hours: number
  days: number | null
  additional_hours: number | null
  additional_days: number | null
  note: string | null
  expected_updated_at: string | null
}

const num = (value: number | string | null | undefined): number | null => {
  if (value === null || value === undefined || value === '') return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}

/** A unit priced per day or per week takes DAYS, any other HOURS. */
export function foremanTakesDays(row: Pick<ForemanHoursRow, 'card_rate_unit'>): boolean {
  return row.card_rate_unit === 'day' || row.card_rate_unit === 'week'
}

/** The stored basic and extra figures of a row, by its unit. */
export function foremanStoredFigures(row: ForemanHoursRow): {
  basic: number | null
  extra: number | null
} {
  if (!row.month_id) return { basic: null, extra: null }
  return foremanTakesDays(row)
    ? { basic: num(row.days), extra: num(row.additional_days) }
    : { basic: num(row.hours), extra: num(row.additional_hours) }
}

const text = (value: number | null) => (value === null ? '' : String(value))

/** The draft a row starts from: the stored figures and note. */
export function foremanInitialDraft(row: ForemanHoursRow): ForemanDraft {
  const { basic, extra } = foremanStoredFigures(row)
  return { basic: text(basic), extra: text(extra), note: row.note ?? '' }
}

/** An approved (ready or invoiced) month is closed to the foreman. */
export const foremanRowLocked = (row: Pick<ForemanHoursRow, 'foreman_status'>) =>
  row.foreman_status === 'approved'

/** Why a draft cannot be sent: the basic figure is required, both figures
 *  in their range, the note at most 500 characters. */
export function foremanDraftProblem(
  row: ForemanHoursRow,
  draft: ForemanDraft,
): 'basic_required' | 'invalid_figure' | 'note_too_long' | null {
  const takesDays = foremanTakesDays(row)
  if (!isValidFigure(draft.basic, takesDays) || !isValidFigure(draft.extra, takesDays))
    return 'invalid_figure'
  if (noteTooLong(draft.note)) return 'note_too_long'
  if (!draft.basic.trim()) return 'basic_required'
  return null
}

/** Whether the row has something to send: a new figure, a change of the
 *  figures or the note, or a month sales returned (he may send it again as
 *  it is). Never an approved month. */
export function foremanRowDirty(row: ForemanHoursRow, draft: ForemanDraft): boolean {
  if (foremanRowLocked(row)) return false
  const start = foremanInitialDraft(row)
  const changed =
    draft.basic.trim() !== start.basic ||
    draft.extra.trim() !== start.extra ||
    (normalisedNote(draft.note) ?? '') !== (normalisedNote(start.note) ?? '')
  if (row.foreman_status === 'returned') return true
  if (row.foreman_status === 'pending' && !row.month_id) return draft.basic.trim() !== ''
  return changed
}

/** The item a sendable row becomes; null when it has nothing to send or a
 *  problem. Hours units send hours and keep the stored days; day / week units
 *  send days and keep the stored hours (0 on a new record: the record needs
 *  hours). An empty extra is none. */
export function foremanSaveItem(row: ForemanHoursRow, draft: ForemanDraft): ForemanSaveItem | null {
  if (!foremanRowDirty(row, draft) || foremanDraftProblem(row, draft)) return null
  const basic = Number(draft.basic.trim())
  const extra = draft.extra.trim() === '' ? null : Number(draft.extra.trim())
  const takesDays = foremanTakesDays(row)
  return {
    card_id: row.card_id,
    hours: takesDays ? (num(row.hours) ?? 0) : basic,
    days: takesDays ? basic : num(row.days),
    additional_hours: takesDays ? num(row.additional_hours) : extra,
    additional_days: takesDays ? extra : num(row.additional_days),
    note: normalisedNote(draft.note),
    expected_updated_at: row.updated_at,
  }
}

/** Whether the row differs from what was last saved: the autosave's test
 *  (owner 2026-12-20, «يحفظ لما يطلع من الخانة اعتمدها»). Leaving a field
 *  without a change saves nothing, a returned month included. Never an
 *  approved month. */
export function foremanRowChanged(row: ForemanHoursRow, draft: ForemanDraft): boolean {
  if (foremanRowLocked(row)) return false
  const start = foremanInitialDraft(row)
  return (
    draft.basic.trim() !== start.basic ||
    draft.extra.trim() !== start.extra ||
    (normalisedNote(draft.note) ?? '') !== (normalisedNote(start.note) ?? '')
  )
}

/** The ONE item a row saves when the foreman leaves one of its fields: a
 *  changed and valid row only; null otherwise (nothing changed, or a figure
 *  the page marks). */
export function foremanAutosaveItem(row: ForemanHoursRow, draft: ForemanDraft): ForemanSaveItem | null {
  return foremanRowChanged(row, draft) ? foremanSaveItem(row, draft) : null
}

/** The month key (YYYY-MM) of a row's month date. */
export const foremanRowMonthKey = (row: Pick<ForemanHoursRow, 'month'>): string => row.month.slice(0, 7)

/** Refusals a new try cannot pass until the row is read again: its retry
 *  re-reads the row instead of saving again. */
export const FOREMAN_RELOAD_ERRORS: readonly TranslationKey[] = [
  'foremanHoursErrChanged',
  'foremanHoursErrApproved',
  'foremanHoursErrNotAssigned',
]

export const foremanErrorNeedsReload = (key: TranslationKey): boolean => FOREMAN_RELOAD_ERRORS.includes(key)

/** «عدلتها المبيعات من 240»: the basic figure the foreman sent, when the
 *  month is approved with another figure; null otherwise. */
export function foremanSalesChangedFrom(row: ForemanHoursRow): number | null {
  if (row.foreman_status !== 'approved') return null
  const sent = foremanTakesDays(row) ? num(row.foreman_days) : num(row.foreman_hours)
  const now = foremanStoredFigures(row).basic
  if (sent === null || now === null || sent === now) return null
  return sent
}

/** The counts of `foreman_hours_counts` as numbers. */
export function foremanCountsOf(
  row: Partial<Record<keyof ForemanHoursCounts, number | string | null>> | null,
): ForemanHoursCounts {
  const n = (v: number | string | null | undefined) => num(v) ?? 0
  return {
    total: n(row?.total),
    pending: n(row?.pending),
    returned: n(row?.returned),
    review: n(row?.review),
    approved: n(row?.approved),
  }
}

/** The companies and the projects of the filters, from the options (his
 *  assigned ones with units in the month); the projects narrowed to the
 *  chosen company. */
export function foremanFilterLists(
  options: readonly ForemanHoursOption[],
  companyId: string | null,
): {
  companies: { id: string; nameAr: string | null; nameEn: string | null }[]
  projects: { id: string; nameAr: string | null; nameEn: string | null }[]
} {
  const companies = new Map<string, { id: string; nameAr: string | null; nameEn: string | null }>()
  const projects = new Map<string, { id: string; nameAr: string | null; nameEn: string | null }>()
  for (const o of options) {
    if (!companies.has(o.company_id))
      companies.set(o.company_id, { id: o.company_id, nameAr: o.company_name_ar, nameEn: o.company_name_en })
    if ((!companyId || o.company_id === companyId) && !projects.has(o.project_id))
      projects.set(o.project_id, { id: o.project_id, nameAr: o.project_name_ar, nameEn: o.project_name_en })
  }
  return { companies: [...companies.values()], projects: [...projects.values()] }
}

/** The database tokens of the foreman's functions, to a message. */
export const FOREMAN_HOURS_ERROR_MESSAGES: Readonly<Record<string, TranslationKey>> = {
  foreman_hours_required: 'foremanHoursErrNotAllowed',
  card_not_assigned: 'foremanHoursErrNotAssigned',
  card_month_changed: 'foremanHoursErrChanged',
  card_month_approved_locked: 'foremanHoursErrApproved',
  month_outside_card: 'foremanHoursErrOutside',
  month_in_future: 'foremanHoursErrFuture',
  invalid_hours: 'foremanHoursErrFigure',
  invalid_days: 'foremanHoursErrFigure',
  invalid_additional_hours: 'foremanHoursErrFigure',
  invalid_additional_days: 'foremanHoursErrFigure',
  invalid_note: 'cardMonthNoteTooLong',
}

/** A save error to a message and, when the database named it, the unit. */
export function foremanHoursErrorMessage(error: {
  message?: string | null
  details?: string | null
} | null): { key: TranslationKey; code: string | null } {
  const message = error?.message ?? ''
  for (const [token, key] of Object.entries(FOREMAN_HOURS_ERROR_MESSAGES))
    if (message.includes(token)) return { key, code: error?.details?.trim() || null }
  return { key: 'foremanHoursErrSave', code: null }
}
