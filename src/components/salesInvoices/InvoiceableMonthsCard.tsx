import { Fragment, type ReactNode } from 'react'
import { Lock } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { SalePrice } from '@/components/sales/SalePrice'
import {
  InvoiceQuantity,
  InvoiceUnitIdentity,
} from '@/components/salesInvoices/InvoiceLineParts'
import {
  Button,
  Card,
  Checkbox,
  CopyButton,
  EmptyState,
  ErrorState,
  Field,
  Input,
  SectionHeader,
  Select,
  Skeleton,
  Tooltip,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import type { MonthAllowance } from '@/lib/hoursAllowances'
import { localizedName } from '@/lib/localizedName'
import {
  invoiceMonthBlock,
  invoiceMonthShort,
  invoiceUnitPrice,
  isHeldMonth,
  needsHoldReason,
  SALES_INVOICE_HOLD_NOTE_MAX,
  type InvoiceableMonth,
  type InvoiceMonthChoice,
  type InvoiceMonthChoices,
  type SalesInvoiceHoldReason,
} from '@/lib/salesInvoices'

export interface InvoiceableMonthsCardProps {
  rows: InvoiceableMonth[]
  choices: InvoiceMonthChoices
  onChoice: (id: string, patch: Partial<InvoiceMonthChoice>) => void
  /** Ticks (true) or unticks (false) every month the user may toggle. */
  onAll: (ticked: boolean) => void
  state: 'idle' | 'loading' | 'ready' | 'failed'
  onRetry: () => void
  reasons: SalesInvoiceHoldReason[]
  reasonsFailed: boolean
  /** `sales.approve`: leaving a ready month out, or ticking a held one. */
  canApprove: boolean
  /** The message of a month (a missing reason or note), by id. */
  errors: Record<string, TranslationKey>
  /** The message of the whole list (no month ticked). */
  listError?: TranslationKey | null
  /** «عرض كل الجاهز لهذا العميل» (the page was opened with months). */
  extra?: ReactNode
  /** 0296: the allowances of a month, shown by name under its amount
   *  (`client_due_total` already includes them). */
  allowancesOf?: ((row: InvoiceableMonth) => readonly MonthAllowance[]) | null
}

const HEAD = 'px-3 py-2 text-start text-xs font-medium text-muted'
const CELL = 'px-3 py-2 align-top text-[13px]'

/**
 * «المعدات الجاهزة للفوترة» of «فاتورة جديدة»: the client's ready months,
 * every invoiceable one ticked. A ready month left out opens its reason
 * (and note) right under its row; a held month shows unticked with its
 * reason and ticking it releases the hold; a month without a client price
 * or with additional work the contract does not price cannot be ticked.
 * Without `sales.approve` the toggles that hold or release are locked.
 */
export function InvoiceableMonthsCard({
  rows,
  choices,
  onChoice,
  onAll,
  state,
  onRetry,
  reasons,
  reasonsFailed,
  canApprove,
  errors,
  listError,
  extra,
  allowancesOf,
}: InvoiceableMonthsCardProps) {
  const { t, lang } = useI18n()
  const ticked = rows.filter(
    (row) => !invoiceMonthBlock(row) && choices[row.id]?.ticked,
  ).length
  const reasonOptions = reasons.map((reason) => ({
    value: reason.id,
    label: lang === 'ar' ? reason.name_ar : reason.name_en,
  }))
  const reasonOf = (id: string) => reasons.find((reason) => reason.id === id)

  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader
        title={t('salesInvoiceReadyUnits')}
        description={
          state === 'ready' && rows.length > 0
            ? t('salesInvoiceSelectedOf')
                .replace('{selected}', String(ticked))
                .replace('{total}', String(rows.length))
            : undefined
        }
        action={
          state === 'ready' && rows.length > 0 && canApprove ? (
            <div className="flex items-center gap-1">
              <Button variant="ghost" size="sm" onClick={() => onAll(true)}>
                {t('salesInvoiceSelectAll')}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => onAll(false)}>
                {t('salesInvoiceClearAll')}
              </Button>
            </div>
          ) : undefined
        }
      />
      {extra}
      {state === 'idle' ? (
        <p className="text-sm text-muted">{t('salesInvoicePickCompany')}</p>
      ) : state === 'loading' ? (
        <div className="space-y-2" aria-busy="true">
          <span className="sr-only" role="status">
            {t('loading')}
          </span>
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-11 w-full" />
          ))}
        </div>
      ) : state === 'failed' ? (
        <ErrorState
          description={t('salesInvoiceUnitsLoadError')}
          onRetry={onRetry}
        />
      ) : rows.length === 0 ? (
        <EmptyState title={t('salesInvoiceNoReady')} />
      ) : (
        <>
          {!canApprove && (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              <Lock size={12} aria-hidden="true" className="shrink-0" />
              {t('salesInvoiceApproveLocked')}
            </p>
          )}
          {listError && (
            <p className="text-sm text-danger" role="alert">
              {t(listError)}
            </p>
          )}
          <div className="overflow-x-auto rounded-lg border" data-field="rows">
            <table className="w-full min-w-[880px] border-collapse">
              <caption className="sr-only">
                {t('salesInvoiceReadyUnits')}
              </caption>
              <thead className="bg-surface-hover">
                <tr>
                  <th className="w-10 px-3 py-2">
                    <span className="sr-only">{t('salesInvoiceSelectAll')}</span>
                  </th>
                  <th className={HEAD}>{t('salesInvoiceUnit')}</th>
                  <th className={HEAD}>{t('salesInvoiceProject')}</th>
                  <th className={HEAD}>{t('salesInvoiceMonth')}</th>
                  <th className={HEAD}>{t('salesInvoiceRateUnit')}</th>
                  <th className={HEAD}>{t('salesInvoiceHours')}</th>
                  <th className={HEAD}>{t('salesInvoiceUnitPrice')}</th>
                  <th className={cn(HEAD, 'w-36 text-end')}>
                    {t('salesInvoiceAmount')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => {
                  const choice = choices[row.id]
                  const block = invoiceMonthBlock(row)
                  const unitPrice = invoiceUnitPrice(row)
                  const held = isHeldMonth(row)
                  const isTicked = !block && Boolean(choice?.ticked)
                  const locked = Boolean(block) || !canApprove
                  const needsReason = needsHoldReason(row, choice)
                  const reason = choice ? reasonOf(choice.reasonId) : undefined
                  const error = errors[row.id]
                  const code = row.equipment_code ?? ''
                  const lockHint = block
                    ? t(
                        block === 'unpriced'
                          ? 'salesInvoiceNeedsPriceHint'
                          : 'salesInvoiceAdditionalMissingHint',
                      )
                    : !canApprove
                      ? t('salesInvoiceApproveLocked')
                      : undefined
                  const checkbox = (
                    <Checkbox
                      checked={isTicked}
                      disabled={locked}
                      aria-label={code}
                      onCheckedChange={(next) =>
                        onChoice(row.id, { ticked: next === true })
                      }
                    />
                  )
                  return (
                    <Fragment key={row.id}>
                      <tr
                        className={cn(
                          'border-t',
                          !isTicked && 'bg-surface-hover/60',
                        )}
                        data-field={`row-${row.id}`}
                      >
                        <td className={cn(CELL, 'w-10')}>
                          {lockHint ? (
                            <Tooltip content={lockHint}>
                              <span className="inline-flex">{checkbox}</span>
                            </Tooltip>
                          ) : (
                            checkbox
                          )}
                        </td>
                        <td className={CELL}>
                          <InvoiceUnitIdentity
                            code={row.equipment_code}
                            type={row.equipment_type}
                            noContract={!row.client_po_id}
                            companyNumber={row.contractor_equipment_code}
                            // Owner 2026-12-22: the supplier's name only;
                            // the fixed owner names are not written here.
                            supplierName={row.equipment_lessor_name}
                            contractNumber={row.client_po_number}
                          />
                        </td>
                        <td className={CELL}>
                          {localizedName(
                            lang,
                            row.project_name_ar,
                            row.project_name_en,
                          ) || '—'}
                        </td>
                        <td className={cn(CELL, 'whitespace-nowrap')}>
                          {invoiceMonthShort(row.month, lang)}
                        </td>
                        {/* Owner 2026-12-17 («اعرض الوحدة وسعر الوحدة»): the
                            hour for an hour or month price, the day for a day
                            or week price, as on the supplier «مستخلص». */}
                        <td className={cn(CELL, 'whitespace-nowrap')}>
                          {unitPrice.unit ? (
                            t(
                              unitPrice.unit === 'day'
                                ? 'salesInvoiceUnitDay'
                                : 'salesInvoiceUnitHour',
                            )
                          ) : (
                            <span className="text-muted">—</span>
                          )}
                        </td>
                        <td className={CELL}>
                          <InvoiceQuantity
                            hours={row.hours}
                            days={row.days}
                            additionalHours={row.additional_hours}
                            additionalDays={row.additional_days}
                            unit={row.card_rate_unit}
                            mode={row.client_additional_mode}
                            pct={row.client_additional_pct}
                            amount={row.client_additional_amount}
                          />
                        </td>
                        {/* «سعر الوحدة» (owner 2026-12-17): the price of one
                            hour or day; a month or week price stays under it
                            with its unit («/ شهر»), the source of the figure
                            (owner 2026-12-12, «برضه اضف سعر الساعة»). */}
                        <td className={cn(CELL, 'whitespace-nowrap')}>
                          {row.effective_client_price === null ||
                          row.effective_client_price === undefined ||
                          row.effective_client_price === '' ? (
                            <span className="text-muted">—</span>
                          ) : (
                            <span className="flex flex-col items-start gap-0.5">
                              {unitPrice.price === null ? (
                                <span className="text-muted">—</span>
                              ) : (
                                // Owner 2026-12-17, «جنب سعر الوحدة زر نسخ»:
                                // the figure as typed elsewhere, two decimals,
                                // no thousands separator.
                                <span className="inline-flex items-center gap-1">
                                  <Price value={unitPrice.price} />
                                  <CopyButton
                                    value={unitPrice.price.toFixed(2)}
                                    what={t('copyWhatUnitPrice')}
                                  />
                                </span>
                              )}
                              {row.effective_client_price_unit !== 'hour' &&
                                row.effective_client_price_unit !== 'day' && (
                                  <span className="text-xs text-muted">
                                    <SalePrice
                                      value={row.effective_client_price}
                                      unit={row.effective_client_price_unit}
                                    />
                                  </span>
                                )}
                            </span>
                          )}
                        </td>
                        <td className={cn(CELL, 'w-36 text-end')}>
                          {block ? (
                            <span className="text-xs font-medium text-warning">
                              {t(
                                block === 'unpriced'
                                  ? 'salesInvoiceNeedsPrice'
                                  : 'salesInvoiceAdditionalMissing',
                              )}
                            </span>
                          ) : (
                            <span className="flex flex-col items-end">
                              <Price
                                value={row.client_due_total}
                                className={cn(
                                  !isTicked && 'text-muted line-through',
                                )}
                              />
                              {(allowancesOf ? allowancesOf(row) : []).map(
                                (item) => (
                                  <span
                                    key={item.id}
                                    className="flex items-baseline gap-1 text-xs text-muted"
                                  >
                                    <span>{item.name}</span>
                                    <Price value={item.amount} />
                                  </span>
                                ),
                              )}
                              {!isTicked && (
                                <span className="text-xs text-danger">
                                  {held
                                    ? t('salesInvoiceHeldBadge')
                                    : t('salesInvoiceOutside')}
                                </span>
                              )}
                            </span>
                          )}
                        </td>
                      </tr>
                      {held && !isTicked && (
                        <tr className="bg-surface-hover/60">
                          <td />
                          <td colSpan={7} className="px-3 pb-2 text-xs text-muted">
                            {t('salesInvoiceHeldReason').replace(
                              '{reason}',
                              (lang === 'ar'
                                ? row.hold_reason_name_ar
                                : row.hold_reason_name_en) ?? '—',
                            )}
                            {row.hold_note ? ` (${row.hold_note})` : ''}
                            {canApprove && (
                              <span className="block">
                                {t('salesInvoiceHeldTickHint')}
                              </span>
                            )}
                          </td>
                        </tr>
                      )}
                      {needsReason && choice && (
                        <tr className="bg-surface-hover/60">
                          <td />
                          <td colSpan={7} className="space-y-2 px-3 pb-3">
                            <p className="text-xs text-muted">
                              {t('salesInvoiceOutsideHint')}
                            </p>
                            {reasonsFailed ? (
                              <p className="text-xs text-danger">
                                {t('salesInvoiceHoldReasonsLoadError')}
                              </p>
                            ) : (
                              <div className="grid gap-3 sm:grid-cols-2">
                                <Field
                                  label={t('salesInvoiceHoldReason')}
                                  required
                                  error={
                                    error === 'salesInvoiceErrReasonRequired' ||
                                    error === 'salesInvoiceErrHoldReason'
                                      ? t(error)
                                      : undefined
                                  }
                                  name={`reason-${row.id}`}
                                >
                                  {(control) => (
                                    <Select
                                      {...control}
                                      value={choice.reasonId}
                                      options={reasonOptions}
                                      placeholder={t(
                                        'salesInvoiceHoldReasonPlaceholder',
                                      )}
                                      onValueChange={(value) =>
                                        onChoice(row.id, { reasonId: value })
                                      }
                                    />
                                  )}
                                </Field>
                                <Field
                                  label={t('salesInvoiceHoldNote')}
                                  required={Boolean(reason?.requires_note)}
                                  error={
                                    error === 'salesInvoiceErrNoteRequired' ||
                                    error === 'salesInvoiceErrNoteTooLong'
                                      ? t(error)
                                      : undefined
                                  }
                                  name={`note-${row.id}`}
                                >
                                  {(control) => (
                                    <Input
                                      {...control}
                                      value={choice.note}
                                      maxLength={SALES_INVOICE_HOLD_NOTE_MAX}
                                      onChange={(event) =>
                                        onChoice(row.id, {
                                          note: event.target.value,
                                        })
                                      }
                                    />
                                  )}
                                </Field>
                              </div>
                            )}
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
    </Card>
  )
}
