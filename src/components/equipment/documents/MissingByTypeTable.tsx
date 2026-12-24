'use client'

/**
 * The card «ناقصة» (Figma «المعدات» section 6): one row per document type
 * with a unit that needs it and has no file, most missing first (the order of
 * the read), with how many units need it and how many have it. «عرض المعدات»
 * opens that type's units.
 */

import { ArrowDown } from 'lucide-react'
import {
  AppLink,
  DataTable,
  Skeleton,
  buttonClasses,
  type DataTableColumn,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { MissingByTypeRow } from '@/lib/equipmentDocumentList'

const number = (value: number) => value.toLocaleString('en-US')

function Uploaded({ row }: { row: MissingByTypeRow }) {
  const share = row.needed_count
    ? Math.min(100, (row.uploaded_count / row.needed_count) * 100)
    : 0
  return (
    <span className="flex items-center gap-2.5">
      <span
        className="h-1.5 w-full max-w-[200px] overflow-hidden rounded-full bg-surface-hover"
        aria-hidden="true"
      >
        <span
          className="block h-full rounded-full bg-muted"
          style={{ width: `${share}%` }}
        />
      </span>
      <span className="shrink-0 text-xs tabular-nums text-muted">
        {number(row.uploaded_count)}
      </span>
    </span>
  )
}

export function MissingByTypeTable({
  rows,
  loading,
  hrefOf,
  onOpen,
}: {
  rows: MissingByTypeRow[]
  loading: boolean
  /** The page on that type, for a new tab. */
  hrefOf: (row: MissingByTypeRow) => string
  onOpen: (row: MissingByTypeRow) => void
}) {
  const { t } = useI18n()
  const show = (row: MissingByTypeRow, wide = false) => (
    <AppLink
      href={hrefOf(row)}
      onNavigate={() => onOpen(row)}
      aria-label={`${t('eqDocsListShowUnits')}: ${row.document_name}`}
      className={buttonClasses({
        variant: 'outline',
        size: wide ? 'md' : 'sm',
        className: wide ? 'w-full' : undefined,
      })}
    >
      {t('eqDocsListShowUnits')}
    </AppLink>
  )
  const columns: DataTableColumn<MissingByTypeRow>[] = [
    {
      key: 'document_name',
      header: t('eqDocsListColDocument'),
      cell: (row) => <span className="font-medium">{row.document_name}</span>,
    },
    {
      key: 'needed_count',
      header: t('eqDocsListColNeeded'),
      cell: (row) => (
        <span className="tabular-nums">{number(row.needed_count)}</span>
      ),
    },
    {
      key: 'uploaded_count',
      header: t('eqDocsListColUploaded'),
      width: '17rem',
      cell: (row) => <Uploaded row={row} />,
    },
    {
      key: 'missing_count',
      header: (
        <span className="inline-flex items-center gap-1.5 text-fg">
          {t('eqDocsListMissing')}
          <ArrowDown size={13} aria-hidden="true" />
        </span>
      ),
      cell: (row) => (
        <span className="font-bold tabular-nums">
          {number(row.missing_count)}
        </span>
      ),
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('actions')}</span>,
      align: 'end',
      cell: (row) => show(row),
    },
  ]
  return (
    <>
      <DataTable
        className="hidden md:block"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.document_type_id}
        loading={loading}
        loadingRows={8}
        caption={t('eqDocsListMissing')}
        cellTextClassName="text-[13px]"
        cellClassName="py-2"
      />
      {loading && rows.length === 0 ? (
        <div className="space-y-3 md:hidden" aria-busy="true">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-32 rounded-xl" />
          ))}
        </div>
      ) : (
        <ul
          className={cn(
            'space-y-3 md:hidden',
            loading && 'pointer-events-none opacity-60',
          )}
          aria-label={t('eqDocsListMissing')}
        >
          {rows.map((row) => (
            <li
              key={row.document_type_id}
              className="space-y-2.5 rounded-xl border bg-bg p-3.5"
            >
              <span className="flex items-start justify-between gap-2 text-sm">
                <span className="min-w-0 break-words font-medium">
                  {row.document_name}
                </span>
                <span className="shrink-0 font-bold tabular-nums">
                  {number(row.missing_count)}
                </span>
              </span>
              <span className="flex items-center justify-between text-xs text-muted">
                <span>{t('eqDocsListColNeeded')}</span>
                <span className="tabular-nums">{number(row.needed_count)}</span>
              </span>
              <span className="block text-xs text-muted">
                <span className="mb-1 block">{t('eqDocsListColUploaded')}</span>
                <Uploaded row={row} />
              </span>
              {show(row, true)}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
