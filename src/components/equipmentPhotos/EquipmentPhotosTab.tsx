'use client'

import { useState } from 'react'
import {
  Check,
  Download,
  ImageIcon,
  MoreHorizontal,
  Plus,
  Trash2,
} from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  ErrorState,
  IconButton,
  Lightbox,
  Skeleton,
  useConfirm,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import { photosLeft } from '@/lib/equipmentPhotos'
import {
  deleteEquipmentPhoto,
  equipmentPhotoDownloadUrl,
  equipmentPhotoMessageKey,
  setEquipmentPhotoCover,
  type EquipmentPhotoView,
} from '@/lib/equipmentPhotosData'
import type { UnitPhotosRead } from './useEquipmentPhotos'
import { UploadEquipmentPhotosDialog } from './UploadEquipmentPhotosDialog'
import { PhotoFormatsLine } from './PhotoFormatsLine'

/**
 * «الصور» of the unit page (migration 0219, approved in Figma 2026-11-29):
 * a card with «N من 10 صور», «رفع صور», the photos three a row (the cover
 * first with «الرئيسية»), the date and the uploader under each, «...» with
 * «تعيين كصورة رئيسية», «تنزيل», «حذف الصورة», a dashed «اضف صورة» tile
 * while the unit takes more, and the large viewer on a click.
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
  const [viewer, setViewer] = useState<number | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const photos = read.status === 'ready' ? read.photos : []
  const left = photosLeft(photos.length)
  // The viewer shows the photos that have a link (all of them normally).
  const shown = photos.filter((photo) => photo.url)
  const current = viewer !== null ? (shown[viewer] ?? null) : null
  const nameOf = (photo: EquipmentPhotoView) =>
    photo.uploaded_by && read.status === 'ready'
      ? (read.names.get(photo.uploaded_by) ?? null)
      : null

  const fail = (error: unknown) =>
    toast({ title: t(equipmentPhotoMessageKey(error)), tone: 'danger' })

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

  let body
  if (read.status === 'loading')
    body = (
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="aspect-[16/11] w-full rounded-lg" />
        ))}
      </div>
    )
  else if (read.status === 'error')
    body = <ErrorState description={t('eqPhotoErrLoad')} onRetry={onChanged} />
  else
    body = (
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {photos.map((photo) => {
          const uploader = nameOf(photo)
          return (
            <li key={photo.id} className="min-w-0 space-y-1.5">
              <div className="relative">
                <button
                  type="button"
                  onClick={() => setViewer(Math.max(shown.indexOf(photo), 0))}
                  className="block aspect-[16/11] w-full overflow-hidden rounded-lg bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  aria-label={t('eqPhotoOpen')}
                >
                  {photo.url ? (
                    <img
                      src={photo.url}
                      alt={photo.file_name}
                      loading="lazy"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <span className="flex h-full items-center justify-center text-muted">
                      <ImageIcon size={28} aria-hidden="true" />
                    </span>
                  )}
                </button>
                <div className="absolute inset-x-2 top-2 flex items-start justify-between gap-2">
                  {photo.is_cover ? (
                    <Badge tone="success" size="sm">
                      {t('eqPhotoCover')}
                    </Badge>
                  ) : (
                    <span />
                  )}
                  <DropdownMenu>
                    <DropdownMenuTrigger asChild>
                      <IconButton
                        size="sm"
                        variant="outline"
                        label={t('eqPhotoMore')}
                        icon={<MoreHorizontal size={15} />}
                        disabled={busy === photo.id}
                        className="bg-bg"
                      />
                    </DropdownMenuTrigger>
                    <DropdownMenuContent>
                      {canManage && !photo.is_cover && (
                        <DropdownMenuItem
                          icon={<Check size={15} />}
                          onSelect={() => void makeCover(photo)}
                        >
                          {t('eqPhotoMakeCover')}
                        </DropdownMenuItem>
                      )}
                      <DropdownMenuItem
                        icon={<Download size={15} />}
                        onSelect={() => void download(photo)}
                      >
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
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </div>
              <p className="text-[11px] text-muted">
                <bdi dir="ltr">{formatDate(saudiDateKey(photo.created_at))}</bdi>
                {uploader ? ` · ${uploader}` : ''}
              </p>
            </li>
          )
        })}
        {canManage && left > 0 && (
          <li>
            <button
              type="button"
              onClick={() => setUploadOpen(true)}
              className="flex aspect-[16/11] w-full flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-muted transition-colors hover:bg-surface-hover"
            >
              <ImageIcon size={24} aria-hidden="true" />
              <span className="text-[13px] font-medium">{t('eqPhotoAdd')}</span>
            </button>
          </li>
        )}
        {photos.length === 0 && !canManage && (
          <li className="col-span-full py-8 text-center text-sm text-muted">
            {t('eqPhotoNone')}
          </li>
        )}
      </ul>
    )

  return (
    <Card className="min-w-0 space-y-4 p-5 max-sm:p-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">{t('eqUnitTabPhotos')}</h2>
          <p className="text-xs text-muted">
            {t('eqPhotoCount').replace('{count}', String(photos.length))}
          </p>
        </div>
        {canManage && (
          <Button
            size="sm"
            variant="primary"
            icon={<Plus size={14} aria-hidden="true" />}
            disabled={left === 0 || read.status !== 'ready'}
            title={left === 0 ? t('eqPhotoErrLimit') : undefined}
            onClick={() => setUploadOpen(true)}
          >
            {t('eqPhotoUploadTitle')}
          </Button>
        )}
      </div>
      {body}
      <PhotoFormatsLine />

      <Lightbox
        open={viewer !== null}
        onOpenChange={(open) => {
          if (!open) setViewer(null)
        }}
        items={shown.map((photo) => ({
          id: photo.id,
          src: photo.url as string,
          alt: photo.file_name,
        }))}
        index={viewer ?? 0}
        onIndexChange={setViewer}
        footer={
          current && (
            <>
              <span className="text-xs">
                {nameOf(current)
                  ? t('eqPhotoUploadedBy').replace('{name}', nameOf(current) as string)
                  : null}{' '}
                <bdi dir="ltr">{formatDate(saudiDateKey(current.created_at))}</bdi>
              </span>
              <span className="flex flex-wrap gap-2">
                {canManage && !current.is_cover && (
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
          toast({
            title: t('eqPhotoUploadedToast').replace('{count}', String(count)),
            tone: 'success',
          })
          onChanged()
        }}
      />
      {confirmDialog}
    </Card>
  )
}
