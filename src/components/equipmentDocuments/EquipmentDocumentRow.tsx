'use client'

import type { CSSProperties } from 'react'
import {
  Eye,
  FileText,
  History,
  MoreHorizontal,
  Pencil,
  Plus,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Truck,
} from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import {
  DOCUMENT_STATE_KEYS,
  REGISTRATION_VARIANT_KEYS,
  daysBetween,
  type DocumentExpiry,
  type DocumentState,
  type DocumentTypeKey,
  type EquipmentDocument,
} from '@/lib/equipmentDocuments'

/** The state shown on a row: a required document's, or «مرفوع» for an
 *  optional file without an expiry. */
export type EquipmentDocumentRowState = DocumentState | 'uploaded'

/** One line of the documents tab. */
export interface EquipmentDocumentTabRow {
  key: string
  /** null = an «other» document (named by its title). */
  typeId: string | null
  typeKey: DocumentTypeKey | null
  name: string
  expiry: DocumentExpiry
  state: EquipmentDocumentRowState
  /** Days to the expiry (negative = days since it expired). */
  daysLeft: number | null
  file: EquipmentDocument | null
  /** The older files of the type, newest first. */
  history: EquipmentDocument[]
  /** Why the unit needs it («تصنيف رافعات», «شرط: استمارة»). */
  reason: { text: string; tone: 'info' | 'warning' } | null
  /** An optional type («اختياري» badge in «مستندات اخرى»). */
  optional: boolean
}

type Tone = 'success' | 'warning' | 'danger' | 'neutral'
const STATE_TONE: Readonly<Record<EquipmentDocumentRowState, Tone>> = {
  valid: 'success',
  expiring: 'warning',
  expired: 'danger',
  missing: 'neutral',
  uploaded: 'neutral',
}

/** The light fill and strong text of a tone (the owner: light colours). */
export function toneStyle(tone: Tone): CSSProperties | undefined {
  if (tone === 'neutral') return undefined
  return { backgroundColor: `var(--${tone}-soft)`, color: `var(--${tone})` }
}

/** How much of the document's period has passed (0–100), or null. */
export function timeUsedPercent(
  issuedOn: string | null,
  expiresOn: string | null,
  today: string,
): number | null {
  if (!issuedOn || !expiresOn) return null
  const total = daysBetween(issuedOn, expiresOn)
  if (total <= 0) return 100
  const used = daysBetween(issuedOn, today)
  return Math.round(Math.min(Math.max(used / total, 0), 1) * 100)
}

function RowIcon({ row }: { row: EquipmentDocumentTabRow }) {
  const tone = STATE_TONE[row.state]
  const Icon =
    row.typeKey === 'registration'
      ? Truck
      : row.typeId === null
        ? FileText
        : row.state === 'missing'
          ? Shield
          : row.state === 'expired'
            ? ShieldAlert
            : ShieldCheck
  return (
    <span
      aria-hidden="true"
      style={toneStyle(tone === 'neutral' && row.state === 'uploaded' ? 'success' : tone)}
      className={cn(
        'flex h-9 w-9 shrink-0 items-center justify-center rounded-lg',
        tone === 'neutral' && row.state === 'missing' && 'bg-surface-hover text-muted',
      )}
    >
      <Icon size={17} />
    </span>
  )
}

export interface EquipmentDocumentRowProps {
  row: EquipmentDocumentTabRow
  today: string
  canManage: boolean
  busy: boolean
  onUpload: () => void
  onView: () => void
  onEdit: () => void
  onHistory: () => void
  onDelete: () => void
  onChangeVariant: () => void
}

/**
 * A document of the unit (approved in Figma, «المعدات / صفحة المعدة /
 * المستندات»): the icon in the state's light colour, the name with its file
 * and why it is needed, the period «من … الى …» over a thin bar of the time
 * used, the state with the days left, then «تجديد» / «استبدال» / «رفع», the
 * eye and the «...» menu. A missing document is a dashed row.
 */
export function EquipmentDocumentRow({
  row,
  today,
  canManage,
  busy,
  onUpload,
  onView,
  onEdit,
  onHistory,
  onDelete,
  onChangeVariant,
}: EquipmentDocumentRowProps) {
  const { t } = useI18n()
  const { file } = row
  const missing = !file
  const registration = row.typeKey === 'registration'
  const title =
    registration && file?.variant ? t(REGISTRATION_VARIANT_KEYS[file.variant]) : row.name
  const otherVariant =
    registration && file?.variant
      ? t(REGISTRATION_VARIANT_KEYS[file.variant === 'istimara' ? 'customs_card' : 'istimara'])
      : null
  const tone = STATE_TONE[row.state]
  const percent = file ? timeUsedPercent(file.issued_on, file.expires_on, today) : null
  const urgent = row.state === 'expired' || row.state === 'expiring'
  const replaceWord = row.expiry === 'none' || !file?.expires_on
  const menu = canManage || row.history.length > 0

  return (
    <div
      className={cn(
        'rounded-xl border p-3',
        missing ? 'border-dashed bg-surface' : 'bg-bg',
      )}
    >
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 md:grid-cols-[minmax(0,1fr)_minmax(0,15rem)_7.5rem_auto]">
        {/* name */}
        <div className="col-span-2 flex min-w-0 items-center gap-3 md:col-span-1">
          <RowIcon row={row} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="truncate text-sm font-semibold">{title}</span>
              {registration && file && canManage && (
                <button
                  type="button"
                  onClick={onChangeVariant}
                  disabled={busy}
                  className="rounded bg-surface-hover px-1.5 text-xs leading-5 text-fg transition-colors hover:bg-border disabled:opacity-50"
                >
                  {t('eqDocTabChangeVariant')}
                </button>
              )}
            </div>
            <div className="mt-0.5 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
              {missing ? (
                <span>{t('eqDocTabRequiredHere')}</span>
              ) : (
                <span className="min-w-0 truncate" title={file.file_name}>
                  {otherVariant && (
                    <>
                      {t('eqDocTabOrVariant').replace('{name}', otherVariant)}
                      {' · '}
                    </>
                  )}
                  <bdi dir="ltr">{file.file_name}</bdi>
                </span>
              )}
              {row.reason && (
                <Badge size="sm" tone={row.reason.tone}>
                  {row.reason.text}
                </Badge>
              )}
              {row.optional && <Badge size="sm">{t('eqDocRequirementOptional')}</Badge>}
            </div>
          </div>
        </div>

        {/* period */}
        <div className="col-span-2 min-w-0 md:col-span-1">
          {missing ? (
            <p className="text-xs text-muted">{t('eqDocTabNoFile')}</p>
          ) : file.expires_on ? (
            <>
              <div className="flex items-baseline justify-between gap-2 text-xs">
                <span className="text-muted">
                  {file.issued_on && (
                    <>
                      {t('eqDocTabFrom')} <bdi dir="ltr">{formatDate(file.issued_on)}</bdi>
                    </>
                  )}
                </span>
                <span className="font-semibold">
                  {t('eqDocTabTo')} <bdi dir="ltr">{formatDate(file.expires_on)}</bdi>
                </span>
              </div>
              {percent !== null && (
                <div
                  className="mt-1.5 h-1 overflow-hidden rounded-full bg-surface-hover"
                  role="img"
                  aria-label={t('eqDocTabTimeUsed').replace('{percent}', String(percent))}
                >
                  <div
                    className="h-full rounded-full"
                    style={{
                      width: `${percent}%`,
                      backgroundColor:
                        tone === 'neutral' ? 'var(--muted)' : `var(--${tone})`,
                    }}
                  />
                </div>
              )}
            </>
          ) : (
            <p className="text-xs text-muted">{t('eqDocTabNoExpiry')}</p>
          )}
        </div>

        {/* state */}
        <div className="min-w-0">
          {row.state === 'missing' ? (
            <span className="text-sm text-muted">{t('eqDocStateMissing')}</span>
          ) : row.state === 'uploaded' ? (
            <Badge size="sm">{t('eqDocTabUploaded')}</Badge>
          ) : (
            <div className="flex flex-col items-start gap-0.5">
              <Badge size="sm" tone={tone === 'neutral' ? 'neutral' : tone}>
                {t(DOCUMENT_STATE_KEYS[row.state])}
              </Badge>
              {row.daysLeft !== null && (
                <span className="text-xs" style={{ color: `var(--${tone})` }}>
                  {row.state === 'expired'
                    ? t('eqDocTabDaysAgo').replace('{days}', String(Math.abs(row.daysLeft)))
                    : row.daysLeft === 0
                      ? t('eqDocTabExpiresToday')
                      : t('eqDocTabDaysLeft').replace('{days}', String(row.daysLeft))}
                </span>
              )}
            </div>
          )}
        </div>

        {/* actions */}
        <div className="flex items-center justify-end gap-1">
          {missing ? (
            canManage && (
              <Button
                size="sm"
                variant="primary"
                icon={<Plus size={14} aria-hidden="true" />}
                onClick={onUpload}
                disabled={busy}
              >
                {t('eqDocTabUpload')}
              </Button>
            )
          ) : (
            <>
              {canManage && row.typeId !== null && (
                <Button
                  size="sm"
                  variant={urgent ? 'primary' : 'outline'}
                  onClick={onUpload}
                  disabled={busy}
                >
                  {replaceWord ? t('eqDocTabReplace') : t('eqDocTabRenew')}
                </Button>
              )}
              <IconButton
                size="sm"
                label={t('eqDocTabView')}
                title={t('eqDocTabView')}
                icon={<Eye size={15} />}
                onClick={onView}
                disabled={busy}
              />
              {menu ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <IconButton
                      size="sm"
                      label={t('eqDocTabMore')}
                      title={t('eqDocTabMore')}
                      icon={<MoreHorizontal size={15} />}
                      disabled={busy}
                    />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent>
                    {canManage && (
                      <DropdownMenuItem icon={<Pencil size={15} />} onSelect={onEdit}>
                        {row.typeId === null ? t('eqDocTabEdit') : t('eqDocTabEditDates')}
                      </DropdownMenuItem>
                    )}
                    {row.history.length > 0 && (
                      <DropdownMenuItem icon={<History size={15} />} onSelect={onHistory}>
                        {t('eqDocTabHistoryCount').replace(
                          '{count}',
                          String(row.history.length),
                        )}
                      </DropdownMenuItem>
                    )}
                    {canManage && (
                      <>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem
                          tone="danger"
                          icon={<Trash2 size={15} />}
                          onSelect={onDelete}
                        >
                          {t('eqDocTabDelete')}
                        </DropdownMenuItem>
                      </>
                    )}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <span className="w-7" aria-hidden="true" />
              )}
            </>
          )}
        </div>
      </div>

      {row.history.length > 0 && (
        <button
          type="button"
          onClick={onHistory}
          className="mt-2 inline-flex items-center gap-1 text-xs text-muted transition-colors hover:text-fg"
        >
          <History size={13} aria-hidden="true" />
          {t('eqDocTabHistory')}
        </button>
      )}
    </div>
  )
}
