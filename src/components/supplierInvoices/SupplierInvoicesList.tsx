import { useCallback, useEffect } from 'react'
import { useState } from 'react'
import { ReceiptText } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import { SupplierInvoiceFileButton } from '@/components/supplierInvoices/SupplierInvoiceFileButton'
import {
  DataTable,
  EmptyState,
  ErrorState,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { invoiceMonthsRange } from '@/lib/salesInvoices'
import {
  partyNameOf,
  SUPPLIER_WAITING_PARAMS,
  supplierInvoicePath,
  type SupplierInvoiceListQuery,
  type SupplierInvoiceRow,
  type SupplierInvoiceSort,
} from '@/lib/supplierInvoices'
import { fetchSupplierInvoicePage } from '@/lib/supplierInvoicesData'

const P = SUPPLIER_WAITING_PARAMS

/**
 * «الفواتير» (the frame `365:52233`): the supplier invoices with a unit of
 * the chosen month over the view `supplier_invoice_list`, searched by the
 * supplier's number or the supplier, of one supplier if chosen, sorted
 * (the invoice date, newest first, by default) and paged in the database.
 * A row opens the invoice page (a real link for a new tab).
 */
export function SupplierInvoicesList({
  monthStart,
  query,
  setParams,
  onOpenInvoice,
  onCount,
}: {
  monthStart: string
  query: SupplierInvoiceListQuery
  setParams: (values: Record<string, string | number | null>) => void
  onOpenInvoice?: (id: string) => void
  onCount: (count: number | null) => void
}) {
  const { t, lang } = useI18n()
  const [rows, setRows] = useState<SupplierInvoiceRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const startRequest = useListRequest()

  const fetchRows = useCallback(async () => {
    const signal = startRequest()
    setLoading(true)
    setLoadError(false)
    try {
      const page = await fetchSupplierInvoicePage(
        {
          monthStart,
          search: query.search,
          party: query.party,
          sort: query.sort,
          direction: query.direction,
          page: query.page,
          pageSize: query.pageSize,
        },
        signal,
      )
      if (signal.aborted) return
      setRows(page.rows)
      setTotal(page.count)
      if (!query.search && !query.party) onCount(page.count)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
      setRows([])
      setTotal(0)
    }
    setLoading(false)
  }, [monthStart, query, startRequest, onCount])

  useEffect(() => {
    void fetchRows()
  }, [fetchRows])

  const sortable = (key: SupplierInvoiceSort) => ({ key, sortable: true })

  const columns: DataTableColumn<SupplierInvoiceRow>[] = [
    {
      ...sortable('invoice_number'),
      header: t('supplierInvNumber'),
      cell: (row) => (
        <bdi dir="ltr" className="font-bold">
          {row.invoice_number}
        </bdi>
      ),
    },
    {
      ...sortable('party_name'),
      header: t('supplierWaitSupplier'),
      // Full width without a sideways scroll (owner 2026-12-13, «في فواتير
      // الموردين ابغى الجدول يكون كامل العرض بدون سكرول»): the name wraps
      // instead of being cut at 16rem, and so does the month range.
      cell: (row) => (
        <span className="whitespace-normal">{partyNameOf(row, t)}</span>
      ),
    },
    {
      ...sortable('month_from'),
      header: t('salesInvoiceMonth'),
      hideBelow: 'md',
      cell: (row) => (
        <span className="whitespace-normal">
          {invoiceMonthsRange(row.month_from, row.month_to, lang)}
        </span>
      ),
    },
    {
      ...sortable('units'),
      header: t('supplierInvUnitsColumn'),
      align: 'end',
      cell: (row) => <span className="tabular-nums">{row.units}</span>,
    },
    {
      ...sortable('subtotal'),
      header: t('supplierInvBeforeVat'),
      align: 'end',
      cell: (row) => <Price value={row.subtotal} />,
    },
    {
      ...sortable('total'),
      header: t('supplierInvWithVat'),
      align: 'end',
      hideBelow: 'sm',
      cell: (row) => <Price value={row.total} />,
    },
    {
      ...sortable('invoice_date'),
      header: t('salesInvoiceDate'),
      hideBelow: 'md',
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums">
          {formatDate(row.invoice_date)}
        </bdi>
      ),
    },
    {
      key: 'file',
      header: t('salesInvoiceFile'),
      hideBelow: 'md',
      cell: (row) => <SupplierInvoiceFileButton invoice={row} variant="icon" />,
    },
    {
      ...sortable('updated_at'),
      header: t('updatedAt'),
      hideBelow: 'lg',
      cell: (row) => (
        <bdi dir="ltr" className="tabular-nums text-muted">
          {formatDate(row.updated_at)}
        </bdi>
      ),
    },
  ]

  const filtered = Boolean(query.search) || Boolean(query.party)

  return (
    <>
      {loadError ? (
        <ErrorState
          description={t('supplierInvListLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptText size={28} aria-hidden="true" />}
          title={t(
            filtered ? 'supplierWaitEmptyFiltered' : 'supplierInvListEmpty',
          )}
        />
      ) : (
        <DataTable
          size="md"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.id}
          loading={loading}
          loadingRows={6}
          caption={t('supplierInvTab')}
          sort={{ key: query.sort, direction: query.direction }}
          onSortChange={(key, direction) =>
            setParams({
              [P.sort]:
                key === 'invoice_date' && direction === 'desc' ? null : key,
              [P.direction]:
                key === 'invoice_date' && direction === 'desc'
                  ? null
                  : direction,
              [P.page]: null,
            })
          }
          onRowClick={
            onOpenInvoice ? (row) => onOpenInvoice(row.id) : undefined
          }
          rowHref={(row) => supplierInvoicePath(row.id)}
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
        />
      )}
      {!loadError && total > 0 && (
        <DataListPagination
          page={query.page}
          pageSize={query.pageSize}
          total={total}
          onPage={(page) => setParams({ [P.page]: page === 1 ? null : page })}
          onPageSize={(size) =>
            setParams({
              [P.pageSize]: size === 20 ? null : size,
              [P.page]: null,
            })
          }
        />
      )}
    </>
  )
}
