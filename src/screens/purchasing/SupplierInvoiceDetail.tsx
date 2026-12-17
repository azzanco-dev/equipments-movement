import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Building2,
  Calendar,
  FileText,
  Hash,
  ListMinus,
  ListPlus,
  Pencil,
  ReceiptText,
  SlidersHorizontal,
  Trash2,
  UserRound,
  Wallet,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import { useTabTitle } from '@/components/TabTitle'
import {
  SupplierAmountNotice,
  supplierAmountHintKey,
} from '@/components/supplierInvoices/SupplierAmountNotice'
import {
  AddSupplierInvoiceMonthsDialog,
  DeleteSupplierInvoiceDialog,
  EditSupplierInvoiceDialog,
  RemoveSupplierInvoiceMonthsDialog,
} from '@/components/supplierInvoices/SupplierInvoiceDialogs'
import { SupplierInvoiceFileButton } from '@/components/supplierInvoices/SupplierInvoiceFileButton'
import { SupplierInvoiceLinesCard } from '@/components/supplierInvoices/SupplierInvoiceLinesCard'
import { SupplierPaymentVoucherButton } from '@/components/supplierInvoices/SupplierPaymentVoucherButton'
import {
  SupplierInvoiceLogCard,
  SupplierInvoicePaymentCard,
  SupplierPaymentBadge,
} from '@/components/supplierInvoices/SupplierInvoicePayment'
import {
  Badge,
  Button,
  Card,
  DescriptionList,
  DetailHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  Notice,
  PageTrailBar,
  SectionHeader,
  Skeleton,
  StatCard,
  ToastProvider,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import { formatFileSize, invoiceMonthsRange } from '@/lib/salesInvoices'
import {
  compareSupplierAmount,
  formatAmount,
  isCashInvoice,
  partyNameOf,
  paymentStatusOf,
  supplierPaymentActions,
  toNumber,
} from '@/lib/supplierInvoices'
import {
  fetchSupplierInvoice,
  type SupplierInvoiceDetailData,
} from '@/lib/supplierInvoicesData'

export interface SupplierInvoiceDetailProps {
  invoiceId: string
  onBack: () => void
  /** After the invoice was deleted: the app opens the list. */
  onDeleted: () => void
}

type DialogKind = 'edit' | 'add' | 'remove' | 'delete'

function PageSkeleton({ label }: { label: string }) {
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only" role="status">
        {label}
      </span>
      <Skeleton className="h-7 w-40" />
      <div className="card space-y-4 p-4">
        <Skeleton className="h-7 w-36" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[0, 1, 2, 3].map((index) => (
            <Skeleton key={index} className="h-20 w-full" />
          ))}
        </div>
      </div>
      <div className="card space-y-3 p-4">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    </div>
  )
}

/**
 * The supplier invoice page (/purchasing/invoices/:id, the frame
 * `462:9435`, built like «فاتورة المبيعات»): a header card (the supplier's
 * own number, «مسجلة», the supplier, «عرض الملف» and «خيارات» = تعديل /
 * اضافة معدات / شيل معدات / حذف الفاتورة for `purchasing.manage`) with four
 * figures (units, the computed amount before VAT, the supplier's amount and
 * its difference from the total with VAT, the total with VAT 15%), then the frozen lines beside
 * «بيانات الفاتورة». Reads through RLS (`purchasing.view`); every write
 * through the 0239 functions, which check `purchasing.manage` again. A unit
 * taken off, or the deleted invoice's units, wait again on «بانتظار
 * الفوترة».
 *
 * Stage 4 (0246, the frames `499:55979` / `499:56504` / `499:57024`): the
 * payment badge beside «مسجلة», the card «السداد» above «بيانات الفاتورة»
 * (its state and actions) and «سجل الفاتورة» under it. A paid invoice is
 * frozen: «اضافة معدات», «شيل معدات» and «حذف الفاتورة» are off with the
 * reason said in the menu; the header and the file stay editable.
 */
export function SupplierInvoiceDetail(props: SupplierInvoiceDetailProps) {
  return (
    <ToastProvider>
      <SupplierInvoiceDetailInner {...props} />
    </ToastProvider>
  )
}

function SupplierInvoiceDetailInner({
  invoiceId,
  onBack,
  onDeleted,
}: SupplierInvoiceDetailProps) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const searchParams = useSearchParams()
  const uploadFailed = searchParams.get('upload') === 'failed'
  const justSaved = searchParams.get('saved') === '1'
  const { can } = usePermissions()
  const canManage = can('purchasing.manage')
  // «طباعة مستخلص السداد» reads and prints, like the statement (0250).
  const canPrintVoucher = can('purchasing.view')
  const [data, setData] = useState<SupplierInvoiceDetailData | null>(null)
  useTabTitle(data?.invoice.invoice_number)
  const [loading, setLoading] = useState(true)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [actionError, setActionError] = useState<TranslationKey | null>(null)
  // «سجل الفاتورة» is read again with the invoice.
  const [logKey, setLogKey] = useState(0)
  const startRequest = useListRequest()

  const reload = useCallback(async () => {
    setLogKey((key) => key + 1)
    setLoading(true)
    setLoadError(false)
    const signal = startRequest()
    try {
      const result = await fetchSupplierInvoice(invoiceId, signal)
      if (signal.aborted) return
      setData(result)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
    }
    setLoadedId(invoiceId)
    setLoading(false)
  }, [invoiceId, startRequest])

  useEffect(() => {
    void reload()
  }, [reload])

  // «حُفظت فاتورة المورد» once, when «فاتورة مورد جديدة» opened this page.
  const announced = useRef(false)
  useEffect(() => {
    if (!justSaved || announced.current) return
    announced.current = true
    toast({ title: t('supplierInvSaved'), tone: 'success' })
  }, [justSaved, t, toast])

  useEffect(() => {
    if (dialog && !canManage) setDialog(null)
  }, [dialog, canManage])

  if (loading && (loadedId !== invoiceId || !data))
    return <PageSkeleton label={t('loading')} />
  if (!data)
    return (
      <div className="space-y-4">
        <PageTrailBar onBack={onBack} fallbackLabel={t('supplierInvoices')} />
        {loadError ? (
          <ErrorState
            description={t('supplierInvLoadError')}
            onRetry={() => void reload()}
          />
        ) : (
          <EmptyState
            icon={<ReceiptText size={28} aria-hidden="true" />}
            title={t('supplierInvNotFound')}
          />
        )}
      </div>
    )

  const { invoice, lines } = data
  const partyName = partyNameOf(invoice, t)
  const months = invoiceMonthsRange(invoice.month_from, invoice.month_to, lang)
  const vatRate = toNumber(invoice.vat_rate) ?? 15
  const difference = compareSupplierAmount(
    invoice.supplier_amount,
    invoice.total,
  )
  const amountHint = supplierAmountHintKey(
    invoice.supplier_amount,
    invoice.total,
  )
  const paymentStatus = paymentStatusOf(invoice.payment_status)
  // A paid invoice is frozen (0246's guard): no unit added or removed, no
  // deletion; the header and the file stay editable.
  const frozen = !supplierPaymentActions(paymentStatus).changeUnits
  // 0256 «نقدي»: one unit, the program's number, no VAT, no file, no
  // supplier's amount; it is deleted and done again, never given units.
  const cash = isCashInvoice(invoice)

  const done = (title: string) => {
    setDialog(null)
    void reload()
    toast({ title, tone: 'success' })
  }
  const open = (kind: DialogKind) => {
    setActionError(null)
    setDialog(kind)
  }

  const optionsMenu = canManage ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          icon={<SlidersHorizontal size={14} aria-hidden="true" />}
          aria-label={t('supplierInvActions')}
        >
          {t('options')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          icon={<Pencil size={15} />}
          onSelect={() => open('edit')}
        >
          {t('supplierInvEdit')}
        </DropdownMenuItem>
        {!cash && (
          <DropdownMenuItem
            icon={<ListPlus size={15} />}
            disabled={frozen}
            onSelect={() => open('add')}
          >
            {t('supplierInvAddUnits')}
          </DropdownMenuItem>
        )}
        {!cash && (
          <DropdownMenuItem
            icon={<ListMinus size={15} />}
            disabled={frozen || lines.length < 2}
            onSelect={() => open('remove')}
          >
            {t('supplierInvRemoveUnits')}
          </DropdownMenuItem>
        )}
        <DropdownMenuItem
          icon={<Trash2 size={15} />}
          tone="danger"
          disabled={frozen}
          onSelect={() => open('delete')}
        >
          {t('supplierInvDelete')}
        </DropdownMenuItem>
        {/* Why the three are off, said plainly. */}
        {frozen && (
          <DropdownMenuLabel className="max-w-56 whitespace-normal">
            {t('supplierPayFrozen')}
          </DropdownMenuLabel>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null

  return (
    <div className="space-y-4">
      <PageTrailBar onBack={onBack} fallbackLabel={t('supplierInvoices')} />

      {uploadFailed && !invoice.file_path && (
        <Notice tone="warning" size="compact">
          {t('supplierInvSavedFileFailed')}
        </Notice>
      )}
      {loadError && (
        <Notice tone="danger" size="compact">
          {t('supplierInvLoadError')}
        </Notice>
      )}
      {actionError && (
        <Notice
          tone="danger"
          size="compact"
          onDismiss={() => setActionError(null)}
        >
          {t(actionError)}
        </Notice>
      )}

      {/* 1. The header card and its four figures. */}
      <Card className="space-y-4 p-4">
        <DetailHeader
          as="h1"
          identifier={
            <span>
              {t('supplierInvTitle')}{' '}
              <bdi dir="ltr">{invoice.invoice_number}</bdi>
            </span>
          }
          badges={
            <>
              <SupplierPaymentBadge status={paymentStatus} />
              {cash ? (
                <Badge tone="neutral" size="sm">
                  {t('supplierCashKindBadge')}
                </Badge>
              ) : (
                <Badge tone="success" size="sm">
                  {t('supplierInvRecorded')}
                </Badge>
              )}
            </>
          }
          subtitle={partyName}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {invoice.file_path && (
                <SupplierInvoiceFileButton invoice={invoice} variant="button" />
              )}
              {optionsMenu}
            </div>
          }
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            size="sm"
            label={t('supplierInvUnitsCount')}
            value={<span className="tabular-nums">{invoice.units}</span>}
            hint={months}
          />
          <StatCard
            size="sm"
            label={t(cash ? 'supplierWaitDue' : 'supplierInvComputed')}
            value={<Price value={invoice.subtotal} />}
            hint={cash ? undefined : t('supplierInvComputedHint')}
          />
          {cash ? (
            <>
              <StatCard
                size="sm"
                label={t('supplierCashVat')}
                value={t('supplierCashNoVat')}
                hint={t('supplierCashKindValue')}
              />
              <StatCard
                size="sm"
                label={t('salesInvoiceTotal')}
                value={<Price value={invoice.total} />}
              />
            </>
          ) : (
            <>
              <StatCard
                size="sm"
                label={t('supplierInvAmountShort')}
                tone={
                  difference.kind === 'more' || difference.kind === 'less'
                    ? 'warning'
                    : 'neutral'
                }
                value={
                  invoice.supplier_amount === null ? (
                    <span className="text-muted">—</span>
                  ) : (
                    <Price value={invoice.supplier_amount} />
                  )
                }
                hint={t(amountHint.key).replace('{amount}', amountHint.amount)}
              />
              <StatCard
                size="sm"
                label={t('supplierInvWithVat')}
                value={<Price value={invoice.total} />}
                hint={t('supplierInvVatHint')
                  .replace('{rate}', String(vatRate))
                  .replace(
                    '{amount}',
                    formatAmount(toNumber(invoice.vat_amount) ?? 0),
                  )}
              />
            </>
          )}
        </div>
      </Card>

      {/* 2. The lines beside the facts. */}
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="min-w-0 xl:col-span-2">
          <SupplierInvoiceLinesCard lines={lines} subtotal={invoice.subtotal} />
        </div>
        <div className="space-y-4">
          <SupplierInvoicePaymentCard
            invoice={invoice}
            canManage={canManage}
            onChanged={() => void reload()}
            voucherAction={
              canPrintVoucher ? (
                <SupplierPaymentVoucherButton invoice={invoice} onStale={() => void reload()} />
              ) : undefined
            }
          />
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('supplierInvFactsCard')} />
            <DescriptionList
              items={[
                {
                  key: 'number',
                  icon: <Hash size={16} aria-hidden="true" />,
                  label: t('supplierInvNumber'),
                  value: cash ? (
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <bdi dir="ltr">{invoice.invoice_number}</bdi>
                      <span className="text-xs text-muted">
                        {t('supplierCashNumberHint')}
                      </span>
                    </span>
                  ) : (
                    <bdi dir="ltr">{invoice.invoice_number}</bdi>
                  ),
                },
                ...(cash
                  ? [
                      {
                        key: 'kind',
                        icon: <ReceiptText size={16} aria-hidden="true" />,
                        label: t('supplierCashKindLabel'),
                        value: t('supplierCashKindValue'),
                      },
                    ]
                  : []),
                {
                  key: 'date',
                  icon: <Calendar size={16} aria-hidden="true" />,
                  label: t('salesInvoiceDate'),
                  value: (
                    <bdi dir="ltr" className="tabular-nums">
                      {formatDate(invoice.invoice_date)}
                    </bdi>
                  ),
                },
                {
                  key: 'party',
                  icon: <Building2 size={16} aria-hidden="true" />,
                  label: t('supplierWaitSupplier'),
                  value: partyName,
                },
                ...(cash
                  ? []
                  : [
                      {
                        key: 'amount',
                        icon: <Wallet size={16} aria-hidden="true" />,
                        label: t('supplierInvAmount'),
                        value:
                          invoice.supplier_amount === null ? (
                            <span className="text-muted">
                              {t('supplierInvAmountNotTyped')}
                            </span>
                          ) : (
                            <span className="inline-flex flex-wrap items-baseline gap-1">
                              <Price value={invoice.supplier_amount} />
                              <span className="text-xs text-muted">
                                {t('supplierInvIncVatShort')}
                              </span>
                            </span>
                          ),
                      },
                    ]),
                {
                  key: 'created',
                  icon: <UserRound size={16} aria-hidden="true" />,
                  label: t('supplierInvCreatedBy'),
                  value: (
                    <span>
                      {invoice.created_by_name || '—'}
                      {' · '}
                      <bdi dir="ltr" className="tabular-nums">
                        {formatDate(invoice.created_at)}
                      </bdi>
                    </span>
                  ),
                },
                ...(cash
                  ? []
                  : [
                      {
                        key: 'file',
                        icon: <FileText size={16} aria-hidden="true" />,
                        label: t('salesInvoiceFile'),
                        value: invoice.file_name ? (
                          <span className="flex flex-wrap items-baseline gap-x-2">
                            <bdi dir="auto" className="break-all">
                              {invoice.file_name}
                            </bdi>
                            <bdi
                              dir="ltr"
                              className="text-xs text-muted tabular-nums"
                            >
                              {formatFileSize(invoice.file_size)}
                            </bdi>
                          </span>
                        ) : (
                          <span className="text-muted">
                            {t('salesInvoiceNoFile')}
                          </span>
                        ),
                      },
                    ]),
              ]}
            />
            {!cash && (
              <SupplierAmountNotice
                supplierAmount={invoice.supplier_amount}
                total={invoice.total}
              />
            )}
          </Card>
          <SupplierInvoiceLogCard invoiceId={invoice.id} reloadKey={logKey} />
        </div>
      </div>

      {/* On a phone the actions sit at the bottom. */}
      {(invoice.file_path || canManage) && (
        <div
          className="sticky bottom-0 z-10 -mx-4 flex gap-2 border-t bg-bg p-3 sm:hidden"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          {invoice.file_path && (
            <SupplierInvoiceFileButton
              invoice={invoice}
              variant="button"
              size="md"
            />
          )}
          {canManage && (
            <Button
              variant="outline"
              className="h-11"
              icon={<Pencil size={16} aria-hidden="true" />}
              onClick={() => open('edit')}
            >
              {t('supplierInvEdit')}
            </Button>
          )}
        </div>
      )}

      {canManage && (
        <>
          <EditSupplierInvoiceDialog
            invoice={invoice}
            open={dialog === 'edit'}
            onOpenChange={(next) => setDialog(next ? 'edit' : null)}
            onSaved={() => done(t('supplierInvUpdated'))}
            onChanged={() => void reload()}
          />
          <AddSupplierInvoiceMonthsDialog
            invoice={invoice}
            open={dialog === 'add'}
            onOpenChange={(next) => setDialog(next ? 'add' : null)}
            onAdded={(count) =>
              done(t('supplierInvUnitsAdded').replace('{count}', String(count)))
            }
          />
          <RemoveSupplierInvoiceMonthsDialog
            invoiceId={invoice.id}
            lines={lines}
            open={dialog === 'remove'}
            onOpenChange={(next) => setDialog(next ? 'remove' : null)}
            onRemoved={(count) =>
              done(
                t('supplierInvUnitsRemoved').replace('{count}', String(count)),
              )
            }
          />
          <DeleteSupplierInvoiceDialog
            invoice={invoice}
            open={dialog === 'delete'}
            onOpenChange={(next) => setDialog(next ? 'delete' : null)}
            onDeleted={() => {
              setDialog(null)
              onDeleted()
            }}
            onRefused={(key) => {
              if (key === 'supplierInvErrNotFound') {
                setDialog(null)
                setActionError(key)
              }
              void reload()
            }}
          />
        </>
      )}
    </div>
  )
}
