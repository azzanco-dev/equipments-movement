import { useState } from 'react'
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Minus,
  Plus,
  RefreshCw,
} from 'lucide-react'
import {
  FinancierTile,
  ProgressRing,
} from '@/components/installments/boardParts'
import { Price } from '@/components/purchasing/Price'
import { AppLink, Button, Spinner, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  ageWords,
  amountOf,
  clientTone,
  countWords,
  INVOICE_COUNT_KEYS,
  monthColumnLabel,
  OPEN_INVOICE_COUNT_KEYS,
  paidPercent,
  percentOf,
  PROJECT_COUNT_KEYS,
  receivableAccountPath,
  receivableInvoicesMonthHref,
  type ReceivableClientRow,
  type ReceivableCourtMark,
  type ReceivableMonthColumn,
  type ReceivableProjectRow,
} from '@/lib/receivables'
import { fetchReceivableProjects } from '@/lib/receivablesData'
import { CompanyStatusBadge } from './companyStatus'
import { CourtBadge } from './courtStatus'
import { ReceivableAccountLink } from './openingAccount'
import { clientName, projectName } from './parts'

/**
 * The pieces of «نظرة عامة» (owner 2026-12-23, built on the local site
 * without a Figma step): the account card (the installments' contract card
 * for a client + project, sharing its ring and its tile), the month columns
 * of the invoices, and the clients breakdown that opens to their projects.
 * Colours come from the tokens: light fills, strong colours on text and
 * thin lines only.
 */

/** The light fills of the chart's three parts. */
const PART_FILL = {
  paid: 'var(--chart-1)',
  notLate: 'var(--chart-3)',
  late: 'color-mix(in srgb, var(--danger) 22%, var(--bg))',
} as const

const compact = new Intl.NumberFormat('en-US', {
  notation: 'compact',
  maximumFractionDigits: 1,
})

/**
 * A card of «اقدم المديونيات», one per COMPANY since 2026-12-24 (owner «شفت
 * الكروت الي مسويها انا ابغاها على مستوى الشركات»): the company with its
 * tile and its status «نشط» / «غير نشط» (the same day, «بدال عليه متاخر
 * خليه نشط غير نشط, قدني من تحت اعرف اذا عليه متاخر … واسم الشركة خلي له
 * عرض معين اذا زاد ينزل الباقي»: the name in a box of its own that wraps,
 * the badge beside it; no badge while the status is unknown), its projects and open
 * invoices beside the ring of the share paid, the box of the age of its
 * oldest open invoice (red when late, with the late part), «فتح الحساب» to
 * the company page and «تسديد», and «المتبقي» at the foot.
 */
export function ReceivableCompanyCard({
  client,
  active,
  court,
  canPay,
  onPay,
}: {
  client: ReceivableClientRow
  /** 0289's status; undefined while unknown (no badge). */
  active?: boolean
  /** 0314's mark, for a client marked since the cards were read. */
  court?: ReceivableCourtMark
  canPay: boolean
  onPay: () => void
}) {
  const { t, lang, dir } = useI18n()
  const late = amountOf(client.overdue) > 0
  const Chevron = dir === 'rtl' ? ChevronLeft : ChevronRight
  const href = receivableAccountPath(client.company_id)
  const name = clientName(lang, client)
  // A press on the card's links lands on the company page at once
  // (openingAccount.tsx).
  return (
    <article className="flex min-w-0 flex-col gap-2 rounded-xl border bg-bg p-3 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <span className="flex min-w-0 flex-1 items-start gap-2">
          <FinancierTile tone={clientTone(client.company_id)} size={24} />
          <ReceivableAccountLink
            href={href}
            companyId={client.company_id}
            className="min-w-0 flex-1 text-[13px] font-bold leading-snug [overflow-wrap:anywhere] hover:underline"
          >
            {name}
          </ReceivableAccountLink>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <CompanyStatusBadge active={active} />
          <CourtBadge mark={court} />
        </span>
      </div>
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0 space-y-0.5 text-[11px] text-muted">
          <p>
            {client.projects > 0
              ? countWords(client.projects, PROJECT_COUNT_KEYS, t)
              : t('rcvNoProject')}
          </p>
          <p>{countWords(client.open_items, OPEN_INVOICE_COUNT_KEYS, t)}</p>
        </div>
        <div className="flex max-w-32 shrink-0 flex-col items-center gap-1">
          <ProgressRing
            percent={paidPercent(client.paid, client.total)}
            tone={late ? 'danger' : 'success'}
            size={48}
          />
          <p className="text-center text-[11px] leading-tight text-muted">
            {t('rcvPaidShare')}
          </p>
        </div>
      </div>
      <div
        className={cn(
          'flex items-center justify-between gap-2 rounded-lg px-2.5 py-2',
          late ? 'bg-danger-soft' : 'bg-surface',
        )}
      >
        <div className="min-w-0">
          <p className="truncate text-[11px] text-muted">
            {t('rcvOldestOpen')}
          </p>
          {client.oldest_open_age !== null && (
            <p className="text-xs font-medium">
              {t('rcvAgeWords').replace(
                '{age}',
                ageWords(client.oldest_open_age, t),
              )}
            </p>
          )}
        </div>
        {late && (
          <div className="shrink-0 text-end">
            <p className="text-[11px] text-muted">{t('rcvLateAmount')}</p>
            <Price
              value={client.overdue}
              className="text-[13px] font-bold text-danger"
            />
          </div>
        )}
      </div>
      <div className="mt-auto flex items-center justify-between gap-2">
        <ReceivableAccountLink
          href={href}
          companyId={client.company_id}
          className="inline-flex items-center gap-1 text-xs hover:underline"
        >
          {t('rcvCardOpen')}
          <Chevron size={14} aria-hidden="true" />
        </ReceivableAccountLink>
        {canPay && (
          <Button
            size="sm"
            variant={late ? 'primary' : 'outline'}
            icon={<Check size={14} aria-hidden="true" />}
            onClick={onPay}
          >
            {t('rcvPayItem')}
          </Button>
        )}
      </div>
      <div className="flex items-baseline justify-between gap-2 border-t pt-2">
        <span className="text-[11px] text-muted">{t('rcvRemaining')}</span>
        <Price value={client.remaining} className="text-[15px] font-bold" />
      </div>
    </article>
  )
}

/** The chart's legend: paid, remaining within the limit, late. */
export function MonthColumnsLegend() {
  const { t } = useI18n()
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      {(
        [
          ['paid', 'rcvLegendPaid'],
          ['notLate', 'rcvLegendNotLate'],
          ['late', 'rcvLegendLate'],
        ] as const
      ).map(([part, key]) => (
        <span key={part} className="flex items-center gap-1.5">
          <span
            aria-hidden="true"
            className="size-2.5 rounded-sm"
            style={{ backgroundColor: PART_FILL[part] }}
          />
          {t(key)}
        </span>
      ))}
    </div>
  )
}

/**
 * The invoices by month of their issue date: «اقدم» (before the twelve
 * months, with the opening balances) then the twelve months, each column
 * as tall as its invoices' total and split into paid (green), remaining
 * within the limit (blue) and late (red), its total over it in compact
 * figures (a column with anything in it is at least 3 px high; an empty
 * month has no bar and no figure). A month's column opens «الفواتير» filtered to that month; «اقدم»
 * mixes ages and balances and opens nothing. CSS columns, as light as the
 * installments' chart and without Recharts.
 */
export function ReceivableMonthColumns({
  columns,
  opensInvoices,
}: {
  columns: readonly ReceivableMonthColumn[]
  /** The user holds «الفواتير» (0312): a column is a link to it. */
  opensInvoices: boolean
}) {
  const { t } = useI18n()
  const largest = Math.max(0, ...columns.map((column) => column.total))
  const firstMonth = columns.find((column) => column.month !== null)?.seq
  return (
    <div
      className="flex h-[240px] items-stretch gap-1.5 sm:gap-2"
      role="list"
      aria-label={t('rcvMonthsTitle')}
    >
      {columns.map((column) => {
        const label =
          column.month === null
            ? { label: t('rcvMonthOlder'), year: null }
            : monthColumnLabel(column.month, column.seq === firstMonth)
        // Unrounded, and never under 3 px while the column holds something:
        // a month 287 times smaller than the largest still shows its bar.
        const height =
          column.total > 0 && largest > 0
            ? `max(${(column.total / largest) * 100}%, 3px)`
            : '0px'
        const parts = (['late', 'notLate', 'paid'] as const).filter(
          (part) => column[part] > 0,
        )
        const summary = [
          `${label.label}${label.year ? ` ${label.year}` : ''}`,
          `${t('rcvLegendPaid')} ${compact.format(column.paid)}`,
          `${t('rcvLegendNotLate')} ${compact.format(column.notLate)}`,
          `${t('rcvLegendLate')} ${compact.format(column.late)}`,
        ].join(' · ')
        const body = (
          <>
            <span className="flex min-h-0 flex-1 flex-col justify-end">
              <span className="mb-1 block text-center text-[11px] text-muted tabular-nums">
                {column.total > 0 ? compact.format(column.total) : ''}
              </span>
              <span
                className="flex w-full flex-col overflow-hidden rounded-t-md"
                style={{ height }}
              >
                {parts.map((part) => (
                  <span
                    key={part}
                    className="block w-full"
                    style={{
                      flexGrow: column[part],
                      backgroundColor: PART_FILL[part],
                    }}
                  />
                ))}
              </span>
            </span>
            <span className="mt-1.5 block border-t pt-1 text-center text-[11px] leading-tight">
              <span
                className={cn(
                  'block',
                  column.month === null ? 'font-medium' : 'text-muted',
                )}
              >
                {label.label}
              </span>
              <span className="block h-[14px] text-[10px] text-muted tabular-nums">
                {label.year ?? ''}
              </span>
            </span>
          </>
        )
        return (
          <div key={column.seq} role="listitem" className="flex min-w-0 flex-1">
            {opensInvoices && column.month !== null && column.total > 0 ? (
              <AppLink
                href={receivableInvoicesMonthHref(column.month)}
                className="flex min-w-0 flex-1 flex-col rounded-md px-0.5 hover:bg-surface"
                aria-label={summary}
                title={summary}
              >
                {body}
              </AppLink>
            ) : (
              <div
                className="flex min-w-0 flex-1 flex-col px-0.5"
                aria-label={summary}
                title={summary}
              >
                {body}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

type ProjectsState =
  | { status: 'loading' }
  | { status: 'failed' }
  | { status: 'ready'; rows: ReceivableProjectRow[] }

/**
 * «حسب العميل», as «حسب الجهة التمويلية» of the installments: every client
 * with a remaining, his name and figures over a thin bar scaled to the
 * largest (its late part red, the rest blue). A row opens to his projects
 * (and his «بدون مشروع» line), read when opened; each project opens its
 * account page.
 */
export function ReceivableClientsBreakdown({
  clients,
  courtMarks,
}: {
  clients: readonly ReceivableClientRow[]
  /** 0314: the clients «في المحكمة», by company id. */
  courtMarks: ReadonlyMap<string, ReceivableCourtMark>
}) {
  const { t, lang, dir } = useI18n()
  const [open, setOpen] = useState<Record<string, ProjectsState>>({})
  const largest = Math.max(
    0,
    ...clients.map((client) => amountOf(client.remaining)),
  )
  const Chevron = dir === 'rtl' ? ChevronLeft : ChevronRight

  const load = async (companyId: string) => {
    setOpen((current) => ({ ...current, [companyId]: { status: 'loading' } }))
    try {
      const rows = (await fetchReceivableProjects([companyId])).filter(
        (row) => amountOf(row.remaining) > 0,
      )
      setOpen((current) =>
        companyId in current
          ? { ...current, [companyId]: { status: 'ready', rows } }
          : current,
      )
    } catch {
      setOpen((current) =>
        companyId in current
          ? { ...current, [companyId]: { status: 'failed' } }
          : current,
      )
    }
  }

  const toggle = (companyId: string) => {
    if (companyId in open) {
      setOpen((current) => {
        const next = { ...current }
        delete next[companyId]
        return next
      })
      return
    }
    void load(companyId)
  }

  return (
    <ul className="divide-y">
      {clients.map((client) => {
        const value = amountOf(client.remaining)
        const late = amountOf(client.overdue)
        const state = open[client.company_id]
        const panelId = `rcv-client-${client.company_id}`
        return (
          <li key={client.company_id}>
            <button
              type="button"
              className="flex w-full items-center gap-3 py-3 text-start hover:bg-surface"
              aria-expanded={!!state}
              aria-controls={panelId}
              onClick={() => toggle(client.company_id)}
            >
              <span className="flex size-6 shrink-0 items-center justify-center rounded-md border text-muted">
                {state ? (
                  <Minus size={12} aria-hidden="true" />
                ) : (
                  <Plus size={12} aria-hidden="true" />
                )}
              </span>
              <span
                aria-hidden="true"
                className="size-2.5 shrink-0 rounded-sm"
                style={{
                  backgroundColor: `var(--chart-stroke-${clientTone(client.company_id)})`,
                }}
              />
              <span className="min-w-0 flex-1 space-y-1.5">
                <span className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                  <span className="min-w-0">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-sm font-semibold">
                        {clientName(lang, client)}
                      </span>
                      <CourtBadge mark={courtMarks.get(client.company_id)} />
                    </span>
                    <span className="block text-xs text-muted">
                      {[
                        client.has_no_project && client.projects === 0
                          ? t('rcvNoProject')
                          : countWords(client.projects, PROJECT_COUNT_KEYS, t),
                        client.invoices > 0
                          ? countWords(client.invoices, INVOICE_COUNT_KEYS, t)
                          : null,
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                  <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-4 gap-y-0.5 text-end">
                    {late > 0 && (
                      <span className="text-xs text-danger">
                        {t('rcvLateAmount')} <Price value={late} />
                      </span>
                    )}
                    <Price value={value} className="text-sm font-bold" />
                  </span>
                </span>
                <span
                  className="flex h-1.5 w-full rounded-full bg-surface-hover"
                  aria-hidden="true"
                >
                  <span
                    className="flex h-full overflow-hidden rounded-full"
                    style={{ width: `${percentOf(value, largest)}%` }}
                  >
                    <span
                      className="h-full bg-danger"
                      style={{ width: `${percentOf(late, value)}%` }}
                    />
                    <span className="h-full flex-1 bg-info" />
                  </span>
                </span>
              </span>
            </button>
            {state && (
              <div id={panelId} className="mb-3 ms-9 rounded-lg bg-surface">
                {state.status === 'loading' ? (
                  <p className="flex items-center gap-2 px-3 py-3 text-xs text-muted">
                    <Spinner size="sm" />
                    {t('loading')}
                  </p>
                ) : state.status === 'failed' ? (
                  <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-xs text-danger">
                    {t('rcvProjectsLoadError')}
                    <Button
                      size="sm"
                      variant="outline"
                      icon={<RefreshCw size={14} aria-hidden="true" />}
                      onClick={() => void load(client.company_id)}
                    >
                      {t('retry')}
                    </Button>
                  </div>
                ) : (
                  <ul className="divide-y">
                    {state.rows.map((line) => {
                      const lineLate = amountOf(line.overdue)
                      return (
                        <li key={line.project_id ?? 'none'}>
                          <ReceivableAccountLink
                            href={receivableAccountPath(
                              line.company_id,
                              line.project_id,
                            )}
                            companyId={line.company_id}
                            className="flex items-center gap-3 px-3 py-2.5 hover:bg-surface-hover"
                          >
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-[13px] font-medium">
                                {projectName(lang, t, line)}
                              </span>
                              <span className="block text-[11px] text-muted">
                                {countWords(
                                  line.open_items,
                                  OPEN_INVOICE_COUNT_KEYS,
                                  t,
                                )}
                              </span>
                            </span>
                            <span className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-4 gap-y-0.5 text-end">
                              {lineLate > 0 && (
                                <span className="text-xs text-danger">
                                  {t('rcvLateAmount')}{' '}
                                  <Price value={lineLate} />
                                </span>
                              )}
                              <Price
                                value={line.remaining}
                                className="text-[13px] font-bold"
                              />
                            </span>
                            <Chevron
                              size={16}
                              aria-hidden="true"
                              className="shrink-0 text-muted"
                            />
                          </ReceivableAccountLink>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            )}
          </li>
        )
      })}
    </ul>
  )
}
