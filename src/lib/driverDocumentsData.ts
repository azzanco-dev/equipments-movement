import type { TranslationKey } from '@/i18n/translations'
import { supabase } from '@/lib/supabase'
import { unwrapRows } from '@/lib/supabaseResult'
import { storedFileName } from '@/lib/partyDocuments'
import {
  DRIVER_DOCUMENTS_BUCKET,
  DRIVER_DOCUMENT_KIND_SELECT,
  DRIVER_DOCUMENT_SELECT,
  driverDocumentErrorKey,
  driverDocumentFileError,
  driverDocumentPath,
  isDriverDocumentMime,
  type DriverDocument,
  type DriverDocumentKind,
} from '@/lib/driverDocuments'

/**
 * The reads and writes of the driver documents (migration 0309), in the order
 * of the equipment documents: upload the file, then write its row (removing
 * the new file when the row is refused), and remove a file only after no row
 * stores its path. RLS and the Storage policies decide; a refused write
 * throws a DriverDocumentError carrying the message to show, never the raw
 * error.
 */

export class DriverDocumentError extends Error {
  constructor(readonly key: TranslationKey) {
    super(key)
    this.name = 'DriverDocumentError'
  }
}

/** The message of any error thrown here (or the given one). */
export function driverDocumentMessageKey(
  error: unknown,
  fallback: TranslationKey,
): TranslationKey {
  return error instanceof DriverDocumentError ? error.key : fallback
}

/** The kinds, in the order of the card. Throws on a failed query. */
export async function fetchDriverDocumentKinds(
  signal: AbortSignal,
): Promise<DriverDocumentKind[]> {
  return unwrapRows<DriverDocumentKind>(
    await supabase
      .from('driver_document_kinds')
      .select(DRIVER_DOCUMENT_KIND_SELECT)
      .order('position', { ascending: true })
      .order('id', { ascending: true })
      .limit(100)
      .abortSignal(signal),
  )
}

/** Every stored file of one driver, newest first. Throws on a failed query. */
export async function fetchDriverDocuments(
  driverId: string,
  signal: AbortSignal,
): Promise<DriverDocument[]> {
  return unwrapRows<DriverDocument>(
    await supabase
      .from('driver_documents')
      .select(DRIVER_DOCUMENT_SELECT)
      .eq('driver_id', driverId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(200)
      .abortSignal(signal),
  )
}

/**
 * Removes files no row stores, with one more try after a failure; false when
 * any may still be there. Storage answers a removal its policy refused with
 * no error and fewer files, so the answer is counted. Never throws: the row
 * was already written or deleted.
 */
async function removeObjects(paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const { data, error } = await supabase.storage
        .from(DRIVER_DOCUMENTS_BUCKET)
        .remove(paths)
      if (!error) return (data ?? []).length >= paths.length
    } catch {
      // tried once more, then left behind
    }
  }
  return false
}

/**
 * After a new file of a kind is saved, the older ones are deleted for good:
 * the rows first, then their files. Only files OLDER than the saved one: of
 * two uploads at the same moment the newer one always stays. Never throws,
 * since the new file is already saved; false when something was left behind,
 * and the screen says so.
 */
async function removeOlderFiles(saved: DriverDocument): Promise<boolean> {
  try {
    const older = await supabase
      .from('driver_documents')
      .select('id')
      .eq('driver_id', saved.driver_id)
      .eq('kind_id', saved.kind_id)
      .neq('id', saved.id)
      .lt('created_at', saved.created_at)
      .limit(100)
    if (older.error) return false
    const ids = ((older.data ?? []) as { id: string }[]).map((row) => row.id)
    if (ids.length === 0) return true
    const removed = await supabase
      .from('driver_documents')
      .delete()
      .in('id', ids)
      .select('storage_path')
    if (removed.error) return false
    const gone = (removed.data ?? []) as { storage_path: string }[]
    const filesGone = await removeObjects(gone.map((row) => row.storage_path))
    return filesGone && gone.length === ids.length
  } catch {
    return false
  }
}

/** Uploads a file; it REPLACES the kind's older one. `olderRemoved` is false
 *  when the new file is saved but the older one could not be deleted. */
export async function uploadDriverDocument(input: {
  driverId: string
  kindId: string
  file: File
}): Promise<{ document: DriverDocument; olderRemoved: boolean }> {
  const { driverId, kindId, file } = input
  const fileError = driverDocumentFileError(file)
  if (fileError || !isDriverDocumentMime(file.type))
    throw new DriverDocumentError(fileError ?? 'driverDocErrFileType')

  const path = driverDocumentPath(driverId, file.type, crypto.randomUUID())
  const uploaded = await supabase.storage
    .from(DRIVER_DOCUMENTS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploaded.error)
    throw new DriverDocumentError(
      driverDocumentErrorKey(uploaded.error, 'driverDocErrUploadFailed'),
    )

  const { data, error } = await supabase
    .from('driver_documents')
    .insert({
      driver_id: driverId,
      kind_id: kindId,
      storage_path: path,
      file_name: storedFileName(file.name),
      mime_type: file.type,
      size_bytes: file.size,
    })
    .select(DRIVER_DOCUMENT_SELECT)
  const document = (data as DriverDocument[] | null)?.[0]
  if (error || !document) {
    await removeObjects([path])
    throw new DriverDocumentError(
      error
        ? driverDocumentErrorKey(error, 'driverDocErrUploadFailed')
        : 'driverDocErrNotAllowed',
    )
  }
  return { document, olderRemoved: await removeOlderFiles(document) }
}

/**
 * Deletes the shown file, and any older file of its kind a replacement left
 * behind (it would come back as the current one). A newer file someone else
 * uploaded meanwhile stays. Returns false when the rows are gone but a file
 * is still in Storage.
 */
export async function deleteDriverDocument(
  document: Pick<DriverDocument, 'driver_id' | 'kind_id' | 'created_at'>,
): Promise<boolean> {
  const { data, error } = await supabase
    .from('driver_documents')
    .delete()
    .eq('driver_id', document.driver_id)
    .eq('kind_id', document.kind_id)
    .lte('created_at', document.created_at)
    .select('storage_path')
  if (error)
    throw new DriverDocumentError(driverDocumentErrorKey(error, 'driverDocErrDeleteFailed'))
  const gone = (data ?? []) as { storage_path: string }[]
  // A delete RLS refused and a file already replaced both match no row.
  if (gone.length === 0) throw new DriverDocumentError('driverDocErrDeleteNone')
  return removeObjects(gone.map((row) => row.storage_path))
}

/** A link to the file for five minutes (the bucket has no public URL). */
export async function driverDocumentUrl(
  document: Pick<DriverDocument, 'storage_path'>,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(DRIVER_DOCUMENTS_BUCKET)
    .createSignedUrl(document.storage_path, 300)
  if (error || !data?.signedUrl) throw new DriverDocumentError('driverDocErrOpenFailed')
  return data.signedUrl
}
