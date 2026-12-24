import { useCallback, useEffect, useMemo, useState } from 'react'
import { Plus, ReceiptText } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileButton } from '@/components/salesInvoices/SalesInvoiceFileButton'
import {
  AppLink,
  Button,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  StatCard,
  ToastProvider,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { salesInvoicesListConfig } from '@/lib/listConfigs'
import { localizedName } from '@/lib/localizedName'
import {
  invoiceMonthLabel,
  invoiceMonthsRange,
  projectsCountText,
  recentMonthStarts,
  SALES_INVOICE_ARRAY_FILTERS,
  salesInvoicePath,
  SALES_INVOICE_NEW_PATH,
  type SalesInvoiceRow,
} from '@/lib/salesInvoices'
import {
  fetchSalesInvoicePage,
  fetchSalesInvoiceSummary,
  type SalesInvoiceSummary,
} from '@/lib/salesInvoicesData'
import { saudiDateKey } from '@/lib/saudiTime'

export interface SalesInvoicesListScreenProps {
  onSelectInvoice: (id: string) => void
  /** The shell opens «فاتورة جديدة» for this user (`sales.manage`). */
  canCreate?: boolean
}

/** The ids of an `in` filter value. */
const filterIds = (value: string) =>
  value
    .split(',')
    .map((id) => id.trim())
    .filter(Boolean)

/**
 * «فواتير المبيعات» (/sales/invoices, migration 0236, the Figma frame the
 * owner approved on 2026-12-03): three figures (ready for invoicing,
 * invoiced this Saudi month before VAT, held with a reason), then every
 * invoice over `sales_invoice_list` — searched by number and client,
 * filtered by company, project and month, sorted (the invoice date newest
 * first) and paged in the database through the unified list. On a phone the
 * rows are cards. A row opens the invoice page; the file icon opens the file.
 */
export function SalesInvoicesListScreen(props: SalesInvoicesListScreenProps) {
  // The file button reports a failed link through a Toast.
  return (
    <ToastProvider>
      <SalesInvoicesList {...props} />
    </ToastProvider>
  )
}

function SalesInvoicesList({
  onSelectInvoice,
  canCreate = false,
}: SalesInvoicesListScreenProps) {
  const { t, lang } = useI18n()
  const list = useDataListState(salesInvoicesListConfig)
  const [rows, setRows] = useState<SalesInvoiceRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [summary, setSummary] = useState<SalesInvoiceSummary | null>(null)
  const [summaryState, setSummaryState] = useState<
    'loading' | 'ready' | 'failed'
  >('loading')

  const relations = useCompanyProjectFilters()
  const asyncFields = useMemo(
    () => ({
      company_id: relations.company_id,
      project_ids: relations.project_id,
    }),
    [relations],
  )
  // The month filter's choices: the current Saudi month and the 23 before.
  const filterFields = useMemo(
    () =>
      salesInvoicesListConfig.filterFields.map((field) =>
        field.key === 'month_list'
          ? {
              ...field,
              options: recentMonthStarts(saudiDateKey()).map((month) => ({
                value: month,
                label: invoiceMonthLabel(month, lang),
              })),
            }
          : field,
      ),
    [lang],
  )

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(false)
    const arrayValues = (key: string) =>
      list.filters
        .filter((filter) => filter.field === key)
        .flatMap((filter) => filterIds(filter.value))
    try {
      const page = await fetchSalesInvoicePage(
        {
          search: list.search,
          searchFields: salesInvoicesListConfig.searchFields,
          filters: list.filters,
          allowedFilterFields: new Set(
            salesInvoicesListConfig.filterFields
              .map((field) => field.key)
              .filter((key) => !SALES_INVOICE_ARRAY_FILTERS.has(key)),
          ),
          projectIds: arrayValues('project_ids'),
          months: arrayValues('month_list'),
          sort: list.sort,
          direction: list.direction,
          page: list.page,
          pageSize: list.pageSize,
        },
        signal,
      )
      if (signal.aborted) return
      setRows(page.rows)
      setTotal(page.count)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
      setRows([])
      setTotal(0)
    }
    setLoading(false)
  }, [
    list.direction,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    startListRequest,
  ])

  useEffect(() => {
    void fetchRows()
  }, [fetchRows])

  const loadSummary = useCallback(async () => {
    setSummaryState('loading')
    try {
      setSummary(await fetchSalesInvoiceSummary())
      setSummaryState('ready')
    } catch {
      setSummaryState('failed')
    }
  }, [])

  useEffect(() => {
    void loadSummary()
  }, [loadSummary])

  const filtered = Boolean(list.search.trim()) || list.filters.length > 0

  const clientOf = (row: SalesInvoiceRow) =>
    localizedName(lang, row.company_name_ar, row.company_name_en) || '—'
  const projectOf = (row: SalesInvoiceRow) =>
    row.projects === 1
      ? localizedName(lang, row.project_name_ar, row.project_name_en)
      : row.projects > 1
        ? projectsCountText(row.projects, t)
        : ''

  const columns: DataTableColumn<SalesInvoiceRow>[] = [
    {
      key: 'invoice_number',
      header: t('salesInvoiceNumber'),
      sortable: true,
      cell: (row) => (
        <bdi dir="ltr" className="font-semibold tabular-nums">
          {row.invoice_number}
        </bdi>
      ),
    },
    {
      key: 'client',
      header: t('salesInvoiceClient'),
      cell: (row) => (
        <span className="flex flex-col text-start">
          <span className="font-semibold">{clientOf(row)}</span>
          {projectOf(row) && (
            <span className="text-xs text-muted">{projectOf(row)}</span>
          )}
        </span>
      ),
    },
    {
      key: 'month',
      header: t('salesInvoiceMonth'),
      hideBelow: 'lg',
      cell: (row) => invoiceMonthsRange(row.month_from, row.month_to, lang),
    },
    {
      key: 'units',
      header: t('salesInvoiceUnits'),
      align: 'center',
      cell: (row) => <span className="tabular-nums">{row.units}</span>,
    },
    {
      key: 'subtotal',
      header: t('salesInvoiceBeforeVat'),
      sortable: true,
      align: 'end',
      hideBelow: 'lg',
      cell: (row) => <Price value={row.subtotal} />,
    },
    {
      key: 'total',
      header: t('salesInvoiceTotalWithVat'),
      sortable: true,
      align: 'end',
      cell: (row) => (
        <span className="inline-flex flex-col items-end">
          <Price value={row.total} className="font-semibold" />
          {/* 0294: a total typed from the paper. */}
          {row.typed_total != null && (
            <span className="text-xs text-muted">
              {t('salesInvoiceTypedMark')}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'invoice_date',
      header: t('salesInvoiceDate'),
      sortable: true,
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums">
          {formatDate(row.invoice_date)}
        </bdi>
      ),
    },
    {
      key: 'file',
      header: t('salesInvoiceFile'),
      align: 'center',
      cell: (row) => <SalesInvoiceFileButton invoice={row} variant="icon" />,
    },
    {
      key: 'updated_at',
      header: t('updatedAt'),
      sortable: true,
      className: 'text-muted',
      hideBelow: 'md',
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums">
          {formatDate(row.updated_at ?? row.created_at)}
        </bdi>
      ),
    },
  ]

  const addButton = canCreate ? (
    <Button variant="primary" asChild>
      <AppLink href={SALES_INVOICE_NEW_PATH}>
        <Plus size={16} aria-hidden="true" />
        {t('salesInvoiceNew')}
      </AppLink>
    </Button>
  ) : undefined

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('salesInvoices')}
        description={t('salesInvoicesDesc')}
        actions={addButton}
      />

      {/* The two figures of `sales_invoice_summary()`. No figure by invoice
          date (owner 2026-12-10, «يكفينا عمود تاريخ اصدار الفاتورة»): its
          invoiced-this-month fields stay in the function, unused. */}
      {summaryState === 'failed' ? (
        <ErrorState
          description={t('salesInvoiceSummaryLoadError')}
          onRetry={() => void loadSummary()}
        />
      ) : (
        <div className="grid grid-cols-2 gap-3">
          <StatCard
            label={t('salesInvoiceReadyTitle')}
            loading={summaryState === 'loading'}
            value={
              <span className="tabular-nums">{summary?.ready_units ?? 0}</span>
            }
            hint={t('salesInvoiceReadyHint').replace(
              '{projects}',
              projectsCountText(summary?.ready_projects ?? 0, t),
            )}
          />
          <StatCard
            label={t('salesInvoiceHeldTitle')}
            loading={summaryState === 'loading'}
            tone={summary && summary.held_units > 0 ? 'danger' : 'neutral'}
            value={
              <span className="tabular-nums">{summary?.held_units ?? 0}</span>
            }
            hint={t('salesInvoiceHeldHint')}
          />
        </div>
      )}

      <DataListToolbar
        config={salesInvoicesListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filterFields={filterFields}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={asyncFields}
      />

      {loadError ? (
        <ErrorState
          description={t('salesInvoiceListLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptText size={28} aria-hidden="true" />}
          title={
            filtered ? t('salesInvoiceEmptyFiltered') : t('salesInvoiceEmpty')
          }
          action={filtered ? undefined : addButton}
        />
      ) : (
        <>
          <div className="hidden md:block">
            <DataTable
              size="md"
              columns={columns}
              rows={rows}
              rowKey={(row) => row.id}
              loading={loading}
              loadingRows={6}
              caption={t('salesInvoices')}
              sort={{ key: list.sort, direction: list.direction }}
              onSortChange={list.setSort}
              onRowClick={(row) => onSelectInvoice(row.id)}
              rowHref={(row) => salesInvoicePath(row.id)}
              cellTextClassName="text-[13px]"
              cellClassName="py-2"
            />
          </div>
          {/* A phone: one card per invoice (the approved phone frame). */}
          <ul className="space-y-3 md:hidden" aria-label={t('salesInvoices')}>
            {loading && rows.length === 0
              ? [0, 1, 2].map((index) => (
                  <li key={index}>
                    <Card className="h-36 animate-pulse p-4">
                      <span className="sr-only">{t('loading')}</span>
                    </Card>
                  </li>
                ))
              : rows.map((row) => (
                  <li key={row.id}>
                    <Card className="space-y-3 p-4">
                      <div className="flex items-start justify-between gap-3">
                        <AppLink
                          href={salesInvoicePath(row.id)}
                          className="text-base font-semibold hover:underline"
                        >
                          <bdi dir="ltr" className="tabular-nums">
                            {row.invoice_number}
                          </bdi>
                        </AppLink>
                        <bdi dir="ltr" className="text-xs text-muted tabular-nums">
                          {formatDate(row.invoice_date)}
                        </bdi>
                      </div>
                      <p className="text-sm">
                        {[clientOf(row), projectOf(row)]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                      <dl className="grid grid-cols-3 gap-2 text-sm">
                        <div>
                          <dt className="text-xs text-muted">
                            {t('salesInvoiceMonth')}
                          </dt>
                          <dd className="font-semibold">
                            {invoiceMonthsRange(
                              row.month_from,
                              row.month_to,
                              lang,
                            )}
                          </dd>
                        </div>
                        <div>
                          <dt className="text-xs text-muted">
                            {t('salesInvoiceUnits')}
                          </dt>
                          <dd className="font-semibold tabular-nums">
                            {row.units}
                          </dd>
                        </div>
                        <div className="text-end">
                          <dt className="text-xs text-muted">
                            {t('salesInvoiceTotalWithVat')}
                          </dt>
                          <dd className="font-semibold">
                            <Price value={row.total} />
                            {row.typed_total != null && (
                              <span className="block text-xs font-normal text-muted">
                                {t('salesInvoiceTypedMark')}
                              </span>
                            )}
                          </dd>
                        </div>
                      </dl>
                      <SalesInvoiceFileButton invoice={row} variant="button" />
                    </Card>
                  </li>
                ))}
          </ul>
        </>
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
    </div>
  )
}
