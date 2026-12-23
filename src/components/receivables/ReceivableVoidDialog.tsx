import { useEffect, useState } from 'react'
import { Button, ConfirmDialog, Dialog, Field, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  focusFieldControl,
  receivableVoidSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  amountOf,
  RECEIVABLE_REASON_MAX,
  receivableErrorMessage,
} from '@/lib/receivables'
import {
  deleteReceivablePayment,
  voidReceivablePayment,
} from '@/lib/receivablesData'
import { formatAmount } from './parts'
import { DialogMessage } from './dialogParts'

/** The payment a void names: its amount and date. */
export interface VoidTarget {
  paymentId: string
  amount: number | string
  paidOn: string
}

/** The payment «حذف السداد» names: its amount and client. */
export interface DeletePaymentTarget {
  paymentId: string
  amount: number | string
  client: string
}

/**
 * «حذف السداد» (`receivables.payments`, 0284, 2026-12-23 «حذف سداد وتعديل
 * سداد»): the payment and its shares go for good
 * (`delete_receivable_payment`), its invoices get the amount back as
 * remaining, the log keeps the deletion, and its file is removed after.
 */
export function DeleteReceivablePaymentDialog({
  target,
  onOpenChange,
  onDeleted,
}: {
  target: DeletePaymentTarget | null
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const open = target !== null
  useEffect(() => {
    if (open) {
      setBusy(false)
      setMessage(null)
    }
  }, [open])
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return
        onOpenChange(next)
      }}
      tone="danger"
      title={t('rcvDeletePaymentTitle')
        .replace('{amount}', formatAmount(amountOf(target?.amount)))
        .replace('{client}', target?.client ?? '')}
      description={message ? t(message) : t('rcvDeletePaymentBody')}
      confirmLabel={t('rcvDeletePaymentAction')}
      cancelLabel={t('cancel')}
      loading={busy}
      onConfirm={async () => {
        if (!target || busy) return
        setBusy(true)
        const result = await deleteReceivablePayment(target.paymentId)
        setBusy(false)
        if (result.error) {
          setMessage(receivableErrorMessage(result.error, 'rcvErrDeleteFailed'))
          return
        }
        onDeleted()
      }}
    />
  )
}

/**
 * «الغاء السداد» (`receivables.payments`): a payment is voided with a
 * reason; the row stays (`void_receivable_payment`). «حذف السداد» above
 * removes one instead (0284). Its shares stop
 * counting on every invoice it was spread over; the line stays, struck,
 * with the reason.
 */
export function ReceivableVoidDialog({
  target,
  onOpenChange,
  onVoided,
}: {
  target: VoidTarget | null
  onOpenChange: (open: boolean) => void
  onVoided: () => void
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<FieldErrors<{ reason: string }>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const open = target !== null

  useEffect(() => {
    if (!open) return
    setReason('')
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open])

  const save = async () => {
    if (!target || saving) return
    setMessage(null)
    const found = validateWithSchema<{ reason: string }>(receivableVoidSchema, {
      reason,
    })
    setErrors(found)
    if (found.reason) {
      requestAnimationFrame(() => focusFieldControl('rcv-void-reason'))
      return
    }
    setSaving(true)
    const result = await voidReceivablePayment(target.paymentId, reason.trim())
    setSaving(false)
    if (result.error) {
      setMessage(receivableErrorMessage(result.error))
      return
    }
    onVoided()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('rcvVoidTitle')}
      description={
        target
          ? t('rcvVoidOf')
              .replace('{amount}', formatAmount(amountOf(target.amount)))
              .replace('{date}', formatDate(target.paidOn))
          : undefined
      }
      size="sm"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button variant="danger" loading={saving} onClick={() => void save()}>
            {t('rcvVoidAction')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <DialogMessage message={message} />
        <Field
          label={t('rcvVoidReason')}
          required
          name="rcv-void-reason"
          error={errors.reason ? t(errors.reason) : undefined}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={reason}
              maxLength={RECEIVABLE_REASON_MAX + 10}
              disabled={saving}
              onChange={(event) => {
                setReason(event.target.value)
                setErrors({})
              }}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
