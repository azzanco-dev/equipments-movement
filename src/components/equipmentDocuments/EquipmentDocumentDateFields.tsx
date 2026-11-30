'use client'

import { DatePicker, Field, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import type { DocumentExpiry } from '@/lib/equipmentDocuments'
import { HijriDateInput } from './HijriDateInput'

/**
 * «تاريخ الاصدار» (always optional) beside «تاريخ الانتهاء», which follows
 * the type's expiry rule: required, optional (with the hint that a document
 * without it stays valid) or none (no field, a note instead). Shared by the
 * upload dialog and the date edit of the documents tab. A registration of the
 * kind «استمارة» types its expiry in Hijri (`hijriExpiry`, owner 2026-11-30);
 * only the Gregorian day is kept.
 */
export function EquipmentDocumentDateFields({
  expiry,
  issuedOn,
  expiresOn,
  onIssuedOn,
  onExpiresOn,
  issuedError,
  expiresError,
  disabled,
  hijriExpiry = false,
}: {
  expiry: DocumentExpiry
  issuedOn: string
  expiresOn: string
  onIssuedOn: (value: string) => void
  onExpiresOn: (value: string) => void
  issuedError?: TranslationKey
  expiresError?: TranslationKey
  disabled?: boolean
  /** The registration «استمارة»: the expiry is typed in Hijri. */
  hijriExpiry?: boolean
}) {
  const { t } = useI18n()
  const optional = (
    <span className="ms-1 font-normal text-muted">{t('eqDocUpOptional')}</span>
  )
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {expiry !== 'none' && (
          <Field
            name="expires_on"
            // The three Hijri boxes take the whole row (the month name needs it).
            className={hijriExpiry ? 'sm:col-span-2' : undefined}
            label={
              <>
                {t(hijriExpiry ? 'eqHijriExpires' : 'eqDocUpExpires')}
                {expiry === 'optional' && optional}
              </>
            }
            required={expiry === 'required'}
            hint={expiry === 'optional' ? t('eqDocUpExpiryOptionalHint') : undefined}
            error={expiresError ? t(expiresError) : undefined}
          >
            {(control) =>
              hijriExpiry ? (
                <HijriDateInput
                  id={control.id}
                  describedBy={control['aria-describedby']}
                  invalid={control.invalid}
                  value={expiresOn}
                  onChange={onExpiresOn}
                  disabled={disabled}
                />
              ) : (
                <DatePicker
                  {...control}
                  value={expiresOn}
                  onChange={onExpiresOn}
                  min={issuedOn || undefined}
                  disabled={disabled}
                />
              )
            }
          </Field>
        )}
        <Field
          name="issued_on"
          label={
            <>
              {t('eqDocUpIssued')}
              {optional}
            </>
          }
          error={issuedError ? t(issuedError) : undefined}
        >
          {(control) => (
            <DatePicker
              {...control}
              value={issuedOn}
              onChange={onIssuedOn}
              max={expiresOn || undefined}
              disabled={disabled}
            />
          )}
        </Field>
      </div>
      {expiry === 'none' && (
        <Notice tone="info" size="compact">
          {t('eqDocUpExpiryNoneNote')}
        </Notice>
      )}
    </div>
  )
}

/** Focuses the first invalid field of a form (by its Field `name`). */
export function focusFirstInvalid(
  container: HTMLElement | null,
  order: readonly string[],
  errors: Partial<Record<string, unknown>>,
) {
  const first = order.find((name) => errors[name])
  if (!container || !first) return
  const field = container.querySelector<HTMLElement>(`[data-field="${first}"]`)
  const control = field?.querySelector<HTMLElement>(
    'input:not([type="hidden"]), button, textarea, [tabindex]:not([tabindex="-1"])',
  )
  control?.focus()
  field?.scrollIntoView({ block: 'nearest' })
}
