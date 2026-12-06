import { useEffect, useState } from 'react'
import {
  Button,
  Dialog,
  ErrorState,
  Field,
  Notice,
  Select,
  Skeleton,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { localizedName } from '@/lib/localizedName'
import type { HoldReasonRow } from '@/lib/operationsHours'

/**
 * «ايقاف عن الفوترة» of one unit-month: the reason (the active
 * `billing_hold_reasons`) and a note (required by a reason that asks for
 * one, «اخرى»). The container calls `hold_card_month`.
 */
export function HoursHoldDialog({
  open,
  onOpenChange,
  code,
  reasons,
  reasonsState,
  onRetryReasons,
  saving,
  error,
  onConfirm,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  code: string
  reasons: readonly HoldReasonRow[]
  reasonsState: 'loading' | 'error' | 'ready'
  onRetryReasons: () => void
  saving: boolean
  /** The mapped refusal of the last try. */
  error: TranslationKey | null
  onConfirm: (input: { reasonId: string; note: string | null }) => void
}) {
  const { t, lang } = useI18n()
  const [reasonId, setReasonId] = useState('')
  const [note, setNote] = useState('')
  const [fieldError, setFieldError] = useState<{
    reason?: TranslationKey
    note?: TranslationKey
  }>({})

  useEffect(() => {
    if (open) {
      setReasonId('')
      setNote('')
      setFieldError({})
    }
  }, [open])

  const reason = reasons.find((item) => item.id === reasonId)
  const submit = () => {
    const next: typeof fieldError = {}
    if (!reasonId) next.reason = 'opsHubErrHoldReason'
    else if (reason?.requires_note && !note.trim())
      next.note = 'opsHubErrHoldNote'
    setFieldError(next)
    if (next.reason || next.note) return
    onConfirm({ reasonId, note: note.trim() || null })
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('opsHubHoldTitle').replace('{code}', code)}
      description={t('opsHubHoldDesc')}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={reasonsState !== 'ready'}
            onClick={submit}
          >
            {t('opsHubActHold')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <Notice tone="danger" size="compact">
            {t(error)}
          </Notice>
        )}
        {reasonsState === 'error' ? (
          <ErrorState
            description={t('opsHubHoldReasonsLoadError')}
            onRetry={onRetryReasons}
          />
        ) : (
          <Field
            label={t('opsHubHoldReason')}
            required
            error={fieldError.reason ? t(fieldError.reason) : undefined}
          >
            {(control) =>
              reasonsState === 'loading' ? (
                <Skeleton className="h-10 w-full md:h-9" />
              ) : (
                <Select
                  {...control}
                  value={reasonId}
                  onValueChange={(value) => {
                    setReasonId(value)
                    setFieldError({})
                  }}
                  placeholder={t('opsHubErrHoldReason')}
                  options={reasons.map((item) => ({
                    value: item.id,
                    label: localizedName(lang, item.name_ar, item.name_en),
                  }))}
                />
              )
            }
          </Field>
        )}
        <Field
          label={t('opsHubHoldNote')}
          required={reason?.requires_note ?? false}
          error={fieldError.note ? t(fieldError.note) : undefined}
        >
          {(control) => (
            <Textarea
              {...control}
              value={note}
              maxLength={500}
              rows={3}
              onChange={(event) => setNote(event.target.value)}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
