import type { TranslationKey } from '@/i18n/translations'

/**
 * Equipment photos («صور المعدات», migration 0219, owner 2026-11-29): shown
 * and uploaded on the unit's page only. Since 0272 (owner 2026-12-21) a unit
 * has named slots (nine since 0301), one photo each and none required, beside at most
 * five unnamed photos («صور اخرى»); the front photo is the main one. Pure
 * rules and labels; the reads and writes are in `equipmentPhotosData.ts`.
 */

export const EQUIPMENT_PHOTOS_BUCKET = 'equipment-photos'
export const EQUIPMENT_PHOTOS_MANAGE = 'equipment.photos.manage'
/** At most 5 unnamed photos a unit («صور اخرى», 0272; the named slots are
 *  outside it; the database refuses the 6th). */
export const EQUIPMENT_PHOTO_LIMIT = 5
/** 10 MB a photo, the bucket's own limit (0272, owner 2026-12-21; 0220 had 5). */
export const EQUIPMENT_PHOTO_MAX_BYTES = 10 * 1024 * 1024
export const EQUIPMENT_PHOTO_MIMES = ['image/jpeg', 'image/png', 'image/webp'] as const
export type EquipmentPhotoMime = (typeof EQUIPMENT_PHOTO_MIMES)[number]
export const EQUIPMENT_PHOTO_ACCEPT = EQUIPMENT_PHOTO_MIMES.join(',')

export const EQUIPMENT_PHOTO_SELECT =
  'id,equipment_id,storage_path,file_name,mime_type,size_bytes,is_cover,photo_kind,uploaded_by,created_at'

/** The named slots in the owner's order (0272): «صورة من جهة اليمين,
 *  واليسار وامام وخلف, وصورة اللوحة المعدنية (بليته), وصورة لرقم الهيكل,
 *  وصورة للطبلون, وصورة لعداد ساعات التشغيل». Owner 2026-12-27: `plate` is
 *  shown as «بليتة المعدة», `chassis` as «بليتة الغمارة» (the stored values
 *  keep their names), and a ninth slot `chassis_frame`, «صورة الهيكل
 *  (الشاصي)», follows them (migration 0301). */
export const EQUIPMENT_PHOTO_KINDS = [
  'right',
  'left',
  'front',
  'back',
  'plate',
  'chassis',
  'chassis_frame',
  'dashboard',
  'hour_meter',
] as const
export type EquipmentPhotoKind = (typeof EQUIPMENT_PHOTO_KINDS)[number]
/** The main photo's slot («من الامام الاساسية»). */
export const EQUIPMENT_FRONT_KIND: EquipmentPhotoKind = 'front'

export const EQUIPMENT_PHOTO_KIND_LABEL: Readonly<Record<EquipmentPhotoKind, TranslationKey>> = {
  right: 'eqPhotoKindRight',
  left: 'eqPhotoKindLeft',
  front: 'eqPhotoKindFront',
  back: 'eqPhotoKindBack',
  plate: 'eqPhotoKindPlate',
  chassis: 'eqPhotoKindChassis',
  chassis_frame: 'eqPhotoKindChassisFrame',
  dashboard: 'eqPhotoKindDashboard',
  hour_meter: 'eqPhotoKindHourMeter',
}

export function isEquipmentPhotoKind(value: unknown): value is EquipmentPhotoKind {
  return (EQUIPMENT_PHOTO_KINDS as readonly unknown[]).includes(value)
}

export interface EquipmentPhoto {
  id: string
  equipment_id: string
  storage_path: string
  file_name: string
  mime_type: EquipmentPhotoMime
  size_bytes: number
  is_cover: boolean
  /** The named slot (0272), or null for «صور اخرى». */
  photo_kind: EquipmentPhotoKind | null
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

/** How many more unnamed photos the unit takes («صور اخرى»). */
export function photosLeft(count: number): number {
  return Math.max(EQUIPMENT_PHOTO_LIMIT - count, 0)
}

/** The photos by slot and the unnamed ones (the cover first, then the
 *  newest, as `sortEquipmentPhotos`). A kind the screen does not know is
 *  shown with the unnamed photos rather than lost. */
export function splitEquipmentPhotos<T extends Pick<EquipmentPhoto, 'photo_kind' | 'is_cover' | 'created_at' | 'id'>>(
  photos: readonly T[],
): { slots: Record<EquipmentPhotoKind, T | null>; others: T[] } {
  const slots = Object.fromEntries(EQUIPMENT_PHOTO_KINDS.map((kind) => [kind, null])) as Record<
    EquipmentPhotoKind,
    T | null
  >
  const others: T[] = []
  for (const photo of sortEquipmentPhotos(photos)) {
    const kind = photo.photo_kind
    if (isEquipmentPhotoKind(kind) && !slots[kind]) slots[kind] = photo
    else others.push(photo)
  }
  return { slots, others }
}

/** The 0219 tokens and the Storage refusals → a message key. */
const TOKEN_KEYS: readonly (readonly [string, TranslationKey])[] = [
  ['equipment_photo_limit', 'eqPhotoErrLimit'],
  ['equipment_photo_kind_taken', 'eqPhotoErrKindTaken'],
  ['equipment_photos_one_kind', 'eqPhotoErrKindTaken'],
  ['equipment_photo_cover_front', 'eqPhotoErrCoverFront'],
  ['invalid_photo_kind', 'eqPhotoErrSave'],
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
