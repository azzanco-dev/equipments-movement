'use client'

import { useRef, useState, type DragEvent } from 'react'
import { ImageIcon, X } from 'lucide-react'
import { Badge, Button, Dialog, IconButton, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  EQUIPMENT_PHOTO_ACCEPT,
  equipmentPhotoFileError,
} from '@/lib/equipmentPhotos'
import {
  equipmentPhotoMessageKey,
  uploadEquipmentPhoto,
} from '@/lib/equipmentPhotosData'
import { formatDocumentSize } from '@/lib/partyDocuments'
import { PhotoFormatsLine } from './PhotoFormatsLine'

/**
 * «رفع صور» (approved in Figma 2026-11-29): drop or pick several photos, each
 * listed with its size and state; a file the bucket would refuse (type, more
 * than 10 MB, 0272) is marked before anything goes up; «رفع N صور» sends the ready
 * ones one by one and keeps a failed one listed with its reason. The
 * maximum count is enforced but not written (owner 2026-11-29). Since 0272
 * it sends unnamed photos («صور اخرى», at most 5); a slot uploads on its own.
 * Since 2026-12-28 it keeps ONE photo: as soon as there are several, it closes
 * and hands them to «توزيع الصور» (`DistributePhotosDialog`); so does a single
 * photo while «صور اخرى» is full, because it can only go to a named slot.
 */
interface Picked {
  key: string
  file: File
  preview: string
  state: 'ready' | 'uploading' | 'done' | 'failed'
  error: TranslationKey | null
}

export function UploadEquipmentPhotosDialog({
  open,
  onOpenChange,
  equipmentId,
  unitLabel,
  left,
  onUploaded,
  onSeveral,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  equipmentId: string
  /** «A205 · CRANE 50 TON» under the title. */
  unitLabel: string
  /** How many more photos the unit takes. */
  left: number
  /** After the upload ends (some or all went up). */
  onUploaded: (count: number) => void
  /** More than one photo was picked: they get their slots in another dialog. */
  onSeveral: (files: File[]) => void
}) {
  if (!open) return null
  return (
    <UploadForm
      onOpenChange={onOpenChange}
      equipmentId={equipmentId}
      unitLabel={unitLabel}
      left={left}
      onUploaded={onUploaded}
      onSeveral={onSeveral}
    />
  )
}

function UploadForm({
  onOpenChange,
  equipmentId,
  unitLabel,
  left,
  onUploaded,
  onSeveral,
}: {
  onOpenChange: (open: boolean) => void
  equipmentId: string
  unitLabel: string
  left: number
  onUploaded: (count: number) => void
  onSeveral: (files: File[]) => void
}) {
  const { t } = useI18n()
  const [picked, setPicked] = useState<Picked[]>([])
  const [dragging, setDragging] = useState(false)
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  const ready = picked.filter((item) => item.state === 'ready')
  const sendable = ready.slice(0, left)
  const overLimit = ready.length > left

  const add = (files: FileList | null | undefined) => {
    if (!files || busy) return
    const all = [...picked.map((item) => item.file), ...Array.from(files)]
    // With «صور اخرى» full even ONE photo goes there: it needs a slot.
    if (all.length > 1 || left === 0) {
      close()
      onSeveral(all)
      return
    }
    const next: Picked[] = Array.from(files).map((file) => {
      const error = equipmentPhotoFileError(file)
      return {
        key: crypto.randomUUID(),
        file,
        preview: URL.createObjectURL(file),
        state: error ? 'failed' : 'ready',
        error,
      }
    })
    setPicked((now) => [...now, ...next])
  }

  const remove = (key: string) =>
    setPicked((now) => {
      const item = now.find((row) => row.key === key)
      if (item) URL.revokeObjectURL(item.preview)
      return now.filter((row) => row.key !== key)
    })

  const close = () => {
    if (busy) return
    for (const item of picked) URL.revokeObjectURL(item.preview)
    onOpenChange(false)
  }

  const drop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault()
    setDragging(false)
    add(event.dataTransfer.files)
  }

  const submit = async () => {
    if (sendable.length === 0) return
    setBusy(true)
    let done = 0
    let failed = 0
    for (const item of sendable) {
      setPicked((now) =>
        now.map((row) => (row.key === item.key ? { ...row, state: 'uploading' } : row)),
      )
      try {
        await uploadEquipmentPhoto(equipmentId, item.file)
        done += 1
        setPicked((now) =>
          now.map((row) => (row.key === item.key ? { ...row, state: 'done' } : row)),
        )
      } catch (error) {
        const key = equipmentPhotoMessageKey(error)
        failed += 1
        setPicked((now) =>
          now.map((row) =>
            row.key === item.key ? { ...row, state: 'failed', error: key } : row,
          ),
        )
        // The unit is full: the rest would be refused too.
        if (key === 'eqPhotoErrLimit') break
      }
    }
    setBusy(false)
    if (done > 0) onUploaded(done)
    // All went up: close; else stay open so the refused ones show why.
    if (failed === 0 && done === picked.length) {
      for (const row of picked) URL.revokeObjectURL(row.preview)
      onOpenChange(false)
    }
  }

  const badgeOf = (item: Picked) =>
    item.state === 'done' ? (
      <Badge tone="success" size="sm">{t('eqPhotoStateDone')}</Badge>
    ) : item.state === 'uploading' ? (
      <Badge tone="info" size="sm">{t('eqPhotoStateUploading')}</Badge>
    ) : item.state === 'failed' ? (
      <Badge tone="danger" size="sm">{t(item.error ?? 'eqPhotoErrSave')}</Badge>
    ) : (
      <Badge size="sm">{t('eqPhotoStateReady')}</Badge>
    )

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) close()
      }}
      size="md"
      title={t('eqPhotoUploadTitle')}
      description={<bdi dir="ltr">{unitLabel}</bdi>}
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={busy}
            disabled={sendable.length === 0}
            onClick={() => void submit()}
          >
            {t('eqPhotoUploadSubmit').replace('{count}', String(sendable.length))}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <label
          onDragOver={(event) => {
            event.preventDefault()
            if (!busy) setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={drop}
          className={cn(
            'flex cursor-pointer flex-col items-center gap-1.5 rounded-xl border-2 border-dashed bg-surface px-4 py-7 text-center transition-colors duration-200 focus-within:border-primary',
            dragging && 'border-info bg-info-soft',
            busy && 'cursor-default opacity-70',
          )}
        >
          <ImageIcon size={28} aria-hidden="true" className="text-muted" />
          <span className="text-sm font-medium">{t('eqPhotoDrop')}</span>
          <PhotoFormatsLine />
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={EQUIPMENT_PHOTO_ACCEPT}
            className="sr-only"
            disabled={busy}
            onChange={(event) => {
              add(event.target.files)
              event.target.value = ''
            }}
          />
        </label>

        {picked.length > 0 && (
          <ul className="divide-y">
            {picked.map((item) => (
              <li key={item.key} className="flex items-center gap-3 py-2">
                <img
                  src={item.preview}
                  alt=""
                  className="h-11 w-11 shrink-0 rounded-md bg-surface-hover object-cover"
                />
                <span className="min-w-0 flex-1">
                  <bdi dir="ltr" className="block truncate text-[13px] font-medium">
                    {item.file.name}
                  </bdi>
                  <span className="block text-[11px] text-muted">
                    {formatDocumentSize(item.file.size, t)}
                  </span>
                </span>
                {badgeOf(item)}
                <IconButton
                  size="sm"
                  label={t('eqPhotoRemovePicked')}
                  icon={<X size={14} />}
                  disabled={busy || item.state === 'uploading'}
                  onClick={() => remove(item.key)}
                />
              </li>
            ))}
          </ul>
        )}

        {overLimit && (
          <p role="alert" className="text-xs text-warning">
            {t('eqPhotoOverLimit').replace('{left}', String(left))}
          </p>
        )}
      </div>
    </Dialog>
  )
}
