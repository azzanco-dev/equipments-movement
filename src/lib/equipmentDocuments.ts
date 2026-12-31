import type { TranslationKey } from '@/i18n/translations'

/**
 * Equipment documents (migration 0216, owner 2026-11-22 to 2026-11-28; every
 * screen approved in Figma). Pure rules, types and labels shared by the
 * screens: Settings › «انواع المستندات», the equipment list's ring, the add
 * and edit pages, the unit's documents tab.
 *
 * The database decides (RLS, the row trigger, the views); the helpers here
 * MIRROR it for what a screen shows before anything is saved (the add page
 * lists the documents a unit will need from the type and registration it is
 * given) and for the token → message mapping.
 */

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type DocumentRequirement =
  | 'all'
  | 'categories'
  | 'all_except_categories'
  | 'condition'
  | 'optional'
export type DocumentCondition = 'registration_istimara' | 'public_transport'
export type DocumentExpiry = 'required' | 'optional' | 'none'
export type RegistrationVariant = 'istimara' | 'customs_card'
/** The state of a required document (the view's `state`). */
export type DocumentState = 'valid' | 'expiring' | 'expired' | 'missing'

/** The key of each of the nine seeded types (custom types have none). */
export type DocumentTypeKey =
  | 'registration'
  | 'insurance'
  | 'periodic_inspection'
  | 'operating_card'
  | 'saso'
  | 'tuv_equipment'
  | 'tuv_chains'
  | 'tuv_webbing'
  | 'tuv_shackle'

export interface EquipmentCategory {
  id: string
  key: string
  name_ar: string
  name_en: string
  position: number
}

/** A row of the view equipment_document_type_list. */
export interface EquipmentDocumentType {
  id: string
  key: DocumentTypeKey | null
  name: string
  requirement: DocumentRequirement
  condition: DocumentCondition | null
  expiry: DocumentExpiry
  position: number
  category_ids: string[]
  category_names: string[]
  /** Stored files of this type (0 = it may be deleted, unless it has a key). */
  file_count: number
  /** Active fleet units that need it and have no file. */
  missing_count: number
  /** The largest file in bytes (0313); null = no limit («كتاب المواصفات»). */
  max_file_bytes: number | null
  updated_at: string
}

/** A stored file of a unit (table equipment_documents). */
export interface EquipmentDocument {
  id: string
  equipment_id: string
  document_type_id: string | null
  /** The name of an «other» document (document_type_id NULL). */
  title: string | null
  /** The kind of the registration only. */
  variant: RegistrationVariant | null
  issued_on: string | null
  expires_on: string | null
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  created_at: string
  updated_at: string
}

/** A row of the view equipment_document_requirements. */
export interface DocumentRequirementRow {
  equipment_id: string
  document_type_id: string
  document_type_key: DocumentTypeKey | null
  document_type_name: string
  position: number
  requirement: DocumentRequirement
  condition: DocumentCondition | null
  expiry: DocumentExpiry
  document_id: string | null
  variant: RegistrationVariant | null
  issued_on: string | null
  expires_on: string | null
  file_name: string | null
  uploaded_at: string | null
  state: DocumentState
  /** Days to the expiry (negative = days since it expired); null without one. */
  days_left: number | null
}

/** A row of the view equipment_document_summary (the list ring). */
export interface DocumentSummary {
  equipment_id: string
  required_count: number
  uploaded_count: number
  missing_count: number
  expired_count: number
  expiring_count: number
}

// ---------------------------------------------------------------------------
// Constants (mirror 0216)
// ---------------------------------------------------------------------------

export const EQUIPMENT_DOCUMENTS_BUCKET = 'equipment-documents'
/** The limit of a type unless its row says otherwise, and of a named document
 *  (0313, owner 2026-12-31). */
export const EQUIPMENT_DOCUMENT_MAX_BYTES = 20 * 1024 * 1024
export const EQUIPMENT_DOCUMENT_MIME_TYPES = [
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
] as const
export type EquipmentDocumentMime = (typeof EQUIPMENT_DOCUMENT_MIME_TYPES)[number]
export const EQUIPMENT_DOCUMENT_ACCEPT = EQUIPMENT_DOCUMENT_MIME_TYPES.join(',')
export const EQUIPMENT_DOCUMENT_TITLE_MAX = 100
export const DOCUMENT_TYPE_NAME_MAX = 100
/** «قرب ينتهي»: 30 days or less (equipment_document_expiring_days()). */
export const DOCUMENT_EXPIRING_DAYS = 30

/** The permission keys of 0216. */
export const EQUIPMENT_DOCUMENTS_VIEW = 'equipment.documents.view'
export const EQUIPMENT_DOCUMENTS_MANAGE = 'equipment.documents.manage'

export const EQUIPMENT_DOCUMENT_SELECT =
  'id,equipment_id,document_type_id,title,variant,issued_on,expires_on,storage_path,file_name,mime_type,size_bytes,created_at,updated_at'
export const DOCUMENT_TYPE_LIST_SELECT =
  'id,key,name,requirement,condition,expiry,position,category_ids,category_names,file_count,missing_count,max_file_bytes,updated_at'
export const DOCUMENT_REQUIREMENT_SELECT =
  'equipment_id,document_type_id,document_type_key,document_type_name,position,requirement,condition,expiry,document_id,variant,issued_on,expires_on,file_name,uploaded_at,state,days_left'
export const DOCUMENT_SUMMARY_SELECT =
  'equipment_id,required_count,uploaded_count,missing_count,expired_count,expiring_count'
export const EQUIPMENT_CATEGORY_SELECT = 'id,key,name_ar,name_en,position'

export const DOCUMENT_REQUIREMENTS: readonly DocumentRequirement[] = [
  'all',
  'categories',
  'all_except_categories',
  'condition',
  'optional',
]
export const DOCUMENT_CONDITIONS: readonly DocumentCondition[] = [
  'registration_istimara',
  'public_transport',
]
export const DOCUMENT_EXPIRIES: readonly DocumentExpiry[] = [
  'required',
  'optional',
  'none',
]
export const REGISTRATION_VARIANTS: readonly RegistrationVariant[] = [
  'istimara',
  'customs_card',
]

// ---------------------------------------------------------------------------
// Labels
// ---------------------------------------------------------------------------

export const DOCUMENT_STATE_KEYS: Readonly<Record<DocumentState, TranslationKey>> = {
  valid: 'eqDocStateValid',
  expiring: 'eqDocStateExpiring',
  expired: 'eqDocStateExpired',
  missing: 'eqDocStateMissing',
}
/** The badge tone of each state (shared Badge tones). */
export const DOCUMENT_STATE_TONES: Readonly<
  Record<DocumentState, 'success' | 'warning' | 'danger' | 'neutral'>
> = {
  valid: 'success',
  expiring: 'warning',
  expired: 'danger',
  missing: 'neutral',
}
export const DOCUMENT_REQUIREMENT_KEYS: Readonly<
  Record<DocumentRequirement, TranslationKey>
> = {
  all: 'eqDocRequirementAll',
  categories: 'eqDocRequirementCategories',
  all_except_categories: 'eqDocRequirementAllExcept',
  condition: 'eqDocRequirementCondition',
  optional: 'eqDocRequirementOptional',
}
export const DOCUMENT_REQUIREMENT_HINT_KEYS: Readonly<
  Record<DocumentRequirement, TranslationKey>
> = {
  all: 'eqDocRequirementAllHint',
  categories: 'eqDocRequirementCategoriesHint',
  all_except_categories: 'eqDocRequirementAllExceptHint',
  condition: 'eqDocRequirementConditionHint',
  optional: 'eqDocRequirementOptionalHint',
}
export const DOCUMENT_CONDITION_KEYS: Readonly<
  Record<DocumentCondition, TranslationKey>
> = {
  registration_istimara: 'eqDocConditionRegistrationIstimara',
  public_transport: 'eqDocConditionPublicTransport',
}
/** The short reason under a document's name («شرط: استمارة»). */
export const DOCUMENT_CONDITION_SHORT_KEYS: Readonly<
  Record<DocumentCondition, TranslationKey>
> = {
  registration_istimara: 'eqDocConditionShortIstimara',
  public_transport: 'eqDocConditionShortPublicTransport',
}
export const DOCUMENT_EXPIRY_KEYS: Readonly<Record<DocumentExpiry, TranslationKey>> = {
  required: 'eqDocExpiryRequired',
  optional: 'eqDocExpiryOptional',
  none: 'eqDocExpiryNone',
}
export const REGISTRATION_VARIANT_KEYS: Readonly<
  Record<RegistrationVariant, TranslationKey>
> = {
  istimara: 'eqDocVariantIstimara',
  customs_card: 'eqDocVariantCustomsCard',
}

// ---------------------------------------------------------------------------
// Rules (mirror the view equipment_document_requirements)
// ---------------------------------------------------------------------------

/** The facts of a unit that decide which documents it needs. */
export interface DocumentRuleUnit {
  ownership_status: string | null
  /** The category of the unit's equipment type (equipment_types.category_id). */
  category_id: string | null
  registration_type: string | null
  /** The kind of its current registration, null while none is uploaded. */
  registration_variant: RegistrationVariant | null
}

type RuleType = Pick<
  EquipmentDocumentType,
  'id' | 'requirement' | 'condition' | 'category_ids' | 'position'
>

/**
 * The expiry rule of one file: the type's, except that a registration of the
 * kind «بطاقة جمركية» never has to carry an expiry (owner 2026-11-30,
 * «البطاقة الجمركية مالها تاريخ انتهاء, فخليه اختياري»; migration 0221).
 */
export function documentExpiryFor(
  expiry: DocumentExpiry,
  variant: RegistrationVariant | '' | null | undefined,
): DocumentExpiry {
  return expiry === 'required' && variant === 'customs_card' ? 'optional' : expiry
}

/** True when a unit of «مالك اخر» (it never has documents). */
export function isSupplierUnit(ownership: string | null | undefined): boolean {
  return ownership === 'external_supplier'
}

/** Whether `type` is required for `unit` (optional types never are). */
export function isDocumentRequired(type: RuleType, unit: DocumentRuleUnit): boolean {
  if (isSupplierUnit(unit.ownership_status)) return false
  switch (type.requirement) {
    case 'all':
      return true
    case 'categories':
      return unit.category_id != null && type.category_ids.includes(unit.category_id)
    case 'all_except_categories':
      return unit.category_id == null || !type.category_ids.includes(unit.category_id)
    case 'condition':
      if (type.condition === 'public_transport')
        return unit.registration_type === 'public_transport'
      if (type.condition === 'registration_istimara')
        // Required until the registration is uploaded as a customs card.
        return (unit.registration_variant ?? 'istimara') !== 'customs_card'
      return false
    default:
      return false
  }
}

/** The types a unit needs, in their order. */
export function requiredDocumentTypes<T extends RuleType>(
  types: readonly T[],
  unit: DocumentRuleUnit,
): T[] {
  return types
    .filter((type) => isDocumentRequired(type, unit))
    .sort((a, b) => a.position - b.position)
}

/** Whole days from `today` to `date` (both YYYY-MM-DD). */
export function daysBetween(today: string, date: string): number {
  const ms = Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)
  return Math.round(ms / 86_400_000)
}

/** The state of a stored file by its expiry (`today` = the Saudi day). */
export function documentState(
  document: Pick<EquipmentDocument, 'expires_on'> | null | undefined,
  today: string,
): DocumentState {
  if (!document) return 'missing'
  if (!document.expires_on) return 'valid'
  const days = daysBetween(today, document.expires_on)
  if (days < 0) return 'expired'
  if (days <= DOCUMENT_EXPIRING_DAYS) return 'expiring'
  return 'valid'
}

/** Worst first: expired, expiring, missing, valid. */
export const DOCUMENT_STATE_RANK: Readonly<Record<DocumentState, number>> = {
  expired: 0,
  expiring: 1,
  missing: 2,
  valid: 3,
}

/**
 * A unit's files by type: the newest upload of each type is the current one
 * (created_at, then id, as the view). A renewal deletes the older ones, so
 * `history` holds only files stored before that rule or left by a failed
 * removal; the «other» documents (no type) apart, newest first.
 */
export function groupUnitDocuments(files: readonly EquipmentDocument[]): {
  current: Map<string, EquipmentDocument>
  history: Map<string, EquipmentDocument[]>
  other: EquipmentDocument[]
} {
  const newestFirst = [...files].sort((a, b) =>
    a.created_at === b.created_at
      ? b.id.localeCompare(a.id)
      : b.created_at.localeCompare(a.created_at),
  )
  const current = new Map<string, EquipmentDocument>()
  const history = new Map<string, EquipmentDocument[]>()
  const other: EquipmentDocument[] = []
  for (const file of newestFirst) {
    if (!file.document_type_id) {
      other.push(file)
      continue
    }
    if (!current.has(file.document_type_id)) current.set(file.document_type_id, file)
    else {
      const list = history.get(file.document_type_id) ?? []
      list.push(file)
      history.set(file.document_type_id, list)
    }
  }
  return { current, history, other }
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

export function isEquipmentDocumentMime(type: string): type is EquipmentDocumentMime {
  return (EQUIPMENT_DOCUMENT_MIME_TYPES as readonly string[]).includes(type)
}

/**
 * The size limit of a file of the type, in bytes; null = none. A named
 * document (no type) and a type whose limit is not loaded take the default;
 * the database decides (enforce_equipment_document_row, 0313).
 */
export function equipmentDocumentMaxBytes(
  type: { max_file_bytes?: number | null } | null | undefined,
): number | null {
  return type?.max_file_bytes === undefined
    ? EQUIPMENT_DOCUMENT_MAX_BYTES
    : type.max_file_bytes
}

/** The `{limit}` of the messages: megabytes, at most one decimal. */
export function equipmentDocumentLimitText(maxBytes: number | null): string {
  const mb = (maxBytes ?? EQUIPMENT_DOCUMENT_MAX_BYTES) / (1024 * 1024)
  return String(Number(mb.toFixed(1)))
}

export function equipmentDocumentFileError(
  file: { type: string; size: number },
  maxBytes: number | null,
): TranslationKey | null {
  if (!isEquipmentDocumentMime(file.type)) return 'eqDocErrFileType'
  if (maxBytes !== null && file.size > maxBytes) return 'eqDocErrFileTooLarge'
  if (file.size <= 0) return 'eqDocErrFileType'
  return null
}

const EXTENSIONS: Readonly<Record<EquipmentDocumentMime, string>> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/**
 * <equipment code>/<uuid>.<ext>, the only shape the bucket accepts for a new
 * file (migration 0217, owner 2026-11-29: the folder is the unit's code as
 * stored now; a file uploaded before a code change keeps its old folder).
 */
export function equipmentDocumentPath(
  equipmentCode: string,
  mime: EquipmentDocumentMime,
  uuid: string,
): string {
  return `${equipmentCode}/${uuid}.${EXTENSIONS[mime]}`
}

export function isImageEquipmentDocument(doc: Pick<EquipmentDocument, 'mime_type'>) {
  return doc.mime_type.startsWith('image/')
}

// ---------------------------------------------------------------------------
// Errors
// ---------------------------------------------------------------------------

const TOKEN_KEYS: ReadonlyArray<[string, TranslationKey]> = [
  ['equipment_documents_manage_required', 'eqDocErrManage'],
  ['equipment_document_supplier_unit', 'eqDocErrSupplierUnit'],
  ['equipment_document_variant_required', 'eqDocErrVariantRequired'],
  ['equipment_document_variant_not_allowed', 'eqDocErrGeneric'],
  ['equipment_document_expiry_required', 'eqDocErrExpiryRequired'],
  ['equipment_document_expiry_not_allowed', 'eqDocErrExpiryNotAllowed'],
  ['equipment_documents_dates_check', 'eqDocErrDates'],
  ['equipment_documents_title_check', 'eqDocErrTitle'],
  ['equipment_document_path_invalid', 'eqDocErrGeneric'],
  ['equipment_document_identity_locked', 'eqDocErrGeneric'],
  ['duplicate_document_type_name', 'eqDocTypeErrDuplicate'],
  ['equipment_document_types_name_key', 'eqDocTypeErrDuplicate'],
  ['categories_required', 'eqDocTypeErrCategories'],
  ['invalid_category', 'eqDocTypeErrCategory'],
  ['invalid_condition', 'eqDocTypeErrCondition'],
  ['invalid_requirement', 'eqDocTypeErrGeneric'],
  ['invalid_expiry', 'eqDocTypeErrGeneric'],
  ['invalid_name', 'eqDocTypeErrName'],
  ['document_type_system', 'eqDocTypeErrSystem'],
  ['document_type_in_use', 'eqDocTypeErrInUse'],
  ['invalid_document_type', 'eqDocTypeErrGeneric'],
  ['row-level security', 'eqDocErrNotAllowed'],
  ['equipment_document_file_too_large', 'eqDocErrFileTooLarge'],
  // The bucket has no limit of its own (0313): Storage refuses only over the
  // project's global one, whose number the app does not know.
  ['Payload too large', 'eqDocErrFileStorageLimit'],
  ['exceeded the maximum allowed size', 'eqDocErrFileStorageLimit'],
  ['mime type', 'eqDocErrFileType'],
]

/** The message of a refused document action (never the raw error). */
export function equipmentDocumentErrorKey(
  error: { message?: string | null; code?: string | null; details?: string | null } | null | undefined,
  fallback: TranslationKey = 'eqDocErrGeneric',
): TranslationKey {
  const text = `${error?.message ?? ''} ${error?.details ?? ''}`
  for (const [token, key] of TOKEN_KEYS) if (text.includes(token)) return key
  if (error?.code === '42501') return 'eqDocErrNotAllowed'
  return fallback
}
