import { useEffect, useState } from 'react'
import { Button, Dialog, Field, Textarea } from '@/components/ui'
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
import { voidReceivablePayment } from '@/lib/receivablesData'
import { formatAmount } from './ReceivablesBoardTab'
import { DialogMessage } from './dialogParts'

/** The payment a void names: its amount and date. */
export interface VoidTarget {
  paymentId: string
  amount: number | string
  paidOn: string
}

/**
 * «الغاء السداد» (`receivables.payments`): a payment is voided with a
 * reason, never deleted (`void_receivable_payment`). Its shares stop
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
