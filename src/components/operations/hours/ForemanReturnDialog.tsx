import { useEffect, useState } from 'react'
import { Button, Dialog, Field, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { HOURS_NOTE_MAX } from '@/lib/operationsHours'

/**
 * «ارجاع للفورمان» (migration 0251, owner 2026-12-16: «المبيعات تشوف
 * الشهر تحت المراجعة، وقدامها اعتماد او ارجاع للفورمان» with a reason): the
 * reason is required, at most 500 characters; the foreman reads it on the
 * unit. The database checks the key and the reason again.
 */
export function ForemanReturnDialog({
  open,
  onOpenChange,
  code,
  saving,
  error,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  code: string
  saving: boolean
  error: string | null
  onConfirm: (reason: string) => void
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    if (open) {
      setReason('')
      setMissing(false)
    }
  }, [open])
  const submit = () => {
    const trimmed = reason.trim()
    if (!trimmed) {
      setMissing(true)
      return
    }
    onConfirm(trimmed)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      size="sm"
      title={t('foremanReturnTitle').replace('{code}', code)}
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t('cancel')}
          </Button>
          <Button variant="primary" onClick={submit} loading={saving}>
            {t('foremanReturnAction')}
          </Button>
        </>
      }
    >
      <Field
        label={t('foremanReturnReasonLabel')}
        required
        hint={t('foremanReturnReasonHint')}
        error={missing ? t('foremanReturnReasonRequired') : (error ?? undefined)}
      >
        {(control) => (
          <Textarea
            {...control}
            rows={3}
            maxLength={HOURS_NOTE_MAX}
            value={reason}
            onChange={(event) => {
              setReason(event.target.value)
              if (event.target.value.trim()) setMissing(false)
            }}
          />
        )}
      </Field>
    </Dialog>
  )
}
