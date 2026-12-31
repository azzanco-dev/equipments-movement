import type { TranslationKey } from '@/i18n/translations'
import { supabase } from '@/lib/supabase'
import { storedFileName } from '@/lib/partyDocuments'
import {
  DOCUMENT_REQUIREMENT_SELECT,
  DOCUMENT_SUMMARY_SELECT,
  DOCUMENT_TYPE_LIST_SELECT,
  EQUIPMENT_CATEGORY_SELECT,
  EQUIPMENT_DOCUMENTS_BUCKET,
  EQUIPMENT_DOCUMENT_SELECT,
  equipmentDocumentErrorKey,
  equipmentDocumentFileError,
  equipmentDocumentPath,
  isEquipmentDocumentMime,
  type DocumentCondition,
  type DocumentExpiry,
  type DocumentRequirement,
  type DocumentRequirementRow,
  type DocumentSummary,
  type EquipmentCategory,
  type EquipmentDocument,
  type EquipmentDocumentType,
  type RegistrationVariant,
} from '@/lib/equipmentDocuments'

/**
 * The reads and writes of the equipment documents (migration 0216). RLS, the
 * row trigger and the Storage policies decide; this module keeps the order
 * that leaves no file without its row (upload the file, then write the row,
 * removing the new file when the row is refused; remove a file only after no
 * row stores its path) and throws an EquipmentDocumentError carrying the
 * message to show — never the raw error.
 */

export class EquipmentDocumentError extends Error {
  constructor(readonly key: TranslationKey) {
    super(key)
    this.name = 'EquipmentDocumentError'
  }
}

/** The message of any error thrown here (or a generic one). */
export function equipmentDocumentMessageKey(
  error: unknown,
  fallback: TranslationKey = 'eqDocErrGeneric',
): TranslationKey {
  return error instanceof EquipmentDocumentError ? error.key : fallback
}

// ---------------------------------------------------------------------------
// Types and categories
// ---------------------------------------------------------------------------

/** Every document type, in its order (a handful of rows). */
export async function fetchDocumentTypes(
  signal?: AbortSignal,
): Promise<EquipmentDocumentType[]> {
  let query = supabase
    .from('equipment_document_type_list')
    .select(DOCUMENT_TYPE_LIST_SELECT)
    .order('position', { ascending: true })
    .order('name', { ascending: true })
    .limit(200)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  return (data ?? []) as unknown as EquipmentDocumentType[]
}

/** The 14 categories (database only; read by the document types). */
export async function fetchEquipmentCategories(
  signal?: AbortSignal,
): Promise<EquipmentCategory[]> {
  let query = supabase
    .from('equipment_categories')
    .select(EQUIPMENT_CATEGORY_SELECT)
    .order('position', { ascending: true })
    .limit(100)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  return (data ?? []) as EquipmentCategory[]
}

/** The category of an equipment type by its name (null when unknown). */
export async function fetchTypeCategoryId(typeName: string): Promise<string | null> {
  const { data, error } = await supabase
    .from('equipment_types')
    .select('category_id')
    .eq('name', typeName)
    .maybeSingle()
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  return (data as { category_id: string | null } | null)?.category_id ?? null
}

export interface DocumentTypeInput {
  id: string | null
  name: string
  requirement: DocumentRequirement
  condition: DocumentCondition | null
  expiry: DocumentExpiry
  categoryIds: readonly string[]
  /** NULL keeps the stored order (a new type goes last). */
  position?: number | null
}

/** Creates (id null) or edits a type; returns its id. */
export async function saveDocumentType(input: DocumentTypeInput): Promise<string> {
  const { data, error } = await supabase.rpc('save_equipment_document_type', {
    p_id: input.id,
    p_name: input.name.trim(),
    p_requirement: input.requirement,
    p_condition: input.requirement === 'condition' ? input.condition : null,
    p_expiry: input.expiry,
    p_category_ids:
      input.requirement === 'categories' ||
      input.requirement === 'all_except_categories'
        ? [...input.categoryIds]
        : [],
    p_position: input.position ?? null,
  })
  if (error) throw new EquipmentDocumentError(equipmentDocumentErrorKey(error, 'eqDocTypeErrGeneric'))
  return data as string
}

export async function deleteDocumentType(id: string): Promise<void> {
  const { error } = await supabase.rpc('delete_equipment_document_type', { p_id: id })
  if (error) throw new EquipmentDocumentError(equipmentDocumentErrorKey(error, 'eqDocTypeErrGeneric'))
}

// ---------------------------------------------------------------------------
// A unit's documents and states
// ---------------------------------------------------------------------------

/** Every stored file of one unit (any older file of a type included), oldest first. */
export async function fetchUnitDocuments(
  equipmentId: string,
  signal?: AbortSignal,
): Promise<EquipmentDocument[]> {
  let query = supabase
    .from('equipment_documents')
    .select(EQUIPMENT_DOCUMENT_SELECT)
    .eq('equipment_id', equipmentId)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(500)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  return (data ?? []) as EquipmentDocument[]
}

/** The documents the given units need with their current file and state. */
export async function fetchRequirements(
  equipmentIds: readonly string[],
  signal?: AbortSignal,
): Promise<DocumentRequirementRow[]> {
  if (equipmentIds.length === 0) return []
  let query = supabase
    .from('equipment_document_requirements')
    .select(DOCUMENT_REQUIREMENT_SELECT)
    .in('equipment_id', [...equipmentIds])
    .order('position', { ascending: true })
    // at most nine-odd rows a unit; a list page holds at most 500 units
    .limit(Math.max(50, equipmentIds.length * 20))
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  return (data ?? []) as DocumentRequirementRow[]
}

/** The ring counts of the given units (a unit absent needs nothing). */
export async function fetchSummaries(
  equipmentIds: readonly string[],
  signal?: AbortSignal,
): Promise<Map<string, DocumentSummary>> {
  const out = new Map<string, DocumentSummary>()
  if (equipmentIds.length === 0) return out
  let query = supabase
    .from('equipment_document_summary')
    .select(DOCUMENT_SUMMARY_SELECT)
    .in('equipment_id', [...equipmentIds])
    .limit(equipmentIds.length)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentDocumentError('eqDocErrLoadFailed')
  for (const row of (data ?? []) as DocumentSummary[]) out.set(row.equipment_id, row)
  return out
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

/**
 * Removes files no row stores, with one more try after a failure; false when
 * they are still there (unreferenced, so harmless). Never throws: the row
 * was already written or deleted.
 */
async function removeObjects(paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { error } = await supabase.storage
        .from(EQUIPMENT_DOCUMENTS_BUCKET)
        .remove(paths)
      if (!error) return true
    } catch {
      // tried once more, then left behind
    }
  }
  return false
}

export interface UploadEquipmentDocumentInput {
  equipmentId: string
  /** The type, or null for an «other» document named by `title`. */
  documentTypeId: string | null
  title?: string | null
  /** The registration's kind (required for it, null for every other type). */
  variant?: RegistrationVariant | null
  issuedOn?: string | null
  expiresOn?: string | null
  file: File
  /** The limit of the type (equipmentDocumentMaxBytes); null = none. */
  maxBytes: number | null
}

/**
 * After a new file of a type is saved, its older files are deleted for good
 * (owner 2026-12-03, «كذا بتتكسد عندنا المستندات, نبغاها تنحذف»): the rows
 * first, then their files (Storage refuses a file a row still stores).
 * Only files OLDER than the saved one: of two uploads at the same moment the
 * newer one always stays. Never throws, since the new file is already saved;
 * returns how many older files could not be deleted (1 when they could not
 * even be read), and the screen says so. A row left behind goes with the next
 * renewal.
 */
async function removeOlderVersions(
  equipmentId: string,
  documentTypeId: string,
  saved: Pick<EquipmentDocument, 'id' | 'created_at'>,
): Promise<number> {
  try {
    const older = await supabase
      .from('equipment_documents')
      .select('id')
      .eq('equipment_id', equipmentId)
      .eq('document_type_id', documentTypeId)
      .neq('id', saved.id)
      .lt('created_at', saved.created_at)
      .limit(100)
    if (older.error) return 1
    const ids = ((older.data ?? []) as { id: string }[]).map((row) => row.id)
    if (ids.length === 0) return 0
    const removed = await supabase
      .from('equipment_documents')
      .delete()
      .in('id', ids)
      .select('id,storage_path')
    if (removed.error) return ids.length
    const gone = (removed.data ?? []) as { id: string; storage_path: string }[]
    const filesGone = await removeObjects(gone.map((row) => row.storage_path))
    return filesGone ? ids.length - gone.length : ids.length
  } catch {
    return 1
  }
}

/** A saved upload, with how many older files of its type were left behind. */
export type UploadedEquipmentDocument = EquipmentDocument & { olderLeft: number }

/**
 * Uploads the file and saves its row; a file of a type REPLACES the type's
 * older files, which are deleted (no history kept). Returns the saved row.
 */
export async function uploadEquipmentDocument(
  input: UploadEquipmentDocumentInput,
): Promise<UploadedEquipmentDocument> {
  const fileError = equipmentDocumentFileError(input.file, input.maxBytes)
  if (fileError || !isEquipmentDocumentMime(input.file.type))
    throw new EquipmentDocumentError(fileError ?? 'eqDocErrFileType')
  // The folder is the unit's code (0217), read now so it is the code the
  // database checks against, even when the screen holds an older one.
  const code = await supabase
    .from('equipment')
    .select('code')
    .eq('id', input.equipmentId)
    .maybeSingle()
  const equipmentCode = (code.data as { code?: unknown } | null)?.code
  if (code.error) throw new EquipmentDocumentError('eqDocErrUploadFailed')
  if (typeof equipmentCode !== 'string' || equipmentCode.trim() === '')
    throw new EquipmentDocumentError('eqDocErrNotAllowed')
  const path = equipmentDocumentPath(
    equipmentCode,
    input.file.type,
    crypto.randomUUID(),
  )
  const uploaded = await supabase.storage
    .from(EQUIPMENT_DOCUMENTS_BUCKET)
    .upload(path, input.file, { contentType: input.file.type, upsert: false })
  if (uploaded.error)
    throw new EquipmentDocumentError(equipmentDocumentErrorKey(uploaded.error, 'eqDocErrUploadFailed'))

  const { data, error } = await supabase
    .from('equipment_documents')
    .insert({
      equipment_id: input.equipmentId,
      document_type_id: input.documentTypeId,
      title: input.documentTypeId ? null : (input.title ?? '').trim(),
      variant: input.variant ?? null,
      issued_on: input.issuedOn || null,
      expires_on: input.expiresOn || null,
      storage_path: path,
      file_name: storedFileName(input.file.name),
      mime_type: input.file.type,
      size_bytes: input.file.size,
    })
    .select(EQUIPMENT_DOCUMENT_SELECT)
  const saved = (data as EquipmentDocument[] | null)?.[0]
  if (error || !saved) {
    await removeObjects([path])
    throw new EquipmentDocumentError(
      error ? equipmentDocumentErrorKey(error) : 'eqDocErrNotAllowed',
    )
  }
  const olderLeft = input.documentTypeId
    ? await removeOlderVersions(input.equipmentId, input.documentTypeId, saved)
    : 0
  return { ...saved, olderLeft }
}

export interface EquipmentDocumentPatch {
  issuedOn?: string | null
  expiresOn?: string | null
  variant?: RegistrationVariant | null
  title?: string | null
}

/** Edits the dates (and the kind / title) of a stored file; never its file. */
export async function updateEquipmentDocument(
  id: string,
  patch: EquipmentDocumentPatch,
): Promise<EquipmentDocument> {
  const row: Record<string, string | null> = {}
  if ('issuedOn' in patch) row.issued_on = patch.issuedOn || null
  if ('expiresOn' in patch) row.expires_on = patch.expiresOn || null
  if ('variant' in patch) row.variant = patch.variant ?? null
  if ('title' in patch) row.title = (patch.title ?? '').trim() || null
  const { data, error } = await supabase
    .from('equipment_documents')
    .update(row)
    .eq('id', id)
    .select(EQUIPMENT_DOCUMENT_SELECT)
  const saved = (data as EquipmentDocument[] | null)?.[0]
  if (error || !saved)
    throw new EquipmentDocumentError(error ? equipmentDocumentErrorKey(error) : 'eqDocErrNotAllowed')
  return saved
}

/** Deletes the row, then its file (allowed once no row stores the path). */
export async function deleteEquipmentDocument(
  document: Pick<EquipmentDocument, 'id' | 'storage_path'>,
): Promise<void> {
  const { data, error } = await supabase
    .from('equipment_documents')
    .delete()
    .eq('id', document.id)
    .select('id')
  if (error) throw new EquipmentDocumentError(equipmentDocumentErrorKey(error))
  if (!data || data.length === 0) throw new EquipmentDocumentError('eqDocErrNotAllowed')
  await removeObjects([document.storage_path])
}

/** A link to the file for five minutes (the bucket has no public URL). */
export async function equipmentDocumentUrl(
  document: Pick<EquipmentDocument, 'storage_path'>,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(EQUIPMENT_DOCUMENTS_BUCKET)
    .createSignedUrl(document.storage_path, 300)
  if (error || !data?.signedUrl) throw new EquipmentDocumentError('eqDocErrOpenFailed')
  return data.signedUrl
}

/** A file picked in the add page before the unit exists. */
export interface DraftEquipmentDocument {
  /** A local id for the screen. */
  key: string
  documentTypeId: string | null
  title?: string | null
  variant?: RegistrationVariant | null
  issuedOn?: string | null
  expiresOn?: string | null
  file: File
  /** The limit of the type when the file was picked; null = none. */
  maxBytes: number | null
}

/**
 * The files picked in the add page, uploaded one by one right after the unit
 * was saved (the supplier form's way, owner 2026-11-08): a failed one is
 * reported and never undoes the unit; the rest still go up.
 */
export async function uploadDraftEquipmentDocuments(
  equipmentId: string,
  drafts: readonly DraftEquipmentDocument[],
  onProgress?: (done: number) => void,
): Promise<{ uploaded: number; failed: { draft: DraftEquipmentDocument; key: TranslationKey }[] }> {
  const failed: { draft: DraftEquipmentDocument; key: TranslationKey }[] = []
  let uploaded = 0
  for (const [index, draft] of drafts.entries()) {
    try {
      await uploadEquipmentDocument({ ...draft, equipmentId })
      uploaded += 1
    } catch (error) {
      failed.push({ draft, key: equipmentDocumentMessageKey(error, 'eqDocErrUploadFailed') })
    }
    onProgress?.(index + 1)
  }
  return { uploaded, failed }
}
