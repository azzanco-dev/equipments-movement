import type { TranslationKey } from '@/i18n/translations'
import { saudiDateKey } from '@/lib/saudiTime'

/**
 * «الزيارات» of an equipment card (migration 0252, owner 2026-12-16, the
 * Figma design he approved): an AL-AZANI card holds every return of its unit
 * to the same company + project within 60 days with a compatible company
 * number (`equipment_card_visits`); a supplier card holds its one visit. The
 * card page lists them, and «فصل في كرت جديد» (`split_equipment_card`) moves
 * a later visit and every one after it to a new card — a month moves with
 * them only when no visit that stays covers it («الشهر المشترك يبقى على
 * الكرت القديم»). The pure rules of the section live here.
 */

/** One visit the card holds: its site entry (`equipment_card_visits`) with
 *  the facts of `movement_visits`; the facts are NULL for a reader who may
 *  not read the movement. */
export interface CardVisitLine {
  entry_id: string
  entry_at: string | null
  exit_at: string | null
  is_open: boolean
  contractor_equipment_code: string | null
}

/** The `movement_visits` columns the section shows. */
export const CARD_VISIT_LINES_SELECT =
  'entry_id,entry_at,exit_at,is_open,contractor_equipment_code'

/** The visits of one card the page reads at most. */
export const CARD_VISITS_LIMIT = 200

/** A recorded month of the card (`sales_card_months`): only what the
 *  section needs — the month and whether it is invoiced (a sales invoice
 *  sets `status = invoiced`; a supplier invoice line `supplier_invoiced`). */
export interface CardVisitMonthMark {
  month: string
  status: string | null
  supplier_invoiced: boolean | null
}

export const CARD_VISIT_MONTHS_SELECT = 'month,status,supplier_invoiced'

/** The `sessionStorage` key that carries the success toast of a split to
 *  the new card's page (the router remounts the app on a path change). */
export const CARD_SPLIT_TOAST_KEY = 'em:card-split-toast'

/** At most this many months in one visit (ten years). */
const MAX_MONTHS = 120

/** The Saudi `YYYY-MM` of an instant. */
export function saudiMonthOf(instant: string): string {
  return saudiDateKey(instant).slice(0, 7)
}

function nextMonth(key: string): string {
  const [year, month] = key.split('-').map(Number)
  return new Date(Date.UTC(year, month, 1)).toISOString().slice(0, 7)
}

/** Every `YYYY-MM` from `from` to `to`, both included (none when `to` is
 *  before `from`). */
export function monthsBetween(from: string, to: string): string[] {
  const months: string[] = []
  let key = from
  while (key <= to && months.length < MAX_MONTHS) {
    months.push(key)
    key = nextMonth(key)
  }
  return months
}

/**
 * The Saudi months of one visit, the rule of `site_visits_months` (0252)
 * and of the month views: from the month of its entry to the smaller of the
 * month of its exit (now while inside) and the current month. None for a
 * visit whose entry the reader cannot see.
 */
export function visitMonthKeys(
  visit: Pick<CardVisitLine, 'entry_at' | 'exit_at'>,
  currentMonth: string,
): string[] {
  if (!visit.entry_at) return []
  const end = visit.exit_at ? saudiMonthOf(visit.exit_at) : currentMonth
  return monthsBetween(
    saudiMonthOf(visit.entry_at),
    end < currentMonth ? end : currentMonth,
  )
}

/** The visits in the chain's order: entry time, then the entry id; a visit
 *  the reader cannot see goes last. */
export function sortCardVisits<T extends Pick<CardVisitLine, 'entry_at' | 'entry_id'>>(
  visits: readonly T[],
): T[] {
  return [...visits].sort((a, b) => {
    if (a.entry_at !== b.entry_at) {
      if (!a.entry_at) return 1
      if (!b.entry_at) return -1
      const diff = Date.parse(a.entry_at) - Date.parse(b.entry_at)
      if (diff !== 0) return diff
    }
    return a.entry_id < b.entry_id ? -1 : a.entry_id > b.entry_id ? 1 : 0
  })
}

/** The card's recorded months that fall inside one visit (from the month of
 *  its entry to the month of its exit, open while inside — the
 *  `card_month_in_visits` range), oldest first. */
export function visitRecordedMonths(
  visit: Pick<CardVisitLine, 'entry_at' | 'exit_at'>,
  recorded: readonly string[],
): string[] {
  if (!visit.entry_at) return []
  const from = saudiMonthOf(visit.entry_at)
  const to = visit.exit_at ? saudiMonthOf(visit.exit_at) : null
  return Array.from(new Set(recorded.map((month) => month.slice(0, 7))))
    .filter((month) => month >= from && (to === null || month <= to))
    .sort()
}

/**
 * The months that move when the visit at `index` (and every later one)
 * goes to a new card: the months of the moved visits that no earlier visit
 * covers, oldest first (the rule of `split_equipment_card`).
 */
export function splitMovingMonths(
  visits: readonly Pick<CardVisitLine, 'entry_at' | 'exit_at'>[],
  index: number,
  currentMonth: string,
): string[] {
  const kept = new Set(
    visits.slice(0, index).flatMap((visit) => visitMonthKeys(visit, currentMonth)),
  )
  return Array.from(
    new Set(
      visits.slice(index).flatMap((visit) => visitMonthKeys(visit, currentMonth)),
    ),
  )
    .filter((month) => !kept.has(month))
    .sort()
}

/** Whether a recorded month is invoiced: on a sales invoice (`invoiced`)
 *  or on a supplier invoice line. */
export function isInvoicedCardMonth(mark: CardVisitMonthMark): boolean {
  return mark.status === 'invoiced' || mark.supplier_invoiced === true
}

/** The recorded months among `moving` (their hours move with the visits). */
export function recordedAmong(
  moving: readonly string[],
  marks: readonly CardVisitMonthMark[],
): string[] {
  const recorded = new Set(marks.map((mark) => mark.month.slice(0, 7)))
  return moving.filter((month) => recorded.has(month))
}

/** The months among `moving` that are invoiced: the split is refused while
 *  any is (`card_split_month_invoiced`). */
export function invoicedAmong(
  moving: readonly string[],
  marks: readonly CardVisitMonthMark[],
): string[] {
  const invoiced = new Set(
    marks.filter(isInvoicedCardMonth).map((mark) => mark.month.slice(0, 7)),
  )
  return moving.filter((month) => invoiced.has(month))
}

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * «المدة» of a visit in Saudi calendar days, the entry day and the exit day
 * both counted (the presence days of 0185); to today while inside. `null`
 * when the entry is not known.
 */
export function visitDurationDays(
  visit: Pick<CardVisitLine, 'entry_at' | 'exit_at'>,
  now: Date | string = new Date(),
): number | null {
  if (!visit.entry_at) return null
  const from = Date.parse(`${saudiDateKey(visit.entry_at)}T00:00:00Z`)
  const to = Date.parse(`${saudiDateKey(visit.exit_at ?? now)}T00:00:00Z`)
  if (Number.isNaN(from) || Number.isNaN(to)) return null
  return Math.max(0, Math.round((to - from) / DAY_MS)) + 1
}

/** The badge of the cards list: none for one visit, «زيارتين» for 2,
 *  «{count} زيارات» for 3 to 10, «{count} زيارة» above 10. */
export function cardVisitsCountKey(
  count: number | null | undefined,
): TranslationKey | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 2)
    return null
  if (count === 2) return 'cardVisitsCountTwo'
  if (count <= 10) return 'cardVisitsCountFew'
  return 'cardVisitsCountMany'
}

/** Whether «فصل في كرت جديد» is offered at all: an Al-Azani card of more
 *  than one visit, for `sales.manage`. */
export function canSplitCard(input: {
  ownershipStatus: string | null | undefined
  visitsCount: number
  canManage: boolean
}): boolean {
  return (
    input.canManage &&
    input.ownershipStatus === 'alazani' &&
    input.visitsCount > 1
  )
}

// --- The refusals of split_equipment_card (0252) -----------------------------------

interface ErrorLike {
  message?: string | null
  details?: string | null
  hint?: string | null
}

/** The stable tokens of `split_equipment_card` and their messages. */
export const CARD_SPLIT_ERROR_KEYS: Readonly<Record<string, TranslationKey>> = {
  sales_manage_required: 'clientPoErrorManageRequired',
  invalid_card: 'equipmentCardNotFound',
  card_split_not_alazani: 'cardSplitErrorNotAlazani',
  card_split_first_visit: 'cardSplitErrorFirstVisit',
  card_split_visit_not_on_card: 'cardSplitErrorNotOnCard',
  card_split_month_invoiced: 'cardSplitErrorMonthInvoiced',
  // 0239 (choice 13 of 0252): a month in «تعويض معدة اخرى» does not move.
  card_month_transfer_target: 'cardSplitErrorMonthTransfer',
  card_month_transfer_source: 'cardSplitErrorMonthTransfer',
  card_month_supplier_invoiced: 'cardSplitErrorMonthInvoiced',
}

/** The message of a refused split; never the raw text. */
export function cardSplitErrorKey(
  error: ErrorLike | null | undefined,
): TranslationKey {
  if (!error) return 'cardSplitFailed'
  const text = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  for (const [token, key] of Object.entries(CARD_SPLIT_ERROR_KEYS).sort(
    (a, b) => b[0].length - a[0].length,
  ))
    if (text.includes(token)) return key
  return 'cardSplitFailed'
}

/** The months a `card_split_month_invoiced` refusal names in its DETAIL
 *  (`YYYY-MM, YYYY-MM`), each checked; nothing else is passed on. */
export function cardSplitInvoicedMonths(
  error: ErrorLike | null | undefined,
): string[] {
  if (!error?.message?.includes('card_split_month_invoiced')) return []
  return Array.from(
    new Set(
      (error.details ?? '')
        .split(',')
        .map((part) => part.trim())
        .filter((part) => /^\d{4}-(0[1-9]|1[0-2])$/.test(part)),
    ),
  )
}
