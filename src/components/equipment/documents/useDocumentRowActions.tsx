'use client'

/**
 * What a row of «قائمة المستندات» can do, through the unit page's own dialogs
 * and reads (`src/components/equipmentDocuments/`), so the rules, the
 * messages and the database checks are the same: upload / renew, open the
 * file, edit the dates, delete. A renewal of a type deletes its older file by
 * itself. A named document («مستندات اخرى») renews as a
 * new file of the same name; the database does not know that the new one
 * replaces the old one, so the reader is asked whether to delete it.
 */

import { useState } from 'react'
import { useConfirm, useToast } from '@/components/ui'
import { EquipmentDocumentEditDialog } from '@/components/equipmentDocuments/EquipmentDocumentDialogs'
import { useEquipmentDocumentViewer } from '@/components/equipmentDocuments/EquipmentDocumentViewer'
import { UploadEquipmentDocumentDialog } from '@/components/equipmentDocuments/UploadEquipmentDocumentDialog'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import type { EquipmentDocumentListRow } from '@/lib/equipmentDocumentList'
import type { DocumentTypeOption } from '@/lib/equipmentDocumentListData'
import type { EquipmentDocument } from '@/lib/equipmentDocuments'
import {
  deleteEquipmentDocument,
  equipmentDocumentMessageKey,
  type DraftEquipmentDocument,
  type UploadedEquipmentDocument,
} from '@/lib/equipmentDocumentsData'
import { documentRowName } from './DocumentRows'

/** The stored file of a row as the shared dialogs take it; null when the
 *  document is missing. */
export function storedDocumentOf(
  row: EquipmentDocumentListRow,
): EquipmentDocument | null {
  if (!row.document_id || !row.storage_path) return null
  return {
    id: row.document_id,
    equipment_id: row.equipment_id,
    document_type_id: row.document_type_id,
    title: row.title,
    variant: row.variant,
    issued_on: row.issued_on,
    expires_on: row.expires_on,
    storage_path: row.storage_path,
    file_name: row.file_name ?? '',
    mime_type: row.mime_type ?? '',
    size_bytes: row.size_bytes ?? 0,
    created_at: row.uploaded_at ?? '',
    updated_at: row.document_updated_at ?? '',
  }
}

/** The upload form of a named document opens on its name. Only the name is
 *  read from a draft in upload mode; there is no file yet. */
function namedDraft(row: EquipmentDocumentListRow): DraftEquipmentDocument {
  return {
    key: row.row_key,
    documentTypeId: null,
    title: row.title,
  } as DraftEquipmentDocument
}

export function useDocumentRowActions(
  onChanged: () => void,
  /** The page's document types: each one's size limit (0313). */
  types: readonly DocumentTypeOption[],
) {
  const { t } = useI18n()
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const [uploading, setUploading] = useState<EquipmentDocumentListRow | null>(
    null,
  )
  const [editing, setEditing] = useState<EquipmentDocumentListRow | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)
  const fail = (key: TranslationKey) => toast({ title: t(key), tone: 'danger' })
  const viewer = useEquipmentDocumentViewer(fail)
  const done = (
    key: TranslationKey,
    row: EquipmentDocumentListRow,
    tone: 'success' | 'warning' = 'success',
  ) =>
    toast({
      title: t(key).replace('{name}', documentRowName(t, row)),
      tone,
    })

  const removeFile = async (row: EquipmentDocumentListRow) => {
    const file = storedDocumentOf(row)
    if (!file) return
    setDeletingId(file.id)
    try {
      await deleteEquipmentDocument(file)
      done('eqDocTabDeletedToast', row)
    } catch (error) {
      fail(equipmentDocumentMessageKey(error))
    }
    setDeletingId(null)
    onChanged()
  }

  const remove = async (row: EquipmentDocumentListRow) => {
    const ok = await confirm({
      title: t('eqDocTabDeleteTitle').replace(
        '{name}',
        `${documentRowName(t, row)} · ${row.equipment_code}`,
      ),
      description: t('eqDocTabDeleteOther'),
      confirmLabel: t('eqDocTabDelete'),
      tone: 'danger',
    })
    if (ok) await removeFile(row)
  }

  const uploaded = async (
    row: EquipmentDocumentListRow,
    saved: UploadedEquipmentDocument,
  ) => {
    if (row.document_id && saved.olderLeft > 0)
      done('eqDocUpOldNotRemoved', row, 'warning')
    else done('eqDocTabUploadedToast', row)
    onChanged()
    if (row.document_type_id !== null || !row.document_id) return
    const ok = await confirm({
      title: t('eqDocsListOldTitle'),
      description: t('eqDocsListOldBody').replace('{name}', row.document_name),
      confirmLabel: t('eqDocTabDelete'),
      cancelLabel: t('eqDocsListOldKeep'),
      tone: 'danger',
    })
    if (ok) await removeFile(row)
  }

  const dialogs = (
    <>
      {uploading && (
        <UploadEquipmentDocumentDialog
          open
          onOpenChange={(open) => {
            if (!open) setUploading(null)
          }}
          unit={{
            id: uploading.equipment_id,
            code: uploading.equipment_code,
            type: uploading.equipment_type ?? '',
          }}
          documentType={
            uploading.document_type_id
              ? {
                  id: uploading.document_type_id,
                  key: uploading.document_type_key,
                  name: uploading.document_name,
                  expiry: uploading.expiry,
                  max_file_bytes: types.find(
                    (type) => type.id === uploading.document_type_id,
                  )?.max_file_bytes,
                }
              : null
          }
          mode="upload"
          current={storedDocumentOf(uploading)}
          draft={uploading.document_type_id ? null : namedDraft(uploading)}
          onUploaded={(saved) => void uploaded(uploading, saved)}
        />
      )}
      <EquipmentDocumentEditDialog
        document={editing ? storedDocumentOf(editing) : null}
        name={editing ? documentRowName(t, editing) : ''}
        expiry={editing?.expiry ?? 'optional'}
        onClose={() => setEditing(null)}
        onSaved={() => {
          if (editing) done('eqDocTabSavedToast', editing)
          setEditing(null)
          onChanged()
        }}
      />
      {confirmDialog}
      {viewer.lightbox}
    </>
  )

  return {
    upload: setUploading,
    edit: setEditing,
    remove: (row: EquipmentDocumentListRow) => void remove(row),
    view: (row: EquipmentDocumentListRow) => {
      const file = storedDocumentOf(row)
      if (file) void viewer.view(file)
    },
    busyId: deletingId ?? viewer.opening,
    dialogs,
  }
}
