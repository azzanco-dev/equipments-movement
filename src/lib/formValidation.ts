import { z } from 'zod'
import type { TranslationKey } from '@/i18n/translations'
import { isValidUserMobile, normalizeUserMobileInput } from '@/lib/userMobile'
import { DRIVER_EMPLOYEE_NUMBER_MAX } from '@/lib/driverEmployeeNumber'
import {
  DOCUMENT_CONDITIONS,
  DOCUMENT_EXPIRIES,
  DOCUMENT_REQUIREMENTS,
  DOCUMENT_TYPE_NAME_MAX,
  type DocumentExpiry,
  type DocumentRequirement,
} from '@/lib/equipmentDocuments'
import { isValidSupplierPoPrice } from '@/lib/purchasing'
import {
  INSTALLMENT_DESCRIPTION_MAX,
  INSTALLMENT_ERROR_KEYS,
  INSTALLMENT_FINANCIER_NAME_MAX,
  INSTALLMENT_FREQUENCIES,
  INSTALLMENT_NOTES_MAX,
  INSTALLMENT_PAYMENT_METHODS,
  INSTALLMENT_PAYMENT_NOTE_MAX,
  INSTALLMENT_PAYMENT_REFERENCE_MAX,
  INSTALLMENT_REASON_MAX,
  type InstallmentFrequency,
  type InstallmentPaymentMethod,
} from '@/lib/installments'
import { parseInstallmentAmount } from '@/lib/installmentsView'
import {
  ALLOWANCE_AMOUNT_TOP,
  ALLOWANCE_NAME_MAX,
  parseAllowanceAmount,
} from '@/lib/hoursAllowances'
import {
  buildInstallmentPlan,
  firstPaymentValue,
  planInputOf,
  INSTALLMENT_CONTRACT_TOKEN_FIELDS,
  INSTALLMENT_FIRST_PAYMENTS_MAX,
  INSTALLMENT_FIRST_PAYMENT_NOTE_MAX,
  INSTALLMENT_FIRST_PAYMENT_TITLE_MAX,
  INSTALLMENT_ITEMS_MAX,
  INSTALLMENT_VAT_CHOICES,
  itemRowError,
  type FirstPaymentFormRow,
  type InstallmentItemFormRow,
  type InstallmentContractFormValues,
  type InstallmentVatMode,
} from '@/lib/installmentPlan'
import {
  COMMERCIAL_REGISTER_PATTERN,
  CUSTOMER_NUMBER_MAX,
  EMAIL_SHAPE_PATTERN,
  PARTY_ADDRESS_MAX,
  PARTY_BANK_NAME_MAX,
  PARTY_CONTACT_NUMBER_MAX,
  PARTY_CONTACT_PERSON_MAX,
  PARTY_EMAIL_MAX,
  SAUDI_IBAN_PATTERN,
  SHORT_ADDRESS_PATTERN,
  TAX_NUMBER_PATTERN,
  latinDigits,
  normalizeIban,
  normalizeShortAddress,
  normalizeRegistryNumber,
} from '@/lib/partyFields'
import {
  PAST_VISIT_CONTRACTOR_CODE_MAX_LENGTH,
  PAST_VISIT_NOTES_MAX_LENGTH,
  pastVisitTodayKey,
} from '@/lib/pastVisit'
import {
  isValidDailyHours,
  isValidMonthlyDays,
  isValidMonthlyHours,
  parseQuotationPrice,
  type QuotationFormValues,
} from '@/lib/quotations'
import {
  CARD_MONTH_NOTE_MAX,
  isValidCardMonthDays,
  isValidCardMonthHours,
  isValidCardPrice,
  isValidClientPoQuantity,
  isValidStandardHours,
} from '@/lib/sales'
import { RENTAL_REFERENCE_TYPES } from '@/lib/rentalContracts'
import {
  SALES_INVOICE_HOLD_NOTE_MAX,
  SALES_INVOICE_NUMBER_MAX,
  type SalesInvoiceFormValues,
} from '@/lib/salesInvoices'
import {
  figureTotals,
  movedParts,
  parseAmount,
  parseFigure,
  SUPPLIER_AMOUNT_MAX,
  SUPPLIER_DAYS_MAX,
  SUPPLIER_FIGURES_NOTE_MAX,
  SUPPLIER_FIGURES_REASONS,
  SUPPLIER_MONTH_PRICE_MAX,
  SUPPLIER_MONTH_PRICE_REASONS,
  parseMonthPrice,
  SUPPLIER_HOURS_MAX,
  SUPPLIER_INVOICE_NUMBER_MAX,
} from '@/lib/supplierInvoices'

/**
 * Per-field validation messages for one form: the field name maps to the
 * translation key of its message. A form with no problems returns `{}`.
 *
 * Validation runs on submit only; a field's entry is dropped as soon as the
 * user edits it (`clearFieldErrors`). No rule here is new: every message
 * mirrors a rule the form already enforced, a database check/constraint, or a
 * field the form already marks as required.
 */
export type FieldErrors<T> = Partial<Record<keyof T, TranslationKey>>

/**
 * Builds a `FieldErrors` from one entry per rule, dropping the fields that
 * passed, so a valid form is exactly `{}`.
 */
export function fieldErrors<T>(entries: {
  [K in keyof T]?: TranslationKey | undefined
}): FieldErrors<T> {
  const result: FieldErrors<T> = {}
  for (const [field, key] of Object.entries(entries) as [
    keyof T,
    TranslationKey | undefined,
  ][])
    if (key) result[field] = key
  return result
}

/** True when at least one field carries a message. */
export function hasErrors<T>(errors: FieldErrors<T>): boolean {
  return Object.values(errors).some(Boolean)
}

/**
 * The first field with a message, following the visual order of the form, so
 * the form can focus and scroll to the problem the user sees first.
 */
export function firstErrorField<T>(
  errors: FieldErrors<T>,
  order: readonly (keyof T)[],
): keyof T | null {
  for (const field of order) if (errors[field]) return field
  return null
}

/**
 * Drops the messages of the fields the user just edited, leaving the rest in
 * place. Returns the same object when nothing changes, so React does not
 * re-render for an untouched error state.
 */
export function clearFieldErrors<T>(
  errors: FieldErrors<T>,
  fields: readonly (keyof T)[],
): FieldErrors<T> {
  if (!fields.some((field) => errors[field])) return errors
  const next = { ...errors }
  for (const field of fields) delete next[field]
  return next
}

/** A value that is missing or blank fails; everything else passes. */
export function required(
  value: string | null | undefined,
  key: TranslationKey,
): TranslationKey | undefined {
  return value && value.trim() ? undefined : key
}

/**
 * Format check for an optional field: an empty value passes, so validation
 * never asks for more than the form asked for before.
 */
export function pattern(
  value: string | null | undefined,
  expression: RegExp,
  key: TranslationKey,
): TranslationKey | undefined {
  if (!value || !value.trim()) return undefined
  return expression.test(value.trim()) ? undefined : key
}

/** `pattern` for the "digits only, between min and max" database checks. */
export function digitsRange(
  value: string | null | undefined,
  min: number,
  max: number,
  key: TranslationKey,
): TranslationKey | undefined {
  return pattern(value, new RegExp(`^\\d{${min},${max}}$`), key)
}

// ---------------------------------------------------------------------------
// wave 18 — Zod schemas (owner decision 2026-10-10)
//
// Every form's fields are described by one Zod schema whose messages are
// TRANSLATION KEYS, never text: `fieldErrorsFromZod` turns a failed
// `safeParse` into the same `FieldErrors` map the forms already render under
// each field and pass to `focusFirstError`. The rules stay lenient: required
// fields, obvious formats, and the lengths the database checks already
// enforce. An optional field that is left empty always passes.
// ---------------------------------------------------------------------------

/**
 * Mobile number rule of the driver records: digits only, 7 to 15 of them, with
 * an optional leading `+`. Mirrors `drivers_mobile_number_check`.
 */
export const MOBILE_NUMBER_PATTERN = /^\+?\d{7,15}$/

/** `drivers_id_number_check`: 5 to 20 digits. */
export const ID_NUMBER_PATTERN = /^\d{5,20}$/

/** A plausible email address, as the user dialogs checked before. */
export const EMAIL_PATTERN = /^\S+@\S+\.\S+$/

/** `drivers.full_name` / `drivers.name_en`: 2 to 150 characters once trimmed
 *  (`char_length(btrim(...)) BETWEEN 2 AND 150`, migrations 0033 and 0078). */
export const PERSON_NAME_MIN = 2
export const PERSON_NAME_MAX = 150

/** The years the equipment Excel import accepts (`parseEquipmentExcel`). */
export const MANUFACTURE_YEAR_MIN = 1900
export const MANUFACTURE_YEAR_MAX = 2100

/** The minimum the `create-user` / `manage-user` Edge Functions accept. */
export const PASSWORD_MIN_LENGTH = 8

/** A Zod message is always one of our translation keys. */
const message = (key: TranslationKey) => ({ message: key })

interface TextOptions {
  /** Shortest accepted trimmed length (default 1 for required text). */
  min?: number
  /** Longest accepted trimmed length. */
  max?: number
  /** Message for a value outside `min`..`max`. */
  lengthKey?: TranslationKey
}

const withinLength = (value: string, { min, max }: TextOptions) =>
  (min === undefined || value.length >= min) &&
  (max === undefined || value.length <= max)

/** Mandatory text: blank fails with `requiredKey`, then the length rule. */
export function requiredText(
  requiredKey: TranslationKey,
  options: TextOptions = {},
) {
  return z
    .string()
    .trim()
    .min(1, message(requiredKey))
    .refine(
      (value) => !value || withinLength(value, options),
      message(options.lengthKey ?? 'textTooLong'),
    )
}

/** Optional text: empty passes; a filled value must respect the length. */
export function optionalText(options: TextOptions = {}) {
  return z
    .string()
    .trim()
    .refine(
      (value) => !value || withinLength(value, options),
      message(options.lengthKey ?? 'textTooLong'),
    )
}

/** Optional (or, with `requiredKey`, mandatory) mobile number. */
export function mobileNumber(requiredKey?: TranslationKey) {
  const base = z.string().trim()
  return (requiredKey ? base.min(1, message(requiredKey)) : base).refine(
    (value) => !value || MOBILE_NUMBER_PATTERN.test(value),
    message('mobileNumberFormatInvalid'),
  )
}

/** Optional ID/iqama number: digits only, 5 to 20 of them. */
export function idNumber() {
  return z
    .string()
    .trim()
    .refine(
      (value) => !value || ID_NUMBER_PATTERN.test(value),
      message('idNumberFormatInvalid'),
    )
}

/**
 * A plate number as the plate input builds it: the digits are what makes it
 * a plate (letters are optional), so a plate without a digit is reported as
 * missing. Arabic letters and dashes are accepted as typed.
 */
export function plate() {
  return z
    .string()
    .refine((value) => /[0-9]/.test(value), message('plateRequired'))
}

/**
 * The equipment code rule of migration 0135 (`equipment_code_format_check`,
 * `quick_create_workshop_equipment`): letters, digits, space, `_` and `-`
 * only, at most 30 characters. The code opens every WhatsApp notice, so no
 * other character may reach it.
 */
export const EQUIPMENT_CODE_MAX_LENGTH = 30
export const EQUIPMENT_CODE_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 _-]*$/

/** True when a trimmed, non-empty code satisfies the 0135 rule. */
export function isValidEquipmentCode(value: string): boolean {
  const trimmed = value.trim()
  return (
    trimmed.length > 0 &&
    trimmed.length <= EQUIPMENT_CODE_MAX_LENGTH &&
    EQUIPMENT_CODE_PATTERN.test(trimmed)
  )
}

/**
 * A mandatory equipment code: non-blank and within the 0135 rule (letters,
 * digits, space, `_` and `-`, at most 30 characters).
 */
export function code(requiredKey: TranslationKey = 'equipmentCodeRequired') {
  return z
    .string()
    .trim()
    .min(1, message(requiredKey))
    .refine(
      (value) => !value || isValidEquipmentCode(value),
      message('equipmentCodeInvalid'),
    )
}

/** Optional four-digit year between `min` and `max`. */
export function year(min: number, max: number, key: TranslationKey) {
  return z
    .string()
    .trim()
    .refine(
      (value) =>
        !value ||
        (/^\d{4}$/.test(value) && Number(value) >= min && Number(value) <= max),
      message(key),
    )
}

/** A selection (id or option value) that must be made. */
export function selected(requiredKey: TranslationKey) {
  return z.string().trim().min(1, message(requiredKey))
}

/** The shape every Zod `safeParse` result has, whatever the schema. */
export type ZodParseResult =
  { success: true } | { success: false; error: z.ZodError }

/**
 * Turns a `safeParse` result into the per-field map the forms render: the
 * first issue of each top-level field wins, so the message shown is the first
 * rule that field broke (a blank required field says «مطلوب», not "too
 * short"). The map holds translation keys; the form translates them when it
 * renders, so a language switch re-renders the messages too. A Zod default
 * message (a value of the wrong type) falls back to the generic `required`.
 */
export function fieldErrorsFromZod<T>(result: ZodParseResult): FieldErrors<T> {
  if (result.success) return {}
  const errors: FieldErrors<T> = {}
  for (const issue of result.error.issues) {
    const field = issue.path[0] as keyof T | undefined
    if (field === undefined || errors[field]) continue
    errors[field] = (
      issue.code === z.ZodIssueCode.invalid_type ? 'required' : issue.message
    ) as TranslationKey
  }
  return errors
}

/** `fieldErrorsFromZod(schema.safeParse(values))` in one call. */
export function validateWithSchema<T>(
  schema: z.ZodTypeAny,
  values: T,
): FieldErrors<T> {
  return fieldErrorsFromZod<T>(schema.safeParse(values))
}

// --- One schema per form ---------------------------------------------------

/** Driver add/edit: only the full name is mandatory (AGENTS.md). */
export const driverFormSchema = z.object({
  full_name: requiredText('fullNameRequired', {
    min: PERSON_NAME_MIN,
    max: PERSON_NAME_MAX,
    lengthKey: 'nameLengthInvalid',
  }),
  name_en: optionalText({
    min: PERSON_NAME_MIN,
    max: PERSON_NAME_MAX,
    lengthKey: 'nameLengthInvalid',
  }),
  id_number: idNumber(),
  mobile_number: mobileNumber(),
  // EM-237: optional «الرقم الوظيفي»; the database trims it and keeps the
  // uniqueness, which the form maps back to this field on 23505.
  employee_number: optionalText({
    max: DRIVER_EMPLOYEE_NUMBER_MAX,
    lengthKey: 'driverEmployeeNumberTooLong',
  }),
})

/**
 * Quick Create driver mobile (owner 2026-12-07, «لازم يبدا ب05 والاجمالي
 * يكون 10 ارقام»): exactly 10 digits starting with 05. Mirrors
 * `quick_create_driver` (migration 0228); the full driver form keeps the
 * 7 to 15 digit rule of the column.
 */
export const QUICK_DRIVER_MOBILE_PATTERN = /^05\d{8}$/

/** What the quick-create functions store for a typed number: Latin digits
 *  (a phone keyboard may send Arabic-Indic ones), no spaces or dashes. */
export function normalizeQuickNumber(value: string): string {
  return latinDigits(value).replace(/[\s-]/g, '')
}

/**
 * Quick Create driver: the name, a 05 mobile of 10 digits and the ID number
 * are required (owner 2026-12-07, «واضف رقم الهوية ويكون الزامي»). The ID
 * number has no format of its own: it only has to fit the existing column
 * rule `drivers_id_number_check` (5 to 20 digits).
 */
export const quickDriverFormSchema = z.object({
  fullName: requiredText('fullNameRequired', {
    min: PERSON_NAME_MIN,
    max: PERSON_NAME_MAX,
    lengthKey: 'nameLengthInvalid',
  }),
  mobile: z
    .string()
    .transform(normalizeQuickNumber)
    .refine((value) => value !== '', message('mobileNumberRequired'))
    .refine(
      (value) => !value || QUICK_DRIVER_MOBILE_PATTERN.test(value),
      message('quickDriverMobileInvalid'),
    ),
  idNumber: z
    .string()
    .transform((value) => latinDigits(value).trim())
    .refine((value) => value !== '', message('quickDriverIdRequired'))
    .refine(
      (value) => !value || ID_NUMBER_PATTERN.test(value),
      message('idNumberFormatInvalid'),
    ),
})

/** The asset status values the database CHECK allows (migration 0125;
 *  0163 added rental_ended, «منتهية», for supplier units only). */
export const EQUIPMENT_ASSET_STATUSES = [
  'active',
  'sold',
  'rental_ended',
] as const

/** The longest «الرقم التسلسلي» / «رقم التسجيل - ساسو» (migration 0264). */
export const EQUIPMENT_EXTRA_NUMBER_MAX = 60

/**
 * Equipment add/edit: code and type are `NOT NULL`; «التعريف» (owner
 * 2026-12-20) is «رقم لوحة» (`numbered`: the plate is required, the chassis
 * optional) or «رقم الهيكل» (`unnumbered`: the chassis is required, migration
 * 0265); the optional manufacture year is a sensible year; the serial and
 * SASO numbers fit their column (0264); the asset status is active, sold or
 * «منتهية». The QR value is hidden on the pages since 2026-12-20 («مبدئيا
 * شيل حقل QR»): a new unit gets a generated one, an edit keeps its own, so it
 * is not a field the user can fix and is not checked here.
 */
export const equipmentFormSchema = z
  .object({
    code: code(),
    type: selected('equipmentTypeRequired'),
    numbering_status: z.string(),
    plate_number: z.string(),
    chassis_number: z.string().optional(),
    manufacture_year: year(
      MANUFACTURE_YEAR_MIN,
      MANUFACTURE_YEAR_MAX,
      'manufactureYearInvalid',
    ),
    serial_number: optionalText({
      max: EQUIPMENT_EXTRA_NUMBER_MAX,
      lengthKey: 'equipmentNumberTooLong',
    }).optional(),
    saso_registration_number: optionalText({
      max: EQUIPMENT_EXTRA_NUMBER_MAX,
      lengthKey: 'equipmentNumberTooLong',
    }).optional(),
    // wave 20 (migration 0125): the asset status is active or sold only. The
    // retired manual operational status is not a field of this schema.
    status: z
      .string()
      .refine(
        (value) =>
          (EQUIPMENT_ASSET_STATUSES as readonly string[]).includes(value),
        message('valueNotInList'),
      ),
    ownership_status: z.string().optional(),
  })
  .superRefine((form, context) => {
    // 0163: «منتهية» only for «مالك اخر».
    if (
      form.status === 'rental_ended' &&
      form.ownership_status !== 'external_supplier'
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['status'],
        message: 'equipmentRentalEndedExternalOnly',
      })
    if (form.numbering_status !== 'numbered') {
      // 0265: «رقم الهيكل» needs the chassis number.
      if (!(form.chassis_number ?? '').trim())
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['chassis_number'],
          message: 'chassisNumberRequired',
        })
      return
    }
    const result = plate().safeParse(form.plate_number)
    if (!result.success)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['plate_number'],
        message: result.error.issues[0].message,
      })
  })

/**
 * Quick Create equipment. The workshop panel asks for a code (when numbered)
 * and a plate; the foreman panel for a plate or a chassis number, plus the
 * type and the external supplier.
 */
export function quickEquipmentFormSchema(workshopMode: boolean) {
  return z
    .object({
      plate: z.string(),
      chassis: z.string(),
      identifierType: z.string(),
      code: z.string(),
      type: z.string(),
      lessorId: z.string(),
      numberingStatus: z.string(),
    })
    .superRefine((form, context) => {
      const add = (path: string, key: TranslationKey) =>
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message: key,
        })
      if (workshopMode && form.numberingStatus === 'numbered') {
        if (!form.code.trim()) add('code', 'equipmentCodeRequired')
        // 0135: the same rule the RPC and equipment_code_format_check apply.
        else if (!isValidEquipmentCode(form.code))
          add('code', 'equipmentCodeInvalid')
      }
      const needsPlate = workshopMode || form.identifierType === 'plate'
      if (needsPlate && !plate().safeParse(form.plate).success)
        add('plate', 'plateRequired')
      if (workshopMode) return
      if (form.identifierType === 'chassis' && !form.chassis.trim())
        add('chassis', 'chassisNumberRequired')
      if (!form.type.trim()) add('type', 'equipmentTypeRequired')
      if (!form.lessorId.trim()) add('lessorId', 'lessorRequired')
    })
}

/**
 * The 0175 fields shared by the supplier and the client forms (EM-260): all
 * optional; the tax number and the CR are checked on their normalised text
 * (spaces and dashes stripped, as the database trigger stores them), the
 * email on its lenient shape, the address on its length.
 */
const partySharedFieldsShape = {
  tax_number: z
    .string()
    .trim()
    .refine(
      (value) =>
        !value || TAX_NUMBER_PATTERN.test(normalizeRegistryNumber(value)),
      message('taxNumberFormatInvalid'),
    ),
  commercial_register: z
    .string()
    .trim()
    .refine(
      (value) =>
        !value ||
        COMMERCIAL_REGISTER_PATTERN.test(normalizeRegistryNumber(value)),
      message('commercialRegisterFormatInvalid'),
    ),
  address: optionalText({
    max: PARTY_ADDRESS_MAX,
    lengthKey: 'addressTooLong',
  }),
  email: z
    .string()
    .trim()
    .refine(
      (value) =>
        !value ||
        (value.length <= PARTY_EMAIL_MAX && EMAIL_SHAPE_PATTERN.test(value)),
      message('emailFormatInvalid'),
    ),
  // 0179: 4 letters then 4 digits, checked on the stored form.
  short_address: z
    .string()
    .trim()
    .refine(
      (value) =>
        !value || SHORT_ADDRESS_PATTERN.test(normalizeShortAddress(value)),
      message('shortAddressFormatInvalid'),
    ),
}

/** Companies: both names are `NOT NULL`; the 0175 fields are optional, the
 *  contact person and number bounded like their CHECKs. */
export const companyFormSchema = z.object({
  name_ar: requiredText('companyNameArRequired'),
  name_en: requiredText('companyNameEnRequired'),
  customer_number: optionalText({
    max: CUSTOMER_NUMBER_MAX,
    lengthKey: 'customerNumberTooLong',
  }),
  contact_person: optionalText({
    max: PARTY_CONTACT_PERSON_MAX,
    lengthKey: 'contactPersonTooLong',
  }),
  contact_number: optionalText({
    max: PARTY_CONTACT_NUMBER_MAX,
    lengthKey: 'contactNumberTooLong',
  }),
  ...partySharedFieldsShape,
})

/** Projects: both names are `NOT NULL`. */
export const projectFormSchema = z.object({
  name_ar: requiredText('projectNameArRequired'),
  name_en: requiredText('projectNameEnRequired'),
})

/**
 * External suppliers: only the name is mandatory. The contact number is free
 * text in the database (no check), so it stays unvalidated: existing numbers
 * written in other ways must keep saving. The 0175 fields are optional; the
 * IBAN is checked on its normalised text (no spaces or dashes, upper-case).
 */
export const lessorFormSchema = z.object({
  name: requiredText('lessorNameRequired'),
  contact_person: z.string().trim(),
  contact_number: z.string().trim(),
  ...partySharedFieldsShape,
  bank_name: optionalText({
    max: PARTY_BANK_NAME_MAX,
    lengthKey: 'bankNameTooLong',
  }),
  iban: z
    .string()
    .trim()
    .refine(
      (value) => !value || SAUDI_IBAN_PATTERN.test(normalizeIban(value)),
      message('ibanFormatInvalid'),
    ),
})

/**
 * Quick Create supplier: `quick_create_lessor_by_name` takes 150 characters
 * of name, and since migration 0228 (owner 2026-12-07, «ضيف حقل الشخص
 * المسؤول ورقم جواله, وخليهم الزاميين») the contact person (at most 120
 * characters) and his mobile, both required. The mobile follows the general
 * phone rule (7 to 15 digits, an optional leading +): the 05 rule was given
 * for the driver only.
 */
export const quickLessorFormSchema = z.object({
  name: requiredText('lessorNameRequired', {
    max: 150,
    lengthKey: 'lessorNameTooLong',
  }),
  contactPerson: requiredText('quickLessorContactPersonRequired', {
    max: PARTY_CONTACT_PERSON_MAX,
    lengthKey: 'contactPersonTooLong',
  }),
  contactNumber: z
    .string()
    .transform(normalizeQuickNumber)
    .refine(
      (value) => value !== '',
      message('quickLessorContactMobileRequired'),
    )
    .refine(
      (value) => !value || MOBILE_NUMBER_PATTERN.test(value),
      message('mobileNumberFormatInvalid'),
    ),
})

/** Equipment types (Settings): a non-blank name (`equipment_types` check). */
export const equipmentTypeFormSchema = z.object({
  name: requiredText('equipmentTypeRequired'),
})

/** Settings › «البنوك» (0177): the bank's name, at most 100 characters
 *  (`banks_name_check`, the length of 0175's `lessors.bank_name`). */
export const bankFormSchema = z.object({
  name: requiredText('bankRequired', {
    max: PARTY_BANK_NAME_MAX,
    lengthKey: 'bankNameTooLong',
  }),
})

const emailField = requiredText('emailRequired').refine(
  (value) => !value || EMAIL_PATTERN.test(value),
  message('invalidUserEmail'),
)

/**
 * Add user: name, email, an initial password of at least 8 characters and
 * the chosen role key (roles stage 4c-2: a `roles.key`, not a legacy value;
 * create-user checks that the role exists and is active).
 */
export const userFormSchema = z.object({
  full_name: requiredText('fullNameRequired'),
  email: emailField,
  password: z
    .string()
    .min(1, message('passwordRequired'))
    .min(PASSWORD_MIN_LENGTH, message('passwordMinLength')),
  role: requiredText('userRoleRequired'),
})

/**
 * Edit user: the password is optional (blank keeps the current one), and the
 * optional mobile number follows `admin_set_user_mobile` (8 to 15 digits, an
 * optional `+`; spaces and dashes are typing aids it removes). The role is
 * a role key; blank keeps the user's assignment as it is (a user without
 * one, or whose role could not be read, can still be saved).
 */
export const userEditFormSchema = z.object({
  full_name: requiredText('fullNameRequired'),
  email: emailField,
  role: z.string(),
  password: z
    .string()
    .refine(
      (value) => !value || value.length >= PASSWORD_MIN_LENGTH,
      message('passwordMinLength'),
    ),
  mobile_number: z
    .string()
    .refine(
      (value) => isValidUserMobile(normalizeUserMobileInput(value)),
      message('userMobileInvalid'),
    ),
})

/** Sign in: both fields present; the server decides whether they match. */
export const signInFormSchema = z.object({
  email: requiredText('emailRequired'),
  password: z.string().min(1, message('passwordRequired')),
})

/** First-login password change: 8 characters, typed the same twice. */
export const passwordChangeFormSchema = z
  .object({
    password: z
      .string()
      .min(1, message('passwordRequired'))
      .min(PASSWORD_MIN_LENGTH, message('passwordMinLength')),
    confirmation: z.string().min(1, message('passwordRequired')),
  })
  .superRefine((form, context) => {
    if (form.confirmation && form.password !== form.confirmation)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmation'],
        message: 'passwordsDoNotMatch',
      })
  })

/** Driver change during an open visit: the new driver must be chosen. */
export const driverChangeFormSchema = z.object({
  driver_id: selected('driverChangeDriverRequired'),
})

/** Workshop opening balance (Settings): the unit must be chosen. */
export const workshopOpeningFormSchema = z.object({
  equipment_id: selected('movementEditEquipmentRequired'),
})

/**
 * wave 22B — add/edit role (Settings › «الادوار والصلاحيات»), mirroring
 * `admin_upsert_role` (0126): a key of 2 to 40 lowercase letters, digits or
 * underscores starting with a letter, both names (60 characters at most) and
 * optional descriptions (500 at most).
 */
export const ROLE_KEY_FORMAT = /^[a-z][a-z0-9_]{1,39}$/
export const roleFormSchema = z.object({
  key: z
    .string()
    .trim()
    .min(1, message('roleKeyRequired'))
    .refine((value) => !value || ROLE_KEY_FORMAT.test(value), {
      message: 'roleKeyInvalid',
    }),
  name_ar: requiredText('roleNameArRequired', {
    max: 60,
    lengthKey: 'roleNameTooLong',
  }),
  name_en: requiredText('roleNameEnRequired', {
    max: 60,
    lengthKey: 'roleNameTooLong',
  }),
  description_ar: optionalText({
    max: 500,
    lengthKey: 'roleDescriptionTooLong',
  }),
  description_en: optionalText({
    max: 500,
    lengthKey: 'roleDescriptionTooLong',
  }),
})

// --- purchasing-screens (migration 0136) --------------------------------------

/** `supplier_pos.notes` and `supplier_po_equipment.note` length checks. */
export const SUPPLIER_PO_NOTES_MAX = 1000
export const SUPPLIER_PO_LINE_NOTE_MAX = 500

/**
 * «امر شراء جديد» (create_supplier_po): the party is a lessor OR an owner
 * class (0138; the picker fills `lessor_id` / `owner_class`, its errors land
 * on `lessor_id`), company, project and start date are mandatory, the notes
 * respect the database length.
 */
export const supplierPoFormSchema = z
  .object({
    lessor_id: z.string().trim(),
    owner_class: z.string().trim(),
    company_id: selected('supplierPoCompanyRequired'),
    project_id: selected('supplierPoProjectRequired'),
    start_date: selected('supplierPoStartDateRequired'),
    notes: optionalText({
      max: SUPPLIER_PO_NOTES_MAX,
      lengthKey: 'supplierPoNotesTooLong',
    }),
  })
  .superRefine((form, context) => {
    if (!form.lessor_id && !form.owner_class)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['lessor_id'],
        message: 'supplierPoPartyRequired',
      })
  })

/**
 * The price excluding VAT as typed: a number of zero or more with at most
 * two decimals (numeric(12, 2)). Optional since 0138 (an empty value = «تحتاج
 * سعر»); «تعديل السعر» asks for it. No owner-based rule (owner 2026-10-20).
 */
export function supplierPoPrice({ required }: { required: boolean }) {
  const base = z.string().trim()
  return (
    required ? base.min(1, message('supplierPoPriceRequired')) : base
  ).refine(
    (value) => !value || isValidSupplierPoPrice(value),
    message('supplierPoPriceInvalid'),
  )
}

/**
 * «ايجار الدوام الاضافي» of one unit (owner 2026-12-09, «على مستوى
 * المعدة»): optional (blank or missing = none), otherwise written like the
 * prices (0 to 9999999999.99, at most two decimals).
 */
export function supplierPoAdditionalAmount() {
  return z
    .string()
    .trim()
    .optional()
    .refine(
      (value) => !value || isValidSupplierPoPrice(value),
      message('supplierPoAdditionalAmountInvalid'),
    )
}

/** «اضافة معدة» (add_supplier_po_equipment); also one line of «امر شراء
 *  جديد», where `equipment_id` comes from the ticked unit. */
export const supplierPoLineFormSchema = z.object({
  equipment_id: selected('supplierPoEquipmentRequired'),
  price: supplierPoPrice({ required: false }),
  additional_shift_amount: supplierPoAdditionalAmount(),
  note: optionalText({
    max: SUPPLIER_PO_LINE_NOTE_MAX,
    lengthKey: 'supplierPoLineNoteTooLong',
  }),
})

/** «تعديل السعر» (update_supplier_po_equipment_price): the price is given. */
export const supplierPoPriceFormSchema = z.object({
  price: supplierPoPrice({ required: true }),
})

/** «تعديل المعدة» (update_supplier_po_equipment, 0142): the price (optional,
 *  empty = unpriced), the unit's additional-shift amount (2026-12-09) and the
 *  note of a line. */
export const supplierPoLineEditFormSchema = supplierPoLineFormSchema.pick({
  price: true,
  additional_shift_amount: true,
  note: true,
})

/** «حذف المعدة» (remove_supplier_po_equipment, 0187): the optional note. */
export const supplierPoRemoveLineFormSchema = supplierPoLineFormSchema.pick({
  note: true,
})

/** «رجوع للتعديل» (return_supplier_po_approval, 0189): the optional note. */
export const supplierPoReturnSchema = supplierPoLineFormSchema.pick({
  note: true,
})

/** «تعديل الامر» (update_supplier_po, 0142): the start date and the notes. */
export const supplierPoEditFormSchema = supplierPoFormSchema.innerType().pick({
  start_date: true,
  notes: true,
})

// --- sales-screens (migration 0169) ----------------------------------------------

/** `client_pos.po_number`: the client's own number, at most 60 characters. */
export const CLIENT_PO_NUMBER_MAX = 60

/** The PO's or a line's standard hours: a positive whole number. */
function clientPoStandardHours({ required }: { required: boolean }) {
  const base = z.string().trim()
  return (
    required ? base.min(1, message('clientPoStandardHoursRequired')) : base
  ).refine(
    (value) => !value || isValidStandardHours(value),
    message('clientPoStandardHoursInvalid'),
  )
}

/** The expiry date, when given, is never before the issue date (the
 *  database refuses it as `invalid_expiry_date`). */
function expiryAfterIssue(
  form: { issue_date: string; expiry_date: string },
  context: z.RefinementCtx,
) {
  if (form.expiry_date && form.issue_date && form.expiry_date < form.issue_date)
    context.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['expiry_date'],
      message: 'clientPoExpiryBeforeIssue',
    })
}

/**
 * «PO عميل جديد» (create_client_po): company, project, the client's number
 * (trimmed, at most 60 characters), the issue date and the standard hours
 * are mandatory; the expiry date is optional and never before the issue
 * date; the notes respect the database length.
 */
export const clientPoFormSchema = z
  .object({
    company_id: selected('supplierPoCompanyRequired'),
    project_id: selected('supplierPoProjectRequired'),
    po_number: z
      .string()
      .trim()
      .max(CLIENT_PO_NUMBER_MAX, message('clientPoNumberInvalid')),
    issue_date: selected('clientPoIssueDateRequired'),
    expiry_date: z.string().trim(),
    standard_hours: clientPoStandardHours({ required: true }),
    notes: optionalText({
      max: SUPPLIER_PO_NOTES_MAX,
      lengthKey: 'supplierPoNotesTooLong',
    }),
  })
  .superRefine(expiryAfterIssue)

/** «اضافة معدة» (add_client_po_equipment); also one line of «PO عميل جديد»,
 *  where `equipment_id` comes from the ticked unit. The sale price is
 *  optional (empty = «تحتاج سعر»), the standard hours default to the PO's,
 *  the quantity is an optional ceiling above zero. */
export const clientPoLineFormSchema = z.object({
  equipment_id: selected('supplierPoEquipmentRequired'),
  price: supplierPoPrice({ required: false }),
  standard_hours: clientPoStandardHours({ required: false }),
  quantity: z
    .string()
    .trim()
    .refine(
      (value) => !value || isValidClientPoQuantity(value),
      message('clientPoQuantityInvalid'),
    ),
  note: optionalText({
    max: SUPPLIER_PO_LINE_NOTE_MAX,
    lengthKey: 'supplierPoLineNoteTooLong',
  }),
})

/** «تعديل المعدة» (update_client_po_equipment): the line without its unit. */
export const clientPoLineEditFormSchema = clientPoLineFormSchema.pick({
  price: true,
  standard_hours: true,
  quantity: true,
  note: true,
})

/** «تعديل PO العميل» (update_client_po): the dates and the notes. */
export const clientPoEditFormSchema = clientPoFormSchema
  .innerType()
  .pick({ issue_date: true, expiry_date: true, notes: true })
  .superRefine(expiryAfterIssue)

// --- «عقود التاجير» (stage 2, migrations 0222 / 0223) ------------------------------

/** «نسبة ايجار الدوام الاضافي %»: 0 to 100 with at most two decimals
 *  (`client_pos.additional_shift_pct numeric(5, 2)`). */
export const ADDITIONAL_SHIFT_PCT_PATTERN = /^\d{1,3}(\.\d{1,2})?$/

export function isValidAdditionalShiftPct(value: string): boolean {
  const trimmed = value.trim()
  return ADDITIONAL_SHIFT_PCT_PATTERN.test(trimmed) && Number(trimmed) <= 100
}

const rentalQuantity = z
  .string()
  .trim()
  .refine(
    (value) => !value || isValidClientPoQuantity(value),
    message('clientPoQuantityInvalid'),
  )

const rentalLineNote = optionalText({
  max: SUPPLIER_PO_LINE_NOTE_MAX,
  lengthKey: 'supplierPoLineNoteTooLong',
})

/**
 * «عقد تاجير جديد» and its edit form (`RentalContractFields`): the
 * reference type and number are OPTIONAL since 0227 (owner 2026-12-07,
 * «نوع المستند والرقم خليهم اختياري»: every contract gets its internal
 * `contract_number`; a typed number keeps its 60-character limit, and the
 * database drops a type given without a number), the start date is
 * required, the notes at most 1000 characters. No end date and no standard
 * hours. «ايجار الدوام الاضافي» (0235): the way is «نسبة» (`pct`, also when
 * missing) or «مبلغ ثابت» (`amount`); ONLY the figure of the chosen way is
 * checked — the percentage optional between 0 and 100, the amount optional
 * between 0 and 9999999999.99 (`client_pos.additional_shift_amount
 * numeric(12, 2)`).
 */
export const rentalContractFormSchema = z
  .object({
    reference_type: z
      .string()
      .trim()
      .refine(
        (value) =>
          !value ||
          (RENTAL_REFERENCE_TYPES as readonly string[]).includes(value),
        message('rentalErrorReferenceType'),
      ),
    reference_number: optionalText({
      max: CLIENT_PO_NUMBER_MAX,
      lengthKey: 'clientPoNumberInvalid',
    }),
    start_date: selected('rentalStartDateRequired'),
    additional_shift_mode: z.string().trim().optional(),
    additional_shift_pct: z.string().trim().optional(),
    additional_shift_amount: z.string().trim().optional(),
    notes: optionalText({
      max: SUPPLIER_PO_NOTES_MAX,
      lengthKey: 'supplierPoNotesTooLong',
    }),
  })
  .superRefine((form, context) => {
    const mode = form.additional_shift_mode || 'pct'
    if (mode !== 'pct' && mode !== 'amount') {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['additional_shift_mode'],
        message: 'rentalErrorShiftMode',
      })
      return
    }
    if (mode === 'pct') {
      const pct = form.additional_shift_pct ?? ''
      if (pct && !isValidAdditionalShiftPct(pct))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['additional_shift_pct'],
          message: 'rentalErrorShiftPct',
        })
      return
    }
    const amount = form.additional_shift_amount ?? ''
    if (amount && !isValidSupplierPoPrice(amount))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['additional_shift_amount'],
        message: 'rentalErrorShiftAmount',
      })
  })

/** The edit form: the same fields and rules (the company, the project and
 *  the units never change from it). */
export const rentalContractEditFormSchema = rentalContractFormSchema

/** One unit of the link dialog: the rent value optional (empty = «تحتاج
 *  سعر», else zero or more, two decimals), «الكمية التعاقدية» optional
 *  above zero, the note at most 500 characters. */
export const rentalLinkItemSchema = z.object({
  price: supplierPoPrice({ required: false }),
  quantity: rentalQuantity,
  note: rentalLineNote,
})

/** «تعديل المعدة» on a contract (`update_client_po_equipment`): the
 *  price, the quantity and the note only. */
export const rentalContractLineSchema = z.object({
  price: supplierPoPrice({ required: false }),
  quantity: rentalQuantity,
  note: rentalLineNote,
})

// --- sales phase 2 (migration 0172) ----------------------------------------------

/**
 * «تسجيل شهر» (record_equipment_card_month): the month is chosen, the hours
 * are mandatory and within the database bound (0 to 9999, two decimals),
 * the note optional and at most 500 characters. The month rules of 0172
 * (inside the card's period, not in the future) stay in the database and
 * come back as field messages through `CARD_MONTH_FIELD_RULES`.
 */
export const cardMonthFormSchema = z.object({
  month: selected('cardMonthMonthRequired'),
  hours: z
    .string()
    .trim()
    .min(1, message('cardMonthHoursRequired'))
    .refine(
      (value) => !value || isValidCardMonthHours(value),
      message('cardMonthHoursInvalid'),
    ),
  // 0185: the days, optional (0 to 31, two decimals).
  days: z
    .string()
    .trim()
    .refine(
      (value) => !value || isValidCardMonthDays(value),
      message('cardMonthDaysInvalid'),
    ),
  note: optionalText({
    max: CARD_MONTH_NOTE_MAX,
    lengthKey: 'cardMonthNoteTooLong',
  }),
})

/**
 * Card pricing (migration 0174): the client's monthly price typed inline on
 * «اسعار المعدات» — empty = no price, else a non-negative amount with at
 * most two decimals (`set_equipment_card_client_price` rejects the rest
 * with `invalid_price`).
 */
export const cardPriceSchema = z
  .string()
  .trim()
  .refine(
    (value) => !value || isValidCardPrice(value),
    message('cardPriceInvalid'),
  )

/** The optional note of «رجوع للتعديل» (return_equipment_card_pricing). */
export const cardPricingReturnSchema = z.object({
  note: optionalText({
    max: CARD_MONTH_NOTE_MAX,
    lengthKey: 'cardMonthNoteTooLong',
  }),
})

export interface PostgresLikeError {
  code?: string | null
  message?: string | null
  details?: string | null
  hint?: string | null
}

/**
 * The kinds of database rejection a form can attribute to a field:
 * - `unique` (23505), `check` (23514), `foreignKey` (23503) and `notNull`
 *   (23502) carry the constraint/index or column name in their text;
 * - `tooLong` (22001) names no column, so its rule normally has no `match`;
 * - `raised` is one of our stable `RAISE EXCEPTION '<token>'` codes, matched
 *   by its token whatever SQLSTATE it was raised with.
 */
export type DatabaseErrorKind =
  'unique' | 'check' | 'foreignKey' | 'notNull' | 'tooLong' | 'raised'

const SQLSTATE_KINDS: Record<string, DatabaseErrorKind> = {
  '23505': 'unique',
  '23514': 'check',
  '23503': 'foreignKey',
  '23502': 'notNull',
  '22001': 'tooLong',
}

/** The constraint kind of a PostgreSQL error, or null for anything else. */
export function databaseErrorKind(
  error: PostgresLikeError | null | undefined,
): DatabaseErrorKind | null {
  if (!error?.code) return null
  return SQLSTATE_KINDS[error.code] ?? null
}

/**
 * One row of a form's database-error map: when the error is of kind `on` and
 * its text contains `match` (lowercased constraint/index name, column name,
 * or raised token), the message `key` goes under `field`. A rule without
 * `match` takes every error of its kind (meant for `tooLong`).
 */
export interface DatabaseFieldRule<T> {
  on: DatabaseErrorKind
  match?: string
  field: keyof T
  key: TranslationKey
}

function errorText(error: PostgresLikeError): string {
  return [error.message, error.details, error.hint]
    .filter(Boolean)
    .join(' ')
    .toLowerCase()
}

/**
 * Attributes a database rejection to the field that caused it. Raised tokens
 * are checked first (some are raised with a constraint SQLSTATE, such as
 * `equipment_code_previously_used` with 23505), then the rules of the error's
 * kind in the order given. Returns null when no rule applies: the caller then
 * shows its generic, safe form-level message. The raw database text is never
 * shown, only the matched translation key.
 */
export function mapDatabaseErrorToField<T>(
  error: PostgresLikeError | null | undefined,
  rules: readonly DatabaseFieldRule<T>[],
): FieldErrors<T> | null {
  if (!error) return null
  const text = errorText(error)
  for (const rule of rules)
    if (rule.on === 'raised' && rule.match && text.includes(rule.match))
      return { [rule.field]: rule.key } as FieldErrors<T>
  const kind = databaseErrorKind(error)
  if (!kind) return null
  for (const rule of rules)
    if (rule.on === kind && (!rule.match || text.includes(rule.match)))
      return { [rule.field]: rule.key } as FieldErrors<T>
  return null
}

/**
 * A unique-violation rule of the earlier forms: `mapDatabaseErrorToField`
 * restricted to `unique`.
 */
export interface DuplicateRule<T> {
  /** Lowercased fragment of the index/constraint name. */
  match: string
  field: keyof T
  key: TranslationKey
}

/**
 * Returns the field errors for a known duplicate, or `null` when the error is
 * not a duplicate this form can attribute — the caller then shows its
 * top-level safe message.
 */
export function duplicateFieldErrors<T>(
  error: PostgresLikeError | null | undefined,
  rules: readonly DuplicateRule<T>[],
): FieldErrors<T> | null {
  if (!error || error.code !== '23505') return null
  return mapDatabaseErrorToField<T>(
    error,
    rules.map((rule) => ({ ...rule, on: 'unique' as const })),
  )
}

const FOCUSABLE =
  'input:not([type="hidden"]), select, textarea, button, [tabindex]:not([tabindex="-1"])'

/**
 * Focuses the first control inside the `data-field` container and scrolls it
 * into view. Returns false when the field is not on screen yet (a step that
 * still has to render).
 */
export function focusFieldControl(
  name: string,
  root?: ParentNode | null,
): boolean {
  if (typeof document === 'undefined') return false
  const scope = root ?? document
  const container = scope.querySelector<HTMLElement>(
    `[data-field="${CSS.escape(name)}"]`,
  )
  if (!container) return false
  let control = container.querySelector<HTMLElement>(FOCUSABLE) ?? container
  // A field drawn twice (a desktop and a phone control): the one on screen.
  if (control !== container && control.getClientRects?.().length === 0)
    control =
      Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE)).find(
        (element) => element.getClientRects().length > 0,
      ) ?? control
  control.focus({ preventScroll: true })
  container.scrollIntoView({ block: 'center' })
  return true
}

export interface FocusFirstErrorOptions<T> {
  /** Limits the lookup to one form when several are mounted. */
  root?: ParentNode | null
  /** Runs before focusing, e.g. to switch to the step holding the field. */
  beforeFocus?: (field: keyof T) => void
}

/**
 * Focuses and scrolls to the first invalid field after the messages render.
 * A second frame covers a field that only appears once `beforeFocus` switched
 * the form to another step.
 */
export function focusFirstError<T>(
  errors: FieldErrors<T>,
  order: readonly (keyof T)[],
  options: FocusFirstErrorOptions<T> = {},
): void {
  const field = firstErrorField(errors, order)
  if (field === null) return
  options.beforeFocus?.(field)
  const focus = () => focusFieldControl(String(field), options.root)
  if (typeof window === 'undefined' || !window.requestAnimationFrame) {
    focus()
    return
  }
  window.requestAnimationFrame(() => {
    if (!focus()) window.requestAnimationFrame(focus)
  })
}

/**
 * «اضافة زيارة كاملة» (0197): the unit, the foreman, the company, the project
 * and both days are required; the exit is not before the entry and neither
 * day is after today (the database re-checks all of it).
 */
export const pastVisitFormSchema = z
  .object({
    equipment_id: selected('pastVisitEquipmentRequired'),
    supervisor_id: selected('pastVisitSupervisorRequired'),
    company_id: selected('pastVisitCompanyRequired'),
    project_id: selected('pastVisitProjectRequired'),
    entry_date: z.string().trim().min(1, message('pastVisitEntryDateRequired')),
    exit_date: z.string().trim().min(1, message('pastVisitExitDateRequired')),
    driver_id: z.string(),
    contractor_code: optionalText({
      max: PAST_VISIT_CONTRACTOR_CODE_MAX_LENGTH,
      lengthKey: 'pastVisitContractorCodeTooLong',
    }),
    notes: optionalText({
      max: PAST_VISIT_NOTES_MAX_LENGTH,
      lengthKey: 'pastVisitNotesTooLong',
    }),
  })
  .superRefine((values, context) => {
    const today = pastVisitTodayKey()
    if (values.entry_date && values.entry_date > today)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['entry_date'],
        message: 'pastVisitEntryInFuture',
      })
    if (values.exit_date && values.exit_date > today)
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exit_date'],
        message: 'pastVisitExitInFuture',
      })
    if (
      values.entry_date &&
      values.exit_date &&
      values.exit_date < values.entry_date
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['exit_date'],
        message: 'pastVisitExitBeforeEntry',
      })
  })

// --- quotations (migration 0199) ---------------------------------------------

/** The 0199 length checks and the numeric(12, 2) bound of a price. */
export const QUOTATION_NOTES_MAX = 1000
export const QUOTATION_LINE_NOTE_MAX = 500
export const QUOTATION_COST_NAME_MAX = 80
export const QUOTATION_PRICE_MAX = 9999999999.99
export const QUOTATION_TERM_BODY_MAX = 1000

/** A typed price: empty (no price) or a number from 0 to the bound. */
export function isValidQuotationPrice(value: string): boolean {
  const amount = parseQuotationPrice(value)
  return (
    amount === null ||
    (Number.isFinite(amount) && amount >= 0 && amount <= QUOTATION_PRICE_MAX)
  )
}

const quotationPrice = z
  .string()
  .refine(isValidQuotationPrice, message('quotationErrInvalidPrice'))

/** One price row: a type, valid prices, at least one of them, a note of at
 *  most 500 characters (save_quotation re-checks every rule). */
const quotationLineSchema = z
  .object({
    equipment_type: selected('quotationLineTypeRequired'),
    daily_price: quotationPrice,
    monthly_price: quotationPrice,
    mob_demob_price: quotationPrice,
    note: optionalText({
      max: QUOTATION_LINE_NOTE_MAX,
      lengthKey: 'quotationErrLineNoteTooLong',
    }),
  })
  .superRefine((line, context) => {
    const prices = [line.daily_price, line.monthly_price, line.mob_demob_price]
    if (prices.every((price) => parseQuotationPrice(price) === null))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['daily_price'],
        message: 'quotationLinePriceRequired',
      })
  })

const quotationCostSchema = z.object({
  name: requiredText('quotationErrCostName', {
    max: QUOTATION_COST_NAME_MAX,
    lengthKey: 'quotationErrCostName',
  }),
  borne_by: z
    .string()
    .refine(
      (value) => value === 'client' || value === 'lessor',
      message('quotationErrBorneBy'),
    ),
})

/**
 * «عرض سعر جديد» / «تعديل العرض» (save_quotation, 0199): the company and
 * both dates are required, «صالح لغاية» is not before the issue date, at
 * least one price row, each type once, the costs named. NO quantity or
 * total. The row issues carry their index (`lines.N`, `costs.N`):
 * `quotationFormErrors` turns them into per-row messages.
 */
export const quotationFormSchema = z
  .object({
    company_id: selected('quotationCompanyRequired'),
    project_id: z.string(),
    issue_date: selected('quotationIssueDateRequired'),
    valid_until: selected('quotationValidUntilRequired'),
    notes: optionalText({
      max: QUOTATION_NOTES_MAX,
      lengthKey: 'quotationErrNotesTooLong',
    }),
    lines: z.array(quotationLineSchema).min(1, message('quotationErrNoLines')),
    costs: z.array(quotationCostSchema),
    term_template_ids: z.array(z.string()),
    keep_term_ids: z.array(z.string()),
    // 0204: «عناية» is a copy picked from a list (nothing to type), and the
    // three working-hours numbers.
    attention: z.unknown(),
    daily_hours: z
      .string()
      .refine(isValidDailyHours, message('quotationErrDailyHours')),
    monthly_days: z
      .string()
      .refine(isValidMonthlyDays, message('quotationErrMonthlyDays')),
    monthly_hours: z
      .string()
      .refine(isValidMonthlyHours, message('quotationErrMonthlyHours')),
  })
  .superRefine((form, context) => {
    if (
      form.issue_date &&
      form.valid_until &&
      form.valid_until < form.issue_date
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['valid_until'],
        message: 'quotationErrInvalidDates',
      })
    const seen = new Set<string>()
    form.lines.forEach((line, index) => {
      const type = line.equipment_type.trim()
      if (!type) return
      if (seen.has(type))
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['lines', index, 'equipment_type'],
          message: 'quotationErrDuplicateType',
        })
      seen.add(type)
    })
  })

/** The quotation form's messages: the fields, and one per row. */
export interface QuotationFormErrors {
  fields: FieldErrors<QuotationFormValues>
  lines: Record<number, TranslationKey>
  costs: Record<number, TranslationKey>
}

/** `quotationFormSchema` as the field and row messages the form renders
 *  (the first issue of a field or a row wins). */
export function quotationFormErrors(
  values: QuotationFormValues,
): QuotationFormErrors {
  const errors: QuotationFormErrors = { fields: {}, lines: {}, costs: {} }
  const result = quotationFormSchema.safeParse(values)
  if (result.success) return errors
  for (const issue of result.error.issues) {
    const [field, index] = issue.path
    const key = (
      issue.code === z.ZodIssueCode.invalid_type ? 'required' : issue.message
    ) as TranslationKey
    if ((field === 'lines' || field === 'costs') && typeof index === 'number') {
      const rows = errors[field]
      if (!rows[index]) rows[index] = key
      continue
    }
    const name = field as keyof QuotationFormValues | undefined
    if (name !== undefined && !errors.fields[name]) errors.fields[name] = key
  }
  return errors
}

/** True when the quotation form has any message. */
export function quotationFormHasErrors(errors: QuotationFormErrors): boolean {
  return (
    hasErrors(errors.fields) ||
    Object.keys(errors.lines).length > 0 ||
    Object.keys(errors.costs).length > 0
  )
}

/** Settings › «شروط عروض الاسعار» (quotation_term_templates, 0199; no
 *  title since 0201): the two texts within their limit, an optional whole
 *  positive position. */
export const quotationTermTemplateSchema = z.object({
  body_ar: requiredText('quotationTermBodyRequired', {
    max: QUOTATION_TERM_BODY_MAX,
    lengthKey: 'quotationTermBodyTooLong',
  }),
  body_en: requiredText('quotationTermBodyRequired', {
    max: QUOTATION_TERM_BODY_MAX,
    lengthKey: 'quotationTermBodyTooLong',
  }),
  position: z
    .string()
    .trim()
    .refine(
      (value) => !value || /^[0-9٠-٩]+$/.test(value),
      message('quotationTermPositionInvalid'),
    )
    .refine(
      (value) =>
        !value ||
        Number(
          value.replace(/[٠-٩]/g, (digit) =>
            String(digit.charCodeAt(0) - 0x0660),
          ),
        ) >= 1,
      message('quotationTermPositionInvalid'),
    ),
  is_default: z.boolean(),
})

// --- installments (migration 0203) -------------------------------------------

const DATE_KEY = /^\d{4}-\d{2}-\d{2}$/

/** A typed amount that may be left empty (the down payment, the final
 *  payment): digits with at most two decimals. */
const optionalInstallmentAmount = z
  .string()
  .refine(
    (value) => !value.trim() || parseInstallmentAmount(value) !== null,
    message('instAmountFormat'),
  )

/** 0208: an optional Saudi IBAN, typed with or without spaces. */
const installmentIban = z
  .string()
  .trim()
  .refine(
    (value) => !value || SAUDI_IBAN_PATTERN.test(normalizeIban(value)),
    message('ibanFormatInvalid'),
  )

/**
 * The message of one row of «الدفعات الاولى» (0209), or null: a name, a
 * value of its kind, and the day it was paid when «مدفوعة» is on (never
 * after the Saudi `today`). Shown under the row, as the quotation's rows do.
 */
export function firstPaymentRowError(
  row: FirstPaymentFormRow,
  today: string,
): TranslationKey | null {
  const title = row.title.trim()
  if (!title || title.length > INSTALLMENT_FIRST_PAYMENT_TITLE_MAX)
    return 'instFpTitleRequired'
  if (!firstPaymentValue(row))
    return row.kind === 'rate' ? 'instFpRateInvalid' : 'instFpAmountInvalid'
  if (row.note.trim().length > INSTALLMENT_FIRST_PAYMENT_NOTE_MAX)
    return 'instFpNoteLong'
  if (row.date && !DATE_KEY.test(row.date)) return 'instErrFirstPaymentDate'
  if (row.paid && row.lockedAmount === null) {
    if (!row.paidOn) return 'instPaidOnRequired'
    if (!DATE_KEY.test(row.paidOn)) return 'instErrFirstPaymentDate'
    if (row.paidOn > today) return 'instErrPaidOn'
  }
  return null
}

/**
 * «عقد جديد» / «تعديل العقد» (save_installment_contract, 0209): the title,
 * the financier, the one typed total, the VAT (a required choice of three;
 * a separate one has its row), the first payments, the division — whose first date may
 * be empty — and the account. The arithmetic is `buildInstallmentPlan`'s,
 * with the database's tokens.
 */
export function installmentContractFormSchema(today: string) {
  return z
    .object({
      description: requiredText('instErrDescription', {
        max: INSTALLMENT_DESCRIPTION_MAX,
        lengthKey: 'instErrDescription',
      }),
      financier_id: selected('instErrFinancier'),
      total_amount: z
        .string()
        .trim()
        .min(1, message('instTotalRequired'))
        .refine(
          (value) => !value || parseInstallmentAmount(value) !== null,
          message('instAmountFormat'),
        ),
      down_payment: optionalInstallmentAmount,
      // «غير محدد» only comes back from a stored contract.
      vat_mode: z
        .string()
        .refine(
          (value) =>
            value === 'unspecified' ||
            INSTALLMENT_VAT_CHOICES.includes(value as InstallmentVatMode),
          message('instErrVat'),
        ),
      vat_title: z.string(),
      vat_note: z.string(),
      vat_amount: z.string(),
      vat_due: z.string(),
      vat_due_date: z.string(),
      vat_paid: z.boolean(),
      vat_paid_on: z.string(),
      vat_method: z.string(),
      payments: z.custom<FirstPaymentFormRow[]>(Array.isArray),
      balloon_amount: optionalInstallmentAmount,
      installment_count: z
        .string()
        .trim()
        .regex(/^[0-9٠-٩۰-۹]+$/, message('instErrInstallmentCount')),
      frequency_months: z
        .string()
        .refine(
          (value) =>
            INSTALLMENT_FREQUENCIES.includes(
              Number(value) as InstallmentFrequency,
            ),
          message('instErrFrequency'),
        ),
      first_due_date: z
        .string()
        .refine(
          (value) => !value || DATE_KEY.test(value),
          message('instErrFirstDueDate'),
        ),
      notes: optionalText({
        max: INSTALLMENT_NOTES_MAX,
        lengthKey: 'instErrNotes',
      }),
      equipment: z.array(z.string()),
      items: z.custom<InstallmentItemFormRow[]>(Array.isArray).optional(),
      bank_name: z.string().optional(),
      iban: installmentIban.optional(),
    })
    .superRefine((form, context) => {
      const refuse = (
        field: keyof InstallmentContractFormValues,
        key: TranslationKey,
      ) =>
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: key,
        })
      // 0210: each named row needs a count above zero; a blank row is left out.
      if (
        (form.items ?? []).length > INSTALLMENT_ITEMS_MAX ||
        (form.items ?? []).some((row) => itemRowError(row))
      )
        refuse('items', 'instItemsCheckRows')
      if (form.vat_mode === 'separate') {
        if (
          form.vat_amount.trim() &&
          !parseInstallmentAmount(form.vat_amount)
        ) {
          refuse('vat_amount', 'instErrVatAmount')
          return
        }
        if (form.vat_paid) {
          if (!DATE_KEY.test(form.vat_paid_on)) {
            refuse('vat_paid_on', 'instPaidOnRequired')
            return
          }
          if (form.vat_paid_on > today) {
            refuse('vat_paid_on', 'instErrPaidOn')
            return
          }
        } else if (
          form.vat_due === 'date' &&
          !DATE_KEY.test(form.vat_due_date)
        ) {
          refuse('vat_due_date', 'instErrVatDate')
          return
        }
      }
      if (
        form.payments.length > INSTALLMENT_FIRST_PAYMENTS_MAX ||
        form.payments.some((row) => firstPaymentRowError(row, today))
      ) {
        refuse('payments', 'instFpCheckRows')
        return
      }
      const planned = planInputOf(form as InstallmentContractFormValues)
      if (!planned) return
      const { error } = buildInstallmentPlan(planned.input)
      if (error)
        refuse(
          INSTALLMENT_CONTRACT_TOKEN_FIELDS[error],
          INSTALLMENT_ERROR_KEYS[error],
        )
    })
}

/**
 * «تسجيل سداد» (record_installment_payment, 0203): a contract, a positive
 * amount, a day that is not after the Saudi `today`, one of the four
 * methods, a reference of at most 80 characters and a note of at most 500.
 * Whether the amount fits what remains is the database's answer
 * (`payment_exceeds_balance`).
 */
export function installmentPaymentFormSchema(today: string) {
  return z.object({
    contract_id: selected('instPayContractRequired'),
    amount: z.string().refine((value) => {
      const amount = parseInstallmentAmount(value)
      return amount !== null && amount > 0
    }, message('instErrPaymentAmount')),
    paid_on: z
      .string()
      .regex(DATE_KEY, message('instPaidOnRequired'))
      .refine((value) => value <= today, message('instErrPaidOn')),
    method: z
      .string()
      .refine(
        (value) =>
          INSTALLMENT_PAYMENT_METHODS.includes(
            value as InstallmentPaymentMethod,
          ),
        message('instErrMethod'),
      ),
    reference: optionalText({
      max: INSTALLMENT_PAYMENT_REFERENCE_MAX,
      lengthKey: 'instErrReference',
    }),
    note: optionalText({
      max: INSTALLMENT_PAYMENT_NOTE_MAX,
      lengthKey: 'instErrNote',
    }),
  })
}

/** «الغاء سداد» / «الغاء العقد»: a reason of 1 to 500 characters
 *  (`reason_required`). */
export const installmentReasonFormSchema = z.object({
  reason: requiredText('instReasonRequired', {
    max: INSTALLMENT_REASON_MAX,
    lengthKey: 'instErrReasonRequired',
  }),
})

/** «اضافة جهة» / «تعديل اسم الجهة» (installment_financiers_name_check). */
export const installmentFinancierFormSchema = z.object({
  name: requiredText('instFinancierNameRequired', {
    max: INSTALLMENT_FINANCIER_NAME_MAX,
    lengthKey: 'instFinancierNameTooLong',
  }),
  bank_name: z.string().optional(),
  iban: installmentIban.optional(),
})

// --- equipment document types (migration 0216) -------------------------------

/**
 * Settings › «انواع المستندات» (save_equipment_document_type): the name of 1
 * to 100 characters, at least one category for «تصنيفات معينة» / «كل المعدات
 * ما عدا تصنيفات», a condition for «حسب شرط» (the function re-checks all of
 * it and refuses a duplicate name).
 */
export const documentTypeFormSchema = z
  .object({
    name: requiredText('docTypeNameRequired', {
      max: DOCUMENT_TYPE_NAME_MAX,
      lengthKey: 'eqDocTypeErrName',
    }),
    requirement: z.enum(
      DOCUMENT_REQUIREMENTS as [DocumentRequirement, ...DocumentRequirement[]],
    ),
    categoryIds: z.array(z.string()),
    condition: z.string(),
    expiry: z.enum(DOCUMENT_EXPIRIES as [DocumentExpiry, ...DocumentExpiry[]]),
  })
  .superRefine((values, context) => {
    if (
      (values.requirement === 'categories' ||
        values.requirement === 'all_except_categories') &&
      values.categoryIds.length === 0
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['categoryIds'],
        message: 'eqDocTypeErrCategories',
      })
    if (
      values.requirement === 'condition' &&
      !(DOCUMENT_CONDITIONS as readonly string[]).includes(values.condition)
    )
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['condition'],
        message: 'eqDocTypeErrCondition',
      })
  })

// equipment-documents-tab (2026-11-28)
/**
 * The upload dialog and the date edit of a unit's document (0216, the row
 * trigger enforce_equipment_document_row): the registration carries its kind
 * (istimara / customs_card); an «other» document is named (1 to 100
 * characters, EQUIPMENT_DOCUMENT_TITLE_MAX); the expiry follows the type —
 * required, optional, or none (then it is never sent) —; the issue date is
 * optional and never after the expiry; a new upload needs its file. `file` is
 * true when a file is picked (the file itself is checked by
 * equipmentDocumentFileError before it is kept).
 */
export function equipmentDocumentFormSchema(options: {
  expiry: 'required' | 'optional' | 'none'
  registration: boolean
  other: boolean
  needsFile: boolean
}) {
  const dateKey = /^\d{4}-\d{2}-\d{2}$/
  return z
    .object({
      variant: z.string(),
      title: z.string(),
      issued_on: z.string(),
      expires_on: z.string(),
      file: z.boolean(),
    })
    .superRefine((form, ctx) => {
      const add = (path: string, key: TranslationKey) =>
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [path],
          message: key,
        })
      if (
        options.registration &&
        form.variant !== 'istimara' &&
        form.variant !== 'customs_card'
      )
        add('variant', 'eqDocErrVariantRequired')
      if (options.other) {
        const title = form.title.trim()
        if (!title || title.length > 100) add('title', 'eqDocErrTitle')
      }
      if (form.issued_on && !dateKey.test(form.issued_on))
        add('issued_on', 'eqDocErrDates')
      if (options.expiry === 'required' && !form.expires_on)
        add('expires_on', 'eqDocErrExpiryRequired')
      else if (options.expiry === 'none' && form.expires_on)
        add('expires_on', 'eqDocErrExpiryNotAllowed')
      else if (form.expires_on && !dateKey.test(form.expires_on))
        add('expires_on', 'eqDocErrExpiryRequired')
      else if (
        form.issued_on &&
        form.expires_on &&
        form.issued_on > form.expires_on
      )
        add('expires_on', 'eqDocErrDates')
      if (options.needsFile && !form.file) add('file', 'eqDocUpFileRequired')
    })
}
// equipment-documents-tab — end

// sales-invoices (0236) — start
/** 0294: «مبلغ الفاتورة شامل الضريبة» — empty (the calculated total), or an
 *  amount above zero with two decimals at most. Lenient: no rule against a
 *  difference from the calculated total; the screen shows it. */
const salesInvoiceTypedTotal = z.string().refine((text) => {
  const value = receivableAmountValue(text)
  return value === null || (!Number.isNaN(value) && value > 0 && value < 1e12)
}, message('salesInvoiceErrTypedTotal'))

/**
 * «فاتورة جديدة» and «تعديل الفاتورة» (0236): the client, the number (1 to
 * 50 characters once trimmed), the date, at least one month on the invoice,
 * and a reason (a note too when the reason asks for one, 500 at most) for
 * every ready month left out. A row's issue carries its index in `rows`.
 */
export const salesInvoiceFormSchema = z
  .object({
    company_id: selected('salesInvoiceErrCompanyRequired'),
    invoice_number: requiredText('salesInvoiceErrNumberRequired', {
      max: SALES_INVOICE_NUMBER_MAX,
      lengthKey: 'salesInvoiceErrNumber',
    }),
    invoice_date: selected('salesInvoiceErrDateRequired'),
    typed_total: salesInvoiceTypedTotal,
    rows: z.array(
      z.object({
        id: z.string(),
        ticked: z.boolean(),
        needs_reason: z.boolean(),
        reason_id: z.string(),
        requires_note: z.boolean(),
        note: z.string(),
      }),
    ),
  })
  .superRefine((form, context) => {
    if (!form.rows.some((row) => row.ticked))
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rows'],
        message: 'salesInvoiceErrNoUnits',
      })
    form.rows.forEach((row, index) => {
      if (row.ticked || !row.needs_reason) return
      const note = row.note.trim()
      const key: TranslationKey | null = !row.reason_id
        ? 'salesInvoiceErrReasonRequired'
        : row.requires_note && !note
          ? 'salesInvoiceErrNoteRequired'
          : note.length > SALES_INVOICE_HOLD_NOTE_MAX
            ? 'salesInvoiceErrNoteTooLong'
            : null
      if (key)
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rows', index],
          message: key,
        })
    })
  })

/** The messages of «فاتورة جديدة»: the fields, and one per month (by id). */
export interface SalesInvoiceFormErrors {
  fields: FieldErrors<SalesInvoiceFormValues>
  rows: Record<string, TranslationKey>
}

/** `salesInvoiceFormSchema` as the field and month messages the page shows
 *  (the first issue of each wins). */
export function salesInvoiceFormErrors(
  values: SalesInvoiceFormValues,
): SalesInvoiceFormErrors {
  const errors: SalesInvoiceFormErrors = { fields: {}, rows: {} }
  const result = salesInvoiceFormSchema.safeParse(values)
  if (result.success) return errors
  for (const issue of result.error.issues) {
    const [field, index] = issue.path
    const key = (
      issue.code === z.ZodIssueCode.invalid_type ? 'required' : issue.message
    ) as TranslationKey
    if (field === 'rows' && typeof index === 'number') {
      const id = values.rows[index]?.id
      if (id && !errors.rows[id]) errors.rows[id] = key
      continue
    }
    const name = field as keyof SalesInvoiceFormValues | undefined
    if (name !== undefined && !errors.fields[name]) errors.fields[name] = key
  }
  return errors
}

/** «تعديل الفاتورة»: the number, the date and (0294) the typed total. */
export const salesInvoiceEditSchema = z.object({
  invoice_number: requiredText('salesInvoiceErrNumberRequired', {
    max: SALES_INVOICE_NUMBER_MAX,
    lengthKey: 'salesInvoiceErrNumber',
  }),
  invoice_date: selected('salesInvoiceErrDateRequired'),
  typed_total: salesInvoiceTypedTotal,
})
// sales-invoices (0236) — end

// supplier-invoices (0239)

/** One typed figure of «ساعات المورد»: empty (follows the client's), or a
 *  number with up to two decimals, at most the column's ceiling; the basic
 *  (`client` given) at most the client's basic. */
function supplierFigureIssue(
  text: string,
  client: number | null | undefined,
  max: number,
): TranslationKey | null {
  const value = parseFigure(text)
  if (value === null) return null
  if (Number.isNaN(value) || value < 0 || value > max)
    return 'supplierFigErrNumber'
  if (client !== undefined && value > (client ?? 0))
    return 'supplierFigErrAboveClient'
  return null
}

/**
 * «تعديل ساعات المورد» (0239, owner 2026-12-13; 0278, owner 2026-12-22
 * «ويقدر يقسم حق الاساسي على الاساسي والاضافي»): the supplier's basic is at
 * most the client's; the additional may be above the client's when it
 * comes out of the basic — basic + additional at most the client's total;
 * something differs from the client's; «سبب الخصم» only when the total goes
 * down, and «تعويض معدة اخرى» needs a unit that can receive; the note is
 * optional (≤ 500). Every figure empty clears the unit's figures. The
 * database checks the same (0278).
 */
export const supplierFiguresFormSchema = z
  .object({
    base: z.string(),
    additional: z.string(),
    reason: z.string(),
    target: z.string(),
    note: z.string(),
    client_base: z.number().nullable(),
    client_additional: z.number().nullable(),
    has_additional: z.boolean(),
    days: z.boolean(),
    target_blocked: z.string().nullable(),
  })
  .superRefine((form, context) => {
    const max = form.days ? SUPPLIER_DAYS_MAX : SUPPLIER_HOURS_MAX
    const issue = (path: string, message: TranslationKey) =>
      context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
    const base = supplierFigureIssue(form.base, form.client_base, max)
    if (base) issue('base', base)
    const additional = form.has_additional
      ? supplierFigureIssue(form.additional, undefined, max)
      : null
    if (additional) issue('additional', additional)
    if (form.note.trim().length > SUPPLIER_FIGURES_NOTE_MAX)
      issue('note', 'supplierFigErrNoteTooLong')
    const clearing =
      form.base.trim() === '' &&
      (!form.has_additional || form.additional.trim() === '')
    if (clearing || base || additional) return
    const typedBase = parseFigure(form.base)
    const typedAdditional = form.has_additional
      ? parseFigure(form.additional)
      : null
    const totals = figureTotals(
      form.client_base,
      form.client_additional,
      typedBase,
      typedAdditional,
    )
    if (totals.supplier > totals.client) {
      issue('additional', 'supplierFigErrTotalAbove')
      return
    }
    const same =
      (typedBase ?? form.client_base ?? 0) === (form.client_base ?? 0) &&
      (typedAdditional ?? form.client_additional ?? 0) ===
        (form.client_additional ?? 0)
    if (same) {
      issue('base', 'supplierFigErrNotLower')
      return
    }
    const moved = movedParts(form)
    if (moved.base + moved.additional <= 0) return
    if (!(SUPPLIER_FIGURES_REASONS as readonly string[]).includes(form.reason))
      issue('reason', 'supplierFigErrReasonRequired')
    else if (form.reason === 'other_unit') {
      if (!form.target) issue('target', 'supplierFigErrTargetRequired')
      else if (form.target_blocked)
        issue('target', form.target_blocked as TranslationKey)
    }
  })

/**
 * «ايجار هذا الشهر» (0244; `490:48101` / `490:48199`): empty = the PO price
 * (clears a month price); else a number above 0 with up to two decimals,
 * strictly below the PO line's price, with «سبب التخفيض»; the note at most
 * 500 characters. The database checks the same (0244's tokens).
 */
export const supplierMonthPriceFormSchema = z
  .object({
    price: z.string(),
    additional_price: z.string(),
    reason: z.string(),
    note: z.string(),
    po_price: z.number().nullable(),
    po_additional_amount: z.number().nullable(),
  })
  .superRefine((form, context) => {
    const issue = (path: string, message: TranslationKey) =>
      context.addIssue({ code: z.ZodIssueCode.custom, path: [path], message })
    if (form.note.trim().length > 500) issue('note', 'supplierPriceErrNoteTooLong')
    const price = parseMonthPrice(form.price)
    // 0261 «ايجار الشهر للاضافي»: either may be typed alone; one reason.
    const additional = parseMonthPrice(form.additional_price)
    if (price === null && additional === null) return
    if (price !== null) {
      if (Number.isNaN(price) || price <= 0 || price > SUPPLIER_MONTH_PRICE_MAX)
        issue('price', 'supplierPriceErrNumber')
      else if (form.po_price !== null && price >= form.po_price)
        issue('price', 'supplierPriceErrNotLower')
    }
    if (additional !== null) {
      if (form.po_additional_amount === null)
        issue('additional_price', 'supplierPriceErrAdditionalNoAmount')
      else if (Number.isNaN(additional) || additional <= 0 || additional > SUPPLIER_MONTH_PRICE_MAX)
        issue('additional_price', 'supplierPriceErrAdditionalNumber')
      else if (additional >= form.po_additional_amount)
        issue('additional_price', 'supplierPriceErrAdditionalNotLower')
    }
    if (!(SUPPLIER_MONTH_PRICE_REASONS as readonly string[]).includes(form.reason))
      issue('reason', 'supplierPriceErrReasonRequired')
  })

/** The supplier's own amount: empty (not typed), or 0 or more with up to two
 *  decimals, the total with VAT. */
const supplierAmountText = z.string().refine(
  (text) => {
    const value = parseAmount(text)
    return value === null || (!Number.isNaN(value) && value <= SUPPLIER_AMOUNT_MAX)
  },
  message('supplierInvErrAmount'),
)

/** «تعديل الفاتورة»: the supplier's number, its date, the supplier's amount. */
export const supplierInvoiceEditSchema = z.object({
  invoice_number: requiredText('supplierInvErrNumberRequired', {
    max: SUPPLIER_INVOICE_NUMBER_MAX,
    lengthKey: 'supplierInvErrNumber',
  }),
  invoice_date: selected('supplierInvErrDate'),
  supplier_amount: supplierAmountText,
})

/** «فاتورة مورد جديدة»: the supplier and the month too (the units are the
 *  page's own check). */
export const supplierInvoiceFormSchema = supplierInvoiceEditSchema.extend({
  party: selected('supplierInvErrPartyRequired'),
  month: selected('supplierInvErrMonthRequired'),
})
// supplier-invoices (0239) — end

// receivables (0276) — start
// «مديونيات العملاء»: the old invoice, the opening balance, the payment and
// its void. Amounts are typed text; the totals and the shares are the
// dialogs' own checks.

const RECEIVABLE_AMOUNT_TOP = 999999999999

/** A typed amount: Arabic digits and thousands commas accepted, two
 *  decimals at most. */
function receivableAmountValue(text: string): number | null {
  const clean = text
    .replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))
    .replace(/[,\s٬]/g, '')
    .replace('٫', '.')
  if (clean === '') return null
  if (!/^\d+(\.\d{1,2})?$/.test(clean)) return Number.NaN
  return Number(clean)
}

/** A positive amount, required. */
const receivableAmount = (requiredKey: TranslationKey) =>
  z
    .string()
    .trim()
    .min(1, message(requiredKey))
    .refine((text) => {
      const value = receivableAmountValue(text)
      return (
        value === null ||
        (!Number.isNaN(value) && value > 0 && value <= RECEIVABLE_AMOUNT_TOP)
      )
    }, message('rcvErrAmount'))

/** «اضافة فاتورة سابقة» / «تعديل الفاتورة». */
export const receivableInvoiceSchema = z.object({
  company_id: selected('rcvErrClientRequired'),
  project_id: selected('rcvErrProjectRequired'),
  invoice_number: requiredText('rcvErrNumberRequired', {
    max: 50,
    lengthKey: 'rcvErrNumberLength',
  }),
  issue_date: selected('rcvErrIssueDate'),
  work_month: z.string(),
  // «مبلغ الفاتورة شامل الضريبة» (owner 2026-12-23): one amount, the rule
  // of every receivables amount.
  total: receivableAmount('rcvErrAmountRequired'),
  note: optionalText({ max: 500, lengthKey: 'rcvErrNote' }),
})

/** One invoice listed under an opening balance. */
export const receivableBalanceLineSchema = z.object({
  invoice_number: requiredText('rcvErrNumberRequired', {
    max: 50,
    lengthKey: 'rcvErrNumberLength',
  }),
  total: receivableAmount('rcvErrAmountRequired'),
})

/** «رصيد افتتاحي» (0282, one dialog per company): the client, and the
 *  company total when the dialog holds two lines or more (the lines adding
 *  up to it is the dialog's own check). */
export const receivableCompanyBalanceSchema = z.object({
  company_id: selected('rcvErrClientRequired'),
})
export const receivableCompanyTotalSchema = z.object({
  total: receivableAmount('rcvErrAmountRequired'),
})

/** One line of it, a whole balance: a project (or «بدون مشروع», sent as its
 *  own mark), the date, the amount and the note. */
export const receivableCompanyBalanceLineSchema = z.object({
  project_id: selected('rcvErrProjectRequired'),
  balance_date: selected('rcvErrBalanceDate'),
  amount: receivableAmount('rcvErrAmountRequired'),
  note: optionalText({ max: 500, lengthKey: 'rcvErrNote' }),
})

/** «تسجيل سداد». */
export const receivablePaymentSchema = z.object({
  company_id: selected('rcvErrClientRequired'),
  amount: receivableAmount('rcvErrAmountRequired'),
  paid_on: selected('rcvErrPaymentDate'),
  method: selected('rcvErrMethod'),
  reference: optionalText({ max: 100, lengthKey: 'rcvErrReference' }),
  note: optionalText({ max: 500, lengthKey: 'rcvErrNote' }),
})

/** «الغاء السداد»: the reason is required. */
export const receivableVoidSchema = z.object({
  reason: requiredText('rcvErrReasonRequired', {
    max: 500,
    lengthKey: 'rcvErrReasonLength',
  }),
})

/** «وضع علامة المحكمة» (0314): only the optional note. */
export const receivableCourtSchema = z.object({
  note: optionalText({ max: 500, lengthKey: 'rcvErrNote' }),
})

/** «اشعار دائن» (0290): every field but the file is required. */
export const receivableCreditNoteSchema = z.object({
  item_id: selected('rcvErrPickInvoice'),
  note_number: requiredText('rcvErrCreditNumberRequired', {
    max: 50,
    lengthKey: 'rcvErrCreditNumberLength',
  }),
  issued_on: selected('rcvErrCreditDate'),
  amount: receivableAmount('rcvErrAmountRequired'),
  reason: requiredText('rcvErrReasonRequired', {
    max: 500,
    lengthKey: 'rcvErrReasonLength',
  }),
})
// receivables (0276) — end

// «اضافة بدل» (0296) — start
/** «اضافة بدل» / «تعديل البدل»: the name (1 to 60) and the amount (above 0,
 *  two decimals at most), typed as it is: no days, no formula, no cap. */
export const allowanceFormSchema = z.object({
  name: requiredText('allowanceErrNameRequired', {
    max: ALLOWANCE_NAME_MAX,
    lengthKey: 'allowanceErrName',
  }),
  amount: z
    .string()
    .trim()
    .min(1, message('allowanceErrAmountRequired'))
    .refine((text) => {
      const value = parseAllowanceAmount(text)
      return (
        value === null ||
        (!Number.isNaN(value) && value > 0 && value <= ALLOWANCE_AMOUNT_TOP)
      )
    }, message('allowanceErrAmount')),
})
// «اضافة بدل» (0296) — end
