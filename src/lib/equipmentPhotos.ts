import type { TranslationKey } from '@/i18n/translations'

/**
 * Equipment photos («صور المعدات», migration 0219, owner 2026-11-29): shown
 * and uploaded on the unit's page only. Pure rules and labels; the reads and
 * writes are in `equipmentPhotosData.ts`.
 */

export const EQUIPMENT_PHOTOS_BUCKET = 'equipment-photos'
export const EQUIPMENT_PHOTOS_MANAGE = 'equipment.photos.manage'
/** At most 10 photos a unit (the database refuses the 11th). */
export const EQUIPMENT_PHOTO_LIMIT = 10
/** 5 MB a photo, the bucket's own limit (0220, owner 2026-11-29). */
export const EQUIPMENT_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export const EQUIPMENT_PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type EquipmentPhotoMime = (typeof EQUIPMENT_PHOTO_MIMES)[number]
export const EQUIPMENT_PHOTO_ACCEPT = EQUIPMENT_PHOTO_MIMES.join(',')

export const EQUIPMENT_PHOTO_SELECT =
  'id,equipment_id,storage_path,file_name,mime_type,size_bytes,is_cover,uploaded_by,created_at'

export interface EquipmentPhoto {
  id: string
  equipment_id: string
  storage_path: string
  file_name: string
  mime_type: EquipmentPhotoMime
  size_bytes: number
  is_cover: boolean
  uploaded_by: string | null
  created_at: string
}

export function isEquipmentPhotoMime(value: string): value is EquipmentPhotoMime {
  return (EQUIPMENT_PHOTO_MIMES as readonly string[]).includes(value)
}

/** Why a picked file cannot go up (checked before the upload), or null. */
export function equipmentPhotoFileError(file: {
  type: string
  size: number
}): TranslationKey | null {
  if (!isEquipmentPhotoMime(file.type)) return 'eqPhotoErrType'
  if (file.size <= 0) return 'eqPhotoErrType'
  if (file.size > EQUIPMENT_PHOTO_MAX_BYTES) return 'eqPhotoErrTooLarge'
  return null
}

const EXTENSIONS: Readonly<Record<EquipmentPhotoMime, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

/** <unit code>/<uuid>.<ext>: the only shape the bucket accepts (0219). */
export function equipmentPhotoPath(
  equipmentCode: string,
  mime: EquipmentPhotoMime,
  uuid: string,
): string {
  return `${equipmentCode}/${uuid}.${EXTENSIONS[mime]}`
}

/** The cover first, then the newest. */
export function sortEquipmentPhotos<T extends Pick<EquipmentPhoto, 'is_cover' | 'created_at' | 'id'>>(
  photos: readonly T[],
): T[] {
  return [...photos].sort(
    (a, b) =>
      Number(b.is_cover) - Number(a.is_cover) ||
      Date.parse(b.created_at) - Date.parse(a.created_at) ||
      b.id.localeCompare(a.id),
  )
}

/** How many more photos the unit takes. */
export function photosLeft(count: number): number {
  return Math.max(EQUIPMENT_PHOTO_LIMIT - count, 0)
}

/** The 0219 tokens and the Storage refusals → a message key. */
const TOKEN_KEYS: readonly (readonly [string, TranslationKey])[] = [
  ['equipment_photo_limit', 'eqPhotoErrLimit'],
  ['equipment_photo_path_invalid', 'eqPhotoErrSave'],
  ['equipment_photo_identity_locked', 'eqPhotoErrSave'],
  ['equipment_photos_manage_required', 'eqPhotoErrNotAllowed'],
  ['invalid_photo', 'eqPhotoErrGone'],
  ['invalid_equipment', 'eqPhotoErrSave'],
  ['row-level security', 'eqPhotoErrNotAllowed'],
  ['Payload too large', 'eqPhotoErrTooLarge'],
  ['exceeded the maximum allowed size', 'eqPhotoErrTooLarge'],
  ['mime type', 'eqPhotoErrType'],
]

export function equipmentPhotoErrorKey(
  error: { message?: string; code?: string } | null | undefined,
  fallback: TranslationKey = 'eqPhotoErrSave',
): TranslationKey {
  const message = error?.message ?? ''
  if (error?.code === '42501') return 'eqPhotoErrNotAllowed'
  for (const [needle, key] of TOKEN_KEYS) if (message.includes(needle)) return key
  return fallback
}
