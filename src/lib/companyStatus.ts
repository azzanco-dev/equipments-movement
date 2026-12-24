import type { TranslationKey } from '@/i18n/translations'

/**
 * The client's status «نشط» / «غير نشط» (owner 2026-12-23, «اذا ماله حركة او
 * اخر معدة عنده خرجت تصير حالته غير نشط, وهذي لازم تكون عمود في العملاء»):
 * the stored column `companies.has_units_inside` of migration 0289, kept by
 * the database from the movements (true while a unit's latest project
 * movement is an entry of the client). Nobody edits it: the screens only
 * read it.
 */
export const COMPANY_STATUS_COLUMN = 'has_units_inside'

export function companyStatusLabelKey(active: boolean): TranslationKey {
  return active ? 'companyStatusActive' : 'companyStatusInactive'
}

export function companyStatusHintKey(active: boolean): TranslationKey {
  return active ? 'companyStatusActiveHint' : 'companyStatusInactiveHint'
}

/**
 * True when a list read failed only because the column is not in the
 * database yet (0289 not applied): PostgREST passes Postgres' 42703
 * «column companies.has_units_inside does not exist». The clients list then
 * reads again without the column and its filter, instead of showing its
 * load error.
 */
export function companyStatusColumnMissing(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  return (
    (error.code === '42703' || error.code === 'PGRST204') &&
    (error.message ?? '').includes(COMPANY_STATUS_COLUMN)
  )
}
