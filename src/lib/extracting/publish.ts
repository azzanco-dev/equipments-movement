import {
  DATE_FIELDS,
  ERP_REQUIRED_FIELDS,
  EXTRACTION_FIELDS,
  PUBLISH_MODES,
  isEmploymentField,
  isUpdateField,
  parseEmploymentEdited,
  toIsoDate,
  validateExtractionForm,
  type EmploymentUpdateField,
  type ExtractionFieldKey,
  type ExtractionForm,
  type FieldErrorCode,
  type PublishMode,
  type PublishTargets,
  type TargetPublishResult,
} from './form'

export type {
  EmploymentUpdateField,
  PublishMode,
  PublishStatus,
  TargetPublishResult,
  PublishTargets as ExtractionPublishTargets,
} from './form'

/** Reviewed data after server validation: trimmed, dates as YYYY-MM-DD. */
export type ExtractionPublishData = ExtractionForm & { language: 'ar' | 'en' }

const FIELD_NAME_PATTERN = /^[a-z][a-z0-9_]*$/

function clean(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

export function normalizePublishDate(value: unknown): string {
  return toIsoDate(clean(value))
}

/** The request's field values, trimmed (the password as typed). */
function rawPublishData(source: Record<string, unknown>): ExtractionForm {
  const raw = Object.fromEntries(
    EXTRACTION_FIELDS.map((key) => [key, clean(source[key])]),
  ) as ExtractionForm
  raw.language ||= 'ar'
  // Sent to ERPNext exactly as typed; trimming would change the password.
  raw.password = typeof source.password === 'string' ? source.password : ''
  return raw
}

/** The rules every target needs (ERPNext's own required fields aside). */
function serverFieldErrors(raw: ExtractionForm) {
  return validateExtractionForm(raw, { currentSystem: true, erpnext: false })
}

/**
 * Owner 2026-12-10 («وليش ممكن يرفض الحفظ»): when the request is refused
 * for one of its fields, which field and why, so the screen marks that
 * field instead of a vague «invalid data». Null when the body is malformed
 * otherwise (no data object) or when every field passes.
 */
export function firstInvalidPublishField(
  value: unknown,
): { field: ExtractionFieldKey; code: FieldErrorCode } | null {
  if (!value || typeof value !== 'object') return null
  const data = (value as Record<string, unknown>).data
  if (!data || typeof data !== 'object') return null
  const errors = serverFieldErrors(
    rawPublishData(data as Record<string, unknown>),
  )
  for (const field of EXTRACTION_FIELDS) {
    const code = errors[field]
    if (code) return { field, code }
  }
  return null
}

/** The parts of a Supabase / PostgREST error the mapping reads. */
export interface DriverWriteError {
  code?: string | null
  message?: string | null
  details?: string | null
}

/**
 * The cause of a refused driver insert or update (owner 2026-12-10): a
 * check or unique constraint of `drivers` by its name, or a missing RLS
 * permission, as an error code the screen explains and ties to its field;
 * `fallback` when the cause is unknown. Never the raw database text.
 */
export function driverWriteErrorCode(
  error: DriverWriteError | null | undefined,
  fallback: 'local_create_failed' | 'local_update_failed',
): string {
  if (!error) return fallback
  if (error.code === '42501')
    return fallback === 'local_create_failed'
      ? 'local_create_forbidden'
      : 'local_update_forbidden'
  const text = `${error.message ?? ''} ${error.details ?? ''}`
  const constraints: Array<[string, string]> = [
    ['drivers_mobile_number_unique', 'local_mobile_taken'],
    ['drivers_mobile_number_check', 'local_invalid_mobile'],
    ['drivers_nationality_check', 'local_invalid_nationality'],
    ['drivers_employment_type_check', 'local_invalid_employment_type'],
    ['drivers_full_name_check', 'local_invalid_full_name'],
    ['drivers_name_en_check', 'local_invalid_name_en'],
    ['drivers_id_number_check', 'local_invalid_id_number'],
    ['drivers_id_number_key', 'local_id_number_taken'],
  ]
  for (const [constraint, code] of constraints)
    if (text.includes(constraint)) return code
  return fallback
}

/** ERPNext failure codes whose ERPNext text may name a known cause. */
const REFINED_ERP_FAILURES = new Set([
  'erp_user_create_failed',
  'erp_user_password_failed',
  'erp_employee_create_failed',
  'erp_employee_update_failed',
])

/**
 * Owner 2026-12-10: ERPNext explains a refusal in its own (English) text;
 * the known causes become a code the screen explains in plain Arabic under
 * the field (a weak password, a mobile or employee number already used, a
 * username taken, an invalid email, a mandatory field missing). Anything
 * else keeps the step's own code.
 */
export function erpFailureCode(fallback: string, details: string): string {
  if (!REFINED_ERP_FAILURES.has(fallback)) return fallback
  const text = details.toLowerCase()
  const taken = /already exists|already registered|duplicate|unique/.test(text)
  if (/password/.test(text)) return 'erp_password_rejected'
  if (taken && /mobile|phone|cell/.test(text)) return 'erp_mobile_taken'
  if (taken && /employee.?number/.test(text)) return 'erp_employee_number_taken'
  if (taken && /username/.test(text)) return 'erp_username_taken'
  if (taken && /email/.test(text)) return 'erp_user_exists'
  if (/(not a valid|invalid).{0,20}email/.test(text)) return 'erp_email_invalid'
  if (/mandatory|value missing/.test(text)) return 'erp_field_missing'
  return fallback
}

/** A target result with its ERPNext failure refined by `erpFailureCode`. */
export function refineErpFailure(
  result: TargetPublishResult,
): TargetPublishResult {
  if (!result.error || !result.details) return result
  return { ...result, error: erpFailureCode(result.error, result.details) }
}

function parsePublishMode(value: unknown): PublishMode | null {
  if (value === undefined) return 'create'
  return (PUBLISH_MODES as readonly unknown[]).includes(value)
    ? (value as PublishMode)
    : null
}

/**
 * Validates the publish request body. ERPNext-only required fields are not
 * checked here: a missing one fails the ERPNext target alone (see
 * `missingErpFields`) so the current system can still be published. `mode`
 * is optional and defaults to `create`; the route decides whether the caller
 * may use `update`, never this parser. `employmentEdited` lists the
 * employment fields the admin filled or changed (update mode writes only
 * those; empty in create mode, which writes the whole form).
 */
export function parsePublishRequest(value: unknown): {
  data: ExtractionPublishData
  targets: PublishTargets
  mode: PublishMode
  employmentEdited: ReadonlySet<EmploymentUpdateField>
} | null {
  if (!value || typeof value !== 'object') return null
  const body = value as Record<string, unknown>
  if (!body.data || typeof body.data !== 'object') return null
  if (!body.targets || typeof body.targets !== 'object') return null
  const mode = parsePublishMode(body.mode)
  if (!mode) return null

  const targetSource = body.targets as Record<string, unknown>
  const targets: PublishTargets = {
    currentSystem: targetSource.currentSystem === true,
    erpnext: targetSource.erpnext === true,
  }
  if (!targets.currentSystem && !targets.erpnext) return null

  const raw = rawPublishData(body.data as Record<string, unknown>)
  if (Object.keys(serverFieldErrors(raw)).length) return null

  const data = {
    ...raw,
    email: raw.email.toLowerCase(),
    employee_number: raw.employee_number || raw.id_number,
  } as ExtractionPublishData
  for (const key of DATE_FIELDS) data[key] = toIsoDate(raw[key])
  return {
    data,
    targets,
    mode,
    employmentEdited:
      mode === 'update'
        ? parseEmploymentEdited(body.employment_edited)
        : new Set(),
  }
}

/** Whether update mode writes this field with its non-empty value. */
function writesOnUpdate(
  key: ExtractionFieldKey,
  employmentEdited: ReadonlySet<EmploymentUpdateField>,
) {
  return (
    isUpdateField(key) || (isEmploymentField(key) && employmentEdited.has(key))
  )
}

export function missingErpFields(data: ExtractionPublishData) {
  return ERP_REQUIRED_FIELDS.filter((key) => !data[key])
}

/** `drivers` column <- reviewed field; the one mapping for create and update. */
const DRIVER_COLUMNS: ReadonlyArray<[string, ExtractionFieldKey]> = [
  ['full_name', 'full_name_ar'],
  ['name_en', 'full_name_en'],
  ['id_number', 'id_number'],
  ['mobile_number', 'mobile_number'],
  ['nationality', 'nationality'],
  ['employment_type', 'employment_type'],
  ['job_title', 'occupation'],
]

export function currentSystemDriverPayload(data: ExtractionPublishData) {
  const payload: Record<string, string | null> = {}
  for (const [column, key] of DRIVER_COLUMNS)
    payload[column] =
      column === 'full_name' || column === 'id_number'
        ? data[key]
        : data[key] || null
  return payload
}

/**
 * Update mode: the `DRIVER_COLUMNS` fed by an `UPDATE_FIELDS` identity field
 * (`full_name`, `name_en`, `mobile_number`, `nationality`, `job_title`) whose
 * reviewed value is non-empty, plus `employment_type` when the admin edited it
 * (owner 2026-11-01). `id_number` is the match key and is never written, and
 * an empty field never clears a stored value.
 */
export function currentSystemDriverUpdatePayload(
  data: ExtractionPublishData,
  employmentEdited: ReadonlySet<EmploymentUpdateField> = new Set(),
) {
  const update: Record<string, string> = {}
  for (const [column, key] of DRIVER_COLUMNS)
    if (writesOnUpdate(key, employmentEdited) && data[key])
      update[column] = data[key]
  return update
}

export function erpUserPayload(data: ExtractionPublishData) {
  return {
    email: data.email,
    first_name: data.full_name_ar,
    username: data.id_number,
    language: data.language,
    enabled: 1,
    send_welcome_email: 0,
    role_profile_name: process.env.ERPNEXT_DRIVER_ROLE_PROFILE || 'Driver',
    module_profile: process.env.ERPNEXT_DRIVER_MODULE_PROFILE || 'Employee',
    ...(data.date_of_birth ? { birth_date: data.date_of_birth } : {}),
    ...(data.gender ? { gender: data.gender } : {}),
    ...(data.mobile_number
      ? { mobile_no: data.mobile_number, phone: data.mobile_number }
      : {}),
    // `new_password` is the User doctype's "Set New Password" field.
    ...(data.password ? { new_password: data.password } : {}),
  }
}

function cleanErpMessage(value: string) {
  return value
    .replace(/<[^>]*>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/token\s+[^\s:]+:[^\s]+/gi, 'token [محجوب]')
    .replace(/\s+/g, ' ')
    .trim()
}

function collectServerMessages(value: unknown, messages: string[], depth = 0) {
  if (depth > 5 || messages.length >= 5) return
  if (typeof value === 'string') {
    try {
      collectServerMessages(JSON.parse(value), messages, depth + 1)
    } catch {
      const cleaned = cleanErpMessage(value)
      if (cleaned) messages.push(cleaned)
    }
    return
  }
  if (Array.isArray(value)) {
    for (const item of value) collectServerMessages(item, messages, depth + 1)
    return
  }
  if (!value || typeof value !== 'object') return
  const record = value as Record<string, unknown>
  if (typeof record.message === 'string')
    collectServerMessages(record.message, messages, depth + 1)
}

export function erpErrorDetails(
  payload: Record<string, unknown> | undefined,
  status: number,
) {
  const messages: string[] = []
  collectServerMessages(payload?._server_messages, messages)
  collectServerMessages(payload?.message, messages)
  if (!messages.length && typeof payload?.exc_type === 'string')
    messages.push(cleanErpMessage(payload.exc_type))
  const unique = Array.from(new Set(messages)).filter(Boolean)
  return (unique.join(' — ') || `ERPNext HTTP ${status}`).slice(0, 800)
}

export function configuredFieldName(
  value: string | undefined,
  fallback?: string,
): string | null {
  const fieldName = value?.trim() || fallback || ''
  return FIELD_NAME_PATTERN.test(fieldName) ? fieldName : null
}

function availableFieldName(
  availableFields: ReadonlySet<string> | undefined,
  configured: string | undefined,
  fallback: string,
): string | null {
  const preferred = configuredFieldName(configured)
  if (preferred && (!availableFields || availableFields.has(preferred)))
    return preferred
  return !availableFields || availableFields.has(fallback) ? fallback : null
}

/**
 * Employee field <- value <- the reviewed field it comes from (`null` for a
 * constant or derived value). Standard fields first, then the custom fields
 * resolved against the Employee's available field names.
 */
function erpEmployeeEntries(
  data: ExtractionPublishData,
  availableFields?: ReadonlySet<string>,
): Array<[string | null, string, ExtractionFieldKey | null]> {
  return [
    ['first_name', data.full_name_ar, 'full_name_ar'],
    ['user_id', data.email, null],
    ['status', 'Inactive', null],
    ['gender', data.gender, 'gender'],
    ['date_of_birth', data.date_of_birth, 'date_of_birth'],
    ['date_of_joining', data.date_of_joining, 'date_of_joining'],
    ['company', data.company, 'company'],
    ['employment_type', data.employment_type, 'employment_type'],
    ['department', data.department, 'department'],
    ['designation', data.occupation, 'occupation'],
    ['cell_number', data.mobile_number, 'mobile_number'],
    ['ctc', data.ctc, 'ctc'],
    [
      'employee_number',
      data.employee_number || data.id_number,
      'employee_number',
    ],
    [
      availableFieldName(
        availableFields,
        process.env.ERPNEXT_NATIONALITY_FIELD,
        'custom_nationality',
      ),
      data.nationality,
      'nationality',
    ],
    [
      availableFieldName(
        availableFields,
        process.env.ERPNEXT_EMPLOYEE_NAME_EN_FIELD,
        'custom_employee_name_en',
      ),
      data.full_name_en,
      'full_name_en',
    ],
    [
      availableFieldName(
        availableFields,
        process.env.ERPNEXT_RESIDENCE_NUMBER_FIELD,
        'custom_residence_permit_number',
      ),
      data.id_number,
      'id_number',
    ],
    [
      availableFieldName(
        availableFields,
        process.env.ERPNEXT_RESIDENCE_EXPIRY_FIELD,
        'custom_rp_valid_upto',
      ),
      data.residence_expiry_date,
      'residence_expiry_date',
    ],
  ]
}

export function erpEmployeePayload(
  data: ExtractionPublishData,
  availableFields?: ReadonlySet<string>,
) {
  const payload: Record<string, string> = {}
  for (const [field, value] of erpEmployeeEntries(data, availableFields))
    if (field && value) payload[field] = value
  return payload
}

/**
 * Update mode: the Employee fields of `erpEmployeePayload` fed by an
 * `UPDATE_FIELDS` identity field, plus the employment data the admin edited
 * (`date_of_joining`, `company`, `employment_type`, `department`, `ctc`,
 * `employee_number`; owner 2026-11-01), non-empty only. Never written:
 * `user_id` (the route sets it only when the Employee has none, as in create
 * mode), `status` and the residence number (the match key). The User's
 * password is changed by the route on the User itself, never here.
 */
export function erpEmployeeUpdatePayload(
  data: ExtractionPublishData,
  availableFields?: ReadonlySet<string>,
  employmentEdited: ReadonlySet<EmploymentUpdateField> = new Set(),
) {
  const update: Record<string, string> = {}
  for (const [field, value, source] of erpEmployeeEntries(
    data,
    availableFields,
  ))
    if (field && source && writesOnUpdate(source, employmentEdited) && value)
      update[field] = value
  return update
}

/** The User update that sets a new password (`new_password`, update mode). */
export function erpUserPasswordUpdate(data: ExtractionPublishData) {
  return data.password ? { new_password: data.password } : null
}
