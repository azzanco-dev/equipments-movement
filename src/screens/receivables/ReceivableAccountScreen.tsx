import { useCallback, useEffect, useMemo, useState } from 'react'
import { useRouter } from 'next/navigation'
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  Files,
  FolderKanban,
  Wallet,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useTabTitle } from '@/components/TabTitle'
import { useLoad } from '@/components/installments/useLoad'
import { Price } from '@/components/purchasing/Price'
import { formatAmount } from '@/components/receivables/ReceivablesBoardTab'
import {
  clientName,
  projectName,
  ReceivableChips,
  RECEIVABLE_BAND_FILL,
  ReceivableKindBadge,
  ReceivableStatusBadge,
} from '@/components/receivables/parts'
import { EventTimeline, type TimelineItem } from '@/components/sales/EventTimeline'
import {
  AppLink,
  Badge,
  Card,
  DescriptionList,
  EmptyState,
  ErrorState,
  Select,
  Skeleton,
  StatCard,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  accountChipCounts,
  accountItems,
  amountOf,
  bandsOfItems,
  countWords,
  INVOICE_COUNT_KEYS,
  LATE_INVOICE_COUNT_KEYS,
  OPEN_INVOICE_COUNT_KEYS,
  PAID_INVOICE_COUNT_KEYS,
  projectOfSegment,
  RECEIVABLE_ACCOUNT_CHIPS,
  RECEIVABLE_ACCOUNT_SORTS,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  RECEIVABLE_METHOD_LABEL,
  RECEIVABLES_PATH,
  receivableAccountPath,
  type ReceivableAccountChip,
  type ReceivableAccountSort,
  type ReceivableAllocationRow,
  type ReceivableEventRow,
  type ReceivableItemRow,
  type ReceivableProjectRow,
  type ReceivableTone,
} from '@/lib/receivables'
import {
  fetchReceivableAccountItems,
  fetchReceivableAllocations,
  fetchReceivableEvents,
  fetchReceivableProject,
  fetchReceivableProjects,
} from '@/lib/receivablesData'
import { invoiceMonthsRange } from '@/lib/salesInvoices'

const CHIP_LABEL: Record<ReceivableAccountChip, TranslationKey> = {
  open: 'rcvChipOpen',
  late: 'rcvStatusLate',
  paid: 'rcvStatusPaid',
  all: 'rcvChipAll',
}
const CHIP_TONE: Record<ReceivableAccountChip, ReceivableTone> = {
  open: 'neutral',
  late: 'danger',
  paid: 'success',
  all: 'neutral',
}
const SORT_LABEL: Record<ReceivableAccountSort, TranslationKey> = {
  oldest: 'rcvSortOldest',
  newest: 'rcvSortNewest',
  remaining: 'rcvSortRemaining',
}

export interface ReceivableAccountScreenProps {
  companyId: string
  /** The project segment of the URL: an id, «none», or missing (the
   *  client's project with the largest remaining opens). */
  projectSegment?: string
}

/**
 * The client + project page of «مديونيات العملاء»
 * (/receivables/<company>/<project | none>, the Figma frame `570:29642`): the
 * header card with the client, the project, «عليه متاخر» and four figures;
 * «بيانات الحساب», «اعمار الباقي» and «سجل الحساب»; the invoices as wide cards
 * with their payment lines, the chips المفتوحة / متاخرة / مسددة / الكل (the
 * paid ones folded under «المفتوحة») and the sort. Read only in this stage:
 * the payment and the statement buttons come with their dialogs.
 */
export function ReceivableAccountScreen({
  companyId,
  projectSegment,
}: ReceivableAccountScreenProps) {
  const project = projectOfSegment(projectSegment)
  if (project === undefined) return <ReceivableTopProject companyId={companyId} />
  return <ReceivableAccount companyId={companyId} projectId={project} />
}

/** /receivables/<company>: opens the client's line with the largest
 *  remaining (the board and the clients' rows link here). */
function ReceivableTopProject({ companyId }: { companyId: string }) {
  const { t } = useI18n()
  const router = useRouter()
  const loader = useCallback(
    (signal: AbortSignal) => fetchReceivableProjects([companyId], signal),
    [companyId],
  )
  const load = useLoad(loader)
  const first = load.data?.[0]
  useEffect(() => {
    if (first)
      router.replace(receivableAccountPath(first.company_id, first.project_id))
  }, [first, router])

  if (load.status === 'failed')
    return (
      <ErrorState description={t('rcvAccountLoadError')} onRetry={load.reload} />
    )
  if (load.data && !first) return <AccountNotFound />
  return <AccountSkeleton />
}

function AccountNotFound() {
  const { t } = useI18n()
  return (
    <EmptyState
      icon={<Wallet size={28} aria-hidden="true" />}
      title={t('rcvAccountEmpty')}
      action={
        <AppLink
          href={`${RECEIVABLES_PATH}?tab=clients`}
          className="text-sm font-medium underline"
        >
          {t('rcvBackToClients')}
        </AppLink>
      }
    />
  )
}

function AccountSkeleton() {
  const { t } = useI18n()
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only" role="status">
        {t('loading')}
      </span>
      <Skeleton className="h-44 w-full" />
      <div className="grid gap-4 xl:grid-cols-3">
        <Skeleton className="h-72 w-full" />
        <Skeleton className="h-72 w-full xl:col-span-2" />
      </div>
    </div>
  )
}

function ReceivableAccount({
  companyId,
  projectId,
}: {
  companyId: string
  projectId: string | null
}) {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canOpenSales = can('sales.view')

  const loader = useCallback(
    async (signal: AbortSignal) => {
      const [line, items, events] = await Promise.all([
        fetchReceivableProject(companyId, projectId, signal),
        fetchReceivableAccountItems(companyId, projectId, signal),
        fetchReceivableEvents(companyId, projectId, signal),
      ])
      const allocations = await fetchReceivableAllocations(
        items.map((item) => item.id),
        signal,
      )
      return { line, items, events, allocations }
    },
    [companyId, projectId],
  )
  const load = useLoad(loader)
  const data = load.data

  const client = data?.line ? clientName(lang, data.line) : null
  const project = data?.line ? projectName(lang, t, data.line) : null
  useTabTitle(client && project ? `${client} · ${project}` : null)

  if (load.status === 'failed')
    return (
      <ErrorState description={t('rcvAccountLoadError')} onRetry={load.reload} />
    )
  if (!data) return <AccountSkeleton />
  if (!data.line) return <AccountNotFound />
  return (
    <ReceivableAccountView
      data={{ ...data, line: data.line }}
      canOpenSales={canOpenSales}
    />
  )
}

/** What the client + project page reads. */
export interface ReceivableAccountData {
  line: ReceivableProjectRow
  items: ReceivableItemRow[]
  events: ReceivableEventRow[]
  allocations: ReceivableAllocationRow[]
}

/** The client + project page from its data (no reading of its own). */
export function ReceivableAccountView({
  data,
  canOpenSales,
}: {
  data: ReceivableAccountData
  canOpenSales: boolean
}) {
  const { t, lang } = useI18n()
  const [chip, setChip] = useState<ReceivableAccountChip>('open')
  const [sort, setSort] = useState<ReceivableAccountSort>('oldest')
  const [unfolded, setUnfolded] = useState(false)

  const view = useMemo(
    () => accountItems(data.items, chip, sort),
    [chip, data, sort],
  )
  const counts = useMemo(() => accountChipCounts(data.items), [data])
  const bands = useMemo(() => bandsOfItems(data.items), [data])
  const sharesOf = useMemo(() => {
    const byItem = new Map<string, ReceivableAllocationRow[]>()
    for (const share of data.allocations) {
      const list = byItem.get(share.item_id) ?? []
      list.push(share)
      byItem.set(share.item_id, list)
    }
    return byItem
  }, [data])
  const timeline = useMemo(
    () => timelineItems(data.events, data.items, t),
    [data, t],
  )

  const { line } = data
  const client = clientName(lang, line)
  const project = projectName(lang, t, line)
  const overdue = amountOf(line.overdue)
  const openItems = data.items.filter((item) => item.is_open)
  const oldestOpen = openItems[0] ?? null
  const remaining = amountOf(line.remaining)
  const foldedPaid = view.folded.reduce(
    (sum, item) => sum + amountOf(item.total),
    0,
  )

  return (
    <div className="space-y-4">
      <Card className="space-y-4 p-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-xl font-bold">{client}</h1>
            {overdue > 0 && (
              <Badge size="sm" tone="danger">
                {t('rcvHasOverdue')}
              </Badge>
            )}
          </div>
          <p className="flex items-center gap-2 text-base font-semibold">
            <FolderKanban size={16} aria-hidden="true" className="text-muted" />
            {line.project_id === null
              ? t('rcvNoProject')
              : t('rcvProjectNamed').replace('{project}', project ?? '')}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <StatCard
            label={t('rcvInvoicesTotal')}
            value={<Price value={line.total} />}
            hint={countWords(line.invoices, INVOICE_COUNT_KEYS, t)}
          />
          <StatCard
            label={t('rcvPaid')}
            value={<Price value={line.paid} />}
            hint={countWords(line.paid_invoices, PAID_INVOICE_COUNT_KEYS, t)}
          />
          <StatCard
            label={t('rcvRemaining')}
            value={<Price value={remaining} />}
            hint={countWords(line.open_items, OPEN_INVOICE_COUNT_KEYS, t)}
          />
          <StatCard
            label={t('rcvOverdue')}
            tone={overdue > 0 ? 'danger' : 'neutral'}
            value={<Price value={overdue} />}
            hint={
              line.late_items > 0
                ? countWords(line.late_items, LATE_INVOICE_COUNT_KEYS, t)
                : t('rcvNothingLate')
            }
          />
        </div>
      </Card>

      <div className="grid gap-4 xl:grid-cols-3 xl:grid-rows-[auto_auto_1fr]">
        <Card className="space-y-2 p-4 xl:col-start-1 xl:row-start-1">
          <h2 className="text-sm font-semibold">{t('rcvAccountFacts')}</h2>
          <DescriptionList
            items={[
              {
                key: 'client',
                icon: <Building2 size={16} />,
                label: t('rcvClient'),
                value: client,
              },
              {
                key: 'project',
                icon: <FolderKanban size={16} />,
                label: t('rcvProject'),
                value: project,
              },
              {
                key: 'invoices',
                icon: <Files size={16} />,
                label: t('rcvInvoicesColumn'),
                value:
                  line.old_invoices > 0
                    ? t('rcvInvoicesWithOld')
                        .replace(
                          '{invoices}',
                          countWords(line.invoices, INVOICE_COUNT_KEYS, t),
                        )
                        .replace('{old}', String(line.old_invoices))
                    : countWords(line.invoices, INVOICE_COUNT_KEYS, t),
              },
              {
                key: 'oldest',
                icon: <Clock size={16} />,
                label: t('rcvOldestOpen'),
                value: oldestOpen ? itemTitle(oldestOpen, t) : '—',
              },
              {
                key: 'last',
                icon: <Wallet size={16} />,
                label: t('rcvLastPaymentLabel'),
                value: line.last_paid_on ? (
                  <bdi dir="ltr">{formatDate(line.last_paid_on)}</bdi>
                ) : (
                  '—'
                ),
              },
            ]}
          />
        </Card>

        <Card className="space-y-3 p-4 xl:col-start-1 xl:row-start-2">
          <h2 className="text-sm font-semibold">{t('rcvAccountAges')}</h2>
          <ul className="space-y-3">
            {RECEIVABLE_AGE_BANDS.map((band) => {
              const value = bands[band]
              return (
                <li key={band} className="space-y-1">
                  <div className="flex items-baseline justify-between gap-3 text-sm">
                    <span className="text-xs text-muted">
                      {t(RECEIVABLE_AGE_BAND_LABEL[band])}
                    </span>
                    {value > 0 ? (
                      <Price value={value} className="font-semibold" />
                    ) : (
                      <span className="text-muted">—</span>
                    )}
                  </div>
                  <div className="h-1 rounded-full bg-surface" aria-hidden="true">
                    <span
                      className={cn(
                        'block h-full rounded-full',
                        RECEIVABLE_BAND_FILL[band],
                      )}
                      style={{
                        width: `${remaining > 0 ? Math.round((value / remaining) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </li>
              )
            })}
          </ul>
        </Card>

        <Card className="space-y-3 p-4 xl:col-start-2 xl:col-span-2 xl:row-span-3 xl:row-start-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{t('rcvTabInvoices')}</h2>
            <Select
              aria-label={t('rcvSortLabel')}
              value={sort}
              onValueChange={(next) => setSort(next as ReceivableAccountSort)}
              options={RECEIVABLE_ACCOUNT_SORTS.map((value) => ({
                value,
                label: t(SORT_LABEL[value]),
              }))}
              className="w-44"
            />
          </div>
          <ReceivableChips
            chips={RECEIVABLE_ACCOUNT_CHIPS.map((value) => ({
              value,
              label: CHIP_LABEL[value],
              tone: CHIP_TONE[value],
              count: counts[value],
            }))}
            value={chip}
            onChange={(next) => {
              setChip(next)
              setUnfolded(false)
            }}
            label={t('rcvChipsLabel')}
          />
          {view.shown.length === 0 && view.folded.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              {t('rcvNoInvoicesHere')}
            </p>
          ) : (
            <ul className="space-y-3">
              {view.shown.map((item) => (
                <li key={item.id}>
                  <ItemCard
                    item={item}
                    shares={sharesOf.get(item.id) ?? []}
                    canOpenSales={canOpenSales}
                  />
                </li>
              ))}
              {view.folded.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => setUnfolded((current) => !current)}
                    aria-expanded={unfolded}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3 text-sm hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <ChevronDown
                        size={16}
                        aria-hidden="true"
                        className={cn(
                          'transition-transform',
                          unfolded && 'rotate-180',
                        )}
                      />
                      {t('rcvPaidInvoicesFolded')}
                      <span className="text-xs font-normal text-muted tabular-nums">
                        {view.folded.length}
                      </span>
                    </span>
                    <Price value={foldedPaid} className="text-success" />
                  </button>
                </li>
              )}
              {unfolded &&
                view.folded.map((item) => (
                  <li key={item.id}>
                    <ItemCard
                      item={item}
                      shares={sharesOf.get(item.id) ?? []}
                      canOpenSales={canOpenSales}
                    />
                  </li>
                ))}
            </ul>
          )}
        </Card>

        <Card className="space-y-3 p-4 xl:col-start-1 xl:row-start-3">
          <h2 className="text-sm font-semibold">{t('rcvAccountLog')}</h2>
          <EventTimeline items={timeline} emptyLabel={t('rcvNoEvents')} />
        </Card>
      </div>
    </div>
  )
}

/** The number of an item, «رصيد افتتاحي» for a balance's unlisted part. */
function itemTitle(
  item: ReceivableItemRow,
  t: (key: TranslationKey) => string,
): string {
  return item.kind === 'balance'
    ? t('rcvOpeningBalance')
    : (item.invoice_number ?? '—')
}

/** One invoice as a wide card (the approved detail-page record list): the
 *  number and its badges, the dates and the age, the amounts before VAT,
 *  the remaining in a fixed end block, then its payment lines. */
function ItemCard({
  item,
  shares,
  canOpenSales,
}: {
  item: ReceivableItemRow
  shares: readonly ReceivableAllocationRow[]
  canOpenSales: boolean
}) {
  const { t, lang } = useI18n()
  const late = item.status === 'late'
  const number =
    item.kind === 'balance' ? (
      <span className="font-bold">{t('rcvOpeningBalance')}</span>
    ) : (
      <bdi dir="ltr" className="font-bold tabular-nums">
        {item.invoice_number}
      </bdi>
    )
  const facts = [
    t('rcvIssuedOn').replace('{date}', formatDate(item.issue_date)),
    item.work_month_from
      ? t('rcvWorkOf').replace(
          '{month}',
          invoiceMonthsRange(item.work_month_from, item.work_month_to, lang),
        )
      : null,
    t('rcvAgeWords').replace('{days}', String(item.age_days)),
  ].filter(Boolean)

  return (
    <div className="space-y-3 rounded-xl border p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {item.kind === 'sales' && item.sales_invoice_id && canOpenSales ? (
              <AppLink
                href={`/sales/invoices/${item.sales_invoice_id}`}
                className="hover:underline"
              >
                {number}
              </AppLink>
            ) : (
              number
            )}
            <ReceivableKindBadge kind={item.kind} showSales />
            {item.kind === 'balance' && item.opening_balance_id && (
              <Badge size="sm">{t('rcvUnlisted')}</Badge>
            )}
            <ReceivableStatusBadge status={item.status} />
          </div>
          <p className={cn('text-xs', late ? 'text-danger' : 'text-muted')}>
            {facts.join(' · ')}
          </p>
          {item.note && <p className="text-xs text-muted">{item.note}</p>}
        </div>
        {item.amount_before_vat !== null && (
          <dl className="grid shrink-0 grid-cols-[auto_auto] gap-x-3 text-xs sm:text-end">
            <dt className="text-muted">{t('rcvBeforeVat')}</dt>
            <dd>
              <Price value={item.amount_before_vat} />
            </dd>
            <dt className="text-muted">{t('rcvVat')}</dt>
            <dd className="text-muted">
              <Price value={item.vat_amount} />
            </dd>
          </dl>
        )}
        <div className="shrink-0 space-y-0.5 sm:w-44 sm:text-end">
          <p className="text-xs text-muted">{t('rcvRemaining')}</p>
          <Price
            value={item.remaining}
            className={cn('text-xl font-bold', late && 'text-danger')}
          />
          <p className="text-xs text-muted">
            {t('rcvOutOf').replace('{amount}', formatAmount(amountOf(item.total)))}
          </p>
        </div>
      </div>
      {shares.length > 0 && (
        <ul className="space-y-1.5">
          {shares.map((share) => {
            const voided = share.status === 'voided'
            return (
              <li
                key={share.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs',
                  voided ? 'bg-surface text-muted' : 'bg-success-soft',
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <CheckCircle2
                    size={14}
                    aria-hidden="true"
                    className={voided ? 'text-muted' : 'text-success'}
                  />
                  <span className="font-semibold">
                    {voided ? t('rcvPaymentVoided') : t('rcvPayment')}
                  </span>
                  <bdi dir="ltr">{formatDate(share.paid_on)}</bdi>
                  <span>· {t(RECEIVABLE_METHOD_LABEL[share.method])}</span>
                  {share.reference && (
                    <span>
                      · <bdi dir="auto">{share.reference}</bdi>
                    </span>
                  )}
                  {voided && share.void_reason && (
                    <span>· {share.void_reason}</span>
                  )}
                </span>
                <Price
                  value={share.amount}
                  className={cn(
                    'text-sm font-semibold',
                    voided ? 'line-through' : 'text-success',
                  )}
                />
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const EVENT_LABEL: Record<ReceivableEventRow['event_type'], TranslationKey> = {
  invoice_added: 'rcvEventInvoiceAdded',
  invoice_updated: 'rcvEventInvoiceUpdated',
  invoice_deleted: 'rcvEventInvoiceDeleted',
  balance_added: 'rcvEventBalanceAdded',
  balance_updated: 'rcvEventBalanceUpdated',
  balance_deleted: 'rcvEventBalanceDeleted',
  payment_recorded: 'rcvEventPaymentRecorded',
  payment_voided: 'rcvEventPaymentVoided',
}

const payloadText = (value: unknown) =>
  typeof value === 'string' ? value : value === null ? '' : String(value ?? '')
const payloadAmount = (value: unknown) =>
  formatAmount(amountOf(value as number | string | null | undefined))

/** «سجل الحساب»: the log of 0276 and the sales invoices of the line (the
 *  log does not carry them), newest first. */
function timelineItems(
  events: readonly ReceivableEventRow[],
  items: readonly ReceivableItemRow[],
  t: (key: TranslationKey) => string,
): TimelineItem[] {
  const fromEvents = events.map((event): TimelineItem => {
    const payload = event.payload ?? {}
    const label = t(EVENT_LABEL[event.event_type])
      .replace('{number}', payloadText(payload.number))
      .replace('{amount}', payloadAmount(payload.amount))
    let detail: string | null = null
    if (event.event_type.startsWith('invoice'))
      detail = payloadAmount(payload.total)
    else if (event.event_type === 'payment_recorded') {
      const numbers = Array.isArray(payload.items)
        ? (payload.items as { number?: string | null }[])
            .map((entry) => entry.number ?? t('rcvFromBalance'))
            .join('، ')
        : ''
      const method = payloadText(payload.method) as keyof typeof RECEIVABLE_METHOD_LABEL
      detail = [
        numbers ? t('rcvOnInvoices').replace('{numbers}', numbers) : null,
        RECEIVABLE_METHOD_LABEL[method] ? t(RECEIVABLE_METHOD_LABEL[method]) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    } else if (event.event_type === 'payment_voided')
      detail = payloadText(payload.reason) || null
    else if (event.event_type.startsWith('balance'))
      detail = payloadAmount(payload.amount)
    return {
      id: event.id,
      label,
      detail,
      actor: event.actor_name,
      created_at: event.created_at,
    }
  })
  const fromSales = items
    .filter((item) => item.kind === 'sales')
    .map(
      (item): TimelineItem => ({
        id: `sales:${item.id}`,
        label: t('rcvEventSalesAdded').replace(
          '{number}',
          item.invoice_number ?? '',
        ),
        detail: t('rcvFromSalesInvoices').replace(
          '{amount}',
          formatAmount(amountOf(item.total)),
        ),
        actor: item.created_by_name,
        created_at: item.created_at,
      }),
    )
  return [...fromEvents, ...fromSales]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 15)
}
