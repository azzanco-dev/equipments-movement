import { useCallback } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  FolderKanban,
  Minus,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { cn, FigureCard } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  ageWords,
  amountOf,
  countWords,
  LATE_INVOICE_COUNT_KEYS,
  paidMonthTrend,
  previousMonthStart,
  type ReceivableClientRow,
  type ReceivablePaidTrend,
  type ReceivablesBoard,
} from '@/lib/receivables'
import { fetchReceivablePaidDays } from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import { formatAmount } from './parts'
import { useCachedLoad } from './useCachedLoad'

/**
 * The three figure cards on top of «نظرة عامة» and of «العملاء» (owner
 * 2026-12-24, «تاب العملاء ممكن تخليه بعد كروت نفس نظرة عامة»): what
 * remains on the invoices, «المسدد هذا الشهر» against the same days of last
 * month, and the late part. The month card reads its own payments and
 * shows its own error line; the two others come from `receivables_board()`.
 */
export function ReceivableFigureCards({
  board,
  version,
}: {
  board: ReceivablesBoard
  version: number
}) {
  const { t } = useI18n()
  const total = amountOf(board.total)
  const remaining = amountOf(board.remaining)
  const overdue = amountOf(board.overdue)

  return (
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
      <PaidThisMonthCard paid={board.paid} version={version} />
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
  )
}

/**
 * The strip of the company page (owner 2026-12-24, «في صفحة الشركة اجمالي
 * الفواتير المتبقية, المسدد هذا الشهر, عدد المشاريع, المتاخر»): the same
 * tinted cards as «نظرة عامة», for one company, in his order. Its oldest
 * open invoice is its oldest late one whenever something is late (an item
 * is late by its age alone), so the late card's foot reads it.
 */
export function ReceivableCompanyFigureCards({
  client,
  projects,
  lateProjects,
  version,
}: {
  client: ReceivableClientRow
  /** The company's lines (its projects and «بدون مشروع»). */
  projects: number
  /** How many of them carry something late. */
  lateProjects: number
  version: number
}) {
  const { t } = useI18n()
  const overdue = amountOf(client.overdue)
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
      <FigureCard
        tone="info"
        icon={<Wallet />}
        title={t('rcvRemainingInvoicesTotal')}
        value={<Price value={client.remaining} />}
        foot={t('rcvOfInvoicesTotal').replace(
          '{amount}',
          formatAmount(amountOf(client.total)),
        )}
      />
      <PaidThisMonthCard
        paid={client.paid}
        version={version}
        companyId={client.company_id}
      />
      <FigureCard
        tone="info"
        icon={<FolderKanban />}
        title={t('rcvProjectsCount')}
        value={<bdi dir="ltr">{projects}</bdi>}
        foot={
          lateProjects > 0
            ? t('rcvLateProjects').replace('{count}', String(lateProjects))
            : t('rcvNothingLate')
        }
      />
      <FigureCard
        tone="danger"
        icon={<AlertCircle />}
        title={t('rcvOverdue')}
        sub={countWords(client.late_items, LATE_INVOICE_COUNT_KEYS, t)}
        value={<Price value={overdue} />}
        foot={
          overdue > 0 && client.oldest_open_age !== null
            ? t('rcvOldestAge').replace(
                '{age}',
                ageWords(client.oldest_open_age, t),
              )
            : t('rcvNothingLate')
        }
      />
    </div>
  )
}

/**
 * «المسدد هذا الشهر» (owner 2026-12-24, «المسدد الشهر هذا خليه في الكرت,
 * وتحت مقارنة بالنسبة عن الشهر الماضي نزول او صعود»): the posted payments
 * of this month against the same days of last month, of every client or of
 * one company. It reads its own payments and shows its own error line.
 */
function PaidThisMonthCard({
  paid,
  version,
  companyId,
}: {
  /** Everything paid, for its sub line. */
  paid: number | string
  version: number
  companyId?: string
}) {
  const { t } = useI18n()
  const today = saudiDateKey()
  // Kept by the module: the company page's strip stays through a press on
  // another of its projects (the app remounts on every path change).
  const paidDays = useCachedLoad(
    `paid-days:${companyId ?? 'all'}:${today}`,
    useCallback(
      (signal: AbortSignal) =>
        fetchReceivablePaidDays(previousMonthStart(today), signal, companyId),
      [today, companyId],
    ),
    version,
  )
  const trend = paidDays.data ? paidMonthTrend(paidDays.data, today) : null
  return (
    <FigureCard
      tone="success"
      icon={<CheckCircle2 />}
      title={t('rcvPaidThisMonth')}
      sub={t('rcvPaidAll').replace('{amount}', formatAmount(amountOf(paid)))}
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
  )
}

/**
 * Under «المسدد هذا الشهر»: the change against the same days of last month
 * — up in the success ink, down in the warning ink, on a white chip (light
 * colours) — or, last month empty, a muted line with no percent.
 */
function PaidTrendLine({ trend }: { trend: ReceivablePaidTrend }) {
  const { t } = useI18n()
  if (trend.direction === 'none') return <>{t('rcvPaidTrendNone')}</>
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
