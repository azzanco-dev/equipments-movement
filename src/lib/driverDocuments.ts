import type { TranslationKey } from '@/i18n/translations'

/**
 * The documents of a driver (owner 2026-12-29, migration 0309): pure rules
 * only — the file limits of the bucket, the storage path, the current file of
 * each kind and the database error → message mapping. The kinds themselves
 * are rows of `driver_document_kinds`.
 */

export interface DriverDocumentKind {
  id: string
  key: string
  name_ar: string
  name_en: string
  position: number
}

/** A stored file (one row of `driver_documents`). */
export interface DriverDocument {
  id: string
  driver_id: string
  kind_id: string
  storage_path: string
  file_name: string
  mime_type: string
  size_bytes: number
  created_at: string
}

export const DRIVER_DOCUMENTS_VIEW = 'drivers.documents.view'
export const DRIVER_DOCUMENTS_MANAGE = 'drivers.documents.manage'

export const DRIVER_DOCUMENTS_BUCKET = 'driver-documents'
export const DRIVER_DOCUMENT_MAX_BYTES = 10 * 1024 * 1024

const EXTENSIONS = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
} as const

export type DriverDocumentMime = keyof typeof EXTENSIONS
export const DRIVER_DOCUMENT_ACCEPT = Object.keys(EXTENSIONS).join(',')

export const DRIVER_DOCUMENT_KIND_SELECT = 'id,key,name_ar,name_en,position'
export const DRIVER_DOCUMENT_SELECT =
  'id,driver_id,kind_id,storage_path,file_name,mime_type,size_bytes,created_at'

export function isDriverDocumentMime(type: string): type is DriverDocumentMime {
  return Object.prototype.hasOwnProperty.call(EXTENSIONS, type)
}

/** Why a picked file cannot be uploaded, or null. */
export function driverDocumentFileError(file: {
  type: string
  size: number
}): TranslationKey | null {
  if (!isDriverDocumentMime(file.type)) return 'driverDocErrFileType'
  if (file.size <= 0) return 'driverDocErrFileEmpty'
  if (file.size > DRIVER_DOCUMENT_MAX_BYTES) return 'driverDocErrFileTooLarge'
  return null
}

/** The object path the 0309 policies accept: <driver id>/<uuid>.<ext>. */
export function driverDocumentPath(
  driverId: string,
  mime: DriverDocumentMime,
  uuid: string,
): string {
  return `${driverId}/${uuid}.${EXTENSIONS[mime]}`
}

export function isImageDriverDocument(doc: Pick<DriverDocument, 'mime_type'>): boolean {
  return doc.mime_type.startsWith('image/')
}

export function driverDocumentKindName(
  kind: Pick<DriverDocumentKind, 'name_ar' | 'name_en'>,
  language: string,
): string {
  return language === 'en' ? kind.name_en : kind.name_ar
}

/**
 * The current file of each kind. `documents` come newest first; an older file
 * that could not be removed after a replacement is never shown.
 */
export function currentDriverDocuments(
  documents: readonly DriverDocument[],
): Map<string, DriverDocument> {
  const current = new Map<string, DriverDocument>()
  for (const document of documents)
    if (!current.has(document.kind_id)) current.set(document.kind_id, document)
  return current
}

const TOKEN_KEYS: ReadonlyArray<[string, TranslationKey]> = [
  ['row-level security', 'driverDocErrNotAllowed'],
  ['driver_documents_driver_id_fkey', 'driverDocErrDriverGone'],
  ['driver_documents_size_bytes_check', 'driverDocErrFileTooLarge'],
  ['Payload too large', 'driverDocErrFileTooLarge'],
  ['exceeded the maximum allowed size', 'driverDocErrFileTooLarge'],
  ['driver_documents_mime_type_check', 'driverDocErrFileType'],
  ['mime type', 'driverDocErrFileType'],
]

/** The message of a refused document action (never the raw error). */
export function driverDocumentErrorKey(
  error: { message?: string | null; code?: string | null } | null | undefined,
  fallback: TranslationKey,
): TranslationKey {
  const text = error?.message ?? ''
  for (const [token, key] of TOKEN_KEYS) if (text.includes(token)) return key
  if (error?.code === '42501') return 'driverDocErrNotAllowed'
  return fallback
}
