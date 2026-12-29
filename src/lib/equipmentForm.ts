import type { BadgeTone } from '@/components/ui/Badge'
import type { TranslationKey } from '@/i18n/translations'
import type {
  Equipment,
  EquipmentStatus,
  OwnershipStatus,
  RegistrationType,
} from '@/lib/types'
import {
  inferOwnershipFromCode,
  usesExternalSupplier,
} from '@/lib/equipmentOwnership'
import {
  equipmentFormSchema,
  MANUFACTURE_YEAR_MAX,
  MANUFACTURE_YEAR_MIN,
  mapDatabaseErrorToField,
  quickEquipmentFormSchema,
  validateWithSchema,
  type DatabaseFieldRule,
  type FieldErrors,
  type PostgresLikeError,
} from '@/lib/formValidation'

/** Values held by the equipment add/edit dialog. Everything is a string so the
 *  form stays controlled; `buildEquipmentPayload` converts to database types. */
export interface EquipmentFormValues {
  code: string
  type: string
  plate_number: string
  numbering_status: 'numbered' | 'unnumbered'
  /** Asset status (migration 0102; active / sold since 0125); replaces the
   *  deactivate toggle. The operational state is derived from the movements
   *  (wave 20) and is not a form field. */
  status: EquipmentStatus
  ownership_status: OwnershipStatus
  project_id: string
  lessor_id: string
  brand: string
  model: string
  /** «هل الشركة المصنعة للمركبة هي نفسها للمعدة؟» (0269, owner 2026-12-21):
   *  not stored, read as «لا» when either mounted column has a value. On
   *  «نعم» the two mounted columns are saved empty. */
  same_maker: 'yes' | 'no'
  /** «الشركة المصنعة للمعدة» / «طراز المعدة» (migration 0269), optional. */
  mounted_brand: string
  mounted_model: string
  manufacture_year: string
  chassis_number: string
  /** «الرقم التسلسلي» (migration 0264). */
  serial_number: string
  /** «رقم التسجيل - ساسو» (migration 0264). */
  saso_registration_number: string
  registration_type: string
  qr_value: string
  last_maintenance_date: string
  registration_expiry: string
  insurance_expiry: string
}

export const EMPTY_EQUIPMENT_FORM: EquipmentFormValues = {
  code: '',
  type: '',
  plate_number: '',
  numbering_status: 'numbered',
  status: 'active',
  ownership_status: 'takween',
  project_id: '',
  lessor_id: '',
  brand: '',
  model: '',
  same_maker: 'yes',
  mounted_brand: '',
  mounted_model: '',
  manufacture_year: '',
  chassis_number: '',
  serial_number: '',
  saso_registration_number: '',
  // 0218: every unit is «اشغال عامة» unless picked otherwise
  registration_type: 'heavy_equipment',
  qr_value: '',
  last_maintenance_date: '',
  registration_expiry: '',
  insurance_expiry: '',
}

/** Generated QR payload for a new equipment record. */
export function genQrValue(): string {
  return `EQ-${Date.now().toString(36).toUpperCase()}-${Math.random()
    .toString(36)
    .slice(2, 8)
    .toUpperCase()}`
}

/** Maps an existing record onto the form values. */
export function equipmentFormValues(equipment: Equipment): EquipmentFormValues {
  return {
    code: equipment.code,
    type: equipment.type,
    plate_number: equipment.plate_number ?? '',
    // «التعريف»: a unit that carries a plate is «رقم لوحة» whatever its
    // stored numbering (some quick-created units hold a plate under
    // 'unnumbered'); saving them as «رقم الهيكل» would drop the plate.
    numbering_status: equipment.plate_number
      ? 'numbered'
      : (equipment.numbering_status ?? 'numbered'),
    status: equipment.status ?? 'active',
    ownership_status: equipment.ownership_status,
    project_id: equipment.project_id ?? '',
    lessor_id: equipment.lessor_id ?? '',
    brand: equipment.brand ?? '',
    model: equipment.model ?? '',
    same_maker:
      equipment.mounted_brand || equipment.mounted_model ? 'no' : 'yes',
    mounted_brand: equipment.mounted_brand ?? '',
    mounted_model: equipment.mounted_model ?? '',
    manufacture_year: equipment.manufacture_year?.toString() ?? '',
    chassis_number: equipment.chassis_number ?? '',
    serial_number: equipment.serial_number ?? '',
    saso_registration_number: equipment.saso_registration_number ?? '',
    registration_type: equipment.registration_type ?? 'heavy_equipment',
    qr_value: equipment.qr_value,
    last_maintenance_date: equipment.last_maintenance_date ?? '',
    registration_expiry: equipment.registration_expiry ?? '',
    insurance_expiry: equipment.insurance_expiry ?? '',
  }
}

/**
 * The code prefix only *suggests* the owner (TK is Takween, otherwise external
 * supplier); the database fields stay the source of truth. Any owner other
 * than "Other Owner" clears `lessor_id`.
 */
export function applyEquipmentCode(
  form: EquipmentFormValues,
  code: string,
): EquipmentFormValues {
  const inferred = inferOwnershipFromCode(code)
  if (!inferred) return { ...form, code }
  return {
    ...form,
    code,
    ownership_status: inferred,
    lessor_id: usesExternalSupplier(inferred) ? form.lessor_id : '',
  }
}

/** Owner selected by hand; same lessor rule as `applyEquipmentCode`. */
export function applyOwnershipStatus(
  form: EquipmentFormValues,
  ownership_status: OwnershipStatus,
): EquipmentFormValues {
  return {
    ...form,
    ownership_status,
    lessor_id: usesExternalSupplier(ownership_status) ? form.lessor_id : '',
  }
}

/** The order the fields appear in, used to focus the first invalid one. */
export const EQUIPMENT_FIELD_ORDER = [
  'code',
  'type',
  'numbering_status',
  'chassis_number',
  'plate_number',
  'manufacture_year',
  'serial_number',
  'saso_registration_number',
  'status',
  'project_id',
  'lessor_id',
] as const

export { MANUFACTURE_YEAR_MAX, MANUFACTURE_YEAR_MIN }

/**
 * Per-field messages: the code and type (`NOT NULL`), the plate of a «رقم
 * لوحة» unit, the chassis of a «رقم الهيكل» unit (0265), the optional
 * manufacture year in the range the Excel import accepts, and the length of
 * the serial and SASO numbers (0264).
 */
export function validateEquipmentForm(
  form: EquipmentFormValues,
): FieldErrors<EquipmentFormValues> {
  return validateWithSchema(equipmentFormSchema, form)
}

/** Values held by the inline quick-create equipment panel. */
export interface QuickEquipmentFormValues {
  plate: string
  chassis: string
  identifierType: 'plate' | 'chassis'
  code: string
  type: string
  lessorId: string
  numberingStatus: 'numbered' | 'unnumbered'
}

export const QUICK_EQUIPMENT_FIELD_ORDER = [
  'code',
  'plate',
  'chassis',
  'type',
  'lessorId',
] as const

/**
 * The same checks the movement form ran before saving a quick-created record,
 * reported per field: the workshop panel asks for a code (when numbered) and
 * a plate, the foreman panel for a plate or a chassis number plus the type
 * and the external supplier.
 */
export function validateQuickEquipmentForm(
  form: QuickEquipmentFormValues,
  workshopMode: boolean,
): FieldErrors<QuickEquipmentFormValues> {
  return validateWithSchema(quickEquipmentFormSchema(workshopMode), form)
}

/**
 * Database rejections of an equipment save, by field. Raised tokens come from
 * `admin_change_equipment_code` and the history trigger (0114), the plate
 * parsing trigger (0077), and the workshop quick create (0109); `equipment` is
 * unique on the code, the QR value, and the plate parts; its plate parts are
 * checked; and the type, project, and supplier are foreign keys.
 */
export const EQUIPMENT_DATABASE_RULES: readonly DatabaseFieldRule<EquipmentFormValues>[] =
  [
    {
      on: 'raised',
      match: 'equipment_code_previously_used',
      field: 'code',
      key: 'equipmentCodePreviouslyUsed',
    },
    {
      on: 'raised',
      match: 'equipment_code_required',
      field: 'code',
      key: 'equipmentCodeRequired',
    },
    // 0134: the BEFORE UPDATE OF code trigger refuses a code change without
    // equipment.change_code (SQLSTATE 42501) on every write path.
    {
      on: 'raised',
      match: 'equipment_code_change_not_allowed',
      field: 'code',
      key: 'equipmentCodeChangeForbidden',
    },
    {
      on: 'raised',
      match: 'invalid_plate_number',
      field: 'plate_number',
      key: 'plateNumberInvalid',
    },
    // 0265: «رقم الهيكل» needs the chassis number.
    {
      on: 'raised',
      match: 'equipment_chassis_required',
      field: 'chassis_number',
      key: 'chassisNumberRequired',
    },
    // 0264: the serial and SASO numbers fit 60 characters.
    {
      on: 'check',
      match: 'equipment_serial_number_check',
      field: 'serial_number',
      key: 'equipmentNumberTooLong',
    },
    {
      on: 'check',
      match: 'equipment_saso_registration_number_check',
      field: 'saso_registration_number',
      key: 'equipmentNumberTooLong',
    },
    // 0163: «منتهية» is for supplier units only, and never while inside.
    {
      on: 'check',
      match: 'equipment_rental_ended_external_check',
      field: 'status',
      key: 'equipmentRentalEndedExternalOnly',
    },
    {
      on: 'raised',
      match: 'equipment_inside_cannot_end',
      field: 'status',
      key: 'equipmentInsideCannotEnd',
    },
    // 0135: the table check on the code format (letters, digits, space, _
    // and -, at most 30 characters) applies to every write path.
    {
      on: 'check',
      match: 'equipment_code_format_check',
      field: 'code',
      key: 'equipmentCodeInvalid',
    },
    {
      on: 'unique',
      match: 'equipment_plate',
      field: 'plate_number',
      key: 'plateNumberExists',
    },
    {
      on: 'unique',
      match: 'equipment_qr_value',
      field: 'qr_value',
      key: 'qrValueExists',
    },
    {
      on: 'unique',
      match: 'equipment_code',
      field: 'code',
      key: 'equipmentCodeExists',
    },
    {
      on: 'check',
      match: 'equipment_plate',
      field: 'plate_number',
      key: 'plateNumberInvalid',
    },
    {
      on: 'foreignKey',
      match: 'equipment_type_fkey',
      field: 'type',
      key: 'equipmentTypeNotFound',
    },
    {
      on: 'foreignKey',
      match: 'project_id',
      field: 'project_id',
      key: 'projectNotFound',
    },
    {
      on: 'foreignKey',
      match: 'lessor_id',
      field: 'lessor_id',
      key: 'lessorNotFound',
    },
    {
      on: 'notNull',
      match: '"code"',
      field: 'code',
      key: 'equipmentCodeRequired',
    },
    {
      on: 'notNull',
      match: '"type"',
      field: 'type',
      key: 'equipmentTypeRequired',
    },
  ]

export function equipmentSaveFieldErrors(
  error: PostgresLikeError | null | undefined,
): FieldErrors<EquipmentFormValues> | null {
  return mapDatabaseErrorToField(error, EQUIPMENT_DATABASE_RULES)
}

/**
 * Database rejections of a quick-created unit (migration 0109): the workshop
 * RPC raises the code tokens (still in their older spaced wording), the
 * foreman RPC checks the type and the supplier, and the table rules apply to
 * the row either inserts.
 */
export const QUICK_EQUIPMENT_DATABASE_RULES: readonly DatabaseFieldRule<QuickEquipmentFormValues>[] =
  [
    {
      on: 'raised',
      match: 'equipment_code_previously_used',
      field: 'code',
      key: 'equipmentCodePreviouslyUsed',
    },
    {
      on: 'raised',
      match: 'duplicate equipment code',
      field: 'code',
      key: 'equipmentCodeExists',
    },
    {
      on: 'raised',
      match: 'equipment code required',
      field: 'code',
      key: 'equipmentCodeRequired',
    },
    // 0135: the workshop RPC refuses a code outside the format rule (token
    // invalid_equipment_code, 22023); the table check is the same rule.
    {
      on: 'raised',
      match: 'invalid_equipment_code',
      field: 'code',
      key: 'equipmentCodeInvalid',
    },
    {
      on: 'check',
      match: 'equipment_code_format_check',
      field: 'code',
      key: 'equipmentCodeInvalid',
    },
    {
      on: 'raised',
      match: 'invalid_plate_number',
      field: 'plate',
      key: 'plateNumberInvalid',
    },
    {
      on: 'raised',
      match: 'invalid_equipment_type',
      field: 'type',
      key: 'equipmentTypeNotFound',
    },
    {
      on: 'raised',
      match: 'invalid_lessor',
      field: 'lessorId',
      key: 'lessorNotFound',
    },
    {
      on: 'unique',
      match: 'equipment_plate',
      field: 'plate',
      key: 'plateNumberExists',
    },
    {
      on: 'unique',
      match: 'equipment_code',
      field: 'code',
      key: 'equipmentCodeExists',
    },
    {
      on: 'check',
      match: 'equipment_plate',
      field: 'plate',
      key: 'plateNumberInvalid',
    },
  ]

export function quickEquipmentSaveFieldErrors(
  error: PostgresLikeError | null | undefined,
): FieldErrors<QuickEquipmentFormValues> | null {
  return mapDatabaseErrorToField(error, QUICK_EQUIPMENT_DATABASE_RULES)
}

/** Insert/update payload for the `equipment` table. */
export function buildEquipmentPayload(form: EquipmentFormValues) {
  return {
    code: form.code,
    type: form.type,
    plate_number:
      form.numbering_status === 'numbered' ? form.plate_number || null : null,
    numbering_status: form.numbering_status,
    status: form.status,
    // The status replaced the activate/deactivate toggle, so the form is now
    // the only place `is_active` is set: it mirrors the status. The database
    // trigger from 0102 forces `is_active = false` for any non-active status
    // but never turns it back on, so restoring a record to «نشطة» has to send
    // this explicitly.
    is_active: form.status === 'active',
    ownership_status: form.ownership_status,
    project_id: form.project_id || null,
    lessor_id: usesExternalSupplier(form.ownership_status)
      ? form.lessor_id || null
      : null,
    brand: form.brand || null,
    model: form.model || null,
    // 0269: on «نعم» the equipment's own maker and model are the vehicle's,
    // so the two mounted columns are cleared; on «لا» left empty is NULL.
    mounted_brand:
      form.same_maker === 'no' ? form.mounted_brand.trim() || null : null,
    mounted_model:
      form.same_maker === 'no' ? form.mounted_model.trim() || null : null,
    manufacture_year: form.manufacture_year
      ? parseInt(form.manufacture_year)
      : null,
    chassis_number: form.chassis_number.trim() || null,
    serial_number: form.serial_number.trim() || null,
    saso_registration_number: form.saso_registration_number.trim() || null,
    registration_type: (form.registration_type ||
      null) as RegistrationType | null,
    qr_value: form.qr_value,
    last_maintenance_date: form.last_maintenance_date || null,
    registration_expiry: form.registration_expiry || null,
    insurance_expiry: form.insurance_expiry || null,
    // EM-236: the completeness flag is retired from the UI (not sent; the
    // column keeps its database default and stays unused).
  }
}

/**
 * The fields the add / edit PAGES do not show (approved in Figma 2026-11-28:
 * «المكان يجي من الحركات، والتواريخ من المستندات»). An edit never sends
 * them, so their stored values stay as they are; a new unit leaves them
 * empty.
 */
export const EQUIPMENT_PAGE_HIDDEN_FIELDS = [
  'project_id',
  'last_maintenance_date',
  'registration_expiry',
  'insurance_expiry',
] as const

/** The payload of the add / edit pages: `buildEquipmentPayload` without the
 *  hidden fields on an edit. */
export function buildEquipmentPagePayload(
  form: EquipmentFormValues,
  isNew: boolean,
): Partial<ReturnType<typeof buildEquipmentPayload>> {
  const payload: Partial<ReturnType<typeof buildEquipmentPayload>> =
    buildEquipmentPayload(form)
  if (!isNew)
    for (const field of EQUIPMENT_PAGE_HIDDEN_FIELDS) delete payload[field]
  return payload
}

/** Badge tone plus the translation key of its label. */
export interface BadgeDescriptor {
  tone: BadgeTone
  key: TranslationKey
}

/**
 * Single mapping from an equipment flag to a shared `Badge`. Keeping it here
 * (instead of ad hoc colors in the table) is what AGENTS.md asks for: green
 * for success, amber for warnings, red only for errors.
 */
export function ownershipBadge(status: OwnershipStatus): BadgeDescriptor {
  if (status === 'alazani') return { tone: 'neutral', key: 'ownershipAlazani' }
  if (status === 'takween') return { tone: 'neutral', key: 'adminHomeOwnerTakween' }
  if (status === 'third_party_f')
    return { tone: 'neutral', key: 'ownershipThirdPartyF' }
  if (status === 'third_party_partnership_b')
    return { tone: 'neutral', key: 'ownershipThirdPartyPartnershipB' }
  return { tone: 'neutral', key: 'ownershipExternalSupplier' }
}

/** The asset status values (migration 0125; 0163 added `rental_ended`), in
 *  the order the form and the filter list them. */
export const EQUIPMENT_STATUSES: readonly EquipmentStatus[] = [
  'active',
  'sold',
  'rental_ended',
] as const

const EQUIPMENT_STATUS_KEYS: Record<EquipmentStatus, TranslationKey> = {
  active: 'equipmentStatusActive',
  sold: 'equipmentStatusSold',
  rental_ended: 'equipmentStatusRentalEnded',
}

/**
 * The statuses the form offers for an owner (owner 2026-10-29): «منتهية» is
 * for «مالك اخر» units only, as the database check
 * `equipment_rental_ended_external_check` enforces.
 */
export function equipmentStatusesFor(
  ownership: OwnershipStatus | null | undefined,
): readonly EquipmentStatus[] {
  return ownership === 'external_supplier'
    ? EQUIPMENT_STATUSES
    : EQUIPMENT_STATUSES.filter((status) => status !== 'rental_ended')
}

/** Translation key for a status, falling back to `active` (the column default)
 *  for a row read before migration 0102 or by a select that omits it. */
export function equipmentStatusKey(
  status: EquipmentStatus | null | undefined,
): TranslationKey {
  return (
    EQUIPMENT_STATUS_KEYS[status ?? 'active'] ?? EQUIPMENT_STATUS_KEYS.active
  )
}

/**
 * Only `active` is a fleet state, so it is the only one shown as success;
 * sold is a fact, not a failure, so it stays neutral
 * rather than red, which AGENTS.md reserves for errors and destructive
 * actions.
 */
export function equipmentStatusBadge(
  status: EquipmentStatus | null | undefined,
): BadgeDescriptor {
  const resolved = status ?? 'active'
  return {
    tone: resolved === 'active' ? 'success' : 'neutral',
    key: equipmentStatusKey(resolved),
  }
}

/** A row counts as part of the fleet only when both flags agree, exactly like
 *  the `is_active AND status = 'active'` predicate migration 0102 uses. */
export function isFleetEquipment(
  equipment: Pick<Equipment, 'is_active' | 'status'>,
): boolean {
  return equipment.is_active && (equipment.status ?? 'active') === 'active'
}
