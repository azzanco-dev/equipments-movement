import type { TranslationKey } from '@/i18n/translations'
import type {
  ExtractionFieldKey,
  FieldErrorCode,
  PublishResults,
  PublishStatus,
  PublishTarget,
} from './form'

/** API error codes (from both extracting routes) → translated message. */
const ERROR_MESSAGES: Record<string, TranslationKey> = {
  unauthorized: 'extractingErrUnauthorized',
  forbidden: 'extractingErrForbidden',
  service_unavailable: 'extractingErrServiceUnavailable',
  network_error: 'extractingErrNetwork',
  invalid_response: 'extractingErrInvalidResponse',
  image_required: 'extractingErrImageRequired',
  unsupported_image_type: 'extractingErrUnsupportedImage',
  image_too_large: 'extractingErrImageTooLarge',
  ocr_not_configured: 'extractingErrOcrNotConfigured',
  ocr_auth_failed: 'extractingErrOcrAuth',
  ocr_rate_limited: 'extractingErrOcrRateLimited',
  ocr_image_rejected: 'extractingErrOcrImageRejected',
  ocr_timeout: 'extractingErrOcrTimeout',
  ocr_provider_unavailable: 'extractingErrOcrProviderUnavailable',
  ocr_connection_failed: 'extractingErrOcrConnection',
  ocr_invalid_response: 'extractingErrOcrInvalidResponse',
  ocr_no_data: 'extractingErrOcrNoData',
  ocr_failed: 'extractingErrOcrFailed',
  invalid_payload: 'extractingErrInvalidPayload',
  publish_failed: 'extractingErrPublishFailed',
  local_lookup_failed: 'extractingErrLocalLookup',
  local_create_failed: 'extractingErrLocalCreate',
  local_update_failed: 'extractingErrLocalUpdate',
  lookup_failed: 'extractingErrLookup',
  invalid_id_number: 'extractingInvalidIdNumber',
  erp_required_fields_missing: 'extractingErrErpRequiredFields',
  erp_not_configured: 'extractingErrErpNotConfigured',
  erp_invalid_field_mapping: 'extractingErrErpFieldMapping',
  erp_employee_lookup_failed: 'extractingErrErpEmployeeLookup',
  erp_user_lookup_failed: 'extractingErrErpUserLookup',
  erp_user_create_failed: 'extractingErrErpUserCreate',
  erp_user_password_failed: 'extractingErrErpUserPassword',
  erp_employee_create_failed: 'extractingErrErpEmployeeCreate',
  erp_employee_user_conflict: 'extractingErrErpUserConflict',
  erp_employee_exists: 'extractingErrErpEmployeeExists',
  erp_user_exists: 'extractingErrErpUserExists',
  erp_employee_update_failed: 'extractingErrErpEmployeeUpdate',
  erp_employee_metadata_failed: 'extractingErrErpMetadata',
  erp_reference_lookup_failed: 'extractingErrErpReferenceLookup',
  erp_gender_not_found: 'extractingErrErpGender',
  erp_company_not_found: 'extractingErrErpCompany',
  erp_employment_type_not_found: 'extractingErrErpEmploymentType',
  erp_department_not_found: 'extractingErrErpDepartment',
  erp_designation_not_found: 'extractingErrErpDesignation',
  erp_connection_failed: 'extractingErrErpConnection',
  // Owner 2026-12-10 («وليش ممكن يرفض الحفظ»): the causes behind a refused
  // save, each named with what to do (src/lib/extracting/publish.ts).
  invalid_field: 'extractingFixFields',
  local_create_forbidden: 'extractingErrLocalCreateForbidden',
  local_update_forbidden: 'extractingErrLocalUpdateForbidden',
  local_mobile_taken: 'extractingErrLocalMobileTaken',
  local_invalid_mobile: 'extractingInvalidMobile',
  local_invalid_nationality: 'extractingInvalidNationality',
  local_invalid_employment_type: 'extractingInvalidEmploymentType',
  local_invalid_full_name: 'extractingInvalidNameLength',
  local_invalid_name_en: 'extractingInvalidNameLength',
  local_invalid_id_number: 'extractingInvalidIdNumber',
  local_id_number_taken: 'extractingErrLocalIdNumberTaken',
  erp_password_rejected: 'extractingErrErpPasswordRejected',
  erp_mobile_taken: 'extractingErrErpMobileTaken',
  erp_employee_number_taken: 'extractingErrErpEmployeeNumberTaken',
  erp_username_taken: 'extractingErrErpUsernameTaken',
  erp_email_invalid: 'extractingErrErpEmailInvalid',
  erp_field_missing: 'extractingErrErpFieldMissing',
}

export function errorMessageKey(code: string): TranslationKey {
  return ERROR_MESSAGES[code] ?? 'extractingErrUnknown'
}

/**
 * The message of a failed request: `forbidden` on a publish in update mode
 * means the update is the admin's alone (the route's is_admin gate), not a
 * missing page permission.
 */
export function requestErrorMessageKey(
  code: string,
  mode?: 'create' | 'update',
): TranslationKey {
  if (code === 'forbidden' && mode === 'update')
    return 'extractingErrUpdateAdminOnly'
  return errorMessageKey(code)
}

/** The form field a refusal belongs to, marked and focused on the form. */
export const ERROR_FIELDS: Readonly<Record<string, ExtractionFieldKey>> = {
  local_mobile_taken: 'mobile_number',
  local_invalid_mobile: 'mobile_number',
  local_invalid_nationality: 'nationality',
  local_invalid_employment_type: 'employment_type',
  local_invalid_full_name: 'full_name_ar',
  local_invalid_name_en: 'full_name_en',
  local_invalid_id_number: 'id_number',
  erp_user_exists: 'email',
  erp_email_invalid: 'email',
  erp_password_rejected: 'password',
  erp_user_password_failed: 'password',
  erp_mobile_taken: 'mobile_number',
  erp_employee_number_taken: 'employee_number',
  erp_username_taken: 'id_number',
  erp_gender_not_found: 'gender',
  erp_company_not_found: 'company',
  erp_employment_type_not_found: 'employment_type',
  erp_department_not_found: 'department',
  erp_designation_not_found: 'occupation',
}

/** The field errors a publish answer carries, from every failed target. */
export function publishFieldErrors(
  results: PublishResults,
): Partial<Record<ExtractionFieldKey, TranslationKey>> {
  const errors: Partial<Record<ExtractionFieldKey, TranslationKey>> = {}
  for (const result of Object.values(results)) {
    const field = result.error ? ERROR_FIELDS[result.error] : undefined
    if (field && result.error && !errors[field])
      errors[field] = errorMessageKey(result.error)
  }
  return errors
}

const SAVED: ReadonlySet<PublishStatus> = new Set([
  'created',
  'updated',
  'existing',
])

/**
 * The notice after a publish (owner 2026-12-10): it says what was saved and
 * what was not, instead of «the attempt is complete» whatever happened.
 */
export function publishSummary(results: PublishResults): {
  tone: 'success' | 'warning' | 'danger'
  message: TranslationKey
} {
  const chosen = (Object.keys(results) as PublishTarget[]).filter(
    (target) => results[target].status !== 'skipped',
  )
  const saved = chosen.filter((target) => SAVED.has(results[target].status))
  if (saved.length === chosen.length)
    return { tone: 'success', message: 'extractingDoneAll' }
  if (!saved.length) return { tone: 'danger', message: 'extractingDoneNone' }
  return {
    tone: 'warning',
    message: saved.includes('currentSystem')
      ? 'extractingDoneDriverOnly'
      : 'extractingDoneErpOnly',
  }
}

export const FIELD_ERROR_MESSAGES: Record<FieldErrorCode, TranslationKey> = {
  required: 'extractingInvalidRequired',
  invalid_id_number: 'extractingInvalidIdNumber',
  invalid_email: 'extractingInvalidEmail',
  invalid_mobile: 'extractingInvalidMobile',
  invalid_ctc: 'extractingInvalidCtc',
  invalid_date: 'extractingInvalidDate',
  invalid_language: 'extractingInvalidLanguage',
  invalid_password: 'passwordMinLength',
  invalid_name_length: 'extractingInvalidNameLength',
  invalid_nationality: 'extractingInvalidNationality',
  invalid_employment_type: 'extractingInvalidEmploymentType',
}

export const FIELD_LABELS: Record<ExtractionFieldKey, TranslationKey> = {
  full_name_ar: 'extractingFieldFullNameAr',
  full_name_en: 'extractingFieldFullNameEn',
  id_number: 'extractingFieldIdNumber',
  date_of_birth: 'extractingFieldDateOfBirth',
  residence_expiry_date: 'extractingFieldResidenceExpiry',
  nationality: 'extractingFieldNationality',
  occupation: 'extractingFieldOccupation',
  email: 'extractingFieldEmail',
  password: 'password',
  employee_number: 'extractingFieldEmployeeNumber',
  mobile_number: 'extractingFieldMobile',
  gender: 'extractingFieldGender',
  language: 'extractingFieldLanguage',
  company: 'extractingFieldCompany',
  employment_type: 'extractingFieldEmploymentType',
  department: 'extractingFieldDepartment',
  date_of_joining: 'extractingFieldDateOfJoining',
  ctc: 'extractingFieldCtc',
}

export const STATUS_LABELS: Record<PublishStatus, TranslationKey> = {
  created: 'extractingStatusCreated',
  updated: 'extractingStatusUpdated',
  existing: 'extractingStatusExisting',
  partial: 'extractingStatusPartial',
  skipped: 'extractingStatusSkipped',
  failed: 'extractingStatusFailed',
}

export const TARGET_LABELS: Record<PublishTarget, TranslationKey> = {
  currentSystem: 'extractingTargetCurrentSystem',
  erpnext: 'extractingTargetErpnext',
}
