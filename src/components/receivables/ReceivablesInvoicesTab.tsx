import { useCallback, useEffect, useMemo, useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import {
  AppLink,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  cn,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { receivableInvoicesListConfig } from '@/lib/listConfigs'
import {
  ageWords,
  amountOf,
  readInvoiceChip,
  RECEIVABLE_INVOICE_CHIPS,
  RECEIVABLE_INVOICES_PREFIX,
  RECEIVABLE_STATUS_LABEL,
  RECEIVABLE_STATUS_TONE,
  RECEIVABLES_URL_KEYS,
  receivableAccountPath,
  type ReceivableInvoiceChip,
  type ReceivableItemRow,
} from '@/lib/receivables'
import {
  fetchReceivableChipCounts,
  fetchReceivableItemPage,
} from '@/lib/receivablesData'
import { invoiceMonthsRange } from '@/lib/salesInvoices'
import { CourtBadge, useCourtMarks } from './courtStatus'
import {
  clientName,
  projectName,
  ReceivableChips,
  ReceivableKindBadge,
  ReceivableStatusBadge,
} from './parts'
import { useReceivablesUrl } from './useReceivablesUrl'

const ALLOWED_FILTERS = new Set(
  receivableInvoicesListConfig.filterFields.map((field) => field.key),
)

const itemPath = (row: ReceivableItemRow) =>
  receivableAccountPath(row.company_id, row.project_id)

/**
 * «الفواتير» of «مديونيات العملاء» (the Figma frame `570:25189`): the chips
 * الكل / غير مسددة / مسددة جزئيا / متاخرة / مسددة with their counts, then every
 * receivable item over `receivable_item_list`, searched, filtered, sorted
 * (the issue date newest first) and paged in the database. A row opens its
 * client + project page; on a phone the rows are cards.
 */
export function ReceivablesInvoicesTab({ version }: { version: number }) {
  const { t, lang } = useI18n()
  const url = useReceivablesUrl()
  const chip = readInvoiceChip(url.get(RECEIVABLES_URL_KEYS.invoiceChip))
  const list = useDataListState(
    receivableInvoicesListConfig,
    RECEIVABLE_INVOICES_PREFIX,
  )
  const relations = useCompanyProjectFilters()
  const { marks: courtMarks } = useCourtMarks(version)
  const [rows, setRows] = useState<ReceivableItemRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [counts, setCounts] = useState<Record<
    ReceivableInvoiceChip,
    number
  > | null>(null)

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(false)
    const base = {
      search: list.search,
      searchFields: receivableInvoicesListConfig.searchFields,
      filters: list.filters,
      allowedFilterFields: ALLOWED_FILTERS,
    }
    try {
      const [page, chipCounts] = await Promise.all([
        fetchReceivableItemPage(
          {
            ...base,
            chip,
            sort: list.sort,
            direction: list.direction,
            page: list.page,
            pageSize: list.pageSize,
          },
          signal,
        ),
        fetchReceivableChipCounts(base, signal),
      ])
      if (signal.aborted) return
      setRows(page.rows)
      setTotal(page.count)
      setCounts(chipCounts)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
      setRows([])
      setTotal(0)
    }
    setLoading(false)
    // `version` reads the list again after a write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    chip,
    list.direction,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    startListRequest,
    version,
  ])

  useEffect(() => {
    void fetchRows()
  }, [fetchRows])

  const chips = useMemo(
    () =>
      RECEIVABLE_INVOICE_CHIPS.map((value) => ({
        value,
        label:
          value === 'all' ? ('rcvChipAll' as const) : RECEIVABLE_STATUS_LABEL[value],
        tone: value === 'all' ? ('neutral' as const) : RECEIVABLE_STATUS_TONE[value],
        count: counts?.[value],
      })),
    [counts],
  )

  const filtered = Boolean(list.search.trim()) || list.filters.length > 0

  const numberCell = (row: ReceivableItemRow) =>
    row.kind === 'balance' ? (
      <span className="flex flex-col text-start">
        <span className="font-semibold">{t('rcvOpeningBalance')}</span>
        <span className="text-xs text-muted">{t('rcvUnlisted')}</span>
      </span>
    ) : (
      <span className="flex items-center gap-2">
        <bdi dir="ltr" className="font-semibold tabular-nums">
          {row.invoice_number}
        </bdi>
        <ReceivableKindBadge kind={row.kind} />
      </span>
    )

  const columns: DataTableColumn<ReceivableItemRow>[] = [
    {
      key: 'invoice_number',
      header: t('rcvInvoiceNumber'),
      sortable: true,
      cell: numberCell,
    },
    {
      key: 'client',
      header: t('rcvClient'),
      cell: (row) => (
        <span className="flex flex-wrap items-center gap-1.5">
          {clientName(lang, row)}
          <CourtBadge mark={courtMarks.get(row.company_id)} />
        </span>
      ),
    },
    {
      key: 'project',
      header: t('rcvProject'),
      hideBelow: 'lg',
      cell: (row) => projectName(lang, t, row),
    },
    {
      key: 'issue_date',
      header: t('rcvIssueDate'),
      sortable: true,
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums">
          {formatDate(row.issue_date)}
        </bdi>
      ),
    },
    {
      key: 'work_month',
      header: t('rcvWorkMonth'),
      hideBelow: 'lg',
      cell: (row) =>
        row.work_month_from ? (
          invoiceMonthsRange(row.work_month_from, row.work_month_to, lang)
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'age_days',
      header: t('rcvAgeDays'),
      sortable: true,
      align: 'center',
      cell: (row) => (
        <span
          className={cn(
            'tabular-nums',
            row.status === 'late' && 'font-semibold text-danger',
          )}
        >
          {ageWords(row.age_days, t)}
        </span>
      ),
    },
    {
      key: 'total',
      header: t('rcvTotal'),
      sortable: true,
      align: 'end',
      cell: (row) => <Price value={row.total} />,
    },
    {
      key: 'paid',
      header: t('rcvPaid'),
      align: 'end',
      hideBelow: 'lg',
      cell: (row) =>
        amountOf(row.paid) > 0 ? (
          <Price value={row.paid} className="text-success" />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'remaining',
      header: t('rcvRemaining'),
      sortable: true,
      align: 'end',
      cell: (row) => <Price value={row.remaining} className="font-semibold" />,
    },
    {
      key: 'status',
      header: t('rcvStatus'),
      align: 'end',
      cell: (row) => <ReceivableStatusBadge status={row.status} />,
    },
  ]

  return (
    <div className="space-y-4">
      <ReceivableChips
        chips={chips}
        value={chip}
        onChange={(next) =>
          // One write: the chip and the list back to its first page.
          url.update({
            [RECEIVABLES_URL_KEYS.invoiceChip]: next === 'all' ? null : next,
            [`${RECEIVABLE_INVOICES_PREFIX}page`]: null,
          })
        }
        label={t('rcvChipsLabel')}
      />

      <DataListToolbar
        config={receivableInvoicesListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={relations}
      />

      {loadError ? (
        <ErrorState
          description={t('rcvListLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptText size={28} aria-hidden="true" />}
          title={
            filtered || chip !== 'all' ? t('rcvEmptyFiltered') : t('rcvEmpty')
          }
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
              caption={t('rcvTabInvoices')}
              sort={{ key: list.sort, direction: list.direction }}
              onSortChange={list.setSort}
              rowHref={itemPath}
              cellTextClassName="text-[13px]"
              cellClassName="py-2"
            />
          </div>
          <ul className="space-y-3 md:hidden" aria-label={t('rcvTabInvoices')}>
            {loading && rows.length === 0
              ? [0, 1, 2].map((index) => (
                  <li key={index}>
                    <Card className="h-32 animate-pulse p-4">
                      <span className="sr-only">{t('loading')}</span>
                    </Card>
                  </li>
                ))
              : rows.map((row) => (
                  <li key={row.id}>
                    <AppLink href={itemPath(row)} className="block">
                      <Card className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-3">
                          {numberCell(row)}
                          <ReceivableStatusBadge status={row.status} />
                        </div>
                        <p className="flex flex-wrap items-center gap-1.5 text-sm">
                          <span>
                            {clientName(lang, row)} · {projectName(lang, t, row)}
                          </span>
                          <CourtBadge mark={courtMarks.get(row.company_id)} />
                        </p>
                        <div className="flex items-end justify-between gap-3 text-xs text-muted">
                          <span>
                            <bdi dir="ltr" className="tabular-nums">
                              {formatDate(row.issue_date)}
                            </bdi>
                            {' · '}
                            {t('rcvAgeWords').replace(
                              '{age}',
                              ageWords(row.age_days, t),
                            )}
                          </span>
                          <Price
                            value={row.remaining}
                            className="text-base font-semibold text-fg"
                          />
                        </div>
                      </Card>
                    </AppLink>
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
