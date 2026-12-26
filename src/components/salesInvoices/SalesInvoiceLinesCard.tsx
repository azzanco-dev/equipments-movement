import { Price } from '@/components/purchasing/Price'
import {
  InvoiceQuantity,
  InvoiceUnitIdentity,
} from '@/components/salesInvoices/InvoiceLineParts'
import {
  Badge,
  Card,
  DataTable,
  ErrorState,
  SectionHeader,
  Skeleton,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { InvoiceLineAllowance } from '@/lib/hoursAllowancesData'
import { localizedName } from '@/lib/localizedName'
import {
  countsDays,
  formatQuantity,
  invoiceMonthShort,
  toAmount,
  unitsCountText,
  type HeldOutsideMonth,
  type SalesInvoiceLine,
} from '@/lib/salesInvoices'

type LineRow = SalesInvoiceLine | { id: '__total__' }

const isTotal = (row: LineRow): row is { id: '__total__' } =>
  row.id === '__total__'

/**
 * «معدات الفاتورة»: the frozen lines (the unit with its type, the project,
 * the month, the hours with the additional ones and how they are priced,
 * the price with its unit and the amount), closed by the total row.
 */
export function SalesInvoiceLinesCard({
  lines,
  subtotal,
  allowances,
}: {
  lines: SalesInvoiceLine[]
  subtotal: number | string
  /** 0296: the frozen allowances of each line, by line id (the line's
   *  amount already includes them); absent or empty before 0296. */
  allowances?: ReadonlyMap<string, readonly InvoiceLineAllowance[]> | null
}) {
  const { t, lang } = useI18n()
  // The total of the hours of the lines priced by hours (a day price counts
  // days, which are not added to hours).
  const hours = lines
    .filter((line) => !countsDays(line.rate_unit))
    .reduce((sum, line) => sum + toAmount(line.hours), 0)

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
      cell: (row) =>
        isTotal(row) ? (
          <bdi dir="ltr" className="font-semibold tabular-nums">
            {formatQuantity(hours)}
          </bdi>
        ) : (
          <InvoiceQuantity
            hours={row.hours}
            days={row.days}
            additionalHours={row.additional_hours}
            additionalDays={row.additional_days}
            unit={row.rate_unit}
            mode={row.additional_mode}
            pct={row.additional_pct}
            amount={row.additional_amount}
          />
        ),
    },
    {
      key: 'price',
      header: t('salesInvoicePrice'),
      align: 'end',
      hideBelow: 'sm',
      cell: (row) =>
        isTotal(row) ? null : (
          <Price value={row.price} unit={row.rate_unit ?? undefined} />
        ),
    },
    {
      key: 'amount',
      header: t('salesInvoiceAmount'),
      align: 'end',
      width: '9rem',
      cell: (row) =>
        isTotal(row) ? (
          <Price value={subtotal} className="font-bold" />
        ) : (
          <div className="space-y-0.5">
            <Price value={row.amount} />
            {(allowances?.get(row.id) ?? []).map((item) => (
              <p
                key={item.id}
                className="flex items-baseline justify-end gap-1 text-xs text-muted"
              >
                <span>{item.name}</span>
                <Price value={item.amount} />
              </p>
            ))}
          </div>
        ),
    },
  ]

  const rows: LineRow[] = lines.length ? [...lines, { id: '__total__' }] : []

  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader
        title={t('salesInvoiceLinesTitle')}
        description={t('salesInvoiceLinesHint')}
      />
      <DataTable
        size="md"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.id}
        caption={t('salesInvoiceLinesTitle')}
        rowClassName={(row) => (isTotal(row) ? 'bg-surface-hover' : undefined)}
        cellTextClassName="text-[13px]"
        cellClassName="py-2"
      />
    </Card>
  )
}

/**
 * «معدات خارج هذه الفاتورة»: the held months of the invoice's client in its
 * months, each with its reason; they go on a later invoice.
 */
export function HeldOutsideCard({
  state,
  months,
  onRetry,
}: {
  state: 'loading' | 'ready' | 'failed'
  months: HeldOutsideMonth[]
  onRetry: () => void
}) {
  const { t, lang } = useI18n()
  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader
        title={t('salesInvoiceHeldOutsideTitle')}
        description={
          state === 'ready' && months.length > 0
            ? unitsCountText(months.length, t)
            : undefined
        }
      />
      {state === 'loading' ? (
        <Skeleton className="h-20 w-full" />
      ) : state === 'failed' ? (
        <ErrorState
          description={t('salesInvoiceHeldOutsideLoadError')}
          onRetry={onRetry}
        />
      ) : months.length === 0 ? (
        <p className="text-sm text-muted">{t('salesInvoiceHeldOutsideEmpty')}</p>
      ) : (
        <ul className="space-y-2">
          {months.map((month) => {
            const reason =
              (lang === 'ar'
                ? month.hold_reason_name_ar
                : month.hold_reason_name_en) ?? '—'
            const project = localizedName(
              lang,
              month.project_name_ar,
              month.project_name_en,
            )
            return (
              <li key={month.id} className="space-y-1 rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <bdi dir="ltr" className="font-semibold tabular-nums">
                    {month.equipment_code || '—'}
                  </bdi>
                  <Badge tone="danger" size="sm">
                    {t('salesInvoiceHeldBadge')}
                  </Badge>
                </div>
                <p className="text-xs text-muted">
                  {[month.equipment_type, project, invoiceMonthShort(month.month, lang)]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <p className="text-xs text-muted">
                  {t('salesInvoiceHeldReason').replace('{reason}', reason)}
                  {month.hold_note ? ` (${month.hold_note})` : ''}
                </p>
                <p className="text-xs font-medium">
                  {t('salesInvoiceHeldOutsideLater')}
                </p>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}
