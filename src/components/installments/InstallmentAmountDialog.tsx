import { useEffect, useState } from 'react'
import { Info } from 'lucide-react'
import { Button, Dialog, Field, Input, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatInstallmentAmount, installmentErrorMessage } from '@/lib/installments'
import { setInstallmentAmount } from '@/lib/installmentsData'
import {
  divideInstallments,
  installmentDivisionMessage,
  type InstallmentDivisionResult,
} from '@/lib/installmentPlan'
import {
  amountInputText,
  amountOf,
  installmentErrorToken,
  INSTALLMENT_STALE_TOKENS,
  parseInstallmentAmount,
  type InstallmentContractRow,
  type InstallmentScheduleItem,
} from '@/lib/installmentsView'
import { AmountHint, Money } from './cells'

/**
 * The division of a contract's installment rows with one row typed
 * (`amount`) or returned to the automatic division (`null`), as
 * `set_installment_amount` (0287) will store it.
 */
export function divisionWithRow(
  contract: Pick<
    InstallmentContractRow,
    'installments_amount' | 'balloon_amount' | 'installment_count'
  >,
  schedule: readonly InstallmentScheduleItem[],
  row: InstallmentScheduleItem,
  amount: number | null,
): InstallmentDivisionResult {
  const fixed: Record<string, number> = {}
  const locked: Record<string, number> = {}
  for (const other of schedule) {
    if (other.kind !== 'installment' || other.is_balloon) continue
    if (amountOf(other.paid_amount) > 0) locked[String(other.seq)] = amountOf(other.amount)
    else if (other.amount_fixed && other.id !== row.id)
      fixed[String(other.seq)] = amountOf(other.amount)
  }
  if (amount !== null) fixed[String(row.seq)] = amount
  return divideInstallments({
    amount: amountOf(contract.installments_amount),
    balloon: amountOf(contract.balloon_amount),
    count: contract.installment_count,
    fixed,
    locked,
  })
}

/** «الاقساط الاخرى تصبح …» of a division, or its refusal. */
function previewText(
  result: InstallmentDivisionResult,
  t: (key: TranslationKey) => string,
  count: number,
  reset = false,
): { text: string; error: boolean } {
  if (result.error) {
    return { text: installmentDivisionMessage(result.error, t, count), error: true }
  }
  const free = result.rows.filter((r) => !r.fixed && !r.locked && !r.isBalloon)
  if (free.length === 0) return { text: t('instFixedPreviewNone'), error: false }
  const last = free[free.length - 1]
  if (free.length === 1 || result.regular === result.lastRegular) {
    return {
      text: t(reset ? 'instFixedResetPreview' : 'instFixedPreview')
        .replace('{count}', String(free.length))
        .replace('{amount}', formatInstallmentAmount(result.regular)),
      error: false,
    }
  }
  return {
    text: t(reset ? 'instFixedResetPreviewLast' : 'instFixedPreviewLast')
      .replace('{count}', String(free.length))
      .replace('{amount}', formatInstallmentAmount(result.regular))
      .replace('{seq}', String(last.seq))
      .replace('{last}', formatInstallmentAmount(result.lastRegular)),
    error: false,
  }
}

/**
 * «تعديل المبلغ» (migration 0287, owner 2026-12-23: «عطني خيار التعديل على
 * القسط, واذا عدلت عليه يقسم الباقي», «خلي التعديل بعد ما احط تاريخ اول قسط
 * / ويكون في صفحة العقد»): the amount of a regular installment without
 * money, on a scheduled contract. Before saving it shows what the other
 * installments become; a typed row can return to the automatic division.
 */
export function InstallmentAmountDialog({
  contract,
  schedule,
  row,
  onOpenChange,
  onDone,
  onStale,
}: {
  contract: InstallmentContractRow
  schedule: readonly InstallmentScheduleItem[]
  /** The installment row; null = closed. */
  row: InstallmentScheduleItem | null
  onOpenChange: (open: boolean) => void
  onDone: () => void
  onStale?: () => void
}) {
  const { t } = useI18n()
  const [amount, setAmount] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState<'amount' | 'reset' | null>(null)

  const rowId = row?.id
  useEffect(() => {
    if (!row) return
    setAmount(amountInputText(row.amount))
    setError(null)
    setSaving(null)
    // Another row, or the opening, resets it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rowId])

  const count = contract.installment_count
  const parsed = parseInstallmentAmount(amount)
  const valid = parsed !== null && parsed > 0
  const division =
    row && valid ? divisionWithRow(contract, schedule, row, parsed) : null
  const preview = division ? previewText(division, t, count) : null
  const reset =
    row?.amount_fixed ? divisionWithRow(contract, schedule, row, null) : null
  const resetPreview = reset ? previewText(reset, t, count, true) : null
  const unchanged =
    row !== null && !!row.amount_fixed && parsed === amountOf(row.amount)

  const save = async (value: number | null) => {
    if (!row || saving) return
    setError(null)
    setSaving(value === null ? 'reset' : 'amount')
    const result = await setInstallmentAmount(row.id, value)
    setSaving(null)
    if (result.error) {
      setError(t(installmentErrorMessage(result.error)))
      const token = installmentErrorToken(result.error)
      if (
        token &&
        (INSTALLMENT_STALE_TOKENS.has(token) || token === 'installment_amount_locked')
      )
        onStale?.()
      return
    }
    onDone()
  }

  const submit = () => {
    if (!valid || parsed === null) return setError(t('instErrFixedAmount'))
    if (division?.error) return
    void save(parsed)
  }

  return (
    <Dialog
      open={row !== null}
      size="sm"
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('instFixedTitle').replace('{title}', () =>
        row ? t('instInstallmentN').replace('{seq}', String(row.seq)) : '',
      )}
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving !== null}
            onClick={() => onOpenChange(false)}
          >
            {t('instDialogCancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving === 'amount'}
            disabled={
              !row || saving !== null || !valid || !!division?.error || unchanged
            }
            onClick={submit}
          >
            {t('instFixedSave')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-2 rounded-xl border bg-surface p-3">
          <span className="text-xs text-muted">{t('instInstallmentAmount')}</span>
          <Money value={row?.amount} className="font-bold" />
        </div>
        <Field
          label={t('instFixedAmount')}
          required
          error={
            amount.trim() !== '' && !valid
              ? t('instErrFixedAmount')
              : preview?.error
                ? preview.text
                : (error ?? undefined)
          }
          hint={<AmountHint value={amount} />}
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              inputMode="decimal"
              value={amount}
              onChange={(event) => {
                setAmount(event.target.value)
                setError(null)
              }}
            />
          )}
        </Field>
        {preview && !preview.error && (
          <Notice tone="info" size="compact" icon={<Info size={16} />}>
            {preview.text}
          </Notice>
        )}
        <p className="text-xs text-muted">{t('instFixedHint')}</p>
        {row?.amount_fixed && (
          <div className="space-y-2 rounded-xl border bg-surface p-3">
            {resetPreview && (
              <p
                className={
                  resetPreview.error ? 'text-xs text-danger' : 'text-xs text-muted'
                }
              >
                {resetPreview.text}
              </p>
            )}
            <Button
              size="sm"
              variant="outline"
              loading={saving === 'reset'}
              disabled={saving !== null || !!reset?.error}
              onClick={() => void save(null)}
            >
              {t('instFixedReset')}
            </Button>
          </div>
        )}
      </div>
    </Dialog>
  )
}
