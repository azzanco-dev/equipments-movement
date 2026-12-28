'use client'

import { useRef, useState, type DragEvent, type ReactNode } from 'react'
import { Download } from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import { collectDroppedFiles, type DroppedEntry } from '@/lib/droppedFiles'
import { isComputerFileDrag } from '@/lib/equipmentPhotoDistribution'
import { isEquipmentPhotoMime } from '@/lib/equipmentPhotos'

/**
 * The drop zone over the photos card (owner 2026-12-28, Figma `665:18729`):
 * while files are dragged from the computer over the card, a light layer and
 * a dashed frame cover it; the drop hands the files on. For a screen with a
 * mouse only. The layer takes no pointer events, so the enter / leave count
 * comes from the card's own elements and does not flicker. A dropped FOLDER
 * gives the photos inside it, sub-folders included (`collectDroppedFiles`);
 * a drop with no photo at all calls `onEmpty`.
 */
export function PhotosDropZone({
  enabled,
  onFiles,
  onEmpty,
  children,
}: {
  enabled: boolean
  onFiles: (files: File[]) => void
  /** Nothing to take: a folder without a photo in it. */
  onEmpty?: () => void
  children: ReactNode
}) {
  const { t } = useI18n()
  const depth = useRef(0)
  const [over, setOver] = useState(false)

  const accepts = (event: DragEvent) =>
    enabled &&
    isComputerFileDrag(Array.from(event.dataTransfer.types)) &&
    window.matchMedia('(any-pointer: fine)').matches

  return (
    <div
      className="relative min-w-0"
      onDragEnter={(event) => {
        if (!accepts(event)) return
        event.preventDefault()
        depth.current += 1
        setOver(true)
      }}
      onDragOver={(event) => {
        if (!accepts(event)) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'copy'
      }}
      onDragLeave={(event) => {
        if (!accepts(event)) return
        depth.current = Math.max(depth.current - 1, 0)
        if (depth.current === 0) setOver(false)
      }}
      onDrop={(event) => {
        depth.current = 0
        setOver(false)
        if (!accepts(event)) return
        event.preventDefault()
        // The entries must be asked for inside the event; the walk comes after.
        const entries = Array.from(event.dataTransfer.items)
          .filter((item) => item.kind === 'file')
          .map((item): DroppedEntry | null =>
            typeof item.webkitGetAsEntry === 'function' ? item.webkitGetAsEntry() : null,
          )
        const loose = Array.from(event.dataTransfer.files)
        void collectDroppedFiles<File>(entries, loose, (file) =>
          isEquipmentPhotoMime(file.type),
        ).then((files) => {
          if (files.length > 0) onFiles(files)
          else onEmpty?.()
        })
      }}
    >
      {children}
      {over && enabled && (
        <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-xl">
          <div className="absolute inset-0 bg-surface opacity-90" />
          <div className="absolute inset-3 flex flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed border-primary text-center">
            <Download size={26} aria-hidden="true" className="text-muted" />
            <span className="text-sm font-medium">{t('eqPhotoDropHere')}</span>
            <span className="text-[13px] text-muted">{t('eqPhotoDropHint')}</span>
          </div>
        </div>
      )}
    </div>
  )
}
