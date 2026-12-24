import { useCallback } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  Minus,
  TrendingDown,
  TrendingUp,
  Wallet,
} from 'lucide-react'
import { useLoad } from '@/components/installments/useLoad'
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
  type ReceivablePaidTrend,
  type ReceivablesBoard,
} from '@/lib/receivables'
import { fetchReceivablePaidDays } from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import { formatAmount } from './parts'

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
  const paid = amountOf(board.paid)
  const overdue = amountOf(board.overdue)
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
