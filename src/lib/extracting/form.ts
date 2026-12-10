// Shared by the extracting screen and its API routes, so the browser and the
// server validate the reviewed identity data with the same rules. Keep this
// module free of imports: the tests load it in an isolated VM.

export const EXTRACTION_FIELDS = [
  'full_name_ar',
  'full_name_en',
  'id_number',
  'date_of_birth',
  'residence_expiry_date',
  'nationality',
  'occupation',
  'email',
  'password',
  'mobile_number',
  'gender',
  'language',
  'company',
  'employment_type',
  'department',
  'date_of_joining',
  'ctc',
  'employee_number',
] as const

export type ExtractionFieldKey = (typeof EXTRACTION_FIELDS)[number]
export type ExtractionForm = Record<ExtractionFieldKey, string>

export interface PublishTargets {
  currentSystem: boolean
  erpnext: boolean
}
export type PublishTarget = keyof PublishTargets

export type PublishStatus =
  'created' | 'updated' | 'existing' | 'partial' | 'skipped' | 'failed'

/**
 * `create` (default) never touches an existing record; `update` rewrites the
 * record matched by the residence number with the reviewed non-empty values.
 * The publish route grants `update` to `public.is_admin()` only.
 */
export type PublishMode = 'create' | 'update'
export const PUBLISH_MODES = ['create', 'update'] as const

/**
 * The identity fields update mode writes to an existing driver / Employee:
 * the data the OCR extracts (the residence number stays the match key and is
 * never written). Within this list only non-empty values are written. The
 * employment data of `EMPLOYMENT_UPDATE_FIELDS` and the ERPNext password
 * follow their own rules below; the email, the language and the status are
 * never overwritten.
 */
export const UPDATE_FIELDS = [
  'full_name_ar',
  'full_name_en',
  'date_of_birth',
  'residence_expiry_date',
  'nationality',
  'occupation',
  'gender',
  'mobile_number',
] as const satisfies readonly ExtractionFieldKey[]

export function isUpdateField(key: ExtractionFieldKey): boolean {
  return (UPDATE_FIELDS as readonly ExtractionFieldKey[]).includes(key)
}

/**
 * Owner 2026-11-01 («ضمّن تغيير كلمة المرور، وبيانات التوظيف … في حال كانت
 * مسجلة في الحقول تبعها»): update mode also writes the employment data, but
 * only the fields the admin filled or changed on the form (sent as
 * `employment_edited`) and only with a non-empty value. The form's defaults
 * (the default company and employment type, today's joining date, the
 * employee number mirroring the residence number) are never written over an
 * existing record unless the admin touched them. A typed password changes the
 * ERPNext login's password.
 */
export const EMPLOYMENT_UPDATE_FIELDS = [
  'company',
  'employment_type',
  'department',
  'date_of_joining',
  'ctc',
  'employee_number',
] as const satisfies readonly ExtractionFieldKey[]

export type EmploymentUpdateField = (typeof EMPLOYMENT_UPDATE_FIELDS)[number]

export function isEmploymentField(key: string): key is EmploymentUpdateField {
  return (EMPLOYMENT_UPDATE_FIELDS as readonly string[]).includes(key)
}

/** The edited employment fields of a request body, allowlisted. */
export function parseEmploymentEdited(
  value: unknown,
): ReadonlySet<EmploymentUpdateField> {
  if (!Array.isArray(value)) return new Set()
  return new Set(value.filter(isEmploymentField))
}

export interface TargetPublishResult {
  status: PublishStatus
  id?: string
  userId?: string
  employeeId?: string
  steps?: { user: PublishStatus; employee: PublishStatus }
  error?: string
  /** Sanitised ERPNext server message, shown as-is for diagnosis. */
  details?: string
}

export type PublishResults = Record<PublishTarget, TargetPublishResult>

export const DEFAULT_COMPANY = 'شركة عبدالله احمد العزاني للمقاولات'
export const DEFAULT_EMPLOYMENT_TYPE = 'نقدي'

/** ERPNext company names, exactly as the Company records are named. */
export const COMPANY_OPTIONS = [
  DEFAULT_COMPANY,
  `${DEFAULT_COMPANY} - تكوين المعدات`,
] as const

/**
 * The nationalities the drivers table accepts (`drivers_nationality_check`,
 * migration 0033; the same list as DRIVER_NATIONALITIES in
 * src/lib/driverExcel.ts, which this import-free module cannot import).
 * Owner 2026-12-10: a value outside it used to fail the driver save with no
 * reason, so the field is a list.
 */
export const DRIVER_NATIONALITIES = [
  'اليمن',
  'مصر',
  'باكستان',
  'الهند',
  'نيبال',
  'بنجلاديش',
  'السودان',
] as const

/** The employment types the drivers table accepts (0119's check). */
export const DRIVER_EMPLOYMENT_TYPES = [
  'العزاني',
  'تكوين',
  'البناء',
  'البدراني',
  'امدادات العربة',
  'نقدي',
  'مورد خارجي',
] as const

/** How a residence permit may write each accepted nationality. */
const NATIONALITY_ALIASES: Record<
  (typeof DRIVER_NATIONALITIES)[number],
  readonly string[]
> = {
  اليمن: ['يمن', 'يمني', 'يمنيه', 'yemen', 'yemeni'],
  مصر: ['مصري', 'مصريه', 'egypt', 'egyptian'],
  باكستان: ['باكستاني', 'باكستانيه', 'pakistan', 'pakistani'],
  الهند: ['هند', 'هندي', 'هنديه', 'india', 'indian'],
  نيبال: ['نيبالي', 'نيباليه', 'nepal', 'nepali', 'nepalese'],
  بنجلاديش: [
    'بنجلاديشي',
    'بنغلاديش',
    'بنغلاديشي',
    'بنقلاديش',
    'بنقلاديشي',
    'بنجلادش',
    'bangladesh',
    'bangladeshi',
  ],
  السودان: ['سودان', 'سوداني', 'سودانيه', 'sudan', 'sudanese'],
}

function nationalityKey(value: string) {
  return value
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
}

/**
 * The accepted nationality a read value stands for («يمني» → «اليمن»), or
 * the value itself (trimmed) when it matches none; the form then asks for a
 * choice from the list.
 */
export function normalizeNationality(value: string): string {
  const key = nationalityKey(value)
  if (!key) return ''
  for (const nationality of DRIVER_NATIONALITIES)
    if (
      nationalityKey(nationality) === key ||
      NATIONALITY_ALIASES[nationality].includes(key)
    )
      return nationality
  return value.trim()
}

/** Name length the drivers table accepts (full_name / name_en checks). */
export const NAME_MIN_LENGTH = 2
export const NAME_MAX_LENGTH = 150

/** Shortest ERPNext user password accepted before ERPNext's own policy. */
export const MIN_PASSWORD_LENGTH = 8

/** Fields ERPNext needs before a user and employee can be created. */
export const ERP_REQUIRED_FIELDS = [
  'email',
  'gender',
  'nationality',
  'date_of_birth',
  'company',
  'date_of_joining',
] as const satisfies readonly ExtractionFieldKey[]

/** Visible dates are typed as DD-MM-YYYY; the API stores YYYY-MM-DD. */
export const DATE_FIELDS = [
  'date_of_birth',
  'residence_expiry_date',
  'date_of_joining',
] as const satisfies readonly ExtractionFieldKey[]

const ID_NUMBER_PATTERN = /^\d{5,20}$/

/** The residence number rule shared by the form, the publish and the lookup. */
export function isValidIdNumber(value: string): boolean {
  return ID_NUMBER_PATTERN.test(value.trim())
}
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/
const MOBILE_PATTERN = /^\+?\d{7,15}$/
const CTC_PATTERN = /^\d+(?:\.\d{1,2})?$/

export type FieldErrorCode =
  | 'required'
  | 'invalid_id_number'
  | 'invalid_email'
  | 'invalid_mobile'
  | 'invalid_ctc'
  | 'invalid_date'
  | 'invalid_language'
  | 'invalid_password'
  | 'invalid_name_length'
  | 'invalid_nationality'
  | 'invalid_employment_type'

export type FieldErrors = Partial<Record<ExtractionFieldKey, FieldErrorCode>>

/** Converts DD-MM-YYYY or YYYY-MM-DD to YYYY-MM-DD; '' when not a real date. */
export function toIsoDate(value: string): string {
  const text = value.trim().replace(/[/.]/g, '-').replace(/\s+/g, '')
  if (!text) return ''
  const dmy = /^(\d{1,2})-(\d{1,2})-(\d{4})$/.exec(text)
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text)
  const year = Number(dmy?.[3] ?? iso?.[1])
  const month = Number(dmy?.[2] ?? iso?.[2])
  const day = Number(dmy?.[1] ?? iso?.[3])
  if (!year || !month || !day) return ''
  const date = new Date(Date.UTC(year, month - 1, day))
  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  )
    return ''
  const pad = (part: number, size: number) =>
    part.toString().padStart(size, '0')
  return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)}`
}

export function isErpRequired(key: ExtractionFieldKey): boolean {
  return (ERP_REQUIRED_FIELDS as readonly ExtractionFieldKey[]).includes(key)
}

export function isFieldRequired(
  key: ExtractionFieldKey,
  targets: PublishTargets,
): boolean {
  return (
    key === 'full_name_ar' ||
    key === 'id_number' ||
    (targets.erpnext && isErpRequired(key))
  )
}

/**
 * Checks trimmed form values against the publish rules. An empty result means
 * the data can be sent; the API applies the same checks again.
 */
export function validateExtractionForm(
  data: ExtractionForm,
  targets: PublishTargets,
): FieldErrors {
  const errors: FieldErrors = {}
  for (const key of EXTRACTION_FIELDS)
    if (isFieldRequired(key, targets) && !data[key].trim())
      errors[key] = 'required'

  const check = (
    key: ExtractionFieldKey,
    valid: (value: string) => boolean,
    code: FieldErrorCode,
  ) => {
    const value = data[key].trim()
    if (value && !errors[key] && !valid(value)) errors[key] = code
  }
  const nameLength = (value: string) =>
    value.length >= NAME_MIN_LENGTH && value.length <= NAME_MAX_LENGTH
  check('full_name_ar', nameLength, 'invalid_name_length')
  check('full_name_en', nameLength, 'invalid_name_length')
  check('id_number', isValidIdNumber, 'invalid_id_number')
  check(
    'nationality',
    (value) => (DRIVER_NATIONALITIES as readonly string[]).includes(value),
    'invalid_nationality',
  )
  check(
    'employment_type',
    (value) => (DRIVER_EMPLOYMENT_TYPES as readonly string[]).includes(value),
    'invalid_employment_type',
  )
  check('email', (value) => EMAIL_PATTERN.test(value), 'invalid_email')
  check(
    'mobile_number',
    (value) => MOBILE_PATTERN.test(value),
    'invalid_mobile',
  )
  check('ctc', (value) => CTC_PATTERN.test(value), 'invalid_ctc')
  check(
    'language',
    (value) => value === 'ar' || value === 'en',
    'invalid_language',
  )
  for (const key of DATE_FIELDS)
    check(key, (value) => !!toIsoDate(value), 'invalid_date')
  // The password is optional and never trimmed: spaces are part of it.
  if (data.password && data.password.length < MIN_PASSWORD_LENGTH)
    errors.password = 'invalid_password'
  return errors
}

/**
 * Applies a patch to the form. The employee number mirrors the identity
 * number until the admin types a different one.
 */
export function applyFormPatch(
  current: ExtractionForm,
  patch: Partial<ExtractionForm>,
): ExtractionForm {
  const next = { ...current, ...patch }
  const followsIdentity =
    !current.employee_number || current.employee_number === current.id_number
  if (
    patch.id_number !== undefined &&
    patch.employee_number === undefined &&
    followsIdentity
  )
    next.employee_number = next.id_number
  return next
}

/** Empty review form; `today` is the Saudi date as DD-MM-YYYY. */
export function createDefaultForm(today: string): ExtractionForm {
  const form = Object.fromEntries(
    EXTRACTION_FIELDS.map((key) => [key, '']),
  ) as ExtractionForm
  return {
    ...form,
    gender: 'Male',
    language: 'ar',
    company: DEFAULT_COMPANY,
    employment_type: DEFAULT_EMPLOYMENT_TYPE,
    date_of_joining: today,
  }
}
