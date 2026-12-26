import type { TranslationKey } from '@/i18n/translations'
import type { PostgresLikeError } from '@/lib/formValidation'

/**
 * «اضافة بدل» (owner 2026-12-26, migration 0296): a named allowance the
 * client pays on one unit's month — «بدل سكن» 500, «بدل نقل» … — typed as it
 * is (the full amount or a lower one), with no days, no formula and no cap,
 * and nothing on the rental contract. Several per unit and month. It is added
 * to the client's due of the month as its own figure, never mixed into the
 * basic or the additional due, and it becomes its own named line on the
 * sales invoice. Only `hours.manage` writes it, only while the month is on
 * no sales invoice.
 */

/** One allowance of a unit's month (`equipment_card_month_allowances`). */
export interface MonthAllowance {
  id: string
  cardId: string
  /** The first day of the Saudi month, `YYYY-MM-01`. */
  month: string
  name: string
  amount: number
}

/** The longest name the database keeps (0296). */
export const ALLOWANCE_NAME_MAX = 60
/** The amount stays below 10^10 with two decimals (numeric(12, 2)). */
export const ALLOWANCE_AMOUNT_TOP = 9_999_999_999.99
/** The most names «اسم البدل» suggests. */
export const ALLOWANCE_NAME_SUGGESTIONS = 20

/** The key of a unit's month: the card and the month's first day. */
export const allowanceKey = (cardId: string, month: string) =>
  `${cardId}:${month.slice(0, 10)}`

/** The allowances of a month, grouped by `allowanceKey`, in the order they
 *  were added (the read's order). */
export function groupAllowances(
  rows: readonly MonthAllowance[],
): Map<string, MonthAllowance[]> {
  const grouped = new Map<string, MonthAllowance[]>()
  for (const row of rows) {
    const key = allowanceKey(row.cardId, row.month)
    const list = grouped.get(key)
    if (list) list.push(row)
    else grouped.set(key, [row])
  }
  return grouped
}

/** The sum of a month's allowances to the halala, or null without one. */
export function allowancesTotal(
  rows: readonly Pick<MonthAllowance, 'amount'>[] | null | undefined,
): number | null {
  if (!rows || !rows.length) return null
  const halalas = rows.reduce(
    (sum, row) => sum + Math.round(Number(row.amount) * 100),
    0,
  )
  return halalas / 100
}

/** A name as the database stores it: trimmed, spaces inside kept. */
export const cleanAllowanceName = (name: string) => name.trim()

/** The digits of a typed amount (Arabic-Indic digits and thousands marks
 *  read as the database reads them), or null when nothing is typed and NaN
 *  when it is not an amount with two decimals at most. */
export function parseAllowanceAmount(text: string): number | null {
  const clean = text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[,\s٬]/g, '')
    .replace('٫', '.')
  if (clean === '') return null
  if (!/^\d{1,10}(\.\d{1,2})?$/.test(clean)) return Number.NaN
  return Number(clean)
}

/** The amount typed in the dialog when it opens on an allowance. */
export function allowanceAmountText(amount: number): string {
  return Number.isInteger(amount) ? String(amount) : amount.toFixed(2)
}

/** The stable tokens of 0296's writers (and the shared ones they raise);
 *  the raw database text is never shown. */
export const ALLOWANCE_ERROR_MESSAGES: Readonly<Record<string, TranslationKey>> =
  {
    hours_manage_required: 'opsHubErrManageRequired',
    card_month_invoiced_locked: 'allowanceErrInvoiced',
    allowance_no_client_line: 'allowanceErrNoContract',
    invalid_allowance_name: 'allowanceErrName',
    invalid_allowance_amount: 'allowanceErrAmount',
    allowance_not_found: 'allowanceErrGone',
    month_outside_card: 'cardMonthErrorOutsideCard',
    month_in_future: 'cardMonthErrorInFuture',
    invalid_card: 'equipmentCardNotFound',
    invalid_month: 'cardMonthMonthRequired',
  }

/** A write refused because 0296 is not applied yet (the function or the
 *  table is missing from the schema). */
export function isAllowanceMissing(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  if (!error) return false
  return (
    error.code === 'PGRST202' ||
    error.code === 'PGRST205' ||
    error.code === '42883' ||
    error.code === '42P01' ||
    /card_month_allowance|equipment_card_month_allowances/.test(
      error.message ?? '',
    )
  )
}

/** The safe message of a refused allowance write: the longest matching
 *  token first, «not available yet» before 0296, else a generic retry. */
export function allowanceErrorMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  if (!error) return 'allowanceErrSave'
  const text = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  const tokens = Object.keys(ALLOWANCE_ERROR_MESSAGES).sort(
    (a, b) => b.length - a.length,
  )
  for (const token of tokens)
    if (text.includes(token)) return ALLOWANCE_ERROR_MESSAGES[token]
  if (isAllowanceMissing(error)) return 'allowanceErrNotReady'
  return 'allowanceErrSave'
}

/** Which field a refusal belongs to in the dialog (null = the form). */
export function allowanceErrorField(
  key: TranslationKey,
): 'name' | 'amount' | null {
  if (key === 'allowanceErrName') return 'name'
  if (key === 'allowanceErrAmount') return 'amount'
  return null
}

/**
 * «اضافة بدل» in a unit row's menu: for whoever types the hours
 * (`hours.manage`), on a unit with a rental contract line (the client side
 * only). It shows on an invoiced month too, disabled, as the hours are.
 */
export function allowanceMenuShown(
  row: { client_line_id: string | null },
  canManage: boolean,
): boolean {
  return canManage && Boolean(row.client_line_id)
}

/** An allowance changes only while the month is on no sales invoice. */
export const allowanceLocked = (row: { display_status: string }) =>
  row.display_status === 'invoiced'
