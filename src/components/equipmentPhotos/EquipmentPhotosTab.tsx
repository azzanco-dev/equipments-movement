'use client'

import { useMemo, useRef, useState, type ReactNode } from 'react'
import { Check, Download, ImageIcon, Plus, RefreshCw, Tag, Trash2 } from 'lucide-react'
import {
  Button,
  Card,
  Dialog,
  DropdownMenuItem,
  DropdownMenuSeparator,
  ErrorState,
  Lightbox,
  Notice,
  Skeleton,
  useConfirm,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  EQUIPMENT_PHOTO_ACCEPT,
  EQUIPMENT_PHOTO_KINDS,
  EQUIPMENT_PHOTO_KIND_LABEL,
  photosLeft,
  splitEquipmentPhotos,
  type EquipmentPhotoKind,
} from '@/lib/equipmentPhotos'
import {
  deleteEquipmentPhoto,
  equipmentPhotoDownloadUrl,
  equipmentPhotoMessageKey,
  replaceEquipmentPhoto,
  setEquipmentPhotoCover,
  setEquipmentPhotoKind,
  uploadEquipmentPhoto,
  type EquipmentPhotoView,
} from '@/lib/equipmentPhotosData'
import type { UnitPhotosRead } from './useEquipmentPhotos'
import { UploadEquipmentPhotosDialog } from './UploadEquipmentPhotosDialog'
import { DistributePhotosDialog } from './DistributePhotosDialog'
import { PhotosDropZone } from './PhotosDropZone'
import { PhotoFormatsLine } from './PhotoFormatsLine'
import { NamePhotoDialog } from './NamePhotoDialog'
import { PhotoTile, type TileWork } from './PhotoTile'

const GRID = 'grid grid-cols-2 gap-4 max-sm:gap-3 lg:grid-cols-4'
const IDLE: TileWork = { status: 'idle' }

/** What the hidden file picker was opened for. */
type Pick = { mode: 'add'; kind: EquipmentPhotoKind } | { mode: 'replace'; photo: EquipmentPhotoView }

/**
 * «الصور» of the unit page (0219; named slots since 0272, drawn in Figma and
 * approved 2026-12-21): «الصور الاساسية» — the named slots (nine since 0301), one photo each,
 * none required, «N من 9» — then «صور اخرى» («N صور»; at most 5, enforced but
 * not written, owner 2026-11-29; «رفع صور» and the dashed «اضف صورة»). An empty slot opens the picker for itself and shows the
 * upload inside it; a filled slot replaces through a confirmation (the old
 * photo goes only after the new one is in). A photo of «صور اخرى» is named
 * through «تسمية الصورة». The front photo is the main one (the database keeps
 * it so), so «اجعلها الصورة الرئيسية» is offered only while no front photo
 * exists. A unit whose photos are all unnamed shows a notice. The date under
 * each photo, no uploader's name (owner 2026-11-29); the large viewer on a click.
 * Photos dropped over the card, or several picked from «رفع صور», open «توزيع
 * الصور» where each gets its slot (owner 2026-12-28).
 */
export function EquipmentPhotosTab({
  equipmentId,
  unitLabel,
  read,
  canManage,
  onChanged,
}: {
  equipmentId: string
  unitLabel: string
  read: UnitPhotosRead
  canManage: boolean
  onChanged: () => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const [uploadOpen, setUploadOpen] = useState(false)
  /** The photos being given their slots in «توزيع الصور». */
  const [batch, setBatch] = useState<File[] | null>(null)
  const [viewer, setViewer] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [work, setWork] = useState<Partial<Record<string, TileWork>>>({})
  const [replacing, setReplacing] = useState<EquipmentPhotoView | null>(null)
  const [naming, setNaming] = useState<EquipmentPhotoView | null>(null)
  const [namingSaving, setNamingSaving] = useState(false)
  const picker = useRef<HTMLInputElement>(null)
  const pick = useRef<Pick | null>(null)

  const photos = useMemo(() => (read.status === 'ready' ? read.photos : []), [read])
  const { slots, others } = useMemo(() => splitEquipmentPhotos(photos), [photos])
  const filled = EQUIPMENT_PHOTO_KINDS.filter((kind) => slots[kind]).length
  const hasFront = slots.front !== null
  const left = photosLeft(others.length)
  // «رفع صور» stays open while ANY place is free (owner 2026-12-28, «افتح زر
  // رفع صور على الجوال»): with «صور اخرى» full it still leads to «توزيع
  // الصور», where each photo is given one of the empty slots.
  const roomAnywhere = left > 0 || filled < EQUIPMENT_PHOTO_KINDS.length
  const allOld = photos.length > 0 && filled === 0
  const taken = useMemo(
    () => new Set(EQUIPMENT_PHOTO_KINDS.filter((kind) => slots[kind])),
    [slots],
  )
  const kindLabel = (kind: EquipmentPhotoKind) => t(EQUIPMENT_PHOTO_KIND_LABEL[kind])

  // The viewer walks the slots in order, then «صور اخرى»; only photos with a link.
  const shown = useMemo(
    () =>
      [
        ...EQUIPMENT_PHOTO_KINDS.map((kind) => slots[kind]).filter(
          (photo): photo is EquipmentPhotoView => photo !== null,
        ),
        ...others,
      ].filter((photo) => photo.url),
    [slots, others],
  )
  const current = viewer !== null ? (shown[viewer] ?? null) : null
  const open = (photo: EquipmentPhotoView) => setViewer(Math.max(shown.indexOf(photo), 0))

  const fail = (error: unknown) =>
    toast({ title: t(equipmentPhotoMessageKey(error)), tone: 'danger' })
  const uploadedToast = (count: number) =>
    toast({
      title: t('eqPhotoUploadedToast').replace('{count}', String(count)),
      tone: 'success',
    })
  const setTile = (key: string, next: TileWork) =>
    setWork((now) => ({ ...now, [key]: next }))

  /** Opens the picker in the press itself, so a phone opens it too. */
  const openPicker = (next: Pick) => {
    pick.current = next
    if (picker.current) {
      picker.current.value = ''
      picker.current.click()
    }
  }

  const onPicked = async (file: File | undefined) => {
    const target = pick.current
    pick.current = null
    if (!file || !target) return
    const key = target.mode === 'add' ? target.kind : (target.photo.photo_kind ?? target.photo.id)
    setTile(key, { status: 'uploading' })
    try {
      if (target.mode === 'add') {
        await uploadEquipmentPhoto(equipmentId, file, target.kind)
        toast({ title: t('eqPhotoSlotUploadedToast'), tone: 'success' })
      } else {
        await replaceEquipmentPhoto(equipmentId, target.photo, file)
        toast({ title: t('eqPhotoReplacedToast'), tone: 'success' })
      }
      setTile(key, IDLE)
      onChanged()
    } catch (error) {
      const messageKey: TranslationKey = equipmentPhotoMessageKey(error)
      setTile(key, { status: 'error', messageKey })
      // The slot may have changed under us (a photo gone or one put in).
      if (messageKey === 'eqPhotoErrGone' || messageKey === 'eqPhotoErrKindTaken') onChanged()
    }
  }

  const makeCover = async (photo: EquipmentPhotoView) => {
    setBusy(photo.id)
    try {
      await setEquipmentPhotoCover(photo.id)
      toast({ title: t('eqPhotoCoverSetToast'), tone: 'success' })
      onChanged()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(null)
    }
  }

  const download = async (photo: EquipmentPhotoView) => {
    try {
      window.location.href = await equipmentPhotoDownloadUrl(photo)
    } catch (error) {
      fail(error)
    }
  }

  const remove = async (photo: EquipmentPhotoView) => {
    const ok = await confirm({
      title: t('eqPhotoDeleteTitle'),
      description: photo.is_cover ? t('eqPhotoDeleteCoverDesc') : t('eqPhotoDeleteDesc'),
      confirmLabel: t('eqPhotoDelete'),
      tone: 'danger',
    })
    if (!ok) return
    setBusy(photo.id)
    try {
      await deleteEquipmentPhoto(photo)
      toast({ title: t('eqPhotoDeletedToast'), tone: 'success' })
      setViewer(null)
      onChanged()
    } catch (error) {
      fail(error)
    } finally {
      setBusy(null)
    }
  }

  const saveName = async (kind: EquipmentPhotoKind) => {
    if (!naming) return
    setNamingSaving(true)
    try {
      await setEquipmentPhotoKind(naming.id, kind)
      toast({
        title: t('eqPhotoNamedToast').replace('{name}', kindLabel(kind)),
        tone: 'success',
      })
      setNaming(null)
      onChanged()
    } catch (error) {
      fail(error)
      if (equipmentPhotoMessageKey(error) === 'eqPhotoErrKindTaken') onChanged()
    } finally {
      setNamingSaving(false)
    }
  }

  const menu = (photo: EquipmentPhotoView) => (
    <>
      {canManage && photo.photo_kind && (
        <DropdownMenuItem
          icon={<RefreshCw size={15} />}
          onSelect={() => setReplacing(photo)}
        >
          {t('eqPhotoReplace')}
        </DropdownMenuItem>
      )}
      {canManage && !photo.photo_kind && (
        <DropdownMenuItem icon={<Tag size={15} />} onSelect={() => setNaming(photo)}>
          {t('eqPhotoName')}
        </DropdownMenuItem>
      )}
      {canManage && !photo.is_cover && !hasFront && (
        <DropdownMenuItem icon={<Check size={15} />} onSelect={() => void makeCover(photo)}>
          {t('eqPhotoMakeCover')}
        </DropdownMenuItem>
      )}
      <DropdownMenuItem icon={<Download size={15} />} onSelect={() => void download(photo)}>
        {t('eqPhotoDownload')}
      </DropdownMenuItem>
      {canManage && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuItem
            tone="danger"
            icon={<Trash2 size={15} />}
            onSelect={() => void remove(photo)}
          >
            {t('eqPhotoDelete')}
          </DropdownMenuItem>
        </>
      )}
    </>
  )

  const tileWork = (key: string, photoId?: string): TileWork =>
    photoId && busy === photoId ? { status: 'uploading' } : (work[key] ?? IDLE)

  const sectionHead = (title: string, count: string, action?: ReactNode) => (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-baseline gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className="text-xs text-muted">{count}</span>
      </div>
      {action}
    </div>
  )

  let body
  if (read.status === 'loading')
    body = (
      <div className={GRID}>
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="aspect-[4/3] w-full rounded-lg" />
        ))}
      </div>
    )
  else if (read.status === 'error')
    body = <ErrorState description={t('eqPhotoErrLoad')} onRetry={onChanged} />
  else
    body = (
      <div className="space-y-6">
        {canManage && allOld && (
          <Notice tone="info" size="compact">
            {t('eqPhotoOldNotice')}
          </Notice>
        )}
        <section className="space-y-3">
          {sectionHead(
            t('eqPhotoSlotsTitle'),
            t('eqPhotoSlotsCount').replace('{count}', String(filled)),
          )}
          <ul className={GRID}>
            {EQUIPMENT_PHOTO_KINDS.map((kind) => {
              const photo = slots[kind]
              const key = kind
              return (
                <li key={kind}>
                  <PhotoTile
                    photo={photo}
                    label={kindLabel(kind)}
                    work={tileWork(key, photo?.id)}
                    canManage={canManage}
                    menu={photo ? menu(photo) : null}
                    onOpen={() => photo && open(photo)}
                    onPick={
                      canManage
                        ? () => openPicker(photo ? { mode: 'replace', photo } : { mode: 'add', kind })
                        : undefined
                    }
                    onDismissError={() => setTile(key, IDLE)}
                  />
                </li>
              )
            })}
          </ul>
        </section>
        <section className="space-y-3 border-t pt-5">
          {sectionHead(
            t('eqPhotoOthersTitle'),
            t('eqPhotoCount').replace('{count}', String(others.length)),
            canManage && (
              <Button
                size="sm"
                variant="primary"
                icon={<Plus size={14} aria-hidden="true" />}
                disabled={!roomAnywhere}
                title={!roomAnywhere ? t('eqPhotoErrLimit') : undefined}
                onClick={() => setUploadOpen(true)}
              >
                {t('eqPhotoUploadTitle')}
              </Button>
            ),
          )}
          <ul className={GRID}>
            {others.map((photo) => (
              <li key={photo.id}>
                <PhotoTile
                  photo={photo}
                  label={null}
                  work={tileWork(photo.id, photo.id)}
                  canManage={canManage}
                  menu={menu(photo)}
                  onOpen={() => open(photo)}
                  onDismissError={() => setTile(photo.id, IDLE)}
                />
              </li>
            ))}
            {canManage && left > 0 && (
              <li>
                <button
                  type="button"
                  onClick={() => setUploadOpen(true)}
                  className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <ImageIcon size={22} aria-hidden="true" />
                  <span className="text-[13px] font-medium">{t('eqPhotoAdd')}</span>
                </button>
              </li>
            )}
            {others.length === 0 && !canManage && (
              <li className="col-span-full py-6 text-center text-sm text-muted">
                {t('eqPhotoNone')}
              </li>
            )}
          </ul>
        </section>
      </div>
    )

  return (
    <div className="min-w-0">
      <PhotosDropZone
        enabled={canManage && read.status === 'ready'}
        onFiles={setBatch}
        onEmpty={() => toast({ title: t('eqPhotoDropNoPhotos'), tone: 'warning' })}
      >
        <Card className="min-w-0 space-y-4 p-5 max-sm:p-4">
          <h2 className="text-sm font-semibold">{t('eqUnitTabPhotos')}</h2>
          {body}
          <PhotoFormatsLine />
        </Card>
      </PhotosDropZone>

      <input
        ref={picker}
        type="file"
        accept={EQUIPMENT_PHOTO_ACCEPT}
        className="hidden"
        tabIndex={-1}
        aria-hidden="true"
        onChange={(event) => void onPicked(event.target.files?.[0])}
      />

      <Lightbox
        open={viewer !== null}
        onOpenChange={(next) => {
          if (!next) setViewer(null)
        }}
        items={shown.map((photo) => ({
          id: photo.id,
          src: photo.url as string,
          alt: photo.photo_kind ? kindLabel(photo.photo_kind) : photo.file_name,
        }))}
        index={viewer ?? 0}
        onIndexChange={setViewer}
        footer={
          current && (
            <>
              <span className="text-xs">
                {current.photo_kind && (
                  <span className="me-2 font-medium">{kindLabel(current.photo_kind)}</span>
                )}
                <bdi dir="ltr">{formatDate(saudiDateKey(current.created_at))}</bdi>
              </span>
              <span className="flex flex-wrap gap-2">
                {canManage && !current.is_cover && !hasFront && (
                  <Button
                    size="sm"
                    icon={<Check size={14} aria-hidden="true" />}
                    disabled={busy === current.id}
                    onClick={() => void makeCover(current)}
                  >
                    {t('eqPhotoMakeCover')}
                  </Button>
                )}
                <Button
                  size="sm"
                  icon={<Download size={14} aria-hidden="true" />}
                  onClick={() => void download(current)}
                >
                  {t('eqPhotoDownload')}
                </Button>
                {canManage && (
                  <Button
                    size="sm"
                    variant="danger"
                    icon={<Trash2 size={14} aria-hidden="true" />}
                    disabled={busy === current.id}
                    onClick={() => void remove(current)}
                  >
                    {t('eqPhotoDelete')}
                  </Button>
                )}
              </span>
            </>
          )
        }
      />
      <UploadEquipmentPhotosDialog
        open={uploadOpen}
        onOpenChange={setUploadOpen}
        equipmentId={equipmentId}
        unitLabel={unitLabel}
        left={left}
        onUploaded={(count) => {
          uploadedToast(count)
          onChanged()
        }}
        onSeveral={setBatch}
      />
      {batch && (
        <DistributePhotosDialog
          files={batch}
          equipmentId={equipmentId}
          taken={taken}
          othersLeft={left}
          onClose={() => setBatch(null)}
          onAllUploaded={uploadedToast}
          onChanged={onChanged}
        />
      )}
      <Dialog
        open={replacing !== null}
        onOpenChange={(next) => {
          if (!next) setReplacing(null)
        }}
        size="sm"
        title={
          replacing?.photo_kind
            ? t('eqPhotoReplaceTitle').replace('{name}', kindLabel(replacing.photo_kind))
            : t('eqPhotoReplace')
        }
        description={t('eqPhotoReplaceDesc')}
        footer={
          <>
            <Button variant="outline" onClick={() => setReplacing(null)}>
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                // The picker opens in this press (a phone refuses it later).
                if (replacing) openPicker({ mode: 'replace', photo: replacing })
                setReplacing(null)
              }}
            >
              {t('eqPhotoReplacePick')}
            </Button>
          </>
        }
      />
      <NamePhotoDialog
        open={naming !== null}
        onOpenChange={(next) => {
          if (!next) setNaming(null)
        }}
        taken={taken}
        saving={namingSaving}
        onSave={(kind) => void saveName(kind)}
      />
      {confirmDialog}
    </div>
  )
}
