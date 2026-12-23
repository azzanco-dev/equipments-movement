import { useMemo, useState } from 'react'
import { ChevronDown, Info, Lock, RotateCcw } from 'lucide-react'
import { Badge, Button, IconButton, Input, Notice, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import {
  buildInstallmentPlan,
  installmentDivisionMessage,
  planInputOf,
  type InstallmentContractFormValues,
  type InstallmentDivisionError,
} from '@/lib/installmentPlan'
import { amountInputText, latinDigits } from '@/lib/installmentsView'

/** The stored division the edit page started from: while the typed terms
 *  divide the same way, the rows keep their stored days (a day moved by
 *  hand included); a new division gives them new days. */
export interface StoredInstallmentDivision {
  installmentsAmount: number
  balloon: number
  count: number
  frequency: number
  firstDueDate: string | null
  /** seq → the stored row's due day. */
  days: Readonly<Record<string, string>>
}

interface ShownRow {
  seq: number
  dueDate: string | null
  /** null while the division is refused: a row not typed has no amount. */
  amount: number | null
  isBalloon: boolean
  fixed: boolean
  locked: boolean
}

/**
 * «مبالغ الاقساط» (migration 0287, owner 2026-12-23, «عطني خيار التعديل على
 * القسط, واذا عدلت عليه يقسم الباقي»): every regular installment of the
 * schedule with its amount in a field. A typed amount stays as typed and is
 * marked «معدل», with a way back to the automatic division; the others
 * share what is left, live (`divideInstallments`, the database's rule). An
 * installment with money on it, and the final payment, are shown, not
 * typed. A refusal is said under the row it belongs to; what he typed is
 * never dropped by the page: «رجوع كل الاقساط للتقسيم التلقائي» does that,
 * on his press.
 */
export function InstallmentScheduleAmounts({
  values,
  onChange,
  stored,
  submitError,
  disabled = false,
}: {
  values: InstallmentContractFormValues
  /** The new typed amounts, seq → text. */
  onChange: (fixed: Record<string, string>) => void
  stored?: StoredInstallmentDivision | null
  /** The save's refusal, when the page itself sees none. */
  submitError?: string
  disabled?: boolean
}) {
  const { t } = useI18n()
  const fixed = values.fixed_installments
  const paid = values.paid_installments
  const fixedCount = Object.keys(fixed).length
  const [open, setOpen] = useState(fixedCount > 0)
  // The row a refusal of the whole division is said under: the last typed.
  const [lastSeq, setLastSeq] = useState<number | null>(null)

  const view = useMemo(() => {
    const planned = planInputOf(values)
    if (!planned) return null
    const result = buildInstallmentPlan(planned.input)
    let rows: ShownRow[]
    let division: InstallmentDivisionError | null = null
    let installmentsAmount: number
    if (result.plan) {
      rows = result.plan.rows
      installmentsAmount = result.plan.installments.amount
    } else if (result.division) {
      // The days and the shape from the division without the typed
      // amounts: the rows stay on screen while he corrects them.
      const base = buildInstallmentPlan({
        ...planned.input,
        fixedAmounts: {},
        lockedAmounts: {},
      })
      if (!base.plan) return null
      division = result.division
      installmentsAmount = base.plan.installments.amount
      rows = base.plan.rows.map((row) => ({
        ...row,
        amount: row.isBalloon
          ? row.amount
          : (paid[String(row.seq)] ?? null),
        fixed: String(row.seq) in fixed,
        locked: String(row.seq) in paid,
      }))
    } else return null
    const sameDivision =
      !!stored &&
      stored.installmentsAmount === installmentsAmount &&
      stored.balloon === planned.input.balloonAmount &&
      stored.count === planned.input.installmentCount &&
      stored.frequency === planned.input.frequencyMonths &&
      stored.firstDueDate === planned.input.firstDueDate
    if (sameDivision)
      rows = rows.map((row) => ({
        ...row,
        dueDate: stored.days[String(row.seq)] ?? row.dueDate,
      }))
    return { rows, division }
  }, [values, fixed, paid, stored])

  const rows = view?.rows ?? []
  const division = view?.division ?? null
  // A refusal keeps the list open until it is corrected.
  const forced = !!division || !!submitError
  const shown = open || forced
  const regularCount = rows.filter((row) => !row.isBalloon).length
  const message = division
    ? installmentDivisionMessage(division, t, regularCount)
    : null
  // Where the refusal is said: its own row, else the last typed one, else
  // above the list.
  const errorSeq =
    division && 'seq' in division
      ? division.seq >= 1 && division.seq <= regularCount
        ? division.seq
        : null
      : lastSeq !== null && String(lastSeq) in fixed && lastSeq <= regularCount
        ? lastSeq
        : null
  const typedUnpaid = Object.keys(fixed).filter((seq) => !(seq in paid))
  const hasPaid = Object.keys(paid).length > 0

  const setRow = (seq: number, text: string) => {
    setLastSeq(seq)
    onChange({ ...fixed, [String(seq)]: latinDigits(text) })
  }
  const resetRow = (seq: number) => {
    const next = { ...fixed }
    delete next[String(seq)]
    onChange(next)
  }
  // A row with money keeps its mark: it is not his to undo here.
  const resetAll = () =>
    onChange(
      Object.fromEntries(Object.entries(fixed).filter(([seq]) => seq in paid)),
    )

  const titleOf = (row: ShownRow) =>
    t('instInstallmentN').replace('{seq}', String(row.seq))

  return (
    <div data-field="fixed_installments" className="space-y-2 border-t pt-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold">
            {t('instFixedTitle')}
            {fixedCount > 0 && (
              <Badge size="sm" tone="info">
                {t('instFixedCount').replace('{count}', String(fixedCount))}
              </Badge>
            )}
          </p>
          <p className="mt-0.5 text-xs text-muted">{t('instFixedHint')}</p>
        </div>
        {!forced && (
          <Button
            variant="outline"
            size="sm"
            aria-expanded={shown}
            disabled={!view}
            onClick={() => setOpen((current) => !current)}
          >
            {t(shown ? 'instFixedHide' : 'instFixedShow')}
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={cn('transition-transform', shown && 'rotate-180')}
            />
          </Button>
        )}
      </div>

      {!view && fixedCount > 0 && (
        <p className="text-xs text-muted">{t('instFixedWaiting')}</p>
      )}

      {shown && view && (
        <>
          {hasPaid && (
            <Notice tone="info" size="compact" icon={<Lock size={16} />}>
              {t('instFixedPaidHint')}
            </Notice>
          )}
          {forced && (
            <Notice
              tone="danger"
              size="compact"
              icon={<Info size={16} />}
              action={
                typedUnpaid.length > 0 ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={resetAll}
                  >
                    {t('instFixedResetAll')}
                  </Button>
                ) : undefined
              }
            >
              {/* A refusal of one row is said under it; any other here. */}
              {message
                ? errorSeq === null && <span className="block">{message}</span>
                : submitError && <span className="block">{submitError}</span>}
              <span className="block font-normal">{t('instFixedKeptHint')}</span>
            </Notice>
          )}
          <ol className="max-h-[28rem] divide-y overflow-y-auto rounded-lg border">
            {rows.map((row) => {
              const key = String(row.seq)
              const typed = key in fixed
              const readOnly = row.isBalloon || row.locked
              const text = typed
                ? fixed[key]
                : row.amount === null
                  ? ''
                  : amountInputText(row.amount)
              const title = titleOf(row)
              const rowError = errorSeq === row.seq ? message : null
              return (
                <li
                  key={row.seq}
                  className={cn('px-3 py-2', typed && !row.locked && 'bg-info-soft')}
                >
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 text-[13px] font-medium">
                        {title}
                        {row.isBalloon && (
                          <Badge size="sm" tone="info">
                            {t('instBalloonBadge')}
                          </Badge>
                        )}
                        {row.locked && (
                          <Badge size="sm" tone="success">
                            <Lock size={11} aria-hidden="true" />
                            {t('instFixedPaidBadge')}
                          </Badge>
                        )}
                        {typed && !row.locked && (
                          <Badge size="sm" tone="info">
                            {t('instFixedBadge')}
                          </Badge>
                        )}
                      </p>
                      <p className="text-[11px] text-muted">
                        {row.dueDate ? (
                          <bdi dir="ltr">{formatDate(row.dueDate)}</bdi>
                        ) : (
                          '—'
                        )}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Input
                        dir="ltr"
                        inputMode="decimal"
                        aria-label={t('instFixedAmountOf').replace(
                          '{title}',
                          title,
                        )}
                        aria-invalid={rowError ? true : undefined}
                        className="w-36 text-end tabular-nums"
                        placeholder="—"
                        disabled={disabled || readOnly}
                        value={text}
                        onFocus={(event) => event.currentTarget.select()}
                        onChange={(event) => setRow(row.seq, event.target.value)}
                      />
                      {/* The same room on every row, so the fields line up. */}
                      {typed && !row.locked ? (
                        <IconButton
                          variant="ghost"
                          label={t('instFixedResetRow').replace('{title}', title)}
                          icon={<RotateCcw size={15} aria-hidden="true" />}
                          disabled={disabled}
                          onClick={() => resetRow(row.seq)}
                        />
                      ) : (
                        <span aria-hidden="true" className="h-10 w-10 shrink-0 md:h-9 md:w-9" />
                      )}
                    </div>
                  </div>
                  {rowError && (
                    <p className="mt-1 text-xs text-danger" role="alert">
                      {rowError}
                    </p>
                  )}
                </li>
              )
            })}
          </ol>
        </>
      )}
    </div>
  )
}
