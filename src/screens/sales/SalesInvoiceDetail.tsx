import { useCallback, useEffect, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import {
  Calculator,
  Calendar,
  CalendarRange,
  Clock,
  FileText,
  Pencil,
  ReceiptText,
  SlidersHorizontal,
  Trash2,
  UserRound,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import {
  DeleteSalesInvoiceDialog,
  EditSalesInvoiceDialog,
} from '@/components/salesInvoices/SalesInvoiceDialogs'
import { SalesInvoiceFileButton } from '@/components/salesInvoices/SalesInvoiceFileButton'
import { TypedTotalCheck } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  HeldOutsideCard,
  SalesInvoiceLinesCard,
} from '@/components/salesInvoices/SalesInvoiceLinesCard'
import { useTabTitle } from '@/components/TabTitle'
import {
  Badge,
  Button,
  Card,
  DescriptionList,
  DetailHeader,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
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
import { formatDate, formatDateTime } from '@/lib/dateFormat'
import {
  fetchInvoiceLineAllowances,
  type InvoiceLineAllowance,
} from '@/lib/hoursAllowancesData'
import { localizedName } from '@/lib/localizedName'
import {
  formatFileSize,
  invoiceMonthsRange,
  projectsCountText,
  unitsCountText,
  type HeldOutsideMonth,
} from '@/lib/salesInvoices'
import {
  fetchHeldOutsideMonths,
  fetchSalesInvoice,
  type SalesInvoiceDetailData,
} from '@/lib/salesInvoicesData'

export interface SalesInvoiceDetailProps {
  invoiceId: string
  onBack: () => void
  /** After the invoice was deleted: the app opens the list. */
  onDeleted: () => void
}

type DialogKind = 'edit' | 'delete'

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
 * The invoice page (/sales/invoices/:id, migration 0236, the Figma frame the
 * owner approved on 2026-12-03): a header card (the number, «مفوتر», the
 * client and the project, «عرض الملف» and «خيارات» = تعديل / حذف الفاتورة
 * for `sales.manage`) with four figures (units, before VAT, VAT 15%, total),
 * then the frozen lines beside «بيانات الفاتورة» and «معدات خارج هذه
 * الفاتورة» (the client's held months in the invoice's months). Reads go
 * through RLS (`sales.view` or `purchasing.view`); every write through the
 * 0236 functions, which check `sales.manage` again.
 */
export function SalesInvoiceDetail(props: SalesInvoiceDetailProps) {
  return (
    <ToastProvider>
      <SalesInvoiceDetailInner {...props} />
    </ToastProvider>
  )
}

function SalesInvoiceDetailInner({
  invoiceId,
  onBack,
  onDeleted,
}: SalesInvoiceDetailProps) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const searchParams = useSearchParams()
  const uploadFailed = searchParams.get('upload') === 'failed'
  const justSaved = searchParams.get('saved') === '1'
  const { can } = usePermissions()
  const canManage = can('sales.manage')
  const [data, setData] = useState<SalesInvoiceDetailData | null>(null)
  useTabTitle(data?.invoice.invoice_number)
  const [loading, setLoading] = useState(true)
  const [loadedId, setLoadedId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState(false)
  const [dialog, setDialog] = useState<DialogKind | null>(null)
  const [actionError, setActionError] = useState<TranslationKey | null>(null)
  const [held, setHeld] = useState<HeldOutsideMonth[]>([])
  const [heldState, setHeldState] = useState<'loading' | 'ready' | 'failed'>(
    'loading',
  )
  const startRequest = useListRequest()

  const reload = useCallback(async () => {
    setLoading(true)
    setLoadError(false)
    const signal = startRequest()
    try {
      const result = await fetchSalesInvoice(invoiceId, signal)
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

  // «حُفظت الفاتورة» once, when «فاتورة جديدة» opened this page.
  const announced = useRef(false)
  useEffect(() => {
    if (!justSaved || announced.current) return
    announced.current = true
    toast({ title: t('salesInvoiceSaved'), tone: 'success' })
  }, [justSaved, t, toast])

  const companyId = data?.invoice.company_id
  const monthKey = (data?.invoice.month_list ?? []).slice().sort().join(',')
  const loadHeld = useCallback(async () => {
    if (!companyId) return
    setHeldState('loading')
    try {
      setHeld(
        await fetchHeldOutsideMonths(
          companyId,
          monthKey ? monthKey.split(',') : [],
        ),
      )
      setHeldState('ready')
    } catch {
      setHeldState('failed')
    }
  }, [companyId, monthKey])

  useEffect(() => {
    void loadHeld()
  }, [loadHeld])

  // 0296: the frozen allowances of the lines, read on their own so the page
  // loads as before the migration (the line amounts already include them).
  const [lineAllowances, setLineAllowances] = useState<
    Map<string, InvoiceLineAllowance[]>
  >(() => new Map())
  const loadedInvoiceId = data?.invoice.id
  useEffect(() => {
    if (!loadedInvoiceId) return
    const controller = new AbortController()
    fetchInvoiceLineAllowances(loadedInvoiceId, controller.signal)
      .then((map) => {
        if (!controller.signal.aborted) setLineAllowances(map)
      })
      .catch(() => {
        if (!controller.signal.aborted) setLineAllowances(new Map())
      })
    return () => controller.abort()
  }, [loadedInvoiceId])

  useEffect(() => {
    if (dialog && !canManage) setDialog(null)
  }, [dialog, canManage])

  if (loading && (loadedId !== invoiceId || !data))
    return <PageSkeleton label={t('loading')} />
  if (!data)
    return (
      <div className="space-y-4">
        <PageTrailBar onBack={onBack} fallbackLabel={t('salesInvoices')} />
        {loadError ? (
          <ErrorState
            description={t('salesInvoiceLoadError')}
            onRetry={() => void reload()}
          />
        ) : (
          <EmptyState
            icon={<ReceiptText size={28} aria-hidden="true" />}
            title={t('salesInvoiceNotFound')}
          />
        )}
      </div>
    )

  const { invoice, lines } = data
  const clientName =
    localizedName(lang, invoice.company_name_ar, invoice.company_name_en) ||
    '—'
  const projectName =
    invoice.projects === 1
      ? localizedName(lang, invoice.project_name_ar, invoice.project_name_en)
      : invoice.projects > 1
        ? projectsCountText(invoice.projects, t)
        : ''
  const months = invoiceMonthsRange(invoice.month_from, invoice.month_to, lang)
  const vatRate = Number(invoice.vat_rate)
  // 0294: the total typed from the paper, or null (calculated).
  const typedTotal = invoice.typed_total ?? null

  const done = (title: TranslationKey) => {
    setDialog(null)
    void reload()
    void loadHeld()
    toast({ title: t(title), tone: 'success' })
  }

  const optionsMenu = canManage ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="outline"
          size="sm"
          icon={<SlidersHorizontal size={14} aria-hidden="true" />}
          aria-label={t('salesInvoiceActions')}
        >
          {t('options')}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          icon={<Pencil size={15} />}
          onSelect={() => {
            setActionError(null)
            setDialog('edit')
          }}
        >
          {t('salesInvoiceEdit')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Trash2 size={15} />}
          tone="danger"
          onSelect={() => {
            setActionError(null)
            setDialog('delete')
          }}
        >
          {t('salesInvoiceDelete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : null

  return (
    <div className="space-y-4">
      <PageTrailBar onBack={onBack} fallbackLabel={t('salesInvoices')} />

      {uploadFailed && !invoice.file_path && (
        <Notice tone="warning" size="compact">
          {t('salesInvoiceSavedFileFailed')}
        </Notice>
      )}
      {loadError && (
        <Notice tone="danger" size="compact">
          {t('salesInvoiceLoadError')}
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
          identifier={invoice.invoice_number}
          identifierLtr
          badges={
            <Badge tone="success" size="sm">
              {t('salesInvoiceInvoiced')}
            </Badge>
          }
          subtitle={[clientName, projectName].filter(Boolean).join(' · ')}
          actions={
            <div className="flex flex-wrap items-center gap-2">
              {invoice.file_path && (
                <SalesInvoiceFileButton invoice={invoice} variant="button" />
              )}
              {optionsMenu}
            </div>
          }
        />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            size="sm"
            label={t('salesInvoiceUnitsCount')}
            value={<span className="tabular-nums">{invoice.units}</span>}
            hint={
              heldState === 'ready' && held.length > 0
                ? t('salesInvoiceOutsideCount').replace(
                    '{units}',
                    unitsCountText(held.length, t),
                  )
                : undefined
            }
          />
          <StatCard
            size="sm"
            label={t('salesInvoiceStatBeforeVat')}
            value={<Price value={invoice.subtotal} />}
            hint={months}
          />
          <StatCard
            size="sm"
            label={t('salesInvoiceStatVat')}
            value={<Price value={invoice.vat_amount} />}
            hint={
              <bdi dir="ltr" className="tabular-nums">
                {`${Number.isFinite(vatRate) ? vatRate : 15}%`}
              </bdi>
            }
          />
          <StatCard
            size="sm"
            label={t('salesInvoiceTotal')}
            value={<Price value={invoice.total} />}
            hint={t('salesInvoiceWithVat')}
          />
        </div>
      </Card>

      {/* 2. The lines beside the facts and the held months. */}
      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="min-w-0 xl:col-span-2">
          <SalesInvoiceLinesCard
            lines={lines}
            subtotal={invoice.calculated_subtotal ?? invoice.subtotal}
            allowances={lineAllowances}
          />
        </div>
        <div className="space-y-4">
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('salesInvoiceDataCard')} />
            <DescriptionList
              items={[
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
                  key: 'months',
                  icon: <CalendarRange size={16} aria-hidden="true" />,
                  label: t('salesInvoiceMonth'),
                  value: months,
                },
                ...(typedTotal !== null
                  ? [
                      {
                        key: 'typed',
                        icon: <Calculator size={16} aria-hidden="true" />,
                        label: t('salesInvoiceTypedTotal'),
                        value: (
                          <span className="block space-y-1">
                            <Price value={typedTotal} />
                            <TypedTotalCheck
                              typedTotal={typedTotal}
                              calculatedTotal={
                                invoice.calculated_total ?? invoice.total
                              }
                            />
                          </span>
                        ),
                      },
                    ]
                  : []),
                {
                  key: 'created',
                  icon: <UserRound size={16} aria-hidden="true" />,
                  label: t('salesInvoiceCreatedBy'),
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
                {
                  key: 'updated',
                  icon: <Clock size={16} aria-hidden="true" />,
                  label: t('salesInvoiceLastUpdate'),
                  value: formatDateTime(invoice.updated_at),
                },
                {
                  key: 'file',
                  icon: <FileText size={16} aria-hidden="true" />,
                  label: t('salesInvoiceFile'),
                  value: invoice.file_name ? (
                    <span className="flex flex-wrap items-baseline gap-x-2">
                      <bdi dir="auto" className="break-all">
                        {invoice.file_name}
                      </bdi>
                      <bdi dir="ltr" className="text-xs text-muted tabular-nums">
                        {formatFileSize(invoice.file_size)}
                      </bdi>
                    </span>
                  ) : (
                    <span className="text-muted">{t('salesInvoiceNoFile')}</span>
                  ),
                },
              ]}
            />
          </Card>
          <HeldOutsideCard
            state={heldState}
            months={held}
            onRetry={() => void loadHeld()}
          />
        </div>
      </div>

      {/* On a phone the actions sit at the bottom. */}
      {(invoice.file_path || canManage) && (
        <div
          className="sticky bottom-0 z-10 -mx-4 flex gap-2 border-t bg-bg p-3 sm:hidden"
          style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
        >
          {invoice.file_path && (
            <SalesInvoiceFileButton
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
              onClick={() => setDialog('edit')}
            >
              {t('salesInvoiceEdit')}
            </Button>
          )}
        </div>
      )}

      {canManage && (
        <>
          <EditSalesInvoiceDialog
            invoice={invoice}
            open={dialog === 'edit'}
            onOpenChange={(open) => setDialog(open ? 'edit' : null)}
            onSaved={() => done('salesInvoiceUpdated')}
            onChanged={() => void reload()}
          />
          <DeleteSalesInvoiceDialog
            invoice={invoice}
            open={dialog === 'delete'}
            onOpenChange={(open) => setDialog(open ? 'delete' : null)}
            onDeleted={() => {
              setDialog(null)
              onDeleted()
            }}
            onRefused={(key) => {
              if (key === 'salesInvoiceErrNotFound') {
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
