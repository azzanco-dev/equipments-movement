import { useCallback } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Minus,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useLoad } from '@/components/installments/useLoad'
import { Price } from '@/components/purchasing/Price'
import {
  AppLink,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  FigureCard,
  SectionHeader,
  Skeleton,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  ageWords,
  amountOf,
  countWords,
  INVOICE_COUNT_KEYS,
  LATE_INVOICE_COUNT_KEYS,
  monthColumns,
  paidMonthTrend,
  percentOf,
  previousMonthStart,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  receivableOldestClientsHref,
  type ReceivablePaidTrend,
  type ReceivableProjectRow,
  type ReceivablesBoard,
} from '@/lib/receivables'
import {
  fetchReceivableClientsWithRemaining,
  fetchReceivableMonthColumns,
  fetchReceivableOldestAccounts,
  fetchReceivablePaidDays,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  MonthColumnsLegend,
  ReceivableAccountCard,
  ReceivableClientsBreakdown,
  ReceivableMonthColumns,
} from './overviewParts'
import {
  formatAmount,
  RECEIVABLE_BAND_FILL as BAND_FILL,
  RECEIVABLE_BAND_INK as BAND_INK,
} from './parts'

/** The cards of «اقدم المديونيات». */
export const OLDEST_ACCOUNTS = 6

/**
 * «نظرة عامة» of «مديونيات العملاء» (owner 2026-12-23, «نظرة عامة بدال
 * لوحة», built on the local site without a Figma step), from top to bottom:
 * the three figures of `receivables_board()`; «اقدم المديونيات», six cards
 * of client + project accounts (the installments' contract card) the
 * oldest open invoice first, with «عرض الكل» to «العملاء» sorted by it; the
 * invoices by month (0279) beside the ages of the remaining; and every
 * client with a remaining, each opening to his projects. Each part reads on
 * its own and shows its own error, so a reader not there yet fails alone.
 */
export function ReceivablesOverviewTab({
  board,
  version,
  canPay,
  onPay,
}: {
  board: ReceivablesBoard
  version: number
  canPay: boolean
  onPay: (line: ReceivableProjectRow) => void
}) {
  const { t, dir } = useI18n()
  const total = amountOf(board.total)
  const remaining = amountOf(board.remaining)
  const paid = amountOf(board.paid)
  const overdue = amountOf(board.overdue)
  const Chevron = dir === 'rtl' ? ChevronLeft : ChevronRight

  const oldest = useLoad(
    useCallback(
      (signal: AbortSignal) => fetchReceivableOldestAccounts(OLDEST_ACCOUNTS, signal),
      [],
    ),
    version,
  )
  const today = saudiDateKey()
  const paidDays = useLoad(
    useCallback(
      (signal: AbortSignal) =>
        fetchReceivablePaidDays(previousMonthStart(today), signal),
      [today],
    ),
    version,
  )
  const trend = paidDays.data ? paidMonthTrend(paidDays.data, today) : null
  const months = useLoad(
    useCallback((signal: AbortSignal) => fetchReceivableMonthColumns(signal), []),
    version,
  )
  const clients = useLoad(
    useCallback(
      (signal: AbortSignal) => fetchReceivableClientsWithRemaining(signal),
      [],
    ),
    version,
  )

  const bands = RECEIVABLE_AGE_BANDS.map(
    (band) =>
      board.bands.find((entry) => entry.band === band) ?? {
        band,
        amount: 0,
        items: 0,
        invoices: 0,
      },
  )

  if (total === 0)
    return (
      <EmptyState
        icon={<Wallet size={28} aria-hidden="true" />}
        title={t('rcvEmpty')}
      />
    )

  return (
    <div className="space-y-5">
      <div className="grid gap-3 md:grid-cols-3">
        <FigureCard
          tone="info"
          icon={<Wallet />}
          // Owner 2026-12-24, «خلي اجمالي الفواتير ينقص, مايكون ثابت, يعني
          // اجمالي المتبقي»: what is still owed on every item (sales
          // invoices, typed invoices, opening balances), down with every
          // payment; the invoices' total at its foot.
          title={t('rcvRemainingInvoicesTotal')}
          value={<Price value={remaining} />}
          foot={t('rcvOfInvoicesTotal').replace('{amount}', formatAmount(total))}
        />
        <FigureCard
          tone="success"
          icon={<CheckCircle2 />}
          // Owner 2026-12-24, «المسدد الشهر هذا خليه في الكرت, وتحت مقارنة
          // بالنسبة عن الشهر الماضي نزول او صعود».
          title={t('rcvPaidThisMonth')}
          sub={t('rcvPaidAll').replace('{amount}', formatAmount(paid))}
          loading={paidDays.status !== 'failed' && !paidDays.data}
          value={
            paidDays.status === 'failed' ? (
              '—'
            ) : (
              <Price value={trend?.thisMonth ?? 0} />
            )
          }
          foot={
            paidDays.status === 'failed' ? (
              <span className="text-danger">
                {t('rcvPaidMonthLoadError')}{' '}
                <button
                  type="button"
                  className="font-medium underline underline-offset-2"
                  onClick={paidDays.reload}
                >
                  {t('retry')}
                </button>
              </span>
            ) : trend ? (
              <PaidTrendLine trend={trend} />
            ) : null
          }
        />
        <FigureCard
          tone="danger"
          icon={<AlertCircle />}
          title={t('rcvOverdue')}
          sub={countWords(board.late_items, LATE_INVOICE_COUNT_KEYS, t)}
          value={<Price value={overdue} />}
          foot={
            board.oldest_late_age !== null
              ? t('rcvOldestAge').replace(
                  '{age}',
                  ageWords(board.oldest_late_age, t),
                )
              : t('rcvNothingLate')
          }
        />
      </div>

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">{t('rcvOldestTitle')}</h2>
            <p className="text-xs text-muted">{t('rcvOldestDesc')}</p>
          </div>
          <Button asChild size="sm" variant="ghost">
            <AppLink href={receivableOldestClientsHref()}>
              {t('rcvShowAll')}
              <Chevron size={14} aria-hidden="true" />
            </AppLink>
          </Button>
        </div>
        {oldest.status === 'failed' ? (
          <ErrorState
            description={t('rcvOldestLoadError')}
            onRetry={oldest.reload}
          />
        ) : !oldest.data ? (
          <div
            className="grid gap-5 md:grid-cols-2 xl:grid-cols-3"
            aria-busy="true"
          >
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-56 w-full" />
            ))}
          </div>
        ) : oldest.data.length === 0 ? (
          <Card>
            <EmptyState title={t('rcvNoOpenAccounts')} className="p-6" />
          </Card>
        ) : (
          <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
            {oldest.data.map((line) => (
              <ReceivableAccountCard
                key={`${line.company_id}-${line.project_id ?? 'none'}`}
                line={line}
                canPay={canPay}
                onPay={() => onPay(line)}
              />
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-3 xl:grid-cols-3">
        <Card className="space-y-3 xl:col-span-2">
          <SectionHeader
            as="h2"
            title={t('rcvMonthsTitle')}
            description={t('rcvMonthsDesc')}
            action={<MonthColumnsLegend />}
          />
          {months.status === 'failed' ? (
            <ErrorState
              description={t('rcvMonthsLoadError')}
              onRetry={months.reload}
            />
          ) : !months.data ? (
            <Skeleton className="h-[240px] w-full" />
          ) : (
            <ReceivableMonthColumns columns={monthColumns(months.data)} />
          )}
        </Card>

        <Card className="space-y-4">
          <SectionHeader
            as="h2"
            title={t('rcvAgesTitle')}
            action={
              <Badge size="sm">
                {t('rcvLateLimit').replace('{days}', String(board.late_days))}
              </Badge>
            }
            actionBesideText
          />
          <div
            className="flex h-2 w-full gap-0.5 overflow-hidden rounded-full bg-surface"
            aria-hidden="true"
          >
            {bands.map((band) => {
              const share = percentOf(amountOf(band.amount), remaining)
              return share > 0 ? (
                <span
                  key={band.band}
                  className={cn('h-full', BAND_FILL[band.band])}
                  style={{ width: `${share}%` }}
                />
              ) : null
            })}
          </div>
          <dl className="divide-y">
            {bands.map((band) => (
              <div
                key={band.band}
                className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
              >
                <div className="min-w-0 space-y-0.5">
                  <dt
                    className={cn(
                      'flex items-center gap-1.5 text-xs font-semibold',
                      BAND_INK[band.band],
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn('size-2 rounded-full', BAND_FILL[band.band])}
                    />
                    {t(RECEIVABLE_AGE_BAND_LABEL[band.band])}
                  </dt>
                  <dd className="text-xs text-muted">
                    {t('rcvBandFoot')
                      .replace(
                        '{percent}',
                        String(percentOf(amountOf(band.amount), remaining)),
                      )
                      .replace(
                        '{invoices}',
                        band.items > band.invoices
                          ? t('rcvInvoicesAndBalance').replace(
                              '{invoices}',
                              countWords(band.invoices, INVOICE_COUNT_KEYS, t),
                            )
                          : countWords(band.invoices, INVOICE_COUNT_KEYS, t),
                      )}
                  </dd>
                </div>
                <dd className="shrink-0 text-sm font-bold">
                  <Price value={band.amount} />
                </dd>
              </div>
            ))}
          </dl>
        </Card>
      </div>

      <Card className="space-y-2">
        <SectionHeader
          as="h2"
          title={t('rcvByClientTitle')}
          description={t('rcvByClientDesc')}
          action={
            <div className="flex items-center gap-4 text-xs text-muted">
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-danger"
                />
                {t('rcvLateAmount')}
              </span>
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-info"
                />
                {t('rcvLegendNotLate')}
              </span>
            </div>
          }
        />
        {clients.status === 'failed' ? (
          <ErrorState
            description={t('rcvClientsLoadError')}
            onRetry={clients.reload}
          />
        ) : !clients.data ? (
          <div className="space-y-2" aria-busy="true">
            {[0, 1, 2, 3].map((index) => (
              <Skeleton key={index} className="h-14 w-full" />
            ))}
          </div>
        ) : clients.data.length === 0 ? (
          <EmptyState title={t('rcvNoOpenAccounts')} className="p-6" />
        ) : (
          <ReceivableClientsBreakdown clients={clients.data} />
        )}
      </Card>
    </div>
  )
}

/**
 * Under «المسدد هذا الشهر»: the change against the same days of last month
 * — up in the success ink, down in the warning ink, on a white chip (light
 * colours) — or, last month empty, a muted line with no percent.
 */
function PaidTrendLine({ trend }: { trend: ReceivablePaidTrend }) {
  const { t } = useI18n()
  if (trend.direction === 'none')
    return <>{t('rcvPaidTrendNone')}</>
  const Icon =
    trend.direction === 'up'
      ? TrendingUp
      : trend.direction === 'down'
        ? TrendingDown
        : Minus
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5">
      <span
        className={cn(
          'inline-flex items-center gap-1 rounded bg-bg px-1.5 font-semibold',
          trend.direction === 'up'
            ? 'text-success'
            : trend.direction === 'down'
              ? 'text-warning'
              : 'text-muted',
        )}
      >
        <Icon size={12} aria-hidden="true" />
        <bdi dir="ltr" className="tabular-nums">
          {trend.percent}%
        </bdi>
        <span className="sr-only">
          {t(
            trend.direction === 'up'
              ? 'rcvPaidTrendUp'
              : trend.direction === 'down'
                ? 'rcvPaidTrendDown'
                : 'rcvPaidTrendSame',
          )}
        </span>
      </span>
      {t('rcvPaidTrendAgainst')}
    </span>
  )
}
