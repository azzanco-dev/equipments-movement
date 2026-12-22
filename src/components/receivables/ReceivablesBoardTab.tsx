import { AlertCircle, CheckCircle2, ChevronLeft, Wallet } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import {
  AppLink,
  Badge,
  Card,
  EmptyState,
  FigureCard,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import {
  amountOf,
  countWords,
  INVOICE_COUNT_KEYS,
  LATE_INVOICE_COUNT_KEYS,
  OPEN_INVOICE_COUNT_KEYS,
  percentOf,
  PROJECT_COUNT_KEYS,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  receivableAccountPath,
  type ReceivablesBoard,
} from '@/lib/receivables'
import {
  clientName,
  RECEIVABLE_BAND_FILL as BAND_FILL,
  RECEIVABLE_BAND_INK as BAND_INK,
} from './parts'

/**
 * «لوحة» of «مديونيات العملاء» (the Figma frame `570:22917`): three figures
 * (الباقي, المسدد, المتاخر), the ages of the remaining in four bands with the
 * 30-day limit, and the five clients with the largest remaining, each bar
 * scaled to the largest and split into its late part and the rest. All
 * from `receivables_board()`.
 */
export function ReceivablesBoardTab({ board }: { board: ReceivablesBoard }) {
  const { t, lang } = useI18n()
  const total = amountOf(board.total)
  const remaining = amountOf(board.remaining)
  const paid = amountOf(board.paid)
  const overdue = amountOf(board.overdue)
  const bands = RECEIVABLE_AGE_BANDS.map(
    (band) =>
      board.bands.find((entry) => entry.band === band) ?? {
        band,
        amount: 0,
        items: 0,
        invoices: 0,
      },
  )
  const largest = Math.max(
    0,
    ...board.top_clients.map((client) => amountOf(client.remaining)),
  )

  if (total === 0)
    return (
      <EmptyState
        icon={<Wallet size={28} aria-hidden="true" />}
        title={t('rcvEmpty')}
      />
    )

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <FigureCard
          tone="info"
          icon={<Wallet />}
          title={t('rcvRemaining')}
          sub={countWords(board.open_invoices, OPEN_INVOICE_COUNT_KEYS, t)}
          value={<Price value={remaining} />}
          foot={t('rcvRemainingRecent').replace(
            '{amount}',
            formatAmount(amountOf(board.remaining_recent)),
          )}
        />
        <FigureCard
          tone="success"
          icon={<CheckCircle2 />}
          title={t('rcvPaid')}
          sub={t('rcvPaidOfTotal').replace(
            '{percent}',
            String(percentOf(paid, total)),
          )}
          value={<Price value={paid} />}
          foot={
            board.last_paid_on
              ? t('rcvLastPayment').replace(
                  '{date}',
                  formatDate(board.last_paid_on),
                )
              : t('rcvNoPaymentYet')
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
                  '{days}',
                  String(board.oldest_late_age),
                )
              : t('rcvNothingLate')
          }
        />
      </div>

      <Card className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t('rcvAgesTitle')}</h2>
          <Badge size="sm">
            {t('rcvLateLimit').replace('{days}', String(board.late_days))}
          </Badge>
        </div>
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
        <dl className="grid grid-cols-2 gap-4 lg:grid-cols-4">
          {bands.map((band) => (
            <div key={band.band} className="space-y-1">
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
              <dd className="text-lg font-bold">
                <Price value={band.amount} />
              </dd>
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
          ))}
        </dl>
      </Card>

      <Card className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-sm font-semibold">{t('rcvTopClients')}</h2>
          <div className="flex items-center gap-4 text-xs text-muted">
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-danger" />
              {t('rcvLegendLate')}
            </span>
            <span className="flex items-center gap-1.5">
              <span aria-hidden="true" className="size-2 rounded-full bg-info" />
              {t('rcvLegendNotLate')}
            </span>
          </div>
        </div>
        <ul className="divide-y">
          {board.top_clients.map((client) => {
            const value = amountOf(client.remaining)
            const late = amountOf(client.overdue)
            const width = percentOf(value, largest)
            const latePart = percentOf(late, value)
            return (
              <li key={client.company_id}>
                <AppLink
                  href={receivableAccountPath(client.company_id)}
                  className="flex items-center gap-4 py-3 hover:bg-surface"
                >
                  <div className="min-w-0 flex-1 space-y-2">
                    <div>
                      <p className="truncate text-sm font-semibold">
                        {clientName(lang, client)}
                      </p>
                      <p className="text-xs text-muted">
                        {[
                          client.has_no_project && client.projects === 0
                            ? t('rcvNoProject')
                            : countWords(client.projects, PROJECT_COUNT_KEYS, t),
                          countWords(client.invoices, INVOICE_COUNT_KEYS, t),
                        ].join(' · ')}
                      </p>
                    </div>
                    <div
                      className="flex h-1 w-full rounded-full bg-surface"
                      aria-hidden="true"
                    >
                      <span
                        className="flex h-full overflow-hidden rounded-full"
                        style={{ width: `${width}%` }}
                      >
                        <span
                          className="h-full bg-danger"
                          style={{ width: `${latePart}%` }}
                        />
                        <span className="h-full flex-1 bg-info" />
                      </span>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-baseline justify-end gap-x-4 gap-y-1 text-end">
                    {late > 0 && (
                      <span className="text-xs text-danger">
                        {t('rcvLateAmount')}{' '}
                        <Price value={late} />
                      </span>
                    )}
                    <Price value={value} className="text-sm font-bold" />
                  </div>
                  <ChevronLeft
                    size={16}
                    aria-hidden="true"
                    className="shrink-0 text-muted ltr:rotate-180"
                  />
                </AppLink>
              </li>
            )
          })}
        </ul>
      </Card>
    </div>
  )
}

/** An amount in a sentence (no riyal sign: the sentence says it). */
export function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}
