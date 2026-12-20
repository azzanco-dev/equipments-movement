import { Price } from '@/components/purchasing/Price'
import { InvoiceUnitIdentity } from '@/components/salesInvoices/InvoiceLineParts'
import {
  Card,
  DataTable,
  SectionHeader,
  type DataTableColumn,
} from '@/components/ui'
import {
  QuantityPhrase,
  SupplierQuantity,
} from '@/components/supplierInvoices/SupplierQuantity'
import {
  SupplierMonthPriceWas,
  SupplierPrice,
} from '@/components/supplierInvoices/SupplierPrice'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import { invoiceMonthShort } from '@/lib/salesInvoices'
import {
  formatFigure,
  lineQuantity,
  linesHours,
  toNumber,
  type SupplierInvoiceLine,
} from '@/lib/supplierInvoices'

type LineRow = SupplierInvoiceLine | { id: '__total__' }

const isTotal = (row: LineRow): row is { id: '__total__' } =>
  row.id === '__total__'

/**
 * «معدات الفاتورة» (the frame `462:9435`): the FROZEN lines of a supplier
 * invoice — the unit with its type, the project, the month, the supplier's
 * hours («ساعات المورد» at the moment the month was added) with «اضافي N»,
 * the supplier price with its unit (a month price of 0244 with its «سعر
 * الشهر» badge and the PO price struck) and the additional shift's amount, and
 * the due with its basic + additional parts — closed by the total row. The
 * amounts never change with a later price: they were computed on saving.
 */
export function SupplierInvoiceLinesCard({
  lines,
  subtotal,
}: {
  lines: SupplierInvoiceLine[]
  subtotal: number | string | null
}) {
  const { t, lang } = useI18n()
  const hours = linesHours(lines)

  const columns: DataTableColumn<LineRow>[] = [
    {
      key: 'unit',
      header: t('salesInvoiceUnit'),
      cell: (row) =>
        isTotal(row) ? (
          <span className="font-bold">{t('salesInvoiceTotal')}</span>
        ) : (
          <InvoiceUnitIdentity
            code={row.equipment_code}
            type={row.equipment?.type ?? null}
          />
        ),
    },
    {
      key: 'project',
      header: t('salesInvoiceProject'),
      hideBelow: 'md',
      cell: (row) =>
        isTotal(row)
          ? null
          : localizedName(lang, row.project?.name_ar, row.project?.name_en) ||
            '—',
    },
    {
      key: 'month',
      header: t('salesInvoiceMonth'),
      cell: (row) => (isTotal(row) ? null : invoiceMonthShort(row.month, lang)),
    },
    {
      key: 'hours',
      header: t('salesInvoiceHours'),
      cell: (row) => {
        if (isTotal(row))
          return (
            <bdi dir="ltr" className="font-semibold tabular-nums">
              {formatFigure(hours)}
            </bdi>
          )
        const quantity = lineQuantity(row)
        return (
          <span className="flex flex-col items-start">
            <span>
              <SupplierQuantity value={quantity.basic} days={quantity.inDays} />
            </span>
            {quantity.additional > 0 && (
              <span className="text-xs text-muted">
                <QuantityPhrase
                  template={t('supplierInvLineAdditional')}
                  placeholder="{count}"
                  value={quantity.additional}
                  days={quantity.inDays}
                />
              </span>
            )}
          </span>
        )
      },
    },
    {
      key: 'price',
      header: t('supplierInvSupplierPrice'),
      align: 'end',
      hideBelow: 'sm',
      cell: (row) => {
        if (isTotal(row)) return null
        const additional = toNumber(row.additional_amount)
        return (
          <span className="flex flex-col items-end">
            {/* 0244: the frozen month price with the PO price struck. */}
            <SupplierPrice
              price={row.price}
              unit={row.rate_unit}
              poPrice={
                toNumber(row.month_price) !== null
                  ? toNumber(row.po_price)
                  : null
              }
            />
            {additional !== null && lineQuantity(row).additional > 0 && (
              <span className="inline-flex items-baseline gap-1 text-xs text-muted">
                {t('supplierInvLineAdditionalPrice')}
                <Price value={additional} unit={row.rate_unit ?? undefined} />
              </span>
            )}
            {/* 0261: the frozen month additional price, the PO amount struck. */}
            {additional !== null &&
              lineQuantity(row).additional > 0 &&
              toNumber(row.month_additional_price) !== null &&
              toNumber(row.po_additional_amount) !== null && (
                <SupplierMonthPriceWas poPrice={toNumber(row.po_additional_amount)!} />
              )}
          </span>
        )
      },
    },
    {
      key: 'amount',
      header: t('salesInvoiceAmount'),
      align: 'end',
      width: '10rem',
      cell: (row) => {
        if (isTotal(row))
          return <Price value={subtotal ?? 0} className="font-bold" />
        const additional = toNumber(row.amount_additional) ?? 0
        return (
          <span className="flex flex-col items-end">
            <Price value={row.amount} />
            {additional > 0 && (
              <span className="inline-flex items-baseline gap-1 text-xs text-muted">
                <Price value={row.amount_basic} />
                <span aria-hidden="true">+</span>
                <Price value={additional} />
              </span>
            )}
          </span>
        )
      },
    },
  ]

  const rows: LineRow[] = lines.length ? [...lines, { id: '__total__' }] : []

  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader
        title={t('supplierInvLinesTitle')}
        description={t('supplierInvLinesHint')}
      />
      <DataTable
        size="md"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        caption={t('supplierInvLinesTitle')}
        rowClassName={(row) => (isTotal(row) ? 'bg-surface-hover' : undefined)}
        cellTextClassName="text-[13px]"
        cellClassName="py-2"
      />
    </Card>
  )
}
