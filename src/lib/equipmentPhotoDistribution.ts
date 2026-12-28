import type { TranslationKey } from '@/i18n/translations'
import { equipmentPhotoFileError, type EquipmentPhotoKind } from '@/lib/equipmentPhotos'

/**
 * «توزيع الصور» (owner 2026-12-28): the pure rules of giving each of several
 * dropped or picked photos its slot before they go up. The dialog is
 * `DistributePhotosDialog.tsx`, the drop zone `PhotosDropZone.tsx`.
 */
export interface DistributionRow<F extends { type: string; size: number } = File> {
  key: string
  file: F
  /** The named slot, or null for «صور اخرى» (every row starts there). */
  kind: EquipmentPhotoKind | null
  /** Why the file can never go up (type, size): listed, not counted. */
  fileError: TranslationKey | null
  upload: 'idle' | 'uploading' | 'done' | 'failed'
  uploadError: TranslationKey | null
}

type AnyRow = DistributionRow<{ type: string; size: number }>

/** A drag of files from the computer. A picture dragged from a web page (the
 *  tab's own photos too) also announces `Files` in Chrome, beside its HTML. */
export function isComputerFileDrag(types: readonly string[]): boolean {
  return types.includes('Files') && !types.includes('text/html')
}

export function distributionRows<F extends { type: string; size: number }>(
  files: readonly F[],
): DistributionRow<F>[] {
  return files.map((file, index) => ({
    key: String(index),
    file,
    kind: null,
    fileError: equipmentPhotoFileError(file),
    upload: 'idle',
    uploadError: null,
  }))
}

/** Gives a row its slot; another row holding that slot goes back to «صور اخرى». */
export function chooseSlot<R extends AnyRow>(
  rows: readonly R[],
  key: string,
  kind: EquipmentPhotoKind | null,
): R[] {
  return rows.map((row) => {
    if (row.key === key) return { ...row, kind }
    if (kind !== null && row.kind === kind) return { ...row, kind: null }
    return row
  })
}

export function removeRow<R extends AnyRow>(rows: readonly R[], key: string): R[] {
  return rows.filter((row) => row.key !== key)
}

/** The rows that can go up. */
export function validRows<R extends AnyRow>(rows: readonly R[]): R[] {
  return rows.filter((row) => row.fileError === null)
}

export function distributionCounts(rows: readonly AnyRow[]) {
  const valid = validRows(rows)
  const named = valid.filter((row) => row.kind !== null).length
  return {
    total: valid.length,
    named,
    others: valid.length - named,
    done: valid.filter((row) => row.upload === 'done').length,
  }
}

/** Whether the rows left on «صور اخرى» are more than it still takes
 *  (`othersLeft` = `photosLeft()` of the unit's unnamed photos). */
export function othersOverLimit(rows: readonly AnyRow[], othersLeft: number): boolean {
  return distributionCounts(rows).others > othersLeft
}

export function canUploadRows(rows: readonly AnyRow[], othersLeft: number): boolean {
  return distributionCounts(rows).total > 0 && !othersOverLimit(rows, othersLeft)
}
