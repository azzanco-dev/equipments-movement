import { useCallback } from 'react'
import { ChevronLeft, ChevronRight, Wallet } from 'lucide-react'
import { useLoad } from '@/components/installments/useLoad'
import { Price } from '@/components/purchasing/Price'
import { ReceivableFigureCards } from '@/components/receivables/ReceivableFigureCards'
import { useCompanyStatuses } from '@/components/receivables/companyStatus'
import {
  AppLink,
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  SectionHeader,
  Skeleton,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  amountOf,
  countWords,
  INVOICE_COUNT_KEYS,
  monthColumns,
  percentOf,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  receivableOldestClientsHref,
  type ReceivableClientRow,
  type ReceivablesBoard,
  type ReceivablesTab,
} from '@/lib/receivables'
import {
  fetchReceivableClientsWithRemaining,
  fetchReceivableMonthColumns,
  fetchReceivableOldestClients,
} from '@/lib/receivablesData'
import { useCourtMarks } from './courtStatus'
import {
  MonthColumnsLegend,
  ReceivableCompanyCard,
  ReceivableClientsBreakdown,
  ReceivableMonthColumns,
} from './overviewParts'
import {
  RECEIVABLE_BAND_FILL as BAND_FILL,
  RECEIVABLE_BAND_INK as BAND_INK,
} from './parts'

/** The cards of «اقدم المديونيات». */
export const OLDEST_ACCOUNTS = 6

/**
 * «نظرة عامة» of «مديونيات العملاء» (owner 2026-12-23, «نظرة عامة بدال
 * لوحة», built on the local site without a Figma step), from top to bottom:
 * the three figure cards (`ReceivableFigureCards`, shared with «العملاء»); «اقدم المديونيات», six cards
 * of companies (since 2026-12-24; the installments' contract card) the
 * oldest open invoice first, with «عرض الكل» to «العملاء» sorted by it; the
 * invoices by month (0279) beside the ages of the remaining; and every
 * client with a remaining, each opening to his projects. Each part reads on
 * its own and shows its own error, so a reader not there yet fails alone.
 */
export function ReceivablesOverviewTab({
  board,
  version,
  canPay,
  tabs,
  onPay,
}: {
  board: ReceivablesBoard
  version: number
  canPay: boolean
  /** The tabs the user holds (0312): no link to one they lack. */
  tabs: readonly ReceivablesTab[]
  onPay: (client: ReceivableClientRow) => void
}) {
  const { t, dir } = useI18n()
  const total = amountOf(board.total)
  const remaining = amountOf(board.remaining)
  const Chevron = dir === 'rtl' ? ChevronLeft : ChevronRight

  const oldest = useLoad(
    useCallback(
      (signal: AbortSignal) =>
        fetchReceivableOldestClients(OLDEST_ACCOUNTS, signal),
      [],
    ),
    version,
  )
  const months = useLoad(
    useCallback(
      (signal: AbortSignal) => fetchReceivableMonthColumns(signal),
      [],
    ),
    version,
  )
  const clients = useLoad(
    useCallback(
      (signal: AbortSignal) => fetchReceivableClientsWithRemaining(signal),
      [],
    ),
    version,
  )
  // 0289's «نشط» / «غير نشط» of the cards' companies (no badge on a
  // failed read).
  const statuses = useCompanyStatuses(
    (oldest.data ?? []).map((client) => client.company_id),
    version,
  )

  // 0314: «في المحكمة» beside the names (none on a failed read).
  const { marks: courtMarks } = useCourtMarks(version)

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
      <ReceivableFigureCards board={board} version={version} />

      <section className="space-y-3">
        <div className="flex flex-wrap items-end justify-between gap-2">
          <div>
            <h2 className="text-sm font-bold">{t('rcvOldestTitle')}</h2>
            <p className="text-xs text-muted">{t('rcvOldestDesc')}</p>
          </div>
          {tabs.includes('clients') && (
            <Button asChild size="sm" variant="ghost">
              <AppLink href={receivableOldestClientsHref()}>
                {t('rcvShowAll')}
                <Chevron size={14} aria-hidden="true" />
              </AppLink>
            </Button>
          )}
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
            {oldest.data.map((client) => (
              <ReceivableCompanyCard
                key={client.company_id}
                client={client}
                active={statuses.get(client.company_id)}
                court={courtMarks.get(client.company_id)}
                canPay={canPay}
                onPay={() => onPay(client)}
              />
            ))}
          </div>
        )}
      </section>

      <div className="grid gap-3 xl:grid-cols-3">
        <Card className="space-y-2 xl:col-span-2">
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
            <ReceivableClientsBreakdown
              clients={clients.data}
              courtMarks={courtMarks}
            />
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
                      className={cn(
                        'size-2 rounded-full',
                        BAND_FILL[band.band],
                      )}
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

      <Card className="space-y-3">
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
          <ReceivableMonthColumns
            columns={monthColumns(months.data)}
            opensInvoices={tabs.includes('invoices')}
          />
        )}
      </Card>
    </div>
  )
}
