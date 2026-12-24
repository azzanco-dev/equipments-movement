'use client'

/**
 * The rows of «قائمة المستندات» (Figma «المعدات» section 6): a table from
 * 768 px, a card per document on a phone. A row opens the unit on its
 * documents tab; «تجديد» (or «رفع» for a missing one) and the «...» menu's
 * writes show only with equipment.documents.manage, the file to every
 * reader. Presentational: the screen owns the read and the dialogs.
 */

import { ExternalLink, Eye, MoreHorizontal, Pencil, Trash2 } from 'lucide-react'
import { useRouter } from 'next/navigation'
import {
  AppLink,
  Badge,
  Button,
  DataTable,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
  Skeleton,
  type DataTableColumn,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  expiryWords,
  type EquipmentDocumentListRow,
} from '@/lib/equipmentDocumentList'
import {
  DOCUMENT_STATE_KEYS,
  DOCUMENT_STATE_TONES,
  REGISTRATION_VARIANT_KEYS,
} from '@/lib/equipmentDocuments'

export const unitDocumentsHref = (row: EquipmentDocumentListRow) =>
  `/equipment/${encodeURIComponent(row.equipment_id)}?tab=documents`

/** The registration by its kind once a file is stored, else the name. */
export function documentRowName(
  t: (key: TranslationKey) => string,
  row: Pick<
    EquipmentDocumentListRow,
    'document_type_key' | 'variant' | 'document_name'
  >,
): string {
  return row.document_type_key === 'registration' && row.variant
    ? t(REGISTRATION_VARIANT_KEYS[row.variant])
    : row.document_name
}

export interface DocumentRowsProps {
  rows: EquipmentDocumentListRow[]
  loading: boolean
  /** The units of one type of «ناقصة»: no dates, no file, «رفع». */
  missing: boolean
  canManage: boolean
  /** The document a write or an opening runs on. */
  busyId: string | null
  /** Units found through a previous code. */
  previousCodeIds: ReadonlySet<string>
  sort: string
  direction: 'asc' | 'desc'
  onSort: (field: string, direction: 'asc' | 'desc') => void
  onUpload: (row: EquipmentDocumentListRow) => void
  onView: (row: EquipmentDocumentListRow) => void
  onEdit: (row: EquipmentDocumentListRow) => void
  onDelete: (row: EquipmentDocumentListRow) => void
}

const WORDS_TONE = {
  expired: 'text-danger',
  expiring: 'text-warning',
  valid: 'text-muted',
  missing: 'text-muted',
} as const

function StateBadge({ row }: { row: EquipmentDocumentListRow }) {
  const { t } = useI18n()
  return (
    <Badge tone={DOCUMENT_STATE_TONES[row.state]} size="sm">
      {t(DOCUMENT_STATE_KEYS[row.state])}
    </Badge>
  )
}

function StateWords({ row }: { row: EquipmentDocumentListRow }) {
  const { lang } = useI18n()
  const words = expiryWords(row.days_left, lang)
  return words ? (
    <span className={cn('text-xs', WORDS_TONE[row.state])}>{words}</span>
  ) : null
}

function RowActions({
  row,
  wide = false,
  ...props
}: { row: EquipmentDocumentListRow; wide?: boolean } & Pick<
  DocumentRowsProps,
  'canManage' | 'busyId' | 'onUpload' | 'onView' | 'onEdit' | 'onDelete'
>) {
  const { t } = useI18n()
  const router = useRouter()
  const { canManage, busyId, onUpload, onView, onEdit, onDelete } = props
  const busy = row.document_id !== null && busyId === row.document_id
  const uploadLabel: TranslationKey =
    row.state === 'missing'
      ? 'eqDocTabUpload'
      : row.expiry === 'none' || !row.expires_on
        ? 'eqDocTabReplace'
        : 'eqDocTabRenew'
  const size = wide ? 'md' : 'sm'
  return (
    <span
      className={cn('flex items-center gap-1', wide ? 'gap-2' : 'justify-end')}
    >
      {canManage && (
        <Button
          variant="outline"
          size={size}
          className={wide ? 'flex-1' : undefined}
          disabled={busy}
          onClick={() => onUpload(row)}
        >
          {t(uploadLabel)}
        </Button>
      )}
      {row.document_id && (
        <IconButton
          variant={wide ? 'outline' : 'ghost'}
          size={size}
          label={t('eqDocTabView')}
          title={t('eqDocTabView')}
          icon={<Eye size={16} />}
          disabled={busy}
          onClick={() => onView(row)}
        />
      )}
      {row.document_id && (
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <IconButton
              variant={wide ? 'outline' : 'ghost'}
              size={size}
              label={t('eqDocTabMore')}
              title={t('eqDocTabMore')}
              icon={<MoreHorizontal size={16} />}
              disabled={busy}
            />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem
              icon={<ExternalLink size={15} aria-hidden="true" />}
              onSelect={() => router.push(unitDocumentsHref(row))}
            >
              {t('eqDocsListOpenUnit')}
            </DropdownMenuItem>
            {canManage && (
              <>
                <DropdownMenuItem
                  icon={<Pencil size={15} aria-hidden="true" />}
                  onSelect={() => onEdit(row)}
                >
                  {t('eqDocTabEditDates')}
                </DropdownMenuItem>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  tone="danger"
                  icon={<Trash2 size={15} aria-hidden="true" />}
                  onSelect={() => onDelete(row)}
                >
                  {t('eqDocTabDelete')}
                </DropdownMenuItem>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </span>
  )
}

function DocumentName({ row }: { row: EquipmentDocumentListRow }) {
  const { t } = useI18n()
  return (
    <>
      <span className="block break-words font-medium">
        {documentRowName(t, row)}
      </span>
      {row.document_type_id === null && (
        <span className="block text-xs text-muted">{t('eqDocOther')}</span>
      )}
    </>
  )
}

function PreviousCode() {
  const { t } = useI18n()
  return (
    <Badge tone="neutral" size="sm">
      {t('previousCodeBadge')}
    </Badge>
  )
}

export function DocumentRows(props: DocumentRowsProps) {
  const { t } = useI18n()
  const router = useRouter()
  const { rows, loading, missing, previousCodeIds } = props

  const columns: DataTableColumn<EquipmentDocumentListRow>[] = [
    {
      key: 'equipment_code',
      header: t('eqListColUnit'),
      sortable: !missing,
      cell: (row) => (
        <>
          <span className="flex items-center gap-1.5">
            <bdi dir="ltr" className="font-bold">
              {row.equipment_code}
            </bdi>
            {previousCodeIds.has(row.equipment_id) && <PreviousCode />}
          </span>
          {/* The block is the span: a block bdi would align a Latin type to
              the far side of the cell. */}
          <span className="block text-xs text-muted">
            <bdi>{row.equipment_type}</bdi>
          </span>
        </>
      ),
    },
    {
      key: 'document_name',
      header: t('eqDocsListColDocument'),
      sortable: !missing,
      cell: (row) => <DocumentName row={row} />,
    },
    {
      key: 'state',
      header: t('eqListColState'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1.5">
          <StateBadge row={row} />
          <StateWords row={row} />
        </span>
      ),
    },
    ...(missing
      ? []
      : [
          {
            key: 'expires_on',
            header: t('eqDocsListColExpiry'),
            sortable: true,
            cell: (row: EquipmentDocumentListRow) =>
              row.expires_on ? (
                <bdi dir="ltr" className="tabular-nums">
                  {formatDate(row.expires_on)}
                </bdi>
              ) : (
                <span className="text-muted">{t('eqDocTabNoExpiry')}</span>
              ),
          },
        ]),
    {
      key: 'actions',
      header: <span className="sr-only">{t('actions')}</span>,
      align: 'end',
      width: '12rem',
      cell: (row) => <RowActions row={row} {...props} />,
    },
  ]

  return (
    <>
      <DataTable
        className="hidden md:block"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.row_key}
        rowHref={unitDocumentsHref}
        onRowClick={(row) => router.push(unitDocumentsHref(row))}
        sort={missing ? null : { key: props.sort, direction: props.direction }}
        onSortChange={props.onSort}
        loading={loading}
        loadingRows={8}
        caption={t('eqDocsListTitle')}
        cellTextClassName="text-[13px]"
        cellClassName="py-2"
      />
      {loading && rows.length === 0 ? (
        <div className="space-y-3 md:hidden" aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-36 rounded-xl" />
          ))}
        </div>
      ) : (
        <ul
          className={cn(
            'space-y-3 md:hidden',
            loading && 'pointer-events-none opacity-60',
          )}
          aria-label={t('eqDocsListTitle')}
        >
          {rows.map((row) => (
            <li
              key={row.row_key}
              className="space-y-2.5 rounded-xl border bg-bg p-3.5"
            >
              <AppLink
                href={unitDocumentsHref(row)}
                className="block space-y-2.5 rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 text-sm">
                    <DocumentName row={row} />
                    <span className="mt-0.5 flex flex-wrap items-center gap-1.5 text-xs">
                      <bdi dir="ltr" className="font-bold">
                        {row.equipment_code}
                      </bdi>
                      {previousCodeIds.has(row.equipment_id) && (
                        <PreviousCode />
                      )}
                      <bdi className="text-muted">{row.equipment_type}</bdi>
                    </span>
                  </span>
                  <StateBadge row={row} />
                </span>
                {row.document_id && (
                  <span className="flex items-center justify-between gap-2 text-[13px]">
                    {row.expires_on ? (
                      <bdi dir="ltr" className="font-medium tabular-nums">
                        {formatDate(row.expires_on)}
                      </bdi>
                    ) : (
                      <span className="text-muted">
                        {t('eqDocTabNoExpiry')}
                      </span>
                    )}
                    <StateWords row={row} />
                  </span>
                )}
              </AppLink>
              {(row.document_id || props.canManage) && (
                <RowActions row={row} wide {...props} />
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
