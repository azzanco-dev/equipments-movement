import type { ReactNode } from 'react'
import { Building2, Edit2, Eye, FolderTree, Trash2 } from 'lucide-react'
import { Badge, DataTable, EmptyState, ErrorState, IconButton } from '@/components/ui'
import type { DataTableColumn } from '@/components/ui'
import { RelativeTime } from '@/components/RelativeTime'
import { CompletenessRing } from '@/components/parties/CompletenessRing'
import { useI18n } from '@/i18n/I18nContext'
import { companyStatusHintKey, companyStatusLabelKey } from '@/lib/companyStatus'
import { localizedName } from '@/lib/localizedName'
import {
  COMPANY_COMPLETENESS_FIELDS,
  partyCompleteness,
} from '@/lib/partyCompleteness'
import type { Company } from '@/lib/types'

/** Same pattern as `screens/equipment/EquipmentTable.tsx` (see the comment
 *  there). Companies and projects show a single localized name column
 *  because that is what the list has always shown; the toolbar's own sort
 *  menu still covers sorting by the Arabic or English name individually. */
export interface CompaniesTableProps {
  rows: Company[]
  loading: boolean
  error: string | null
  onRetry: () => void
  sort: string
  direction: 'asc' | 'desc'
  onSortChange: (key: string, direction: 'asc' | 'desc') => void
  /** 0289: the column «الحالة»; false while the database has no status yet. */
  showStatus?: boolean
  /** Opens the company's details (EM-260): the name and the eye button. */
  onOpen?: (company: Company) => void
  /** Omitted without `companies_projects.edit`: the row shows no edit button. */
  onEdit?: (company: Company) => void
  onManageProjects: (company: Company) => void
  /** Omitted without `companies_projects.edit`: the row shows no delete button. */
  onDelete?: (company: Company) => void
  emptyAction?: ReactNode
}

export function CompaniesTable({
  rows,
  loading,
  error,
  onRetry,
  sort,
  direction,
  onSortChange,
  showStatus = false,
  onOpen,
  onEdit,
  onManageProjects,
  onDelete,
  emptyAction,
}: CompaniesTableProps) {
  const { t, lang } = useI18n()

  if (error) return <ErrorState description={error} onRetry={onRetry} />

  if (!loading && rows.length === 0)
    return (
      <EmptyState
        icon={<Building2 size={28} aria-hidden="true" />}
        title={t('noCompanies')}
        action={emptyAction}
      />
    )

  const columns: DataTableColumn<Company>[] = [
    {
      key: 'name_ar',
      header: t('company'),
      sortable: true,
      className: 'font-semibold',
      cell: (row) =>
        onOpen ? (
          <button
            type="button"
            className="text-start font-semibold hover:underline focus-visible:underline"
            onClick={() => onOpen(row)}
          >
            {localizedName(lang, row.name_ar, row.name_en)}
          </button>
        ) : (
          localizedName(lang, row.name_ar, row.name_en)
        ),
    },
    // 0289 (owner 2026-12-23): «نشط» while a unit is inside one of the
    // client's projects, else «غير نشط»; kept by the database, read only.
    ...(showStatus
      ? [
          {
            key: 'has_units_inside',
            header: t('companyStatus'),
            cell: (row: Company) => {
              const active = row.has_units_inside === true
              return (
                <span title={t(companyStatusHintKey(active))}>
                  <Badge tone={active ? 'success' : 'neutral'} size="sm">
                    {t(companyStatusLabelKey(active))}
                  </Badge>
                </span>
              )
            },
          } satisfies DataTableColumn<Company>,
        ]
      : []),
    {
      key: 'actions',
      header: t('actions'),
      cell: (row) => (
        <span className="flex items-center gap-1">
          {onOpen && (
            <IconButton
              size="sm"
              label={t('companyDetailsDialogTitle')}
              title={t('companyDetailsDialogTitle')}
              icon={<Eye size={15} />}
              onClick={() => onOpen(row)}
            />
          )}
          {onEdit && (
            <IconButton
              size="sm"
              label={t('edit')}
              title={t('edit')}
              icon={<Edit2 size={15} />}
              onClick={() => onEdit(row)}
            />
          )}
          <IconButton
            size="sm"
            label={t('manageProjects')}
            title={t('manageProjects')}
            icon={<FolderTree size={15} />}
            onClick={() => onManageProjects(row)}
          />
          {onDelete && (
            <IconButton
              size="sm"
              label={t('delete')}
              title={t('delete')}
              icon={<Trash2 size={15} />}
              onClick={() => onDelete(row)}
            />
          )}
        </span>
      ),
    },
    {
      key: 'updated_at',
      header: t('updatedAt'),
      sortable: true,
      className: 'text-muted',
      hideBelow: 'md',
      cell: (row) => <RelativeTime value={row.updated_at} />,
    },
    // Owner 2026-11-05 («اعتمد التعديلات هذي للشركات»): the suppliers'
    // completeness ring, last; computed from the row, not sortable.
    {
      key: 'completeness',
      header: t('completeness'),
      cell: (row) => (
        <CompletenessRing
          value={partyCompleteness(row, COMPANY_COMPLETENESS_FIELDS)}
        />
      ),
    },
  ]

  return (
    <DataTable
      size="md"
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      loading={loading}
      loadingRows={8}
      caption={t('companies')}
      // Owner 2026-10-29: the log / PO list look — 13 px rows with 8 px above
      // and below the content (headers stay 12 px).
      cellTextClassName="text-[13px]"
      cellClassName="py-2"
      sort={{ key: sort, direction }}
      onSortChange={onSortChange}
      empty={t('noCompanies')}
    />
  )
}
