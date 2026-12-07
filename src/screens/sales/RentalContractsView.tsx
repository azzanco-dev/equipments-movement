import { useCallback, useEffect, useMemo, useState } from 'react'
import { FileText, Plus } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { RelativeTime } from '@/components/RelativeTime'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { ClientPoStatusBadge } from '@/components/sales/ClientPoStatusBadge'
import { CreateRentalContractDialog } from '@/components/sales/CreateRentalContractDialog'
import {
  Badge,
  Button,
  DataTable,
  EmptyState,
  ErrorState,
  ToastProvider,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { applyListFilters } from '@/lib/applyListFilters'
import { formatDate } from '@/lib/dateFormat'
import { rentalContractsListConfig } from '@/lib/listConfigs'
import { localizedName } from '@/lib/localizedName'
import {
  rentalContractDisplayNumber,
  rentalContractHref,
  rentalContractSecondaryNumber,
} from '@/lib/rentalContracts'
import {
  CLIENT_PO_LIST_SELECT,
  clientPoLineCount,
  type ClientPoRow,
} from '@/lib/salesData'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'

export interface RentalContractsViewProps {
  /** Opens a contract's page (a plain click on a row or after creating). */
  onSelectContract: (contractId: string) => void
}

/**
 * «حسب العقود» of «عقود التاجير»: the rental contracts (`client_pos`),
 * server-side searched by the reference number, filtered by status /
 * company / project / pricing, sorted and paged through the unified list
 * system (unprefixed URL keys). A row is a real link to the contract page.
 * No page header (the page wrapper has it). «عقد تاجير جديد» needs
 * `sales.manage` (the database checks it again).
 */
export function RentalContractsView(props: RentalContractsViewProps) {
  return (
    <ToastProvider>
      <RentalContractsViewInner {...props} />
    </ToastProvider>
  )
}

function RentalContractsViewInner({
  onSelectContract,
}: RentalContractsViewProps) {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canManage = can('sales.manage')
  const list = useDataListState(rentalContractsListConfig)
  const [rows, setRows] = useState<ClientPoRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [createOpen, setCreateOpen] = useState(false)

  const companyProjectFilters = useCompanyProjectFilters()
  const asyncFields = useMemo(
    () => ({ ...companyProjectFilters }),
    [companyProjectFilters],
  )

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(null)
    let query = supabase
      .from('client_pos')
      .select(CLIENT_PO_LIST_SELECT, { count: 'exact' })
      .order(list.sort, { ascending: list.direction === 'asc' })
      .order('id', { ascending: list.direction === 'asc' })
      .range((list.page - 1) * list.pageSize, list.page * list.pageSize - 1)
    const searchFilter = buildSearchFilter(
      rentalContractsListConfig.searchFields,
      list.search,
    )
    if (searchFilter) query = query.or(searchFilter)
    query = applyListFilters(
      query,
      list.filters,
      new Set(rentalContractsListConfig.filterFields.map((f) => f.key)),
    )
    const { data, error, count } = await query.abortSignal(signal)
    if (signal.aborted) return
    if (error) setLoadError(t('clientPoListLoadError'))
    setRows((data as unknown as ClientPoRow[] | null) ?? [])
    setTotal(count ?? 0)
    setLoading(false)
  }, [
    list.direction,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    startListRequest,
    t,
  ])

  useEffect(() => {
    fetchRows()
  }, [fetchRows])

  const filtered = Boolean(list.search.trim()) || list.filters.length > 0

  const columns: DataTableColumn<ClientPoRow>[] = [
    {
      key: 'po_number',
      header: t('rentalContractNumber'),
      sortable: true,
      // 0227: the reference when there is one, else the internal number;
      // the internal number under a reference.
      cell: (row) => {
        const secondary = rentalContractSecondaryNumber(row)
        return (
          <span className="flex flex-col text-start">
            <bdi dir="ltr" className="font-semibold">
              {rentalContractDisplayNumber(row)}
            </bdi>
            {secondary && (
              <bdi
                dir="ltr"
                className="text-xs text-muted"
                title={t('rentalInternalNumber')}
              >
                {secondary}
              </bdi>
            )}
          </span>
        )
      },
    },
    {
      key: 'company',
      header: t('company'),
      cell: (row) => (
        <span className="flex flex-col text-start">
          <span className="font-medium">
            {row.company
              ? localizedName(lang, row.company.name_ar, row.company.name_en)
              : '—'}
          </span>
          <span className="text-xs text-muted">
            {row.project
              ? localizedName(lang, row.project.name_ar, row.project.name_en)
              : '—'}
          </span>
        </span>
      ),
    },
    {
      key: 'issue_date',
      header: t('rentalStartDate'),
      sortable: true,
      hideBelow: 'md',
      className: 'tabular-nums',
      cell: (row) => <bdi dir="ltr">{formatDate(row.issue_date)}</bdi>,
    },
    {
      key: 'equipment_count',
      header: t('supplierPoEquipmentCount'),
      align: 'center',
      hideBelow: 'sm',
      className: 'tabular-nums',
      cell: (row) => clientPoLineCount(row),
    },
    {
      key: 'status',
      header: t('status'),
      sortable: true,
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1">
          <ClientPoStatusBadge status={row.status} size="sm" />
          {(row.unpriced_count ?? 0) > 0 && (
            <Badge tone="warning" size="sm">
              {t('supplierPoNeedsPrices')} (
              <bdi dir="ltr">{row.unpriced_count}</bdi>)
            </Badge>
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
      cell: (row) => <RelativeTime value={row.updated_at ?? row.created_at} />,
    },
  ]

  const addButton = canManage ? (
    <Button
      variant="primary"
      icon={<Plus size={16} aria-hidden="true" />}
      onClick={() => setCreateOpen(true)}
    >
      {t('clientPoNew')}
    </Button>
  ) : undefined

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1">
          <DataListToolbar
            config={rentalContractsListConfig}
            search={list.searchInput}
            onSearch={list.setSearchInput}
            sort={list.sort}
            direction={list.direction}
            onSort={list.setSort}
            filterFields={rentalContractsListConfig.filterFields}
            filters={list.filters}
            onFilters={list.setFilters}
            asyncFields={asyncFields}
          />
        </div>
        {addButton}
      </div>
      {loadError ? (
        <ErrorState description={loadError} onRetry={fetchRows} />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<FileText size={28} aria-hidden="true" />}
          title={filtered ? t('clientPoEmptyFiltered') : t('clientPoEmpty')}
          action={filtered ? undefined : addButton}
        />
      ) : (
        <DataTable
          size="md"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={loading}
          loadingRows={6}
          caption={t('clientPos')}
          sort={{ key: list.sort, direction: list.direction }}
          onSortChange={list.setSort}
          onRowClick={(row) => onSelectContract(row.id)}
          rowHref={(row) => rentalContractHref(row.id)}
          rowLinkColumn="po_number"
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
        />
      )}
      {!loadError && total > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={total}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      )}
      <CreateRentalContractDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(id) => {
          setCreateOpen(false)
          onSelectContract(id)
        }}
      />
    </div>
  )
}
