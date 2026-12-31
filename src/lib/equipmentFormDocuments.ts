import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENT_CONDITION_SHORT_KEYS,
  isSupplierUnit,
  requiredDocumentTypes,
  type EquipmentDocumentType,
  type RegistrationVariant,
} from '@/lib/equipmentDocuments'
import type { DraftEquipmentDocument } from '@/lib/equipmentDocumentsData'

/**
 * The «المستندات» card of the equipment ADD page (approved in Figma
 * 2026-11-28): the documents the unit being added will need, live from the
 * type's category, the registration type and the registration kind picked
 * for the first document — the rules of `requiredDocumentTypes`, which
 * mirror the view equipment_document_requirements. Pure.
 */

export type FormDocumentType = Pick<
  EquipmentDocumentType,
  | 'id'
  | 'key'
  | 'name'
  | 'requirement'
  | 'condition'
  | 'expiry'
  | 'position'
  | 'category_ids'
  | 'category_names'
  | 'max_file_bytes'
>

export interface FormDocumentUnit {
  ownership_status: string
  /** The category of the chosen type (null while none or unknown). */
  category_id: string | null
  registration_type: string
}

export interface FormDocumentRow {
  type: FormDocumentType
  /** Required now (false: a picked file of a type no longer required). */
  required: boolean
  draft: DraftEquipmentDocument | null
}

/** The registration kind of the picked registration file, if any. */
export function draftRegistrationVariant(
  types: readonly FormDocumentType[],
  drafts: ReadonlyMap<string, DraftEquipmentDocument>,
): RegistrationVariant | null {
  const registration = types.find((type) => type.key === 'registration')
  return registration ? (drafts.get(registration.id)?.variant ?? null) : null
}

/**
 * The rows of the card: every required type in its order, then any type
 * that is no longer required but already has a picked file (it is still
 * uploaded; the database decides). A unit of «مالك اخر» needs none.
 */
export function addPageDocumentRows(
  types: readonly FormDocumentType[],
  unit: FormDocumentUnit,
  drafts: ReadonlyMap<string, DraftEquipmentDocument>,
): FormDocumentRow[] {
  if (isSupplierUnit(unit.ownership_status)) return []
  const required = requiredDocumentTypes(types, {
    ownership_status: unit.ownership_status,
    category_id: unit.category_id,
    registration_type: unit.registration_type || null,
    registration_variant: draftRegistrationVariant(types, drafts),
  })
  const ids = new Set(required.map((type) => type.id))
  const rows: FormDocumentRow[] = required.map((type) => ({
    type,
    required: true,
    draft: drafts.get(type.id) ?? null,
  }))
  for (const type of [...types].sort((a, b) => a.position - b.position))
    if (!ids.has(type.id) && drafts.has(type.id))
      rows.push({ type, required: false, draft: drafts.get(type.id) ?? null })
  return rows
}

/** The muted line under a document's name: what it asks for. */
export function documentHintKey(
  type: Pick<FormDocumentType, 'expiry'>,
): TranslationKey {
  if (type.expiry === 'required') return 'eqFormDocHintExpiry'
  if (type.expiry === 'optional') return 'eqFormDocHintOptionalExpiry'
  return 'eqFormDocHintNoExpiry'
}

/** Why a document is asked for when it is not for every unit. */
export type DocumentReason =
  | { tone: 'info'; key: TranslationKey; names: string }
  | { tone: 'warning'; key: TranslationKey; names: null }

export function documentReason(
  type: Pick<FormDocumentType, 'requirement' | 'condition' | 'category_names'>,
): DocumentReason | null {
  if (type.requirement === 'categories')
    return {
      tone: 'info',
      key: 'eqDocCategoryLabel',
      names: type.category_names.join('، '),
    }
  if (type.requirement === 'all_except_categories')
    return {
      tone: 'info',
      key: 'eqDocExceptLabel',
      names: type.category_names.join('، '),
    }
  if (type.requirement === 'condition' && type.condition)
    return {
      tone: 'warning',
      key: DOCUMENT_CONDITION_SHORT_KEYS[type.condition],
      names: null,
    }
  return null
}

/**
 * The files to upload after the unit is saved, in the card's order (the
 * typed ones by their row, then the «other» ones as picked). Nothing for a
 * unit of «مالك اخر» (the database refuses them).
 */
export function draftsToUpload(
  rows: readonly FormDocumentRow[],
  others: readonly DraftEquipmentDocument[],
  ownership: string,
): DraftEquipmentDocument[] {
  if (isSupplierUnit(ownership)) return []
  return [
    ...rows.flatMap((row) => (row.draft ? [row.draft] : [])),
    ...others,
  ]
}

/** The name of a picked file's document, for the «failed» list. */
export function draftDocumentName(
  draft: Pick<DraftEquipmentDocument, 'documentTypeId' | 'title'>,
  types: readonly Pick<FormDocumentType, 'id' | 'name'>[],
): string {
  if (!draft.documentTypeId) return (draft.title ?? '').trim()
  return types.find((type) => type.id === draft.documentTypeId)?.name ?? ''
}
