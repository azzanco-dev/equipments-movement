'use client'

import { useEffect, useState } from 'react'
import { AlertCircle, Check, ImageIcon, RefreshCw, X } from 'lucide-react'
import { Badge, Button, Dialog, IconButton, Notice, Select, Spinner } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  EQUIPMENT_PHOTO_KINDS,
  EQUIPMENT_PHOTO_KIND_LABEL,
  isEquipmentPhotoKind,
  isEquipmentPhotoMime,
  type EquipmentPhotoKind,
} from '@/lib/equipmentPhotos'
import {
  canUploadRows,
  chooseSlot,
  distributionCounts,
  distributionRows,
  othersOverLimit,
  removeRow,
  validRows,
  type DistributionRow,
} from '@/lib/equipmentPhotoDistribution'
import { equipmentPhotoMessageKey, uploadEquipmentPhoto } from '@/lib/equipmentPhotosData'
import { formatDocumentSize } from '@/lib/partyDocuments'

/** The select's value of «صور اخرى» (Radix refuses an empty value). */
const OTHERS = 'others'

/** «3.2 MB» in Latin letters beside the Latin file name, as drawn. */
const sizeLabel = (bytes: number) =>
  formatDocumentSize(bytes, (key) => (key === 'partyDocMb' ? 'MB' : 'KB'))

/** The whole photo; its object URL lives as long as the row is shown. */
function Thumb({ file }: { file: File }) {
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!isEquipmentPhotoMime(file.type)) return
    const next = URL.createObjectURL(file)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return (
    <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-surface text-muted">
      {url ? (
        <img src={url} alt="" className="h-full w-full object-contain" />
      ) : (
        <ImageIcon size={18} aria-hidden="true" />
      )}
    </span>
  )
}

/**
 * «توزيع الصور» (owner 2026-12-28, Figma `665:18729`, `665:19377`,
 * `665:20182`): several photos at once, each given its slot, «صور اخرى» by
 * default; then they go up one after another. A slot with a photo on the unit
 * is offered disabled and a slot chosen for another row moves to this one,
 * with no hint line under any option (his correction). A failure keeps the
 * dialog open on the result with a retry for each failed photo. Mounted per
 * batch: the files are read once.
 */
export function DistributePhotosDialog({
  files,
  equipmentId,
  taken,
  othersLeft,
  onClose,
  onAllUploaded,
  onChanged,
}: {
  files: readonly File[]
  equipmentId: string
  /** The slots that already have a photo on the unit. */
  taken: ReadonlySet<EquipmentPhotoKind>
  /** How many more photos «صور اخرى» takes. */
  othersLeft: number
  onClose: () => void
  /** Every photo went up at the first go (the dialog closes itself). */
  onAllUploaded: (count: number) => void
  /** The unit's photos changed: read them again. */
  onChanged: () => void
}) {
  const { t } = useI18n()
  const [rows, setRows] = useState<DistributionRow[]>(() => distributionRows(files))
  const [phase, setPhase] = useState<'choose' | 'result'>('choose')
  const [busy, setBusy] = useState(false)

  const counts = distributionCounts(rows)
  const over = phase === 'choose' && !busy && othersOverLimit(rows, othersLeft)
  const kindLabel = (kind: EquipmentPhotoKind | null) =>
    t(kind ? EQUIPMENT_PHOTO_KIND_LABEL[kind] : 'eqPhotoOthersTitle')

  const options = [
    { value: OTHERS, label: t('eqPhotoOthersTitle') },
    ...EQUIPMENT_PHOTO_KINDS.map((kind) => ({
      value: kind as string,
      label: kindLabel(kind),
      disabled: taken.has(kind),
    })),
  ]

  /** Uploads the rows one by one; a failed one does not stop the rest. */
  const send = async (list: readonly DistributionRow[]) => {
    const patch = (key: string, next: Partial<DistributionRow>) =>
      setRows((now) => now.map((row) => (row.key === key ? { ...row, ...next } : row)))
    let done = 0
    let slotTaken = false
    setBusy(true)
    for (const row of list) {
      patch(row.key, { upload: 'uploading', uploadError: null })
      try {
        await uploadEquipmentPhoto(equipmentId, row.file, row.kind)
        done += 1
        patch(row.key, { upload: 'done' })
      } catch (error) {
        const uploadError = equipmentPhotoMessageKey(error)
        if (uploadError === 'eqPhotoErrKindTaken') slotTaken = true
        patch(row.key, { upload: 'failed', uploadError })
      }
    }
    setBusy(false)
    // A slot someone else filled meanwhile also means the tab is out of date.
    if (done > 0 || slotTaken) onChanged()
    return done
  }

  const submit = async () => {
    const list = validRows(rows)
    const done = await send(list)
    if (done === list.length) {
      onAllUploaded(done)
      onClose()
    } else setPhase('result')
  }

  const errorOf = (row: DistributionRow) => {
    if (row.fileError) return t(row.fileError)
    // The badge already says it failed; only a known reason adds something.
    if (row.uploadError && row.uploadError !== 'eqPhotoErrSave') return t(row.uploadError)
    return null
  }

  /** The end of a row while choosing and during the first upload. */
  const rowEnd = (row: DistributionRow) => {
    if (row.upload === 'uploading')
      return <Spinner size="sm" label={t('eqPhotoStateUploading')} />
    if (row.upload === 'done')
      return (
        <Check size={16} role="img" aria-label={t('eqPhotoStateDone')} className="text-success" />
      )
    if (row.upload === 'failed')
      return (
        <AlertCircle
          size={16}
          role="img"
          aria-label={t('photoUploadFailedShort')}
          className="text-danger"
        />
      )
    return (
      <IconButton
        size="sm"
        label={t('eqPhotoRemovePicked')}
        icon={<X size={14} />}
        disabled={busy}
        onClick={() => setRows((now) => removeRow(now, row.key))}
      />
    )
  }

  const chooseControls = (row: DistributionRow) => (
    <>
      {!row.fileError && (
        <div className="shrink-0 max-sm:order-last max-sm:w-full sm:w-[220px]">
          <Select
            aria-label={t('eqPhotoDistSlotAria').replace('{name}', row.file.name)}
            value={row.kind ?? OTHERS}
            disabled={busy}
            onValueChange={(value) =>
              setRows((now) =>
                chooseSlot(now, row.key, isEquipmentPhotoKind(value) ? value : null),
              )
            }
            options={options}
          />
        </div>
      )}
      <span className="flex h-7 w-7 shrink-0 items-center justify-center">{rowEnd(row)}</span>
    </>
  )

  const resultControls = (row: DistributionRow) =>
    row.fileError ? null : (
      <div className="flex shrink-0 items-center justify-between gap-3 max-sm:order-last max-sm:w-full sm:w-[324px]">
        <span className="text-sm text-muted">{kindLabel(row.kind)}</span>
        <span className="flex items-center gap-2">
          {row.upload === 'uploading' ? (
            <Spinner size="sm" label={t('eqPhotoStateUploading')} />
          ) : row.upload === 'done' ? (
            <Badge tone="success" size="sm">
              {t('eqPhotoStateDone')}
            </Badge>
          ) : (
            <>
              <Badge tone="danger" size="sm">
                {t('photoUploadFailedShort')}
              </Badge>
              <Button
                size="sm"
                variant="outline"
                icon={<RefreshCw size={13} aria-hidden="true" />}
                disabled={busy}
                onClick={() => void send([row])}
              >
                {t('retry')}
              </Button>
            </>
          )}
        </span>
      </div>
    )

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !busy) onClose()
      }}
      size="lg"
      title={t('eqPhotoDistTitle')}
      description={t('eqPhotoDistDesc')}
      footer={
        phase === 'result' ? (
          <Button variant="primary" disabled={busy} onClick={onClose}>
            {t('eqPhotoDistClose')}
          </Button>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={onClose}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={busy}
              disabled={!canUploadRows(rows, othersLeft)}
              onClick={() => void submit()}
            >
              {t('eqPhotoUploadSubmit').replace('{count}', String(counts.total))}
            </Button>
          </>
        )
      }
    >
      <div className="space-y-2">
        <p aria-live="polite" className="text-[13px] text-muted">
          {phase === 'result'
            ? t('eqPhotoDistResult')
                .replace('{done}', String(counts.done))
                .replace('{total}', String(counts.total))
            : t('eqPhotoDistCount')
                .replace('{count}', String(counts.total))
                .replace('{named}', String(counts.named))
                .replace('{others}', String(counts.others))}
        </p>
        {over && (
          <Notice tone="warning" size="compact">
            {othersLeft > 0
              ? t('eqPhotoDistRoom').replace('{count}', String(othersLeft))
              : t('eqPhotoDistFull')}
          </Notice>
        )}
        <ul>
          {rows.map((row) => {
            const error = errorOf(row)
            return (
              <li
                key={row.key}
                className="flex flex-wrap items-center gap-3 border-b py-2 last:border-b-0"
              >
                <Thumb file={row.file} />
                <span className="min-w-0 flex-1 text-start">
                  <bdi
                    dir="auto"
                    title={row.file.name}
                    className="block truncate font-latin text-[13px] rtl:text-right"
                  >
                    {row.file.name}
                  </bdi>
                  <span className="block font-latin text-xs text-muted">
                    <bdi dir="ltr">{sizeLabel(row.file.size)}</bdi>
                  </span>
                  {error && (
                    <span role="alert" className="block text-xs text-danger">
                      {error}
                    </span>
                  )}
                </span>
                {phase === 'result' ? resultControls(row) : chooseControls(row)}
              </li>
            )
          })}
        </ul>
      </div>
    </Dialog>
  )
}
