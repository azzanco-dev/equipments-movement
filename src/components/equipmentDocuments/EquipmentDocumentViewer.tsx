'use client'

import { useState } from 'react'
import { Lightbox } from '@/components/ui'
import type { TranslationKey } from '@/i18n/translations'
import {
  isImageEquipmentDocument,
  type EquipmentDocument,
} from '@/lib/equipmentDocuments'
import {
  equipmentDocumentMessageKey,
  equipmentDocumentUrl,
} from '@/lib/equipmentDocumentsData'

/**
 * Opens a stored file: an image in the shared Lightbox (never cropped), a PDF
 * in a tab opened by the click itself (so no pop-up blocker stops it) that
 * receives the five-minute link a moment later.
 */
export function useEquipmentDocumentViewer(onError: (key: TranslationKey) => void) {
  const [preview, setPreview] = useState<{ src: string; alt: string } | null>(null)
  const [opening, setOpening] = useState<string | null>(null)

  const view = async (
    document: Pick<EquipmentDocument, 'id' | 'storage_path' | 'mime_type' | 'file_name'>,
  ) => {
    const image = isImageEquipmentDocument(document)
    const tab = image ? null : window.open('', '_blank')
    setOpening(document.id)
    try {
      const url = await equipmentDocumentUrl(document)
      if (image) setPreview({ src: url, alt: document.file_name })
      else if (tab) {
        tab.opener = null
        tab.location.href = url
      } else window.open(url, '_blank', 'noopener')
    } catch (error) {
      tab?.close()
      onError(equipmentDocumentMessageKey(error, 'eqDocErrOpenFailed'))
    }
    setOpening(null)
  }

  const lightbox = (
    <Lightbox
      open={preview !== null}
      onOpenChange={(open) => {
        if (!open) setPreview(null)
      }}
      items={preview ? [{ id: 'document', src: preview.src, alt: preview.alt }] : []}
      index={0}
      onIndexChange={() => {}}
    />
  )

  return { view, opening, lightbox }
}
