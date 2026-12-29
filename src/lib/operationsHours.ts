import type { BadgeTone } from '@/components/ui/Badge'
import type { TranslationKey } from '@/i18n/translations'
import type { PostgresLikeError } from '@/lib/formValidation'
import type { CardMonthSlotRow } from '@/lib/salesData'
import type { SaleRateUnit } from '@/lib/sales'

/**
 * «ساعات التشغيل» hub (stage 3, owner 2026-12-06, the Figma frames
 * «ساعات التشغيل / الصفحة» and «/ الجوال»): the PURE helpers of the page —
 * the rows of the three readers of migration 0225, the display status and
 * its badge and action, the due breakdown, the count words, the validation
 * and the changed-rows payload of «حفظ N». No runtime import (the tests
 * load this file alone).
 */

// --- The statuses -----------------------------------------------------------------------

/** `display_status` of 0225: a hold overlays every status but `invoiced`. */
export type HoursDisplayStatus =
  'pending' | 'draft' | 'under_review' | 'ready' | 'held' | 'invoiced'

/** The stored `equipment_card_months.status`. */
export type HoursRecordStatus = 'draft' | 'under_review' | 'ready' | 'invoiced'

/** `sales_hours_hub.stage`. */
export type HoursStage = 'entry' | 'review' | 'billing' | 'done'

export const HOURS_STAGES: readonly HoursStage[] = [
  'entry',
  'review',
  'billing',
  'done',
]

export const HOURS_STAGE_LABEL: Readonly<Record<HoursStage, TranslationKey>> = {
  entry: 'opsHubStageEntry',
  review: 'opsHubStageReview',
  billing: 'opsHubStageBilling',
  done: 'opsHubStageDone',
}

/** The badge of a unit-month (the frame's tones: grey, blue, amber, red,
 *  green). A draft (hours saved, not sent for review yet) reads «محفوظة،
 *  لم ترسل», so a saved row never looks like an empty one (owner
 *  2026-12-07). */
export const HOURS_STATUS_BADGE: Readonly<
  Record<HoursDisplayStatus, { tone: BadgeTone; label: TranslationKey }>
> = {
  pending: { tone: 'neutral', label: 'opsHubStatusPending' },
  draft: { tone: 'neutral', label: 'opsHubStatusDraft' },
  under_review: { tone: 'info', label: 'opsHubStatusReview' },
  ready: { tone: 'warning', label: 'opsHubStatusReady' },
  held: { tone: 'danger', label: 'opsHubStatusHeld' },
  invoiced: { tone: 'success', label: 'opsHubStatusInvoiced' },
}

export type HoursAction =
  | 'submit'
  | 'approve'
  | 'hold'
  | 'release'
  | 'return'
  // 0251: «ارجاع للفورمان», with a reason (a month a foreman sent).
  | 'return_foreman'

export const HOURS_ACTION_LABEL: Readonly<Record<HoursAction, TranslationKey>> =
  {
    submit: 'opsHubActSubmit',
    approve: 'opsHubActApprove',
    hold: 'opsHubActHold',
    release: 'opsHubActRelease',
    return: 'opsHubActReturn',
    return_foreman: 'foremanReturnAction',
  }

/** The action under a status badge. Since 0229 (owner 2026-12-08, «من
 *  صلاحية المبيعات لما يحط الساعات, يكون جاهز للفوترة مباشرة») hours typed by
 *  sales are ready at once, so a unit with no record has NO action: type
 *  and «حفظ». «ارسال للمراجعة» (`sales.manage`) is left for a stored draft
 *  and «اعتماد» (`sales.approve`) for a month under review — the review
 *  path of the foremen's entry, built later; a ready, held or invoiced
 *  month has none (its hold sits in the row menu, a hold is released
 *  from the row menu). */
export function hoursPrimaryAction(
  status: HoursDisplayStatus,
  can: { manage: boolean; approve: boolean },
): HoursAction | null {
  switch (status) {
    case 'draft':
      return can.manage ? 'submit' : null
    case 'under_review':
      return can.approve ? 'approve' : null
    default:
      return null
  }
}

/** The row menu's actions beside the primary one (`sales.approve`): the
 *  hold for every month that is not held or invoiced, «رجوع للمراجعة» for a
 *  ready one, «الغاء الايقاف» for a held one. */
export function hoursMenuActions(
  status: HoursDisplayStatus,
  can: { manage: boolean; approve: boolean },
  fromForeman = false,
): HoursAction[] {
  if (!can.approve || status === 'invoiced') return []
  if (status === 'held') return ['release']
  // 0251: a month a foreman sent goes back to him with a reason, from
  // review or ready (return_card_months_to_foreman).
  const toForeman: HoursAction[] =
    fromForeman && (status === 'under_review' || status === 'ready')
      ? ['return_foreman']
      : []
  if (status === 'ready') return ['hold', 'return', ...toForeman]
  return ['hold', ...toForeman]
}

// --- The rows of the readers -------------------------------------------------------------

/** `sales_hours_hub(p_month)`: one row per company + project of the month. */
export interface HoursHubRow {
  company_id: string
  project_id: string
  company_name_ar: string | null
  company_name_en: string | null
  project_name_ar: string | null
  project_name_en: string | null
  units: number
  pending: number
  draft: number
  under_review: number
  ready: number
  invoiced: number
  held: number
  written: number
  approved: number
  unpriced: number
  unusual: number
  client_due_not_invoiced: number | string
  client_due_invoiced: number | string
  month_standard_hours: number | null
  proposed_standard_hours: number | null
  stage: HoursStage
}

/** One unit of the search by equipment (`searchHoursUnits`). */
export interface HoursUnitMatch {
  card_id: string
  equipment_code: string | null
  company_id: string
  project_id: string
  /** 0227: «ترقيم الشركة» of the card's entry; NULL when none. */
  contractor_equipment_code: string | null
}

/**
 * The «ترقيم الشركة» to show beside a matching unit code: only when the
 * search matched it and NOT the unit code itself (so the user sees why the
 * unit matched); null otherwise. Case-insensitive, like the server's ilike.
 */
export function matchedCompanyNumber(
  match: Pick<HoursUnitMatch, 'equipment_code' | 'contractor_equipment_code'>,
  query: string,
): string | null {
  const term = query.trim().toLowerCase()
  const companyNumber = match.contractor_equipment_code?.trim()
  if (!term || !companyNumber) return null
  if ((match.equipment_code ?? '').toLowerCase().includes(term)) return null
  return companyNumber.toLowerCase().includes(term) ? companyNumber : null
}

/** The matching codes of the search by equipment, by project (hub key),
 *  each code once, in the order the server gave them. */
export function unitMatchesByProject(
  matches: readonly HoursUnitMatch[],
): Map<string, HoursUnitMatch[]> {
  const byProject = new Map<string, HoursUnitMatch[]>()
  for (const match of matches) {
    const key = hubRowKey(match)
    const list = byProject.get(key) ?? []
    if (!list.some((item) => item.card_id === match.card_id)) list.push(match)
    byProject.set(key, list)
  }
  return byProject
}

export interface HoursHeldReason {
  reason_id: string | null
  code: string | null
  name_ar: string | null
  name_en: string | null
  units: number
}

export interface HoursLateMonth {
  /** `YYYY-MM-DD`, the first day. */
  month: string
  pending: number
  not_invoiced: number
}

/** `sales_hours_attention(p_month)`: one row. */
export interface HoursAttentionRow {
  held_units: number
  held_by_reason: HoursHeldReason[] | null
  unpriced_units: number
  unusual_units: number
  hours_total: number | string
  client_due_total: number | string
  prev_month: string | null
  prev_hours_total: number | string
  prev_client_due_total: number | string
  late_months: HoursLateMonth[] | null
}

/** `sales_hours_rows(p_month)`: the per-unit rows the hub aggregates. */
export interface HoursUnitRow {
  card_id: string
  equipment_id: string
  equipment_code: string | null
  company_id: string
  project_id: string
  month: string
  month_id: string | null
  status: HoursRecordStatus | null
  display_status: HoursDisplayStatus
  rate_unit: SaleRateUnit | null
  hours: number | string | null
  days: number | string | null
  additional_hours: number | string | null
  additional_days: number | string | null
  client_due_total: number | string | null
  quantity_unusual: boolean
  /** 0227: «ترقيم الشركة» of the card's entry movement; NULL when none. */
  contractor_equipment_code: string | null
  /** 0235: the rental contract's way of pricing the additional shift
   *  («نسبة» / «مبلغ ثابت»); NULL for a unit with no contract. */
  client_additional_mode: AdditionalShiftMode | null
  /** 0235: the contract's fixed amount; NULL when not typed or the way is
   *  the percentage. */
  client_additional_amount: number | string | null
}

/** 0235: how the rental contract prices the additional shift. */
export type AdditionalShiftMode = 'pct' | 'amount'

/** A slot of the project panel: the 0172 / 0185 slot columns plus the
 *  trailing columns of 0225 on `sales_card_month_slots`. */
export interface HoursSlotRow extends CardMonthSlotRow {
  /** The note of a month with NO hours record (null once recorded). */
  pending_note: string | null
  /** The card's entry movement (0232): the unit code links to it. */
  entry_log_id: string | null
  /** The unit's supplier (an «مالك اخر» unit; null for the other owners). */
  equipment_lessor_name: string | null
  status: HoursRecordStatus | null
  display_status: HoursDisplayStatus
  additional_hours: number | string | null
  additional_days: number | string | null
  record_standard_hours: number | null
  month_standard_hours: number | null
  proposed_standard_hours: number | null
  effective_standard_hours: number | null
  card_rate_unit: SaleRateUnit | null
  effective_client_price: number | string | null
  effective_client_price_unit: SaleRateUnit | null
  client_price_source: 'contract' | 'card' | null
  client_additional_pct: number | string | null
  /** 0235 (the trailing columns of `sales_card_month_slots`): the
   *  contract's way and its fixed amount. */
  client_additional_mode: AdditionalShiftMode | null
  client_additional_amount: number | string | null
  client_due_basic: number | string | null
  client_due_additional: number | string | null
  client_due_total: number | string | null
  additional_pct_missing: boolean
  hold_id: string | null
  hold_reason_id: string | null
  hold_reason_code: string | null
  hold_reason_name_ar: string | null
  hold_reason_name_en: string | null
  hold_note: string | null
  held_at: string | null
  usual_quantity: number | string | null
  quantity_unusual: boolean
}

/** `billing_hold_reasons` (0225), active, by `sort`. */
export interface HoldReasonRow {
  id: string
  code: string
  name_ar: string
  name_en: string
  requires_note: boolean
  sort: number
}

// --- Figures ---------------------------------------------------------------------------

export const toNumber = (value: number | string | null | undefined): number =>
  value === null || value === undefined || value === '' ? 0 : Number(value)

const toNullableNumber = (
  value: number | string | null | undefined,
): number | null =>
  value === null || value === undefined || value === '' ? null : Number(value)

/** The four figures of the page (sums over the hub rows) and the header
 *  line's units and projects. */
export function hubFigures(rows: readonly HoursHubRow[]) {
  let pending = 0
  let notInvoiced = 0
  let dueNotInvoiced = 0
  let dueInvoiced = 0
  let units = 0
  for (const row of rows) {
    pending += toNumber(row.pending)
    notInvoiced += toNumber(row.written) - toNumber(row.invoiced)
    dueNotInvoiced += toNumber(row.client_due_not_invoiced)
    dueInvoiced += toNumber(row.client_due_invoiced)
    units += toNumber(row.units)
  }
  return {
    pending,
    notInvoiced,
    dueNotInvoiced: Math.round(dueNotInvoiced * 100) / 100,
    dueInvoiced: Math.round(dueInvoiced * 100) / 100,
    units,
    projects: rows.length,
  }
}

/** The project's line under its name, by its stage (the frame):
 *  «مقيّد 12 من 30», «معتمد 30 من 38», «مفوتر 8 من 48». */
export function hubStageLine(row: HoursHubRow): {
  key: TranslationKey
  count: number
  units: number
} {
  if (row.stage === 'entry')
    return { key: 'opsHubLineWritten', count: row.written, units: row.units }
  if (row.stage === 'review')
    return { key: 'opsHubLineApproved', count: row.approved, units: row.units }
  return { key: 'opsHubLineInvoiced', count: row.invoiced, units: row.units }
}

/** The three parts of a progress bar, in percent of the units: written and
 *  not approved (blue), approved and not invoiced (amber), invoiced (green). */
export function progressParts(counts: {
  units: number
  written: number
  approved: number
  invoiced: number
}): { written: number; approved: number; invoiced: number } {
  const units = Math.max(0, counts.units)
  if (!units) return { written: 0, approved: 0, invoiced: 0 }
  const pct = (value: number) =>
    Math.max(0, Math.min(100, (value / units) * 100))
  return {
    invoiced: pct(counts.invoiced),
    approved: pct(counts.approved - counts.invoiced),
    written: pct(counts.written - counts.approved),
  }
}

/** The counts of a panel's slots (the legend and the bar). */
export function slotCounts(rows: readonly HoursSlotRow[]) {
  let written = 0
  let approved = 0
  let invoiced = 0
  for (const row of rows) {
    if (row.recorded) written += 1
    if (row.status === 'ready' || row.status === 'invoiced') approved += 1
    if (row.status === 'invoiced') invoiced += 1
  }
  return { units: rows.length, written, approved, invoiced }
}

/** The projects in the list's order: by stage, then as the hub sorts. */
export function orderHubRows(rows: readonly HoursHubRow[]): HoursHubRow[] {
  return [...rows].sort(
    (a, b) => HOURS_STAGES.indexOf(a.stage) - HOURS_STAGES.indexOf(b.stage),
  )
}

export const hubRowKey = (row: { company_id: string; project_id: string }) =>
  `${row.company_id}:${row.project_id}`

/** The project after the selected one in the list's order (wraps), or null. */
export function nextHubRow(
  ordered: readonly HoursHubRow[],
  current: { company_id: string; project_id: string } | null,
): HoursHubRow | null {
  if (!ordered.length) return null
  if (!current) return ordered[0]
  const index = ordered.findIndex(
    (row) => hubRowKey(row) === hubRowKey(current),
  )
  const next = ordered[(index + 1) % ordered.length]
  return next && hubRowKey(next) !== hubRowKey(current) ? next : null
}

/** A case-insensitive match of the project or the company name. */
export function hubRowMatches(row: HoursHubRow, query: string): boolean {
  const needle = query.trim().toLowerCase()
  if (!needle) return true
  return [
    row.project_name_ar,
    row.project_name_en,
    row.company_name_ar,
    row.company_name_en,
  ].some((name) => (name ?? '').toLowerCase().includes(needle))
}

// --- One figure per unit ---------------------------------------------------------------

/** A unit priced per day or per week takes DAYS (basic and extra), per hour
 *  or per month (or without a unit yet) HOURS — by the card's rate unit. */
export function slotTakesDays(row: {
  card_rate_unit: SaleRateUnit | null
}): boolean {
  return row.card_rate_unit === 'day' || row.card_rate_unit === 'week'
}

/** 0235: the contract prices the additional shift by its fixed amount. */
export function slotAdditionalByAmount(row: {
  client_additional_mode?: AdditionalShiftMode | null
}): boolean {
  return row.client_additional_mode === 'amount'
}

/** Why the extra has no price: no rental-contract line («بدون عقد
 *  تاجير»), or a contract without the figure of its way — no percentage
 *  for «نسبة», no amount for «مبلغ ثابت» («بلا نسبة او مبلغ»). It closes
 *  nothing: the extra is typed like any other (owner 2026-12-29, 0308). */
export function slotExtraUnpricedReason(row: {
  client_line_id: string | null
  client_additional_pct: number | string | null
  client_additional_mode?: AdditionalShiftMode | null
  client_additional_amount?: number | string | null
}): 'no_contract' | 'no_rate' | null {
  if (!row.client_line_id) return 'no_contract'
  const figure = slotAdditionalByAmount(row)
    ? row.client_additional_amount
    : row.client_additional_pct
  if (figure === null || figure === undefined || figure === '')
    return 'no_rate'
  return null
}

/** The stored basic and extra figures of a slot, by its unit. */
export function storedFigures(row: HoursSlotRow): {
  basic: number | null
  extra: number | null
} {
  if (!row.recorded) return { basic: null, extra: null }
  return slotTakesDays(row)
    ? {
        basic: toNullableNumber(row.days),
        extra: toNullableNumber(row.additional_days),
      }
    : {
        basic: toNullableNumber(row.hours),
        extra: toNullableNumber(row.additional_hours),
      }
}

// --- The visit dates of a row -------------------------------------------------------------

/** The dates a unit row shows from its visit (Saudi day keys `YYYY-MM-DD`):
 *  the entry in every month («دخلت 05/11/2026»; owner 2026-12-15, «تاريخ
 *  الدخول والخروج مايظهر الا اذا كان في نفس الشهر, انا ابغاه يظهر في كل
 *  الاحوال»; before that only inside the shown month), and the exit whenever
 *  the unit has left (owner 2026-12-08, «اذا خرجت, اظهر تاريخ الخروج في
 *  الساعات»); `inMonth` says the exit is inside the shown month, where the
 *  month is a partial one. */
export function slotVisitMarks(
  entryDay: string | null,
  exitDay: string | null,
  month: string,
): {
  entered: string | null
  exited: { date: string; inMonth: boolean } | null
} {
  // One date look, the site's own (`formatDate`: DD/MM/YYYY), for the entry
  // and for the exit in any month (owner 2026-12-08, «وحّد عرض التاريخ»).
  const full = (day: string) =>
    `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`
  const inMonth = (day: string) => day.slice(0, 7) === month
  return {
    entered: entryDay ? full(entryDay) : null,
    exited: exitDay
      ? { date: full(exitDay), inMonth: inMonth(exitDay) }
      : null,
  }
}

// --- Amounts ---------------------------------------------------------------------------

/** «22,000» / «59,138.46»: grouping, up to two decimals, Latin digits. */
export function formatHoursAmount(value: number | string | null | undefined) {
  if (value === null || value === undefined || value === '') return '—'
  const amount = Number(value)
  if (Number.isNaN(amount)) return '—'
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(amount)
}

/** `card_month_due` of 0185 in the client: hour price × q; month price × q ÷
 *  standard hours; day price × q; week price × q ÷ 7; rounded to 2. */
export function estimateDue(
  price: number | null,
  unit: SaleRateUnit | null,
  quantity: number,
  standardHours: number | null,
): number | null {
  if (price === null || !unit) return null
  const round = (value: number) => Math.round(value * 100) / 100
  if (unit === 'hour') return round(price * quantity)
  if (unit === 'month')
    return standardHours && standardHours > 0
      ? round((price * quantity) / standardHours)
      : null
  if (unit === 'day') return round(price * quantity)
  if (unit === 'week') return round((price * quantity) / 7)
  return null
}

/** The additional part (`card_month_additional_due`): 0 without an extra,
 *  null with one and no percentage, else the due × pct ÷ 100. */
export function estimateAdditionalDue(
  price: number | null,
  unit: SaleRateUnit | null,
  extra: number | null,
  standardHours: number | null,
  pct: number | null,
): number | null {
  if (!extra) return 0
  if (pct === null) return null
  const due = estimateDue(price, unit, extra, standardHours)
  return due === null ? null : Math.round(due * pct) / 100
}

/** The additional part when the contract's way is a fixed amount
 *  (`card_month_additional_amount_due`, 0235): 0 without an additional
 *  figure (the DAYS for a day / week unit, the HOURS otherwise), null with
 *  one and no amount, else the basic formula (`card_month_due`) with the
 *  amount in place of the price, rounded to 2. */
export function estimateAdditionalAmountDue(
  amount: number | null,
  unit: SaleRateUnit | null,
  additionalHours: number | null,
  standardHours: number | null,
  additionalDays: number | null,
): number | null {
  const inDays = unit === 'day' || unit === 'week'
  const extra = inDays ? additionalDays : additionalHours
  if (!extra) return 0
  if (amount === null) return null
  return estimateDue(amount, unit, extra, standardHours)
}

/** The due breakdown under an amount (the frame): a monthly price reads
 *  «62,000 / شهر»; an hourly, daily or weekly one «22,000 + 7,000» (the
 *  additional part only when above 0). */
export type DueBreakdown =
  | { kind: 'month'; price: string }
  | { kind: 'sum'; basic: string; additional: string | null }

export function dueBreakdown(input: {
  unit: SaleRateUnit | null
  price: number | string | null
  basic: number | string | null
  additional: number | string | null
}): DueBreakdown | null {
  if (input.unit === 'month')
    return input.price === null || input.price === ''
      ? null
      : { kind: 'month', price: formatHoursAmount(input.price) }
  if (input.basic === null || input.basic === '') return null
  const additional = toNumber(input.additional)
  return {
    kind: 'sum',
    basic: formatHoursAmount(input.basic),
    additional: additional > 0 ? formatHoursAmount(additional) : null,
  }
}

/** The breakdown as plain text (the tests, the screen readers). */
export function dueBreakdownText(
  breakdown: DueBreakdown | null,
  perMonthWord: string,
): string {
  if (!breakdown) return ''
  if (breakdown.kind === 'month') return `${breakdown.price} / ${perMonthWord}`
  return breakdown.additional
    ? `${breakdown.basic} + ${breakdown.additional}`
    : breakdown.basic
}

/** The comparison with the previous month in whole percent («+6%»), or null
 *  without a previous figure. */
export function changePercent(
  current: number | string,
  previous: number | string,
): string | null {
  const prev = toNumber(previous)
  if (!prev) return null
  const pct = Math.round(((toNumber(current) - prev) / prev) * 100)
  return `${pct > 0 ? '+' : ''}${pct}%`
}

// --- Count words -----------------------------------------------------------------------

type Lang = 'ar' | 'en'

/** The noun after a number of units, for a figure whose number is drawn
 *  apart («212» + «معدة»): 1 معدة, 2 معدتان, 3–10 معدات, 11+ معدة. */
export function unitsNoun(count: number, lang: Lang): string {
  if (lang === 'en') return count === 1 ? 'unit' : 'units'
  if (count === 2) return 'معدتان'
  if (count >= 3 && count <= 10) return 'معدات'
  return 'معدة'
}

/** «مشروع واحد / مشروعين / 3 مشاريع / 26 مشروعا». */
export function projectsWords(count: number, lang: Lang): string {
  if (lang === 'en') return `${count} ${count === 1 ? 'project' : 'projects'}`
  if (count === 1) return 'مشروع واحد'
  if (count === 2) return 'مشروعين'
  if (count >= 3 && count <= 10) return `${count} مشاريع`
  return `${count} مشروعا`
}

/** «مشروع اخر / مشروعان اخران / 3 مشاريع اخرى / 19 مشروعا اخر». */
export function otherProjectsWords(count: number, lang: Lang): string {
  if (lang === 'en')
    return `${count} more ${count === 1 ? 'project' : 'projects'}`
  if (count === 1) return 'مشروع اخر'
  if (count === 2) return 'مشروعان اخران'
  if (count >= 3 && count <= 10) return `${count} مشاريع اخرى`
  return `${count} مشروعا اخر`
}

// --- Validation ------------------------------------------------------------------------

const HOURS_PATTERN = /^\d{1,4}(\.\d{1,2})?$/
const DAYS_PATTERN = /^\d{1,2}(\.\d{1,2})?$/

/** A typed figure the database accepts: hours 0..9999, days 0..31, two
 *  decimals at most; empty counts as valid (nothing typed). */
export function isValidFigure(value: string, takesDays: boolean): boolean {
  const trimmed = value.trim()
  if (!trimmed) return true
  return takesDays
    ? DAYS_PATTERN.test(trimmed) && Number(trimmed) <= 31
    : HOURS_PATTERN.test(trimmed) && Number(trimmed) <= 9999
}

/** The month's standard hours: a whole number 1..744. */
export function isValidStandardHours(value: string): boolean {
  const trimmed = value.trim()
  return (
    /^\d{1,3}$/.test(trimmed) && Number(trimmed) >= 1 && Number(trimmed) <= 744
  )
}

// --- The save ----------------------------------------------------------------------------

/** What is typed for one slot: the basic and the extra figure, and the
 *  note of the month (owner 2026-12-08, «اضف ملاحظة لكل ادخال ساعة»). */
export interface HoursHubDraft {
  basic: string
  extra: string
  note: string
}

/** The note's limit (0225 `record_equipment_card_month`: `invalid_note`). */
export const HOURS_NOTE_MAX = 500

/** The note as the database stores it: trimmed, blank = none. */
export function normalisedNote(note: string | null | undefined): string | null {
  return note?.trim() || null
}

/** True when the typed note is longer than the database accepts. */
export function noteTooLong(note: string | null | undefined): boolean {
  return (note ?? '').trim().length > HOURS_NOTE_MAX
}

/** The warning under a unit (owner 2026-12-29, «بس مع ظهور التنبيه تحت»): it
 *  carries an extra above 0, stored or typed (the draft starts from the
 *  stored figure), and its contract has no price for it. An invoiced month
 *  has its amounts frozen: no warning. */
export function slotExtraUnpriced(
  row: HoursSlotRow,
  draft: Pick<HoursHubDraft, 'extra'>,
): boolean {
  return (
    row.display_status !== 'invoiced' &&
    slotExtraUnpricedReason(row) !== null &&
    isValidFigure(draft.extra, slotTakesDays(row)) &&
    Number(draft.extra) > 0
  )
}

/** One item of `record_equipment_card_months.p_items` (0225). */
export interface HoursSaveItem {
  card_id: string
  /** null = a note-only save (no hours record is made). */
  hours: number | null
  days: number | null
  additional_hours: number | null
  additional_days: number | null
  note: string | null
  submit?: boolean
}

/** The draft a slot starts from: its stored figures. */
export function initialDraft(row: HoursSlotRow): HoursHubDraft {
  const stored = storedFigures(row)
  return {
    basic: stored.basic === null ? '' : String(stored.basic),
    extra:
      stored.extra === null || stored.extra === 0 ? '' : String(stored.extra),
    note: (row.recorded ? row.note : row.pending_note) ?? '',
  }
}

/**
 * The item of a slot when its typed figures differ from the stored ones,
 * else null (also null for an invalid figure, an empty basic of a new
 * record or an invoiced month). The other figure keeps what is stored: an
 * hours unit keeps its days, a days unit keeps its hours (0 when never
 * recorded: hours are NOT NULL). An emptied extra is 0 when one was stored,
 * else null («unchanged»). The note is the DRAFT's (trimmed, blank = none).
 * With no basic figure a changed note alone makes a NOTE-ONLY item
 * (`hours: null`, owner 2026-12-08) when the month has no record: it is kept
 * as a pending note and the unit stays pending; a blank note removes it. A
 * recorded row with a cleared basic, or a typed extra alone, is no item:
 * the cleared basic is a deletion (`slotClearsHours`, `hoursSavePlan`).
 */
export function slotSaveItem(
  row: HoursSlotRow,
  draft: HoursHubDraft,
): HoursSaveItem | null {
  if (row.status === 'invoiced') return null
  const takesDays = slotTakesDays(row)
  const basicText = draft.basic.trim()
  const extraText = draft.extra.trim()
  if (
    !isValidFigure(basicText, takesDays) ||
    !isValidFigure(extraText, takesDays) ||
    noteTooLong(draft.note)
  )
    return null
  const stored = storedFigures(row)
  if (!basicText) {
    if (extraText || row.recorded) return null
    const pendingNote = normalisedNote(row.pending_note)
    const note = normalisedNote(draft.note)
    if (note === pendingNote) return null
    return {
      card_id: row.card_id,
      hours: null,
      days: null,
      additional_hours: null,
      additional_days: null,
      note,
    }
  }
  const basic = Number(basicText)
  const extra = extraText ? Number(extraText) : null
  const storedNote = row.recorded ? normalisedNote(row.note) : null
  const note =
    draft.note === undefined ? storedNote : normalisedNote(draft.note)
  const basicChanged = stored.basic === null || stored.basic !== basic
  const extraChanged = (stored.extra ?? 0) !== (extra ?? 0)
  const noteChanged = note !== storedNote
  if (!basicChanged && !extraChanged && !noteChanged) return null
  const extraValue = extra ?? (stored.extra ? 0 : null)
  const storedHours = row.recorded ? toNumber(row.hours) : 0
  const storedDays = row.recorded ? toNullableNumber(row.days) : null
  return {
    card_id: row.card_id,
    hours: takesDays ? storedHours : basic,
    days: takesDays ? basic : storedDays,
    additional_hours: takesDays
      ? row.recorded
        ? toNullableNumber(row.additional_hours)
        : null
      : extraValue,
    additional_days: takesDays
      ? extraValue
      : row.recorded
        ? toNullableNumber(row.additional_days)
        : null,
    note,
  }
}

/** A recorded month the user may still change (not invoiced). */
function slotRecordedOpen(
  row: Pick<HoursSlotRow, 'recorded' | 'status' | 'display_status'>,
): boolean {
  return (
    row.recorded && row.status !== 'invoiced' && row.display_status !== 'invoiced'
  )
}

/**
 * «حذف الساعات» (owner 2026-12-16, «امكانية اني اشيل الساعات واسوي حفظ, فيه
 * حقل مكتوب فيه 0 اذا حذفته مايقبل اني احفظ»): a recorded, not invoiced
 * month whose basic figure is emptied (whitespace = empty) while the extra is
 * empty or 0. «حفظ N» deletes its record (`delete_equipment_card_month`) and
 * the unit is pending again.
 */
export function slotClearsHours(
  row: HoursSlotRow,
  draft: HoursHubDraft,
): boolean {
  if (!slotRecordedOpen(row) || draft.basic.trim()) return false
  const extraText = draft.extra.trim()
  return (
    !extraText ||
    (isValidFigure(extraText, slotTakesDays(row)) && Number(extraText) === 0)
  )
}

/** The basic of a recorded, not invoiced month emptied while the extra holds
 *  a figure above 0: an invalid row («اكتب الاساسي او امسح الاضافي»). */
export function slotClearConflict(
  row: HoursSlotRow,
  draft: HoursHubDraft,
): boolean {
  if (!slotRecordedOpen(row) || draft.basic.trim()) return false
  const extraText = draft.extra.trim()
  return (
    extraText !== '' &&
    isValidFigure(extraText, slotTakesDays(row)) &&
    Number(extraText) > 0
  )
}

/** The note of a month whose hours are deleted: kept as its note without
 *  hours (a null-hours item of the batch, sent AFTER the deletion); null
 *  when the note is blank. */
export function slotClearNoteItem(
  row: HoursSlotRow,
  draft: HoursHubDraft,
): HoursSaveItem | null {
  if (!slotClearsHours(row, draft) || noteTooLong(draft.note)) return null
  const note = normalisedNote(draft.note)
  if (!note) return null
  return {
    card_id: row.card_id,
    hours: null,
    days: null,
    additional_hours: null,
    additional_days: null,
    note,
  }
}

/** «حفظ N» split: the months whose hours are deleted (one
 *  `delete_equipment_card_month` each, FIRST), then the batch items of
 *  `record_equipment_card_months` (the other changed rows, and the notes kept
 *  after a deletion), and every changed row (a deletion counts once). */
export interface HoursSavePlan {
  deletions: HoursSlotRow[]
  items: HoursSaveItem[]
  changed: HoursSlotRow[]
}

export function hoursSavePlan(
  rows: readonly HoursSlotRow[],
  draftOf: (row: HoursSlotRow) => HoursHubDraft | undefined,
): HoursSavePlan {
  const plan: HoursSavePlan = { deletions: [], items: [], changed: [] }
  for (const row of rows) {
    const draft = draftOf(row)
    if (!draft) continue
    if (slotClearsHours(row, draft)) {
      plan.deletions.push(row)
      plan.changed.push(row)
      const noteItem = slotClearNoteItem(row, draft)
      if (noteItem) plan.items.push(noteItem)
      continue
    }
    const item = slotSaveItem(row, draft)
    if (item) {
      plan.items.push(item)
      plan.changed.push(row)
    }
  }
  return plan
}

/** True when a typed figure of the slot, or its note, is invalid, or the
 *  basic of a recorded month is emptied while the extra holds a figure. */
export function slotDraftInvalid(
  row: HoursSlotRow,
  draft: HoursHubDraft,
): boolean {
  const takesDays = slotTakesDays(row)
  return (
    !isValidFigure(draft.basic, takesDays) ||
    !isValidFigure(draft.extra, takesDays) ||
    noteTooLong(draft.note) ||
    slotClearConflict(row, draft)
  )
}

// --- The multi-select (owner 2026-12-08, «اختيار متعدد للمعدات في الساعات») -------------

type BulkRow = Pick<
  HoursSlotRow,
  'card_id' | 'month_id' | 'status' | 'display_status'
>
type BulkCan = { manage: boolean; approve: boolean }

/** An invoiced unit-month cannot be selected (nothing acts on it). */
export function slotSelectable(row: Pick<HoursSlotRow, 'display_status'>) {
  return row.display_status !== 'invoiced'
}

/** «ارسال للمراجعة» on the selection (`sales.manage`), like the row action
 *  since 0229: the selected stored drafts, not held, with no unsaved typed
 *  change (a save makes the month ready) — their month ids. */
export function bulkSubmitIds(
  rows: readonly BulkRow[],
  selected: ReadonlySet<string>,
  changedCardIds: ReadonlySet<string>,
  can: BulkCan,
): string[] {
  if (!can.manage) return []
  return rows
    .filter(
      (row) =>
        selected.has(row.card_id) &&
        row.display_status === 'draft' &&
        row.status === 'draft' &&
        !changedCardIds.has(row.card_id) &&
        row.month_id,
    )
    .map((row) => row.month_id!)
}

/** «اعتماد» on the selection (`sales.approve`): the selected units under
 *  review, not held, with no unsaved typed change — their month ids. */
export function bulkApproveIds(
  rows: readonly BulkRow[],
  selected: ReadonlySet<string>,
  changedCardIds: ReadonlySet<string>,
  can: BulkCan,
): string[] {
  if (!can.approve) return []
  return rows
    .filter(
      (row) =>
        selected.has(row.card_id) &&
        row.display_status === 'under_review' &&
        !changedCardIds.has(row.card_id) &&
        row.month_id,
    )
    .map((row) => row.month_id!)
}

/** «رجوع للمراجعة» on the selection (`sales.approve`): the selected ready
 *  units, not held — their month ids. */
export function bulkReturnIds(
  rows: readonly BulkRow[],
  selected: ReadonlySet<string>,
  can: BulkCan,
): string[] {
  if (!can.approve) return []
  return rows
    .filter(
      (row) =>
        selected.has(row.card_id) &&
        row.display_status === 'ready' &&
        row.month_id,
    )
    .map((row) => row.month_id!)
}

// --- Errors ----------------------------------------------------------------------------

/** Every stable token of 0225 (and the 0172 ones the writers still raise)
 *  the page maps; the raw database text is never shown. */
export const HOURS_HUB_ERROR_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  sales_manage_required: 'clientPoErrorManageRequired',
  sales_approve_required: 'opsHubErrApproveRequired',
  // 0254: the hours writers need the «التشغيل» keys.
  hours_manage_required: 'opsHubErrManageRequired',
  hours_approve_required: 'opsHubErrApproveRequired',
  card_month_invoiced_locked: 'opsHubErrInvoiced',
  card_month_recorded: 'opsHubErrMonthRecorded',
  additional_shift_pct_missing: 'opsHubErrPctMissing',
  invalid_additional_hours: 'opsHubErrAdditionalHours',
  invalid_additional_days: 'opsHubErrAdditionalDays',
  invalid_standard_hours: 'opsHubStandardInvalid',
  invalid_project_month: 'opsHubErrProject',
  invalid_company: 'opsHubErrProject',
  invalid_project: 'opsHubErrProject',
  card_month_not_draft: 'opsHubErrStale',
  card_month_not_under_review: 'opsHubErrStale',
  card_month_not_ready: 'opsHubErrStale',
  card_month_hold_not_found: 'opsHubErrStale',
  card_month_not_found: 'opsHubErrStale',
  invalid_hold_reason: 'opsHubErrHoldReason',
  hold_note_required: 'opsHubErrHoldNote',
  invalid_card: 'equipmentCardNotFound',
  invalid_month: 'cardMonthMonthRequired',
  invalid_hours: 'cardMonthHoursInvalid',
  invalid_days: 'cardMonthDaysInvalid',
  invalid_note: 'cardMonthNoteTooLong',
  invalid_items: 'cardMonthErrorInvalidItems',
  month_outside_card: 'cardMonthErrorOutsideCard',
  month_in_future: 'cardMonthErrorInFuture',
}

/** The safe message of a refused write: the longest matching token first. */
export function hoursHubErrorMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  if (!error) return 'opsHubActionFailed'
  const text = [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
  const tokens = Object.keys(HOURS_HUB_ERROR_MESSAGES).sort(
    (a, b) => b.length - a.length,
  )
  for (const token of tokens)
    if (text.includes(token)) return HOURS_HUB_ERROR_MESSAGES[token]
  return 'opsHubActionFailed'
}

// --- Invoicing from the hours (0236, owner 2026-12-09) ----------------------------------

/** «اصدار فاتورة» of one row: a month ready for invoicing and not held,
 *  for whoever holds `sales.manage`. */
export function slotInvoiceable(
  row: Pick<HoursSlotRow, 'month_id' | 'display_status'>,
  canManage: boolean,
): boolean {
  return canManage && row.display_status === 'ready' && Boolean(row.month_id)
}

type LinkRow = Pick<
  HoursSlotRow,
  'card_id' | 'display_status' | 'client_po_number' | 'card_rate_unit'
>

/** «ربط مع عقد تاجير» (owner 2026-12-22): a unit with no rental contract,
 *  not invoiced, whose card has its price unit — the row's button. */
export function slotLinkable(row: Omit<LinkRow, 'card_id'>): boolean {
  return !row.client_po_number && slotSelectable(row) && row.card_rate_unit !== null
}

/** «ربط مع عقد تاجير» on the selection (owner 2026-12-22, «برضه حاجة لما
 *  احدد المعدات في الساعات يظهر زر ربط مع عقد تأجير»; `sales.manage`): the
 *  selected units the row's button would link — their card ids; a selected
 *  unit already on a contract is left out. */
export function bulkLinkCardIds(
  rows: readonly LinkRow[],
  selected: ReadonlySet<string>,
  canManage: boolean,
): string[] {
  if (!canManage) return []
  return rows
    .filter((row) => selected.has(row.card_id) && slotLinkable(row))
    .map((row) => row.card_id)
}

/** «اصدار فاتورة» on the selection: the selected months ready for
 *  invoicing and not held — their month ids (the new invoice page counts
 *  only these, the rest are left out). */
export function bulkInvoiceIds(
  rows: readonly BulkRow[],
  selected: ReadonlySet<string>,
  canManage: boolean,
): string[] {
  return rows
    .filter(
      (row) => selected.has(row.card_id) && slotInvoiceable(row, canManage),
    )
    .map((row) => row.month_id!)
}

// --- The state filter of the units (owner 2026-12-16) ----------------------------------

/** «فلتر الحالة» (owner 2026-12-16, «يقدر يفلتر بالحالات بالمقيد والغير
 *  مقيد والمفوتر والغير مفوتر», then «مش كويسة الفلترة بهذا الشكل»: one
 *  row of chips, one chosen at a time): `null` = «الكل». */
export type HoursStateFilter =
  | 'recorded'
  | 'unrecorded'
  | 'invoiced'
  | 'uninvoiced'

/** The chips after «الكل», in their order. */
export const HOURS_STATE_FILTERS: readonly HoursStateFilter[] = [
  'recorded',
  'unrecorded',
  'invoiced',
  'uninvoiced',
]

/** The URL value of `state`: one of the four, anything else (absent
 *  included) is «الكل». */
export function parseHoursStateFilter(
  value: string | null | undefined,
): HoursStateFilter | null {
  return (HOURS_STATE_FILTERS as readonly string[]).includes(value ?? '')
    ? (value as HoursStateFilter)
    : null
}

type StateRow = Pick<HoursSlotRow, 'recorded' | 'display_status'>

/** Whether a row shows under the chosen chip. «مقيّدة» follows the panel's
 *  own rule — the month has an hours record (`recorded`, as the legend's
 *  «مقيّد» and «مستحق العميل للساعات المقيّدة» read it) — so a hold on a
 *  month with no hours (`display_status` held, not pending) stays «غير
 *  مقيّدة»; «مفوترة» is `display_status` invoiced. */
export function slotMatchesState(
  row: StateRow,
  state: HoursStateFilter | null,
): boolean {
  if (state === 'recorded') return row.recorded
  if (state === 'unrecorded') return !row.recorded
  if (state === 'invoiced') return row.display_status === 'invoiced'
  if (state === 'uninvoiced') return row.display_status !== 'invoiced'
  return true
}

/** The count on each chip: the project's units of the month, whichever
 *  chip is chosen. */
export function hoursStateCounts(
  rows: readonly StateRow[],
): Record<HoursStateFilter | 'all', number> {
  const counts = {
    all: rows.length,
    recorded: 0,
    unrecorded: 0,
    invoiced: 0,
    uninvoiced: 0,
  }
  for (const row of rows)
    for (const state of HOURS_STATE_FILTERS)
      if (slotMatchesState(row, state)) counts[state] += 1
  return counts
}

// --- The sort of the units ----------------------------------------------------------------

/** «فرز» of the project panel's units (owner 2026-12-22, «اضف فرز للساعات
 *  للمعدات, حسب رقم المعدة, ترقم الشركة, تاريخ الدخول, تاريخ الخروج,
 *  الانشاء, اخر تعديل والافتراضي اخر تعديل»), in his order. Sorted on the
 *  server over `sales_card_month_slots` (the columns of migration 0273). */
export type HoursSort =
  | 'code'
  | 'company_number'
  | 'entry'
  | 'exit'
  | 'created'
  | 'updated'

export type HoursSortDirection = 'asc' | 'desc'

export const HOURS_SORTS: readonly HoursSort[] = [
  'code',
  'company_number',
  'entry',
  'exit',
  'created',
  'updated',
]

/** «اخر تعديل», newest first, when the URL names no sort. */
export const HOURS_DEFAULT_SORT: HoursSort = 'updated'

/** The direction a field opens on: the codes A to Z, the dates newest
 *  first. */
export const HOURS_SORT_DEFAULT_DIRECTION: Readonly<
  Record<HoursSort, HoursSortDirection>
> = {
  code: 'asc',
  company_number: 'asc',
  entry: 'desc',
  exit: 'desc',
  created: 'desc',
  updated: 'desc',
}

export const HOURS_SORT_LABEL: Readonly<Record<HoursSort, TranslationKey>> = {
  code: 'opsHubSortCode',
  company_number: 'companyNumber',
  entry: 'entryDate',
  exit: 'exitDate',
  created: 'opsHubSortCreated',
  updated: 'updatedAt',
}

/** One `.order(...)` of the read: the column, and where an empty value
 *  goes (`nullsFirst`). */
export interface HoursSortOrder {
  column: string
  ascending: boolean
  nullsFirst: boolean
}

/** The URL value of `sort`: one of the six, anything else (absent included)
 *  is «اخر تعديل». */
export function parseHoursSort(value: string | null | undefined): HoursSort {
  return (HOURS_SORTS as readonly string[]).includes(value ?? '')
    ? (value as HoursSort)
    : HOURS_DEFAULT_SORT
}

/** The URL value of `dir`: `asc` or `desc`, anything else is the field's
 *  own direction. */
export function parseHoursSortDirection(
  value: string | null | undefined,
  sort: HoursSort,
): HoursSortDirection {
  return value === 'asc' || value === 'desc'
    ? value
    : HOURS_SORT_DEFAULT_DIRECTION[sort]
}

/** The orders of the panel's read. The two codes sort naturally (EX-2
 *  before EX-10, as the foremen's page): the text before the first digit,
 *  then the first digits as a number, then the whole code. An empty value (a
 *  unit with no company number, a visit with no exit yet) is last in both
 *  directions; the card id breaks every tie, so the order never moves
 *  between two reads. */
export function hoursSortOrders(
  sort: HoursSort,
  direction: HoursSortDirection,
): HoursSortOrder[] {
  const ascending = direction === 'asc'
  const last = (column: string): HoursSortOrder => ({
    column,
    ascending,
    nullsFirst: false,
  })
  // A code with no digits before the same text with digits ascending, after
  // them descending (0262's NULLS FIRST / NULLS LAST of the number).
  const number = (column: string): HoursSortOrder => ({
    column,
    ascending,
    nullsFirst: ascending,
  })
  const natural = (prefix: string, digits: string, text: string) => [
    last(prefix),
    number(digits),
    last(text),
  ]
  const orders: HoursSortOrder[] =
    sort === 'code'
      ? natural(
          'equipment_code_sort_prefix',
          'equipment_code_sort_number',
          'equipment_code',
        )
      : sort === 'company_number'
        ? natural(
            'contractor_code_sort_prefix',
            'contractor_code_sort_number',
            'contractor_equipment_code',
          )
        : [
            last(
              sort === 'entry'
                ? 'entry_at'
                : sort === 'exit'
                  ? 'exit_at'
                  : sort === 'created'
                    ? 'card_created_at'
                    : 'hours_updated_at',
            ),
          ]
  return [...orders, { column: 'card_id', ascending: true, nullsFirst: false }]
}

/** The URL values of a chosen sort: the default field and a field's own
 *  direction are left out (absent). A new field opens on its own direction;
 *  the direction buttons keep the field. */
export function hoursSortParams(
  current: HoursSort,
  next: HoursSort,
  direction: HoursSortDirection,
): { sort: string | null; dir: string | null } {
  const chosen = next === current ? direction : HOURS_SORT_DEFAULT_DIRECTION[next]
  return {
    sort: next === HOURS_DEFAULT_SORT ? null : next,
    dir: chosen === HOURS_SORT_DEFAULT_DIRECTION[next] ? null : chosen,
  }
}
