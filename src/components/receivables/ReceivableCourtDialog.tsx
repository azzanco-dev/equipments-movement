import { useEffect, useState } from 'react'
import { Button, ConfirmDialog, Dialog, Field, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  receivableCourtSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import { RECEIVABLE_NOTE_MAX, receivableErrorMessage } from '@/lib/receivables'
import {
  clearReceivableCompanyCourt,
  markReceivableCompanyCourt,
} from '@/lib/receivablesData'
import { DialogMessage } from './dialogParts'

interface CourtDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  client: string
  onSaved: () => void
}

/** «وضع علامة المحكمة» (`receivables.manage`, 0314): marks the client, with an
 *  optional note. No figure changes. */
export function ReceivableCourtDialog({
  open,
  onOpenChange,
  companyId,
  client,
  onSaved,
}: CourtDialogProps) {
  const { t } = useI18n()
  const [note, setNote] = useState('')
  const [errors, setErrors] = useState<FieldErrors<{ note: string }>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setNote('')
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open])

  const save = async () => {
    if (saving) return
    setMessage(null)
    const found = validateWithSchema<{ note: string }>(receivableCourtSchema, {
      note,
    })
    setErrors(found)
    if (found.note) {
      requestAnimationFrame(() => focusFieldControl('rcv-court-note'))
      return
    }
    setSaving(true)
    const result = await markReceivableCompanyCourt(companyId, note.trim() || null)
    setSaving(false)
    if (result.error) {
      setMessage(receivableErrorMessage(result.error, 'rcvErrCourtSend'))
      return
    }
    onSaved()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('rcvCourtSend')}
      description={t('rcvCourtSendDesc').replace('{client}', client)}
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
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {t('yes')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <DialogMessage message={message} />
        <Field
          label={t('rcvNote')}
          name="rcv-court-note"
          error={errors.note ? t(errors.note) : undefined}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={note}
              maxLength={RECEIVABLE_NOTE_MAX + 10}
              disabled={saving}
              onChange={(event) => {
                setNote(event.target.value)
                setErrors({})
              }}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

/** «حذف علامة المحكمة» (`receivables.manage`, 0314): the mark goes; the log
 *  keeps what it was. */
export function ReceivableCourtReturnDialog({
  open,
  onOpenChange,
  companyId,
  client,
  onSaved,
}: CourtDialogProps) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<TranslationKey | null>(null)

  useEffect(() => {
    if (!open) return
    setBusy(false)
    setMessage(null)
  }, [open])

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('rcvCourtReturn')}
      description={
        message
          ? t(message)
          : t('rcvCourtReturnBody').replace('{client}', client)
      }
      confirmLabel={t('yes')}
      cancelLabel={t('cancel')}
      loading={busy}
      onConfirm={async () => {
        if (busy) return
        setBusy(true)
        const result = await clearReceivableCompanyCourt(companyId)
        setBusy(false)
        if (result.error) {
          setMessage(receivableErrorMessage(result.error, 'rcvErrCourtReturn'))
          return
        }
        onSaved()
      }}
    />
  )
}
