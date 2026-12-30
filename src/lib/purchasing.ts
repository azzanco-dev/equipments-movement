import type { TranslationKey } from '@/i18n/translations'
import type { ListFilter } from '@/components/data-list/types'
import { logicTreeValue } from '@/lib/applyListFilters'
import type {
  DatabaseFieldRule,
  FieldErrors,
  PostgresLikeError,
} from '@/lib/formValidation'

/**
 * purchasing-screens — the pure, reusable part of the first purchasing
 * screens (migration 0136: supplier POs, their equipment lines and the
 * «كرت المعدة» behind the scenes). The screens themselves are MOCKUPS on
 * /ui-kit for now (owner decision 2026-10-19); when they move to their real
 * routes, this module is what they bring along: the status / event labels,
 * the price formatting and the mapping of the 0136 error tokens to form
 * fields and messages. Nothing here calls the database.
 *
 * The only runtime import is the pure `@/lib/applyListFilters`, so the node
 * tests can still load it directly.
 */

// --- Events -------------------------------------------------------------------
//
// A supplier PO has NO open / closed state since migration 0189 (owner
// 2026-11-11, «مفتوح او مغلق شيلها, يصير نحط تاريخ بداية للPO المورد فقط»):
// it is its start date and its approval. The `closed` / `reopened` events
// below are history only (the POs closed before 0189 keep them).

/** `supplier_po_events.event_type` (the CHECK list as 0174 re-created it). */
export type SupplierPoEventType =
  | 'created'
  | 'updated'
  | 'equipment_added'
  | 'price_changed'
  | 'line_updated'
  | 'card_changed'
  | 'equipment_removed'
  | 'approved'
  | 'approval_returned'
  | 'closed'
  | 'reopened'
  | 'renumbered'

export const SUPPLIER_PO_EVENT_LABEL_KEYS: Readonly<
  Record<SupplierPoEventType, TranslationKey>
> = {
  created: 'supplierPoEventCreated',
  updated: 'supplierPoEventUpdated',
  equipment_added: 'supplierPoEventEquipmentAdded',
  price_changed: 'supplierPoEventPriceChanged',
  line_updated: 'supplierPoEventLineUpdated',
  card_changed: 'supplierPoEventCardChanged',
  // 0149: the one-off reopening of the first two POs (owner 2026-10-25);
  // 0187: remove_supplier_po_equipment.
  equipment_removed: 'supplierPoEventEquipmentRemoved',
  // 0160: approve_supplier_po.
  approved: 'supplierPoEventApproved',
  // 0174: the card-pricing return; 0189: return_supplier_po_approval.
  approval_returned: 'supplierPoEventApprovalReturned',
  closed: 'supplierPoEventClosed',
  reopened: 'supplierPoEventReopened',
  // 0173: the one-off renumbering to «PO-YYYYMM…» (owner 2026-11-04). The
  // translation block has no key of its own yet, so the screens label it
  // through `supplierPoEventLabel` below; this entry is the typed fallback
  // for a consumer that reads the map directly.
  renumbered: 'supplierPoEventUpdated',
}

/** The label of the 0173 `renumbered` event, inline until the translation
 *  block gets `supplierPoEventRenumbered` (the sales session owns
 *  translations.ts today). */
export const SUPPLIER_PO_RENUMBERED_LABEL: Readonly<
  Record<'ar' | 'en', string>
> = {
  ar: 'اعادة ترقيم الامر',
  en: 'Order renumbered',
}

/**
 * The label of an event on the PO page's timeline: the translation of
 * `SUPPLIER_PO_EVENT_LABEL_KEYS`, except `renumbered`, which has its inline
 * label until a key exists.
 */
export function supplierPoEventLabel(
  eventType: SupplierPoEventType,
  t: (key: TranslationKey) => string,
  lang: 'ar' | 'en',
): string {
  if (eventType === 'renumbered') return SUPPLIER_PO_RENUMBERED_LABEL[lang]
  // An event type this build does not know reads as a generic update, never
  // as the translation of `undefined`.
  return t(SUPPLIER_PO_EVENT_LABEL_KEYS[eventType] ?? 'supplierPoEventUpdated')
}

// --- Approval (0160) -----------------------------------------------------------

/** `supplier_pos.approval_status` (owner 2026-10-28, EM-107): every PO starts
 *  as a draft and is approved through `approve_supplier_po`; an approved PO
 *  is locked (its notes stay editable) until it is returned to draft
 *  (`return_supplier_po_approval`, 0189). */
export type SupplierPoApprovalStatus = 'draft' | 'approved'

/** The approval badge of the PO page: draft = amber, approved = blue. */
export const SUPPLIER_PO_APPROVAL_BADGE: Readonly<
  Record<
    SupplierPoApprovalStatus,
    { key: TranslationKey; tone: 'warning' | 'info' }
  >
> = {
  draft: { key: 'supplierPoApprovalDraft', tone: 'warning' },
  approved: { key: 'supplierPoApprovalApproved', tone: 'info' },
}

/**
 * The approval badge of a list row: «معتمد», or «بانتظار الاعتماد» for a
 * draft (the one that waits on someone). Until 0189 a CLOSED draft read a
 * quiet «مسودة»; a PO is never closed now.
 */
export function supplierPoApprovalListBadge(po: {
  approval_status?: string | null
}): { key: TranslationKey; tone: 'warning' | 'info' } {
  if (po.approval_status === 'approved')
    return SUPPLIER_PO_APPROVAL_BADGE.approved
  return { key: 'supplierPoApprovalPending', tone: 'warning' }
}

/**
 * Why «اعتماد» cannot run on this PO right now, or null when it can: the
 * reasons `approve_supplier_po` checks, in the order the user can fix them
 * (the database re-checks every one of them).
 */
export function supplierPoApprovalBlocker(
  po: {
    approval_status?: string | null
    created_by: string | null
  },
  lines: readonly { price: number | string | null }[],
  userId: string | null | undefined,
): TranslationKey | null {
  if (po.approval_status === 'approved') return 'supplierPoErrorNotDraft'
  if (po.created_by && userId && po.created_by === userId)
    return 'supplierPoApproveBlockedSelf'
  if (lines.length === 0) return 'supplierPoApproveBlockedNoLines'
  if (lines.some((line) => line.price === null || line.price === undefined))
    return 'supplierPoApproveBlockedUnpriced'
  return null
}

/** The PO page shows the latest events only, never a full list. */
export const SUPPLIER_PO_EVENTS_LIMIT = 20

// --- Price ----------------------------------------------------------------------

/** Saudi VAT, shown for information only under the totals (owner
 *  2026-10-21); invoices are issued elsewhere. */
export const SUPPLIER_PO_VAT_RATE = 0.15

/**
 * A supplier PO that has no official number yet carries a DRAFT REFERENCE in
 * `po_number` (`DRAFT-0558`); the official number is issued at the first
 * approval (owner 2026-11-11, migration 0190). Mirrors the 0190 CHECK
 * `^DRAFT-[0-9]{4,}$`. A PO returned to draft keeps its official number.
 */
export const SUPPLIER_PO_DRAFT_REF_PATTERN = /^DRAFT-[0-9]{4,}$/

export function isSupplierPoDraftRef(
  value: string | null | undefined,
): boolean {
  return typeof value === 'string' && SUPPLIER_PO_DRAFT_REF_PATTERN.test(value)
}

/** «الشروط والاحكام» under the PDF's table (owner 2026-10-29), in order.
 *  A first draft for the owner to replace with the company's own terms. */
export const SUPPLIER_PO_TERMS_KEYS: readonly TranslationKey[] = [
  'supplierPoTerm1',
  'supplierPoTerm2',
  'supplierPoTerm3',
]

/** The VAT on an amount excluding VAT, rounded to halalas. */
export function vatOf(amountExclVat: number): number {
  return Math.round(amountExclVat * SUPPLIER_PO_VAT_RATE * 100) / 100
}

/** An amount excluding VAT with the VAT added (the two summary cards always
 *  add up: total + vatOf(total)). */
export function withVat(amountExclVat: number): number {
  return Math.round((amountExclVat + vatOf(amountExclVat)) * 100) / 100
}

/**
 * `supplier_po_equipment.price` is numeric(12, 2) >= 0, so the form accepts
 * up to ten integer digits and at most two decimals (the same bound the
 * functions check, 9999999999.99).
 */
export const SUPPLIER_PO_PRICE_PATTERN = /^\d{1,10}(\.\d{1,2})?$/

/** True for a trimmed price the database accepts. */
export function isValidSupplierPoPrice(value: string): boolean {
  return SUPPLIER_PO_PRICE_PATTERN.test(value.trim())
}

/**
 * A price excluding VAT, always with two decimals and Latin digits
 * (`1,250.00`), whatever the interface language: the amount sits next to the
 * PO number and the equipment code, which are Latin too.
 */
export function formatSupplierPoPrice(
  value: number | string | null | undefined,
): string {
  const amount = typeof value === 'string' ? Number(value) : value
  if (amount === null || amount === undefined || Number.isNaN(amount))
    return '—'
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount)
}

// --- The price unit (0157) ---------------------------------------------------------

/** `supplier_po_equipment.rate_unit`: the line's price is per month, week,
 *  day or hour with this supplier (0157: month / day; 0185, owner
 *  2026-11-08: the four units of the sales side; no standard hours and no
 *  quantity on the supplier side). */
export type SupplierPoRateUnit = 'month' | 'week' | 'day' | 'hour'

/** The four units in their fixed order (selects, totals). */
export const SUPPLIER_PO_RATE_UNITS: readonly SupplierPoRateUnit[] = [
  'month',
  'week',
  'day',
  'hour',
]

export const SUPPLIER_PO_DEFAULT_RATE_UNIT: SupplierPoRateUnit = 'month'

/** The unit's name in a select and on the PDF («شهري» / «اسبوعي» / «يومي» /
 *  «بالساعة»); week and hour reuse the sales side's keys. */
export const SUPPLIER_PO_RATE_UNIT_LABEL_KEYS: Readonly<
  Record<SupplierPoRateUnit, TranslationKey>
> = {
  month: 'supplierPoRateUnitMonth',
  week: 'saleRateUnitWeek',
  day: 'supplierPoRateUnitDay',
  hour: 'saleRateUnitHour',
}

/** The suffix after an amount («/ شهر» / «/ اسبوع» / «/ يوم» / «/ ساعة»). */
export const SUPPLIER_PO_PER_UNIT_KEYS: Readonly<
  Record<SupplierPoRateUnit, TranslationKey>
> = {
  month: 'supplierPoPerMonth',
  week: 'salePerWeek',
  day: 'supplierPoPerDay',
  hour: 'salePerHour',
}

export function isSupplierPoRateUnit(
  value: string | null | undefined,
): value is SupplierPoRateUnit {
  return (SUPPLIER_PO_RATE_UNITS as readonly string[]).includes(value ?? '')
}

/** A stored unit, or month for anything else (every pre-0157 line is month). */
export function supplierPoRateUnitOf(
  value: string | null | undefined,
): SupplierPoRateUnit {
  return isSupplierPoRateUnit(value) ? value : SUPPLIER_PO_DEFAULT_RATE_UNIT
}

/**
 * The PO's totals excluding VAT, one per unit present on its lines in the
 * order month, week, day, hour (owner 2026-10-28: prices of two units are
 * never added together). Unpriced lines count towards their unit's presence but not its
 * total; a PO without lines totals 0 per month.
 */
export function supplierPoTotalsByUnit(
  lines: readonly {
    price: number | string | null
    rate_unit?: string | null
  }[],
): { parts: { unit: SupplierPoRateUnit; total: number }[]; unpriced: number } {
  const totals = new Map<SupplierPoRateUnit, number>()
  let unpriced = 0
  for (const line of lines) {
    const unit = supplierPoRateUnitOf(line.rate_unit)
    const price =
      line.price === null || line.price === undefined ? NaN : Number(line.price)
    if (Number.isNaN(price)) unpriced += 1
    totals.set(
      unit,
      (totals.get(unit) ?? 0) + (Number.isNaN(price) ? 0 : price),
    )
  }
  const parts = SUPPLIER_PO_RATE_UNITS.filter((unit) => totals.has(unit)).map(
    (unit) => ({
      unit,
      total: Math.round((totals.get(unit) ?? 0) * 100) / 100,
    }),
  )
  return {
    parts: parts.length
      ? parts
      : [{ unit: SUPPLIER_PO_DEFAULT_RATE_UNIT, total: 0 }],
    unpriced,
  }
}

// --- The party: a lessor or an owner class (0138) ----------------------------------

/** `supplier_pos.owner_class`: the owner classes a PO can be addressed to
 *  without a lessor row (owner 2026-10-20: no new supplier rows). */
export type SupplierPoOwnerClass =
  'alazani' | 'takween' | 'third_party_f' | 'third_party_partnership_b'

export const SUPPLIER_PO_OWNER_CLASSES: readonly SupplierPoOwnerClass[] = [
  'alazani',
  'takween',
  'third_party_f',
  'third_party_partnership_b',
]

/**
 * The owner classes a NEW PO can be addressed to: every one but Al-Azani
 * (migration 0252, owner 2026-12-16, «احنا نتكلم على معدات العزاني فقط,
 * معدات الموردين بتمشي من مسؤول المشتريات»: an Al-Azani unit gets its card
 * from its site entry, no supplier PO; `create_supplier_po` and
 * `add_supplier_po_equipment` refuse it with `alazani_card_only`). The
 * existing Al-Azani POs keep showing their class through the full list.
 */
export const SUPPLIER_PO_NEW_OWNER_CLASSES: readonly SupplierPoOwnerClass[] =
  SUPPLIER_PO_OWNER_CLASSES.filter((owner) => owner !== 'alazani')

/** Short labels of the owner classes, as the party picker and the PO show them. */
export const SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS: Readonly<
  Record<SupplierPoOwnerClass, TranslationKey>
> = {
  alazani: 'supplierPoOwnerAlazani',
  takween: 'supplierPoOwnerTakween',
  third_party_f: 'supplierPoOwnerF',
  third_party_partnership_b: 'supplierPoOwnerB',
}

export function isSupplierPoOwnerClass(
  value: string | null | undefined,
): value is SupplierPoOwnerClass {
  return (SUPPLIER_PO_OWNER_CLASSES as readonly string[]).includes(value ?? '')
}

/** The party picker's option value for an owner class (`class:<key>`); a
 *  lessor option's value is the lessor id itself. */
export const SUPPLIER_PO_CLASS_OPTION_PREFIX = 'class:'

export function partyOptionValue(party: {
  lessor_id: string | null
  owner_class: string | null
}): string {
  if (party.owner_class)
    return `${SUPPLIER_PO_CLASS_OPTION_PREFIX}${party.owner_class}`
  return party.lessor_id ?? ''
}

/** The form's `lessor_id` / `owner_class` pair for a picked option value. */
export function partyFromOptionValue(value: string): {
  lessor_id: string
  owner_class: string
} {
  if (value.startsWith(SUPPLIER_PO_CLASS_OPTION_PREFIX))
    return {
      lessor_id: '',
      owner_class: value.slice(SUPPLIER_PO_CLASS_OPTION_PREFIX.length),
    }
  return { lessor_id: value, owner_class: '' }
}

/**
 * The party shown for a PO: the owner class's short label, else the
 * lessor's name, else «العزاني» for a pre-0138 internal PO.
 */
export function supplierPoSupplierLabel(
  po: {
    is_internal: boolean
    owner_class?: string | null
    lessor?: { name: string | null } | null
  },
  t: (key: TranslationKey) => string,
): string {
  if (isSupplierPoOwnerClass(po.owner_class))
    return t(SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS[po.owner_class])
  const name = po.lessor?.name?.trim()
  if (name) return name
  return po.is_internal ? t('supplierPoInternalSupplier') : '—'
}

/**
 * The party on the bilingual PO PDF: the owner class's Arabic and English
 * labels, else the lessor's name alone (the supplier's English name of 0164
 * was dropped again the same day, owner «نقدر نلغي الاسم الانجليزي للمورد»),
 * else «العزاني» for a pre-0138 internal PO.
 */
export function supplierPoSupplierNames(
  po: {
    is_internal: boolean
    owner_class?: string | null
    lessor?: { name: string | null } | null
  },
  ar: (key: TranslationKey) => string,
  en: (key: TranslationKey) => string,
): { ar: string; en: string | null } {
  if (isSupplierPoOwnerClass(po.owner_class)) {
    const key = SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS[po.owner_class]
    return { ar: ar(key), en: en(key) }
  }
  const name = po.lessor?.name?.trim()
  if (name) return { ar: name, en: null }
  return po.is_internal
    ? {
        ar: ar('supplierPoInternalSupplier'),
        en: en('supplierPoInternalSupplier'),
      }
    : { ar: '—', en: null }
}

// --- The 0136 error tokens --------------------------------------------------------

/** The form values of «امر شراء جديد» (create_supplier_po). The party is
 *  one of `lessor_id` / `owner_class` (0138); the picker fills the pair. */
export interface SupplierPoFormValues {
  lessor_id: string
  owner_class: string
  company_id: string
  project_id: string
  /** A date key (YYYY-MM-DD). */
  start_date: string
  notes: string
}

export const SUPPLIER_PO_FIELD_ORDER: readonly (keyof SupplierPoFormValues)[] =
  ['lessor_id', 'company_id', 'project_id', 'start_date', 'notes']

/** The typed additional-shift amount as the functions take it: a number, or
 *  null when the field is blank. */
export function supplierPoAdditionalAmountValue(value: string): number | null {
  const trimmed = value.trim()
  return trimmed ? Number(trimmed) : null
}

/**
 * The additional-shift part of `update_supplier_po_equipment` (owner
 * 2026-12-09, «على مستوى المعدة»): the amount when the field holds a value
 * different from the unit's, the clear flag when the field was emptied and
 * the unit had an amount, nothing when unchanged (never both).
 */
export function supplierPoAdditionalAmountPatch(
  value: string,
  current: number | string | null | undefined,
): { p_additional_shift_amount?: number; p_clear_additional_shift_amount?: true } {
  const next = supplierPoAdditionalAmountValue(value)
  const previous = storedAdditionalAmount(current)
  if (next === null)
    return previous === null ? {} : { p_clear_additional_shift_amount: true }
  return previous !== null && previous === next
    ? {}
    : { p_additional_shift_amount: next }
}

/** A stored amount as a number, or null when there is none. */
function storedAdditionalAmount(
  current: number | string | null | undefined,
): number | null {
  return current === null || current === undefined || current === ''
    ? null
    : Number(current)
}

/** Whether the typed amount differs from the unit's stored one (an approved
 *  PO saves it through `set_supplier_po_line_additional_amount` only then). */
export function supplierPoAdditionalAmountChanged(
  value: string,
  current: number | string | null | undefined,
): boolean {
  return supplierPoAdditionalAmountValue(value) !== storedAdditionalAmount(current)
}

/** The form values of «اضافة معدة» (add_supplier_po_equipment). */
export interface SupplierPoLineFormValues {
  equipment_id: string
  /** As typed; optional since 0138 (empty = «تحتاج سعر»). */
  price: string
  /** 0157: per month or per day. */
  rate_unit: SupplierPoRateUnit
  /** Owner 2026-12-09 «ايجار الدوام الاضافي» of this unit, in its own price
   *  unit; as typed, blank = none. */
  additional_shift_amount: string
  note: string
}

/**
 * 2026-11-14 (migration 0194): the units of one PO still entered on the same
 * Saudi day, but that day is no longer the PO's start date. The day the
 * existing lines share, or null when there are no lines, a line's entry is
 * unknown, or the lines entered on several days (the database decides then).
 */
export function sharedEntryDay(
  days: readonly (string | null | undefined)[],
): string | null {
  if (days.length === 0) return null
  const first = days[0]
  if (!first) return null
  return days.every((day) => day === first) ? first : null
}

/** One unit picked in «امر شراء جديد» (0138: created with the PO). */
export interface SupplierPoCreateLine {
  equipment_id: string
  /** 0194: the visit's entry the unit joins the PO through. */
  entry_log_id: string | null
  /** As typed; optional. */
  price: string
  /** 0157: per month or per day. */
  rate_unit: SupplierPoRateUnit
  /** Owner 2026-12-09: the unit's additional-shift amount; as typed, blank =
   *  none. */
  additional_shift_amount: string
  note: string
}

/** One `p_equipment` item of create_supplier_po; `additional_shift_amount`
 *  (a JSON number) only on a unit that has one. */
export interface SupplierPoEquipmentPayloadItem {
  equipment_id: string
  entry_log_id: string | null
  price: number | null
  note: string | null
  rate_unit: SupplierPoRateUnit
  additional_shift_amount?: number
}

/** The `p_equipment` items of create_supplier_po. */
export function supplierPoEquipmentPayload(
  lines: readonly SupplierPoCreateLine[],
): SupplierPoEquipmentPayloadItem[] {
  return lines.map((line) => {
    const item: SupplierPoEquipmentPayloadItem = {
      equipment_id: line.equipment_id,
      entry_log_id: line.entry_log_id,
      price: line.price.trim() ? Number(line.price.trim()) : null,
      note: line.note.trim() || null,
      rate_unit: line.rate_unit,
    }
    const additional = supplierPoAdditionalAmountValue(
      line.additional_shift_amount ?? '',
    )
    if (additional !== null) item.additional_shift_amount = additional
    return item
  })
}

export const SUPPLIER_PO_LINE_FIELD_ORDER: readonly (keyof SupplierPoLineFormValues)[] =
  ['equipment_id', 'price', 'rate_unit', 'additional_shift_amount', 'note']

/** The form values of «تعديل السعر» (update_supplier_po_equipment_price). */
export interface SupplierPoPriceFormValues {
  price: string
}

/** The form values of «تعديل المعدة» (update_supplier_po_equipment, 0142):
 *  the price (empty = «تحتاج تسعير») and the note together. */
export interface SupplierPoLineEditFormValues {
  price: string
  /** 0157: per month or per day. */
  rate_unit: SupplierPoRateUnit
  /** Owner 2026-12-09: as typed, blank = none; the one field an approved
   *  PO's unit still edits. */
  additional_shift_amount: string
  note: string
}

export const SUPPLIER_PO_LINE_EDIT_FIELD_ORDER: readonly (keyof SupplierPoLineEditFormValues)[] =
  ['price', 'rate_unit', 'additional_shift_amount', 'note']

/** The form values of «تعديل الامر» (update_supplier_po, 0142): the start
 *  date and the notes; the party, company and project never change. */
export interface SupplierPoEditFormValues {
  start_date: string
  notes: string
}

export const SUPPLIER_PO_EDIT_FIELD_ORDER: readonly (keyof SupplierPoEditFormValues)[] =
  ['start_date', 'notes']

/**
 * Tokens of create_supplier_po that name one field of the create form. The
 * stable token is raised as the message (`RAISE EXCEPTION '<token>'`), so
 * `mapDatabaseErrorToField` matches it whatever SQLSTATE it carries.
 */
export const SUPPLIER_PO_CREATE_FIELD_RULES: readonly DatabaseFieldRule<SupplierPoFormValues>[] =
  [
    {
      on: 'raised',
      match: 'invalid_lessor',
      field: 'lessor_id',
      key: 'supplierPoErrorInvalidSupplier',
    },
    // 0138: the party (the picker's field is lessor_id).
    {
      on: 'raised',
      match: 'party_required',
      field: 'lessor_id',
      key: 'supplierPoPartyRequired',
    },
    {
      on: 'raised',
      match: 'invalid_party',
      field: 'lessor_id',
      key: 'supplierPoPartyRequired',
    },
    {
      on: 'raised',
      match: 'invalid_owner_class',
      field: 'lessor_id',
      key: 'supplierPoPartyRequired',
    },
    {
      on: 'raised',
      match: 'invalid_company',
      field: 'company_id',
      key: 'supplierPoErrorInvalidCompany',
    },
    {
      on: 'raised',
      match: 'invalid_project',
      field: 'project_id',
      key: 'supplierPoErrorInvalidProject',
    },
    {
      on: 'raised',
      match: 'invalid_start_date',
      field: 'start_date',
      key: 'supplierPoStartDateRequired',
    },
    // `entry_date_mismatch` (0194) is about the units, not the start date: it
    // is the form-level message in `SUPPLIER_PO_FORM_MESSAGES`.
  ]

/** Tokens of add_supplier_po_equipment that name a field of the line form. */
export const SUPPLIER_PO_LINE_FIELD_RULES: readonly DatabaseFieldRule<SupplierPoLineFormValues>[] =
  [
    {
      on: 'raised',
      match: 'internal_price_must_be_zero',
      field: 'price',
      key: 'supplierPoPriceInternalMustBeZero',
    },
    {
      on: 'raised',
      match: 'invalid_price',
      field: 'price',
      key: 'supplierPoPriceInvalid',
    },
    {
      on: 'raised',
      match: 'invalid_equipment',
      field: 'equipment_id',
      key: 'supplierPoErrorInvalidEquipment',
    },
    // 0137: the unit must be inside the PO's company and project right now.
    {
      on: 'raised',
      match: 'equipment_not_at_po_project',
      field: 'equipment_id',
      key: 'supplierPoErrorNotAtProject',
    },
    // 0138: the unit must belong to the PO's party.
    {
      on: 'raised',
      match: 'equipment_not_of_po_supplier',
      field: 'equipment_id',
      key: 'supplierPoErrorNotOfSupplier',
    },
    // 0194: the unit must have entered on the same day as the PO's units.
    {
      on: 'raised',
      match: 'entry_date_mismatch',
      field: 'equipment_id',
      key: 'supplierPoErrorEntryDateMismatch',
    },
    // 0157: the price unit is month or day.
    {
      on: 'raised',
      match: 'invalid_rate_unit',
      field: 'rate_unit',
      key: 'supplierPoRateUnitInvalidFour',
    },
    // Owner 2026-12-09: the unit's «ايجار الدوام الاضافي».
    {
      on: 'raised',
      match: 'invalid_additional_shift_amount',
      field: 'additional_shift_amount',
      key: 'supplierPoAdditionalAmountInvalid',
    },
  ]

/** Tokens of update_supplier_po_equipment_price that name the price field. */
export const SUPPLIER_PO_PRICE_FIELD_RULES: readonly DatabaseFieldRule<SupplierPoPriceFormValues>[] =
  [
    {
      on: 'raised',
      match: 'internal_price_must_be_zero',
      field: 'price',
      key: 'supplierPoPriceInternalMustBeZero',
    },
    {
      on: 'raised',
      match: 'invalid_price',
      field: 'price',
      key: 'supplierPoPriceInvalid',
    },
  ]

/** Tokens of update_supplier_po_equipment (0142) that name a field. */
export const SUPPLIER_PO_LINE_EDIT_FIELD_RULES: readonly DatabaseFieldRule<SupplierPoLineEditFormValues>[] =
  [
    {
      on: 'raised',
      match: 'invalid_price',
      field: 'price',
      key: 'supplierPoPriceInvalid',
    },
    {
      on: 'raised',
      match: 'invalid_note',
      field: 'note',
      key: 'supplierPoLineNoteTooLong',
    },
    // 0157: the price unit is month or day.
    {
      on: 'raised',
      match: 'invalid_rate_unit',
      field: 'rate_unit',
      key: 'supplierPoRateUnitInvalidFour',
    },
    // Owner 2026-12-09: update_supplier_po_equipment and
    // set_supplier_po_line_additional_amount.
    {
      on: 'raised',
      match: 'invalid_additional_shift_amount',
      field: 'additional_shift_amount',
      key: 'supplierPoAdditionalAmountInvalid',
    },
  ]

/** Tokens of update_supplier_po (0142) that name a field. */
export const SUPPLIER_PO_EDIT_FIELD_RULES: readonly DatabaseFieldRule<SupplierPoEditFormValues>[] =
  [
    {
      on: 'raised',
      match: 'invalid_start_date',
      field: 'start_date',
      key: 'supplierPoStartDateRequired',
    },
    {
      on: 'raised',
      match: 'invalid_notes',
      field: 'notes',
      key: 'supplierPoNotesTooLong',
    },
    // `po_start_date_locked` is raised by nothing since 0194 (a draft's start
    // date is free); its rule and message were removed.
  ]

/**
 * Tokens that belong to no single field: shown as the form-level (or
 * page-level) message. `purchasing_manage_required` can come from every
 * write; the rest from the function named in the comment. Migration 0189
 * retired `po_closed`, `card_overlap` and `equipment_already_on_open_po`
 * (no closing, no card period, a unit may sit on several POs); the last one
 * stays mapped beside its successor `equipment_already_on_po` (the same
 * card twice on ONE PO) for the database that has not been migrated yet.
 */
export const SUPPLIER_PO_FORM_MESSAGES: Readonly<
  Record<string, TranslationKey>
> = {
  equipment_already_on_open_po: 'supplierPoErrorAlreadyOnPo', // add (before 0189)
  equipment_already_on_po: 'supplierPoErrorAlreadyOnPo', // add (0189)
  purchasing_manage_required: 'supplierPoErrorManageRequired',
  invalid_po: 'supplierPoNotFound', // add, close, update (0142)
  invalid_line: 'supplierPoErrorInvalidLine', // update price / line (0142), remove (0187)
  invalid_rate_unit: 'supplierPoRateUnitInvalidFour', // create (0157, four units 0185)
  // 0160: approve_supplier_po, and the lock of an approved PO.
  purchasing_approve_required: 'supplierPoErrorApproveRequired',
  po_not_draft: 'supplierPoErrorNotDraft',
  po_self_approval: 'supplierPoApproveBlockedSelf',
  po_has_no_lines: 'supplierPoApproveBlockedNoLines',
  po_has_unpriced_lines: 'supplierPoApproveBlockedUnpriced',
  po_approved_locked: 'supplierPoErrorApprovedLocked',
  // 0189: return_supplier_po_approval.
  po_not_approved: 'supplierPoErrorNotApproved',
  // 0193: delete_supplier_po, and the lines of a create / add.
  po_number_issued: 'supplierPoErrorNumberIssued',
  invalid_equipment: 'supplierPoErrorInvalidEquipment',
  equipment_not_at_po_project: 'supplierPoErrorNotAtProject',
  equipment_not_of_po_supplier: 'supplierPoErrorNotOfSupplier',
  // 0194: a unit that entered on another day than the PO's units.
  entry_date_mismatch: 'supplierPoErrorEntryDateMismatch',
  // Owner 2026-12-09: a unit's additional-shift amount; the create names no
  // unit, so its message stands at the top (the line dialogs map it to the
  // field first).
  invalid_additional_shift_amount: 'supplierPoAdditionalAmountInvalid',
  // 0244: the PO line guard — a new price or unit would leave a month price
  // («سعر الشهر») of an uninvoiced month no longer lower or in another unit.
  supplier_month_price_conflict: 'supplierPoErrorMonthPriceConflict',
  // 0310: the unit's price is approved on «عقود التاجير» (on a draft PO too),
  // and the batch save of that page.
  card_pricing_approved_locked: 'supplierPoErrorCardPricingApproved',
  card_price_unit_from_supplier: 'rentalErrorUnitFromSupplier',
  invalid_items: 'cardMonthErrorInvalidItems',
  // 0252: an Al-Azani unit or the Al-Azani class on a create / add.
  alazani_card_only: 'alazaniCardOnlyError',
}

/** Every stable token of migrations 0136–0189 the client maps, for the tests. */
export const SUPPLIER_PO_ERROR_TOKENS: readonly string[] = [
  'purchasing_manage_required',
  'invalid_po',
  'invalid_equipment',
  'equipment_not_at_po_project',
  'equipment_not_of_po_supplier',
  'party_required',
  'invalid_party',
  'invalid_owner_class',
  'invalid_lessor',
  'invalid_company',
  'invalid_project',
  'invalid_start_date',
  'invalid_price',
  'invalid_line',
  'invalid_notes', // 0142 update_supplier_po
  'invalid_note', // 0142 update_supplier_po_equipment
  'internal_price_must_be_zero',
  'equipment_already_on_po', // 0189 add: the same card twice on one PO
  'entry_date_mismatch', // 0148/0194 add_supplier_po_equipment (and create)
  'po_start_date_locked', // 0148 update_supplier_po (raised by nothing since 0194; no screen rule)
  'invalid_rate_unit', // 0157 add / create / update a line
  'purchasing_approve_required', // 0160 approve_supplier_po
  'po_not_draft', // 0160
  'po_self_approval', // 0160
  'po_has_no_lines', // 0160
  'po_has_unpriced_lines', // 0160
  'po_approved_locked', // 0160 every write to an approved PO (0187 remove too)
  'po_not_approved', // 0189 return_supplier_po_approval
  'po_number_issued', // 0193 delete_supplier_po
  'invalid_additional_shift_amount', // 0235; per unit since 2026-12-09 (create, add, update a line, set_supplier_po_line_additional_amount)
  'supplier_month_price_conflict', // 0244 the PO line guard (price / unit of a line)
  'alazani_card_only', // 0252 create_supplier_po / add_supplier_po_equipment
]

function errorText(error: PostgresLikeError): string {
  return [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/**
 * The safe form-level message for a rejected purchasing write: the token's
 * message when the error carries one of `SUPPLIER_PO_FORM_MESSAGES`, else
 * the generic «تعذر الحفظ». The raw database text is never shown.
 */
export function supplierPoFormMessage(
  error: PostgresLikeError | null | undefined,
): TranslationKey {
  if (!error) return 'supplierPoSaveFailed'
  const text = errorText(error)
  for (const [token, key] of Object.entries(SUPPLIER_PO_FORM_MESSAGES))
    if (text.includes(token)) return key
  return 'supplierPoSaveFailed'
}

/**
 * How a dialog reports a database rejection: a field message when a field
 * rule matches (`fieldErrors`), else one form-level message (`message`).
 * `mapField` is `mapDatabaseErrorToField` bound to the dialog's rules; it is
 * passed in so this module keeps no runtime import.
 */
export function supplierPoErrorOutcome<T>(
  error: PostgresLikeError | null | undefined,
  mapField: (error: PostgresLikeError) => FieldErrors<T> | null,
): { fieldErrors: FieldErrors<T> } | { message: TranslationKey } {
  if (error) {
    const fieldErrors = mapField(error)
    if (fieldErrors) return { fieldErrors }
  }
  return { message: supplierPoFormMessage(error) }
}

// --- The PO list's party filters ---------------------------------------------

/**
 * Owner 2026-10-22: in the PO list the owner filter and the supplier filter
 * are OR-ed, not AND-ed — «تكوين + مالك اخر» and then a supplier means every
 * Takween PO OR an external PO of that supplier (an AND would drop the
 * Takween POs, which have no lessor). Returns the PostgREST `or` clause and
 * the filters left for the generic pass, or null while the two filters are
 * not both set with ticked values (then the generic pass applies them).
 */
export function supplierPoPartyOrFilter(
  filters: readonly ListFilter[],
): { clause: string; rest: ListFilter[] } | null {
  const party = filters.find(
    (filter) =>
      filter.field === 'party_class' &&
      (filter.operator === 'in' || filter.operator === 'eq'),
  )
  const lessor = filters.find(
    (filter) => filter.field === 'lessor_id' && filter.operator === 'in',
  )
  if (!party || !lessor) return null
  const split = (value: string) =>
    value
      .split(',')
      .map((part) => part.trim())
      .filter(Boolean)
  const owners = split(party.value).filter(
    (value) => value !== 'external_supplier',
  )
  const lessors = split(lessor.value)
  if (!split(party.value).length || !lessors.length) return null
  const parts: string[] = []
  if (owners.length)
    parts.push(`party_class.in.(${owners.map(logicTreeValue).join(',')})`)
  parts.push(`lessor_id.in.(${lessors.map(logicTreeValue).join(',')})`)
  return {
    clause: parts.join(','),
    rest: filters.filter((filter) => filter !== party && filter !== lessor),
  }
}

/** A PO line of a unit in a company and project, as the duplicate warning
 *  reads it from `purchasing_po_units` (owner 2026-11-11). */
export interface ExistingUnitPo {
  equipment_id: string
  supplier_po_id: string
  po_number: string
  start_date: string
  approval_status: string
}

/** The existing POs grouped by unit, each unit's newest start date first
 *  (then the greater PO number). */
export function existingPosByUnit(
  rows: readonly ExistingUnitPo[],
): Map<string, ExistingUnitPo[]> {
  const byUnit = new Map<string, ExistingUnitPo[]>()
  for (const row of rows) {
    const list = byUnit.get(row.equipment_id)
    if (list) list.push(row)
    else byUnit.set(row.equipment_id, [row])
  }
  byUnit.forEach((list) =>
    list.sort(
      (a, b) =>
        b.start_date.localeCompare(a.start_date) ||
        b.po_number.localeCompare(a.po_number),
    ),
  )
  return byUnit
}

/** The ticked units that already sit on a PO, in ticked order. */
export function unitsWithExistingPo(
  tickedEquipmentIds: readonly string[],
  byUnit: ReadonlyMap<string, readonly ExistingUnitPo[]>,
): string[] {
  return tickedEquipmentIds.filter((id) => (byUnit.get(id)?.length ?? 0) > 0)
}
