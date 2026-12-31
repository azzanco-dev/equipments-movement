import { useCallback, useEffect, useState } from 'react'
import { Banknote, Pencil, Undo2 } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import {
  AppLink,
  Badge,
  Card,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  cn,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { receivablePaymentsListConfig } from '@/lib/listConfigs'
import {
  countWords,
  INVOICE_COUNT_KEYS,
  paymentShareSummary,
  RECEIVABLE_METHOD_LABEL,
  RECEIVABLE_PAYMENTS_PREFIX,
  receivableAccountPath,
  type ReceivablePaymentListRow,
} from '@/lib/receivables'
import { fetchReceivablePaymentPage } from '@/lib/receivablesData'
import { ReceivablePaymentDialog } from './ReceivablePaymentDialog'
import { ReceivableVoidDialog, type VoidTarget } from './ReceivableVoidDialog'
import { StoredFileButton } from './dialogParts'
import { CourtBadge, useCourtMarks } from './courtStatus'
import { clientName, paymentLinesName } from './parts'

const ALLOWED_FILTERS = new Set(
  receivablePaymentsListConfig.filterFields.map((field) => field.key),
)

const paymentPath = (row: ReceivablePaymentListRow) =>
  receivableAccountPath(row.company_id, row.project_id)

/**
 * «السدادات» of «مديونيات العملاء» (2026-12-23, «ابغى استعرض السدادات»):
 * every recorded client payment over `receivable_payment_list` (0277),
 * searched, filtered, sorted (the newest day first) and paged in the
 * database. A voided payment stays, marked «ملغى» with its amount struck.
 * A row opens the client + project page, where the payment sits under the
 * invoices it covered; on a phone the rows are cards. With
 * `receivables.payments` a posted row has «تعديل السداد» (the payment
 * dialog opened on it, 0284) and «الغاء السداد» (0276's void with a
 * reason), on the table only: a phone card is a link to the client page,
 * which carries both.
 */
export function ReceivablesPaymentsTab({
  version,
  canPay = false,
  onSaved,
}: {
  version: number
  canPay?: boolean
  /** A payment was changed or voided: the page reads again and says so. */
  onSaved?: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const list = useDataListState(
    receivablePaymentsListConfig,
    RECEIVABLE_PAYMENTS_PREFIX,
  )
  const relations = useCompanyProjectFilters()
  const { marks: courtMarks } = useCourtMarks(version)
  const [rows, setRows] = useState<ReceivablePaymentListRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [editId, setEditId] = useState<string | null>(null)
  const [voiding, setVoiding] = useState<VoidTarget | null>(null)
  const actions = canPay && Boolean(onSaved)
  const after = (message: TranslationKey) => {
    setEditId(null)
    setVoiding(null)
    onSaved?.(message)
  }

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(false)
    try {
      const page = await fetchReceivablePaymentPage(
        {
          search: list.search,
          searchFields: receivablePaymentsListConfig.searchFields,
          filters: list.filters,
          allowedFilterFields: ALLOWED_FILTERS,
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
    // `version` reads the list again after a write.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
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

  const filtered = Boolean(list.search.trim()) || list.filters.length > 0
  const voided = (row: ReceivablePaymentListRow) => row.status === 'voided'

  const amountCell = (row: ReceivablePaymentListRow, className?: string) => (
    <Price
      value={row.amount}
      className={cn(
        'font-semibold',
        voided(row) && 'text-muted line-through',
        className,
      )}
    />
  )

  const methodCell = (row: ReceivablePaymentListRow) => {
    const { fromBalance } = paymentShareSummary(row.shares)
    return (
      <span className="flex flex-col items-start gap-0.5">
        <span className="flex flex-wrap items-center gap-1.5">
          {t(RECEIVABLE_METHOD_LABEL[row.method])}
          {fromBalance && (
            <Badge size="sm" tone="info">
              {t('rcvFromBalance')}
            </Badge>
          )}
        </span>
        {row.reference && (
          <bdi dir="ltr" className="text-xs text-muted">
            {row.reference}
          </bdi>
        )}
      </span>
    )
  }

  const invoicesCell = (row: ReceivablePaymentListRow) => {
    const { invoices, numbers } = paymentShareSummary(row.shares)
    if (invoices === 0) return <span className="text-muted">—</span>
    return (
      <span className="flex flex-col items-start gap-0.5">
        <span>{countWords(invoices, INVOICE_COUNT_KEYS, t)}</span>
        {numbers && numbers.length > 0 && (
          <bdi dir="ltr" className="text-xs text-muted tabular-nums">
            {numbers.join(', ')}
          </bdi>
        )}
      </span>
    )
  }

  const columns: DataTableColumn<ReceivablePaymentListRow>[] = [
    {
      key: 'paid_on',
      header: t('rcvPaidOn'),
      sortable: true,
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums">
          {formatDate(row.paid_on)}
        </bdi>
      ),
    },
    {
      key: 'company_name_ar',
      header: t('rcvClient'),
      sortable: true,
      cell: (row) => (
        <span className="flex flex-col text-start">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="font-semibold">{clientName(lang, row)}</span>
            <CourtBadge mark={courtMarks.get(row.company_id)} />
          </span>
          <span className="text-xs text-muted">{paymentLinesName(lang, t, row)}</span>
        </span>
      ),
    },
    {
      key: 'amount',
      header: t('rcvAmount'),
      sortable: true,
      align: 'end',
      cell: (row) => amountCell(row),
    },
    {
      key: 'method',
      header: t('rcvMethod'),
      cell: methodCell,
    },
    {
      key: 'invoices',
      header: t('rcvInvoicesColumn'),
      cell: invoicesCell,
    },
    {
      key: 'file',
      header: t('rcvTransferFile'),
      hideBelow: 'lg',
      cell: (row) =>
        row.file_path ? (
          <StoredFileButton path={row.file_path} name={row.file_name} />
        ) : (
          <span className="text-muted">—</span>
        ),
    },
    {
      key: 'created_at',
      header: t('rcvRecordedBy'),
      sortable: true,
      hideBelow: 'lg',
      cell: (row) => (
        <span className="flex flex-col text-start">
          <span>{row.created_by_name ?? '—'}</span>
          <bdi dir="ltr" className="text-[11px] text-muted tabular-nums">
            {formatDate(row.created_at)}
          </bdi>
        </span>
      ),
    },
    {
      key: 'status',
      header: t('rcvStatus'),
      align: 'end',
      cell: (row) =>
        voided(row) ? (
          <span title={row.void_reason ?? undefined}>
            <Badge size="sm" tone="neutral">
              {t('rcvPaymentVoidedShort')}
            </Badge>
          </span>
        ) : null,
    },
    ...(actions
      ? [
          {
            key: 'actions',
            header: <span className="sr-only">{t('actions')}</span>,
            align: 'end' as const,
            cell: (row: ReceivablePaymentListRow) =>
              voided(row) ? null : (
                <span className="flex items-center justify-end gap-1">
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={t('rcvEditPaymentTitle')}
                    icon={<Pencil size={14} aria-hidden="true" />}
                    onClick={(event) => {
                      event.stopPropagation()
                      setEditId(row.id)
                    }}
                  />
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={t('rcvVoidTitle')}
                    icon={<Undo2 size={14} aria-hidden="true" />}
                    onClick={(event) => {
                      event.stopPropagation()
                      setVoiding({
                        paymentId: row.id,
                        amount: row.amount,
                        paidOn: row.paid_on,
                      })
                    }}
                  />
                </span>
              ),
          },
        ]
      : []),
  ]

  return (
    <div className="space-y-4">
      <DataListToolbar
        config={receivablePaymentsListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filterFields={receivablePaymentsListConfig.filterFields}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={relations}
      />

      {loadError ? (
        <ErrorState
          description={t('rcvPaymentsLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<Banknote size={28} aria-hidden="true" />}
          title={filtered ? t('rcvEmptyFiltered') : t('rcvPaymentsEmpty')}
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
              caption={t('rcvTabPayments')}
              sort={{ key: list.sort, direction: list.direction }}
              onSortChange={list.setSort}
              rowHref={paymentPath}
              rowLinkColumn="company_name_ar"
              cellTextClassName="text-[13px]"
              cellClassName="py-2"
            />
          </div>
          <ul className="space-y-3 md:hidden" aria-label={t('rcvTabPayments')}>
            {loading && rows.length === 0
              ? [0, 1, 2].map((index) => (
                  <li key={index}>
                    <Card className="h-28 animate-pulse p-4">
                      <span className="sr-only">{t('loading')}</span>
                    </Card>
                  </li>
                ))
              : rows.map((row) => (
                  <li key={row.id}>
                    <AppLink href={paymentPath(row)} className="block">
                      <Card className="space-y-2 p-4">
                        <div className="flex items-start justify-between gap-3">
                          <span className="flex flex-col text-start">
                            <span className="flex flex-wrap items-center gap-1.5">
                              <span className="font-semibold">
                                {clientName(lang, row)}
                              </span>
                              <CourtBadge mark={courtMarks.get(row.company_id)} />
                            </span>
                            <span className="text-xs text-muted">
                              {paymentLinesName(lang, t, row)}
                            </span>
                          </span>
                          {voided(row) && (
                            <Badge size="sm" tone="neutral">
                              {t('rcvPaymentVoidedShort')}
                            </Badge>
                          )}
                        </div>
                        <div className="flex items-end justify-between gap-3 text-xs text-muted">
                          <span className="space-y-1">
                            <bdi dir="ltr" className="block tabular-nums">
                              {formatDate(row.paid_on)}
                            </bdi>
                            <span className="block">
                              {t(RECEIVABLE_METHOD_LABEL[row.method])}
                            </span>
                          </span>
                          {amountCell(
                            row,
                            voided(row) ? 'text-base' : 'text-base text-fg',
                          )}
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
      {actions && (
        <>
          <ReceivablePaymentDialog
            open={editId !== null}
            onOpenChange={(open) => {
              if (!open) setEditId(null)
            }}
            paymentId={editId}
            onSaved={after}
          />
          <ReceivableVoidDialog
            target={voiding}
            onOpenChange={(open) => {
              if (!open) setVoiding(null)
            }}
            onVoided={() => after('rcvPaymentVoidedDone')}
          />
        </>
      )}
    </div>
  )
}
