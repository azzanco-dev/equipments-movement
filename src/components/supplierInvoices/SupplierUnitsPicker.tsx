import { Price } from '@/components/purchasing/Price'
import { UnitIdentityCell } from '@/components/sales/UnitIdentityCell'
import {
  Badge,
  Button,
  Card,
  Checkbox,
  DataTable,
  EmptyState,
  ErrorState,
  SectionHeader,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import { invoiceMonthShort } from '@/lib/salesInvoices'
import {
  canTick,
  formatFigure,
  quantityWords,
  rowFigures,
  rowStatus,
  shownDue,
  SUPPLIER_STATUS_LABEL_KEYS,
  SUPPLIER_STATUS_TONES,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'

/**
 * «معدات المورد» (the frame `365:54075`): the unit-months of ONE supplier
 * and one month that are on no supplier invoice — the new invoice's list
 * and «اضافة معدات» of the invoice page. A ready row has a box (the page
 * ticks them all, or the ones «بانتظار الفوترة» sent); a ticked-off ready
 * row says «تبقى بانتظار فاتورة المورد»; a row that cannot go on an invoice
 * shows why, its box locked.
 */
export function SupplierUnitsPicker({
  rows,
  picked,
  onToggle,
  onAll,
  state,
  onRetry,
  error,
  disabled = false,
  title,
  bare = false,
  name = 'rows',
}: {
  rows: SupplierWaitingRow[]
  picked: ReadonlySet<string>
  onToggle: (id: string, on: boolean) => void
  onAll: (on: boolean) => void
  state: 'idle' | 'loading' | 'failed' | 'ready'
  onRetry: () => void
  /** The list's own error (no unit ticked, a refusal about a unit). */
  error?: string | null
  disabled?: boolean
  title?: string
  /** Inside a dialog: no card around it. */
  bare?: boolean
  /** The `data-field` the page focuses on a refusal. */
  name?: string
}) {
  const { t, lang } = useI18n()
  const ready = rows.filter(canTick)
  const pickedCount = ready.filter((row) =>
    picked.has(row.card_month_id),
  ).length

  const columns: DataTableColumn<SupplierWaitingRow>[] = [
    {
      key: 'pick',
      header: <span className="sr-only">{t('supplierInvPickColumn')}</span>,
      width: '2.5rem',
      cell: (row) => (
        <Checkbox
          checked={canTick(row) && picked.has(row.card_month_id)}
          disabled={disabled || !canTick(row)}
          onCheckedChange={(on) => onToggle(row.card_month_id, on === true)}
          aria-label={t('supplierWaitSelectUnit').replace(
            '{code}',
            row.equipment_code ?? '',
          )}
        />
      ),
    },
    {
      key: 'unit',
      header: t('salesInvoiceUnit'),
      cell: (row) => (
        <UnitIdentityCell
          code={row.equipment_code}
          type={row.equipment_type}
          plate={row.equipment_plate_number}
          chassis={row.equipment_chassis_number}
          companyNumber={row.contractor_equipment_code}
        />
      ),
    },
    {
      key: 'project',
      header: t('salesInvoiceProject'),
      hideBelow: 'md',
      cell: (row) =>
        localizedName(lang, row.project_name_ar, row.project_name_en) || '—',
    },
    {
      key: 'month',
      header: t('salesInvoiceMonth'),
      hideBelow: 'lg',
      cell: (row) => invoiceMonthShort(row.month, lang),
    },
    {
      key: 'hours',
      header: t('salesInvoiceHours'),
      cell: (row) => {
        const figures = rowFigures(row)
        const additional = figures.supplierAdditional ?? 0
        return (
          <span className="flex flex-col items-start">
            <span>
              {figures.supplier === null ? (
                '—'
              ) : figures.days ? (
                quantityWords(figures.supplier, true, lang)
              ) : (
                <bdi dir="ltr" className="tabular-nums">
                  {formatFigure(figures.supplier)}
                </bdi>
              )}
            </span>
            {additional > 0 && (
              <span className="text-xs text-muted">
                {t('supplierInvLineAdditional').replace(
                  '{count}',
                  formatFigure(additional),
                )}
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
      cell: (row) =>
        row.supplier_price === null ? (
          '—'
        ) : (
          <Price
            value={row.supplier_price}
            unit={row.supplier_rate_unit ?? undefined}
          />
        ),
    },
    {
      key: 'due',
      header: t('salesInvoiceAmount'),
      align: 'end',
      width: '11rem',
      cell: (row) => {
        const status = rowStatus(row)
        const due = shownDue(row)
        const out = status === 'ready' && !picked.has(row.card_month_id)
        return (
          <span className="flex flex-col items-end gap-0.5">
            {due.value === null ? (
              '—'
            ) : (
              <Price
                value={due.value}
                className={
                  status === 'ready' && !out ? undefined : 'text-muted'
                }
              />
            )}
            {status !== 'ready' ? (
              <Badge tone={SUPPLIER_STATUS_TONES[status]} size="sm">
                {t(SUPPLIER_STATUS_LABEL_KEYS[status])}
              </Badge>
            ) : out ? (
              <span className="text-xs text-muted">
                {t('supplierInvStaysWaiting')}
              </span>
            ) : null}
          </span>
        )
      },
    },
  ]

  const body =
    state === 'idle' ? (
      <p className="text-sm text-muted">{t('supplierInvChooseParty')}</p>
    ) : state === 'failed' ? (
      <ErrorState
        description={t('supplierInvUnitsLoadError')}
        onRetry={onRetry}
      />
    ) : state === 'ready' && rows.length === 0 ? (
      <EmptyState title={t('supplierInvNoUnits')} />
    ) : (
      <DataTable
        size="md"
        columns={columns}
        rows={rows}
        rowKey={(row) => row.card_month_id}
        loading={state === 'loading'}
        loadingRows={4}
        caption={title ?? t('supplierInvUnitsTitle')}
        cellTextClassName="text-[13px]"
        cellClassName="py-2"
      />
    )

  const head = (
    <div className="flex flex-wrap items-end justify-between gap-2">
      <SectionHeader
        title={title ?? t('supplierInvUnitsTitle')}
        description={
          state === 'ready' && rows.length > 0
            ? t('supplierInvPickedOf')
                .replace('{picked}', String(pickedCount))
                .replace('{total}', String(rows.length))
            : undefined
        }
      />
      {state === 'ready' && ready.length > 0 && (
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || pickedCount === ready.length}
            onClick={() => onAll(true)}
          >
            {t('supplierInvPickAll')}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || pickedCount === 0}
            onClick={() => onAll(false)}
          >
            {t('supplierInvPickNone')}
          </Button>
        </div>
      )}
    </div>
  )

  const content = (
    <div className="space-y-3" data-field={name} tabIndex={-1}>
      {head}
      {error && (
        <p className="text-xs text-danger" role="alert">
          {error}
        </p>
      )}
      {body}
    </div>
  )

  return bare ? (
    content
  ) : (
    <Card className="p-4" as="section">
      {content}
    </Card>
  )
}
