import { supabase } from '@/lib/supabase'
import type { TranslationKey } from '@/i18n/translations'
import {
  EQUIPMENT_PHOTOS_BUCKET,
  EQUIPMENT_PHOTO_SELECT,
  equipmentPhotoErrorKey,
  equipmentPhotoFileError,
  equipmentPhotoPath,
  isEquipmentPhotoMime,
  sortEquipmentPhotos,
  type EquipmentPhoto,
  type EquipmentPhotoKind,
} from '@/lib/equipmentPhotos'

/** A refused photo action, as a translation key (never a raw error). */
export class EquipmentPhotoError extends Error {
  constructor(readonly key: TranslationKey) {
    super(key)
  }
}

export function equipmentPhotoMessageKey(
  error: unknown,
  fallback: TranslationKey = 'eqPhotoErrSave',
): TranslationKey {
  return error instanceof EquipmentPhotoError ? error.key : fallback
}

/** A photo with a signed link to its file (an hour: the gallery stays open). */
export interface EquipmentPhotoView extends EquipmentPhoto {
  url: string | null
}

const SIGNED_SECONDS = 3600

/** The unit's photos, the cover first, each with a signed link. Throws. */
export async function fetchUnitPhotos(
  equipmentId: string,
  signal?: AbortSignal,
): Promise<EquipmentPhotoView[]> {
  let query = supabase
    .from('equipment_photos')
    .select(EQUIPMENT_PHOTO_SELECT)
    .eq('equipment_id', equipmentId)
    .order('created_at', { ascending: false })
    .order('id', { ascending: false })
    .limit(50)
  if (signal) query = query.abortSignal(signal)
  const { data, error } = await query
  if (error) throw new EquipmentPhotoError('eqPhotoErrLoad')
  const rows = sortEquipmentPhotos((data ?? []) as EquipmentPhoto[])
  if (rows.length === 0) return []
  const signed = await supabase.storage
    .from(EQUIPMENT_PHOTOS_BUCKET)
    .createSignedUrls(
      rows.map((row) => row.storage_path),
      SIGNED_SECONDS,
    )
  if (signed.error) throw new EquipmentPhotoError('eqPhotoErrLoad')
  const urls = new Map(
    (signed.data ?? []).map((item) => [item.path, item.signedUrl ?? null]),
  )
  return rows.map((row) => ({ ...row, url: urls.get(row.storage_path) ?? null }))
}

async function removeObject(path: string) {
  // Best effort: a file no row stores is harmless.
  await supabase.storage.from(EQUIPMENT_PHOTOS_BUCKET).remove([path])
}

/** Puts a picked file in the unit's folder (its code read right before,
 *  0219) and returns the stored path. Throws a message key. */
async function putPhotoFile(equipmentId: string, file: File): Promise<string> {
  const fileError = equipmentPhotoFileError(file)
  if (fileError || !isEquipmentPhotoMime(file.type))
    throw new EquipmentPhotoError(fileError ?? 'eqPhotoErrType')
  const code = await supabase
    .from('equipment')
    .select('code')
    .eq('id', equipmentId)
    .maybeSingle()
  const equipmentCode = (code.data as { code?: unknown } | null)?.code
  if (code.error) throw new EquipmentPhotoError('eqPhotoErrSave')
  if (typeof equipmentCode !== 'string' || equipmentCode.trim() === '')
    throw new EquipmentPhotoError('eqPhotoErrNotAllowed')
  const path = equipmentPhotoPath(equipmentCode, file.type, crypto.randomUUID())
  const uploaded = await supabase.storage
    .from(EQUIPMENT_PHOTOS_BUCKET)
    .upload(path, file, { contentType: file.type, upsert: false })
  if (uploaded.error)
    throw new EquipmentPhotoError(equipmentPhotoErrorKey(uploaded.error))
  return path
}

/**
 * Uploads one photo, unnamed («صور اخرى») or into an empty named slot (0272):
 * the file goes up, then its row; a refused row removes the file again.
 */
export async function uploadEquipmentPhoto(
  equipmentId: string,
  file: File,
  kind: EquipmentPhotoKind | null = null,
): Promise<void> {
  const path = await putPhotoFile(equipmentId, file)
  const { data, error } = await supabase
    .from('equipment_photos')
    .insert({
      equipment_id: equipmentId,
      storage_path: path,
      file_name: (file.name || 'photo').slice(0, 255),
      mime_type: file.type,
      size_bytes: file.size,
      photo_kind: kind,
    })
    .select('id')
  if (error || !(data as { id: string }[] | null)?.length) {
    await removeObject(path)
    throw new EquipmentPhotoError(
      error ? equipmentPhotoErrorKey(error) : 'eqPhotoErrNotAllowed',
    )
  }
}

/** Deletes the row first (the database moves the cover), then its file. */
export async function deleteEquipmentPhoto(
  photo: Pick<EquipmentPhoto, 'id' | 'storage_path'>,
): Promise<void> {
  const { data, error } = await supabase
    .from('equipment_photos')
    .delete()
    .eq('id', photo.id)
    .select('id')
  if (error) throw new EquipmentPhotoError(equipmentPhotoErrorKey(error))
  if (!(data as { id: string }[] | null)?.length)
    throw new EquipmentPhotoError('eqPhotoErrNotAllowed')
  await removeObject(photo.storage_path)
}

/**
 * Replaces a named photo (0272, «صورة وحدة لكل بند»): the new file goes up,
 * then one database call swaps the rows under the unit lock, and only then is
 * the old file removed. A failed swap leaves the old photo and removes the
 * new file, so the slot is never left empty by a failure.
 */
export async function replaceEquipmentPhoto(
  equipmentId: string,
  old: Pick<EquipmentPhoto, 'id' | 'storage_path'>,
  file: File,
): Promise<void> {
  const path = await putPhotoFile(equipmentId, file)
  const { error } = await supabase.rpc('replace_equipment_photo', {
    p_photo_id: old.id,
    p_storage_path: path,
    p_file_name: (file.name || 'photo').slice(0, 255),
    p_mime_type: file.type,
    p_size_bytes: file.size,
  })
  if (error) {
    await removeObject(path)
    throw new EquipmentPhotoError(equipmentPhotoErrorKey(error))
  }
  await removeObject(old.storage_path)
}

/** Names a photo, or puts it back under «صور اخرى» with null (0272). */
export async function setEquipmentPhotoKind(
  photoId: string,
  kind: EquipmentPhotoKind | null,
): Promise<void> {
  const { error } = await supabase.rpc('set_equipment_photo_kind', {
    p_photo_id: photoId,
    p_kind: kind,
  })
  if (error) throw new EquipmentPhotoError(equipmentPhotoErrorKey(error))
}

export async function setEquipmentPhotoCover(photoId: string): Promise<void> {
  const { error } = await supabase.rpc('set_equipment_photo_cover', {
    p_photo_id: photoId,
  })
  if (error) throw new EquipmentPhotoError(equipmentPhotoErrorKey(error))
}

/** A five-minute link that downloads the file under its own name. */
export async function equipmentPhotoDownloadUrl(
  photo: Pick<EquipmentPhoto, 'storage_path' | 'file_name'>,
): Promise<string> {
  const { data, error } = await supabase.storage
    .from(EQUIPMENT_PHOTOS_BUCKET)
    .createSignedUrl(photo.storage_path, 300, { download: photo.file_name })
  if (error || !data?.signedUrl) throw new EquipmentPhotoError('eqPhotoErrLoad')
  return data.signedUrl
}
