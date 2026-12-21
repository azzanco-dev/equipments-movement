'use client'

import type { ReactNode } from 'react'
import { AlertCircle, ImageIcon, MoreHorizontal, Plus, X } from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
  IconButton,
  Spinner,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import type { EquipmentPhotoView } from '@/lib/equipmentPhotosData'

/** What a tile is doing besides showing its photo (0272: an upload or a
 *  failed upload shows inside the slot, which stays usable). */
export type TileWork =
  | { status: 'idle' }
  | { status: 'uploading' }
  | { status: 'error'; messageKey: TranslationKey }

const FRAME =
  'relative block aspect-[4/3] w-full overflow-hidden rounded-lg border bg-surface'

/**
 * One photo of the «الصور» tab: a named slot or a photo of «صور اخرى». The
 * photo fills the tile (`object-cover`, owner 2026-12-21 «وخليه OBJECT COVER»;
 * the viewer and the download keep it whole), «الرئيسية»
 * on the cover, «...» for its menu, then its name and date under it. An empty
 * slot is a dashed button that opens the picker for that slot.
 */
export function PhotoTile({
  photo,
  label,
  work,
  canManage,
  menu,
  onOpen,
  onPick,
  onDismissError,
}: {
  photo: EquipmentPhotoView | null
  /** The slot's name; null for a photo of «صور اخرى». */
  label: string | null
  work: TileWork
  canManage: boolean
  menu: ReactNode
  onOpen: () => void
  /** Opens the file picker for this tile (an empty slot, or after a failure). */
  onPick?: () => void
  onDismissError?: () => void
}) {
  const { t } = useI18n()
  const busy = work.status === 'uploading'

  let frame: ReactNode
  if (photo)
    frame = (
      <button
        type="button"
        onClick={onOpen}
        className={`${FRAME} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        aria-label={label ? `${t('eqPhotoOpen')}: ${label}` : t('eqPhotoOpen')}
      >
        {photo.url ? (
          <img
            src={photo.url}
            alt={label ?? photo.file_name}
            loading="lazy"
            className="h-full w-full object-cover"
          />
        ) : (
          <span className="flex h-full items-center justify-center text-muted">
            <ImageIcon size={28} aria-hidden="true" />
          </span>
        )}
      </button>
    )
  else if (canManage && label)
    frame = (
      <button
        type="button"
        onClick={onPick}
        disabled={busy}
        aria-label={t('eqPhotoSlotUploadAria').replace('{name}', label)}
        className="flex aspect-[4/3] w-full flex-col items-center justify-center gap-1.5 rounded-lg border-2 border-dashed text-muted transition-colors hover:bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <Plus size={20} aria-hidden="true" />
        <span className="text-[13px] font-medium">{t('eqPhotoSlotUpload')}</span>
      </button>
    )
  else
    frame = (
      <div className={`${FRAME} flex flex-col items-center justify-center gap-1.5 text-muted`}>
        <ImageIcon size={22} aria-hidden="true" />
        <span className="text-xs">{t('eqPhotoSlotEmpty')}</span>
      </div>
    )

  return (
    <div className="min-w-0 space-y-1.5">
      <div className="relative">
        {frame}
        {photo && (
          <div className="pointer-events-none absolute inset-x-2 top-2 flex items-start justify-between gap-2">
            {photo.is_cover ? (
              <Badge tone="success" size="sm">
                {t('eqPhotoCover')}
              </Badge>
            ) : (
              <span />
            )}
            <span className="pointer-events-auto">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    size="sm"
                    variant="outline"
                    label={t('eqPhotoMore')}
                    icon={<MoreHorizontal size={15} />}
                    disabled={busy}
                    className="bg-bg"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent>{menu}</DropdownMenuContent>
              </DropdownMenu>
            </span>
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg"
            style={{ background: 'color-mix(in srgb, var(--bg) 72%, transparent)' }}
          >
            <Spinner size="md" />
          </div>
        )}
        {work.status === 'error' && (
          <div
            role="alert"
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 rounded-lg border border-danger p-3 text-center text-danger"
            style={{ background: 'color-mix(in srgb, var(--danger-soft) 94%, transparent)' }}
          >
            {onDismissError && (
              <IconButton
                size="sm"
                variant="ghost"
                label={t('close')}
                icon={<X size={14} />}
                onClick={onDismissError}
                className="absolute end-1 top-1 text-danger"
              />
            )}
            <AlertCircle size={18} aria-hidden="true" />
            <span className="text-xs font-medium">{t(work.messageKey)}</span>
            {onPick && (
              <Button size="sm" variant="outline" onClick={onPick}>
                {t('eqPhotoSlotPickAgain')}
              </Button>
            )}
          </div>
        )}
      </div>
      {(label || photo) && (
        <div className="flex min-w-0 items-baseline justify-between gap-2 max-sm:flex-col max-sm:items-start max-sm:gap-0">
          {/* The tail of a final «ر» hangs past the end of the word's box (the
              left in RTL), and the box is only as wide as the word, so a clip
              there ate it («حرف الراء ماكول منه», owner 2026-12-21). `pe-1`
              gives it room inside the clip; `truncate-safe` keeps the room
              below the line for the descenders. */}
          {label && (
            <span className="truncate-safe pe-1 text-[13px] font-medium">{label}</span>
          )}
          {photo && (
            <span className="shrink-0 text-[11px] text-muted">
              <bdi dir="ltr">{formatDate(saudiDateKey(photo.created_at))}</bdi>
            </span>
          )}
        </div>
      )}
    </div>
  )
}
