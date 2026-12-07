import type { Driver } from '@/lib/types'
import {
  driverFormSchema,
  mapDatabaseErrorToField,
  MOBILE_NUMBER_PATTERN,
  normalizeQuickNumber,
  PERSON_NAME_MAX,
  PERSON_NAME_MIN,
  quickDriverFormSchema,
  validateWithSchema,
  type DatabaseFieldRule,
  type FieldErrors,
  type PostgresLikeError,
} from '@/lib/formValidation'

/** Values held by the driver add/edit dialog. */
export interface DriverFormValues {
  full_name: string
  name_en: string
  id_number: string
  mobile_number: string
  nationality: string
  employment_type: string
  /** «الرقم الوظيفي» (EM-237): optional, trimmed, unique in the database. */
  employee_number: string
  job_title: string
}

export const EMPTY_DRIVER_FORM: DriverFormValues = {
  full_name: '',
  name_en: '',
  id_number: '',
  mobile_number: '',
  nationality: '',
  employment_type: '',
  employee_number: '',
  job_title: '',
}

/** Maps an existing record onto the form values. */
export function driverFormValues(driver: Driver): DriverFormValues {
  return {
    full_name: driver.full_name,
    name_en: driver.name_en ?? '',
    id_number: driver.id_number ?? '',
    mobile_number: driver.mobile_number ?? '',
    nationality: driver.nationality ?? '',
    employment_type: driver.employment_type ?? '',
    employee_number: driver.employee_number ?? '',
    job_title: driver.job_title ?? '',
  }
}

/** Digits only, as the id column stores them. */
export function sanitizeIdNumber(value: string): string {
  return value.replace(/\D/g, '')
}

/** Digits plus a single leading `+`. */
export function sanitizeMobileNumber(value: string): string {
  return value.replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '')
}

/** Mirrors the `drivers_mobile_number_check` database constraint. */
export const DRIVER_MOBILE_PATTERN = MOBILE_NUMBER_PATTERN

/** `drivers.full_name` and `drivers.name_en`: 2 to 150 characters once
 *  trimmed (migrations 0033 and 0078). */
export const DRIVER_NAME_MIN = PERSON_NAME_MIN
export const DRIVER_NAME_MAX = PERSON_NAME_MAX

/** The order the fields appear in, used to focus the first invalid one. */
export const DRIVER_FIELD_ORDER = [
  'full_name',
  'name_en',
  'id_number',
  'mobile_number',
  'nationality',
  'employment_type',
  'employee_number',
  'job_title',
] as const

/**
 * Only `full_name` is mandatory for a complete driver record (AGENTS.md);
 * the English name, the id and mobile numbers and the employee number are
 * validated only when they are filled in. Every rule mirrors a database
 * check: the name lengths (`drivers_full_name_check`, `drivers_name_en_check`),
 * `drivers_id_number_check` / `drivers_mobile_number_check` and the length of
 * `drivers_employee_number_check` (EM-237, migration 0131).
 */
export function validateDriverForm(
  form: DriverFormValues,
): FieldErrors<DriverFormValues> {
  return validateWithSchema(driverFormSchema, form)
}

/** Values held by the inline quick-create driver panel. */
export interface QuickDriverFormValues {
  fullName: string
  mobile: string
  /** «رقم الهوية», required since migration 0228 (owner 2026-12-07). */
  idNumber: string
}

export const QUICK_DRIVER_FIELD_ORDER = ['fullName', 'mobile', 'idNumber'] as const

/** The quick driver's mobile as typed: Latin digits only (a phone keyboard
 *  may send Arabic-Indic ones). The length is left to the validation, so a
 *  pasted number is never cut short. */
export function sanitizeQuickDriverMobile(value: string): string {
  return normalizeQuickNumber(value).replace(/\D/g, '')
}

/** The quick driver's ID number as typed: Latin digits only. */
export function sanitizeQuickDriverIdNumber(value: string): string {
  return normalizeQuickNumber(value).replace(/\D/g, '')
}

/**
 * Quick Create requires the full name, a mobile of 10 digits starting with
 * 05 and the ID number (owner 2026-12-07); `quick_create_driver` (0228)
 * rejects anything else.
 */
export function validateQuickDriverForm(
  form: QuickDriverFormValues,
): FieldErrors<QuickDriverFormValues> {
  return validateWithSchema(quickDriverFormSchema, form)
}

/**
 * The rejections of `quick_create_driver` (migration 0228), by field. With
 * the ID number sent, `invalid_quick_driver` is left for a blank name (the
 * mobile has its own tokens); the duplicates are a mobile that belongs to a
 * driver with another ID number and an ID number that belongs to a driver
 * with another mobile. A concurrent insert still meets the unique indexes,
 * and the table checks still apply to the row it inserts.
 */
export const QUICK_DRIVER_DATABASE_RULES: readonly DatabaseFieldRule<QuickDriverFormValues>[] =
  [
    {
      on: 'raised',
      match: 'quick_driver_mobile_other_id',
      field: 'mobile',
      key: 'quickDriverMobileOtherId',
    },
    {
      on: 'raised',
      match: 'quick_driver_mobile_invalid',
      field: 'mobile',
      key: 'quickDriverMobileInvalid',
    },
    {
      on: 'raised',
      match: 'quick_driver_id_required',
      field: 'idNumber',
      key: 'quickDriverIdRequired',
    },
    {
      on: 'raised',
      match: 'quick_driver_id_invalid',
      field: 'idNumber',
      key: 'idNumberFormatInvalid',
    },
    {
      on: 'raised',
      match: 'quick_driver_id_taken',
      field: 'idNumber',
      key: 'quickDriverIdTaken',
    },
    {
      on: 'raised',
      match: 'invalid_quick_driver',
      field: 'fullName',
      key: 'fullNameRequired',
    },
    {
      on: 'check',
      match: 'drivers_full_name',
      field: 'fullName',
      key: 'nameLengthInvalid',
    },
    {
      on: 'check',
      match: 'drivers_mobile_number',
      field: 'mobile',
      key: 'mobileNumberFormatInvalid',
    },
    {
      on: 'check',
      match: 'drivers_id_number',
      field: 'idNumber',
      key: 'idNumberFormatInvalid',
    },
    {
      on: 'unique',
      match: 'mobile_number',
      field: 'mobile',
      key: 'mobileExists',
    },
    {
      on: 'unique',
      match: 'id_number',
      field: 'idNumber',
      key: 'quickDriverIdTaken',
    },
  ]

export function quickDriverSaveFieldErrors(
  error: PostgresLikeError | null | undefined,
): FieldErrors<QuickDriverFormValues> | null {
  return mapDatabaseErrorToField(error, QUICK_DRIVER_DATABASE_RULES)
}

/**
 * Database rejections of a driver save, by field: `drivers` is unique on the
 * mobile, the id number and the employee number (`drivers_employee_number_unique`,
 * migration 0131), and its checks cover the name lengths, both number
 * formats, the employee number length and the controlled nationality and
 * employment-type lists.
 */
export const DRIVER_DATABASE_RULES: readonly DatabaseFieldRule<DriverFormValues>[] =
  [
    {
      on: 'unique',
      match: 'mobile_number',
      field: 'mobile_number',
      key: 'mobileExists',
    },
    {
      on: 'unique',
      match: 'id_number',
      field: 'id_number',
      key: 'driverIdExists',
    },
    {
      on: 'unique',
      match: 'employee_number',
      field: 'employee_number',
      key: 'driverEmployeeNumberExists',
    },
    {
      on: 'check',
      match: 'drivers_full_name',
      field: 'full_name',
      key: 'nameLengthInvalid',
    },
    {
      on: 'check',
      match: 'drivers_name_en',
      field: 'name_en',
      key: 'nameLengthInvalid',
    },
    {
      on: 'check',
      match: 'drivers_id_number',
      field: 'id_number',
      key: 'idNumberFormatInvalid',
    },
    {
      on: 'check',
      match: 'drivers_mobile_number',
      field: 'mobile_number',
      key: 'mobileNumberFormatInvalid',
    },
    {
      on: 'check',
      match: 'drivers_employee_number',
      field: 'employee_number',
      key: 'driverEmployeeNumberTooLong',
    },
    {
      on: 'check',
      match: 'drivers_nationality',
      field: 'nationality',
      key: 'valueNotInList',
    },
    {
      on: 'check',
      match: 'drivers_employment_type',
      field: 'employment_type',
      key: 'valueNotInList',
    },
    {
      on: 'notNull',
      match: '"full_name"',
      field: 'full_name',
      key: 'fullNameRequired',
    },
  ]

export function driverSaveFieldErrors(
  error: PostgresLikeError | null | undefined,
): FieldErrors<DriverFormValues> | null {
  return mapDatabaseErrorToField(error, DRIVER_DATABASE_RULES)
}

/** Insert/update payload for the `drivers` table. */
export function buildDriverPayload(form: DriverFormValues) {
  return {
    full_name: form.full_name.trim(),
    name_en: form.name_en.trim() || null,
    id_number: form.id_number.trim() || null,
    mobile_number: form.mobile_number.trim() || null,
    nationality: form.nationality || null,
    employment_type: form.employment_type || null,
    employee_number: form.employee_number.trim() || null,
    job_title: form.job_title.trim() || null,
  }
}
