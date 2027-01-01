import type { TranslationKey } from '@/i18n/translations'
import type { DatabaseFieldRule } from '@/lib/formValidation'

/**
 * The extra master-data fields of suppliers (`lessors`) and clients
 * (`companies`), migration 0175 (EM-260, owner 2026-11-03 / 2026-11-04):
 * the tax number, the commercial register, the address and the email on
 * both tables (the city left with migration 0181); the contact person and
 * number joined `companies` (the lessors had them since 0001) and the IBAN
 * is the suppliers' alone.
 *
 * Pure helpers only (no runtime import): the normalisation the database
 * trigger applies, mirrored so the form validates what will be stored; the
 * limits of the CHECKs; the database rules that map a refused save back to
 * its field; and the Excel import headers.
 */

/** The 0175 fields both forms carry. */
export const PARTY_SHARED_FIELDS = [
  'tax_number',
  'commercial_register',
  'address',
  'email',
  // 0179 (owner 2026-11-05): the short national address, «RRRD2929».
  'short_address',
] as const
export type PartySharedField = (typeof PARTY_SHARED_FIELDS)[number]

export const PARTY_TAX_NUMBER_LENGTH = 15
export const PARTY_COMMERCIAL_REGISTER_MIN = 4
export const PARTY_COMMERCIAL_REGISTER_MAX = 20
export const PARTY_ADDRESS_MAX = 200
export const PARTY_EMAIL_MAX = 120
export const PARTY_CONTACT_PERSON_MAX = 120
export const PARTY_CONTACT_NUMBER_MAX = 30
/** «رقم العميل», the client's number in the accounting program (0315). */
export const CUSTOMER_NUMBER_COLUMN = 'customer_number'
export const CUSTOMER_NUMBER_MAX = 30
/** The supplier's bank name (owner 2026-11-04, «البنك والايبان»). */
export const PARTY_BANK_NAME_MAX = 100
/** A Saudi IBAN: «SA», 2 check digits, 2 bank digits, 18 account characters. */
export const SAUDI_IBAN_LENGTH = 24

/** The shapes of the 0175 CHECKs (`lessors_tax_number_check`, …). */
export const TAX_NUMBER_PATTERN = /^\d{15}$/
export const COMMERCIAL_REGISTER_PATTERN = /^\d{4,20}$/
export const SAUDI_IBAN_PATTERN = /^SA\d{4}[0-9A-Z]{18}$/
export const EMAIL_SHAPE_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/
/** The short national address of 0179: 4 Latin letters, then 4 digits. */
export const SHORT_ADDRESS_PATTERN = /^[A-Z]{4}\d{4}$/
export const SHORT_ADDRESS_LETTERS = 4
export const SHORT_ADDRESS_DIGITS = 4

/** Latin digits for the Arabic-Indic and Persian ones a keyboard may send. */
export function latinDigits(value: string): string {
  return value.replace(/[٠-٩۰-۹]/g, (digit) =>
    String(
      digit.charCodeAt(0) -
        (digit.charCodeAt(0) >= 0x06f0 ? 0x06f0 : 0x0660),
    ),
  )
}

/** The tax number and the CR as the trigger stores them: no spaces, no dashes. */
export function normalizeRegistryNumber(value: string): string {
  return latinDigits(value).replace(/[\s-]/g, '')
}

/** The IBAN as the trigger stores it: no spaces or dashes, upper-case. */
export function normalizeIban(value: string): string {
  return latinDigits(value).replace(/[\s-]/g, '').toUpperCase()
}

/** The short address as the trigger stores it: no spaces or dashes,
 *  upper-case («rrrd 2929» → «RRRD2929»). */
export function normalizeShortAddress(value: string): string {
  return latinDigits(value).replace(/[\s-]/g, '').toUpperCase()
}

/** The two parts of a short address, each cleaned to its own characters
 *  and length: the Latin letters (4), then the digits (4). */
export function splitShortAddress(value: string): {
  letters: string
  digits: string
} {
  const clean = normalizeShortAddress(value)
  const lead = clean.match(/^[A-Z]*/)?.[0] ?? ''
  return {
    letters: lead.slice(0, SHORT_ADDRESS_LETTERS),
    digits: clean
      .slice(lead.length)
      .replace(/\D/g, '')
      .slice(0, SHORT_ADDRESS_DIGITS),
  }
}

/** The email as the trigger stores it: trimmed, lower-case. */
export function normalizeEmail(value: string): string {
  return value.trim().toLowerCase()
}

/** A trimmed optional text, `null` when blank (the trigger does the same). */
export function optionalTextOrNull(value: string): string | null {
  return value.trim() || null
}

/** True when a request failed only because 0315 is not applied yet: the
 *  screens then hide «رقم العميل» and the matching goes by the name. */
export function customerNumberColumnMissing(
  error: { code?: string | null; message?: string | null } | null | undefined,
): boolean {
  return (
    (error?.code === '42703' || error?.code === 'PGRST204') &&
    (error.message ?? '').includes(CUSTOMER_NUMBER_COLUMN)
  )
}

/** The payload of the shared fields, normalised like the trigger. */
export function partySharedPayload(
  form: Record<PartySharedField, string>,
): Record<PartySharedField, string | null> {
  return {
    tax_number: normalizeRegistryNumber(form.tax_number) || null,
    commercial_register: normalizeRegistryNumber(form.commercial_register) || null,
    address: optionalTextOrNull(form.address),
    email: normalizeEmail(form.email) || null,
    short_address: normalizeShortAddress(form.short_address) || null,
  }
}

/** The shared fields of a record as form values (`null` → ''). */
export function partySharedFormValues(
  record: Partial<Record<PartySharedField, string | null>>,
): Record<PartySharedField, string> {
  return {
    tax_number: record.tax_number ?? '',
    commercial_register: record.commercial_register ?? '',
    address: record.address ?? '',
    email: record.email ?? '',
    short_address: record.short_address ?? '',
  }
}

/** The IBAN for display: «SA00 0000 0000 0000 0000 0000». */
export function formatIban(value: string): string {
  return value.replace(/(.{4})(?=.)/g, '$1 ')
}

export interface PartyDuplicateKeys {
  tax_number: TranslationKey
  commercial_register: TranslationKey
}

/**
 * The database rules of the five shared fields for one table: the partial
 * unique indexes (`<table>_tax_number_unique`,
 * `<table>_commercial_register_unique`) with the table's own duplicate
 * messages, and the CHECKs (`<table>_<column>_check`) with the shape and
 * length messages. The IBAN and the client contact fields are added by the
 * owning form.
 */
export function partySharedDatabaseRules<T extends Record<PartySharedField, string>>(
  table: 'lessors' | 'companies',
  duplicates: PartyDuplicateKeys,
): readonly DatabaseFieldRule<T>[] {
  return [
    {
      on: 'unique',
      match: `${table}_tax_number_unique`,
      field: 'tax_number',
      key: duplicates.tax_number,
    },
    {
      on: 'unique',
      match: `${table}_commercial_register_unique`,
      field: 'commercial_register',
      key: duplicates.commercial_register,
    },
    {
      on: 'check',
      match: `${table}_tax_number_check`,
      field: 'tax_number',
      key: 'taxNumberFormatInvalid',
    },
    {
      on: 'check',
      match: `${table}_commercial_register_check`,
      field: 'commercial_register',
      key: 'commercialRegisterFormatInvalid',
    },
    {
      on: 'check',
      match: `${table}_address_check`,
      field: 'address',
      key: 'addressTooLong',
    },
    {
      on: 'check',
      match: `${table}_email_check`,
      field: 'email',
      key: 'emailFormatInvalid',
    },
    {
      on: 'check',
      match: `${table}_short_address_check`,
      field: 'short_address',
      key: 'shortAddressFormatInvalid',
    },
  ]
}

/**
 * The Excel import headers of the 0175 columns, by field: the raw key and
 * the Arabic and English names (compared after the import's header
 * normalisation — lower-case, spaces and dashes as underscores — so «Tax
 * Number» and `tax_number` are the same header).
 */
export const PARTY_IMPORT_HEADERS = {
  tax_number: ['tax_number', 'الرقم الضريبي', 'tax number', 'vat number'],
  commercial_register: [
    'commercial_register',
    // Owner 2026-11-05: «الرقم الوطني الموحد» (the old CR headers still match).
    'الرقم الوطني الموحد',
    'الرقم الموحد',
    'unified national number',
    'unified number',
    'السجل التجاري',
    'commercial register',
    'cr number',
    'cr',
  ],
  address: ['address', 'العنوان'],
  short_address: [
    'short_address',
    'العنوان المختصر',
    'العنوان الوطني المختصر',
    'short address',
  ],
  email: ['email', 'البريد', 'البريد الالكتروني', 'البريد الإلكتروني', 'e-mail'],
  bank_name: ['bank_name', 'البنك', 'اسم البنك', 'bank', 'bank name'],
  iban: ['iban', 'الايبان', 'الآيبان'],
  contact_person: [
    'contact_person',
    'جهة الاتصال',
    'الشخص المسؤول',
    'contact person',
  ],
  contact_number: [
    'contact_number',
    'الجوال',
    'رقم التواصل',
    'contact number',
    'mobile',
  ],
} as const
export type PartyImportField = keyof typeof PARTY_IMPORT_HEADERS

/** The short address for display: «RRRD 2929». */
export function formatShortAddress(value: string): string {
  const { letters, digits } = splitShortAddress(value)
  return [letters, digits].filter(Boolean).join(' ')
}

/** The short address cells of the split field: 4 letters, then 4 digits. */
export const SHORT_ADDRESS_CELLS = SHORT_ADDRESS_LETTERS + SHORT_ADDRESS_DIGITS

/** One cell's character as stored («r» → «R», «٢» → «2»), or '' when the
 *  character does not belong in that cell (a digit in a letter cell). */
export function shortAddressCellChar(index: number, raw: string): string {
  const char = normalizeShortAddress(raw).slice(-1)
  const ok =
    index < SHORT_ADDRESS_LETTERS ? /^[A-Z]$/.test(char) : /^\d$/.test(char)
  return ok ? char : ''
}

/**
 * Types `text` into the cells from `start` (a pasted or auto-filled code):
 * each character goes to the next cell that accepts it, the others are
 * skipped. Returns the new cells and the index of the cell to focus next.
 * A whole code pasted anywhere («rrrd-2929») fills all eight from the first.
 */
export function fillShortAddressCells(
  cells: readonly string[],
  start: number,
  text: string,
): { cells: string[]; next: number } {
  const clean = normalizeShortAddress(text)
  const from = SHORT_ADDRESS_PATTERN.test(clean) ? 0 : start
  const next = [...cells]
  let at = from
  for (const char of clean) {
    if (at >= SHORT_ADDRESS_CELLS) break
    const accepted = shortAddressCellChar(at, char)
    if (!accepted) continue
    next[at] = accepted
    at += 1
  }
  return { cells: next, next: Math.min(at, SHORT_ADDRESS_CELLS - 1) }
}

/** A phone number as a `tel:` link (its digits and a leading +), for the
 *  details dialogs. */
export function telHref(value: string | null | undefined) {
  const digits = latinDigits(value ?? '').replace(/[^\d+]/g, '')
  return digits ? `tel:${digits}` : undefined
}
