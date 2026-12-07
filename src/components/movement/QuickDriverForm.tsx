import { useI18n } from '@/i18n/I18nContext'
import { Button, Field, Input } from '@/components/ui'
import type { FieldErrors } from '@/lib/formValidation'
import {
  sanitizeQuickDriverIdNumber,
  sanitizeQuickDriverMobile,
  type QuickDriverFormValues,
} from '@/lib/driverForm'

export interface QuickDriverDraft extends QuickDriverFormValues {
  open: boolean
}

export const EMPTY_QUICK_DRIVER: QuickDriverDraft = {
  open: false,
  fullName: '',
  mobile: '',
  idNumber: '',
}

/** `drivers_id_number_check`: at most 20 digits. */
const QUICK_DRIVER_ID_MAX = 20

export interface QuickDriverFormProps {
  value: QuickDriverDraft
  onChange: (value: QuickDriverDraft) => void
  /** Per-field messages, set on save only. */
  errors?: FieldErrors<QuickDriverFormValues>
  saving: boolean
  onCancel: () => void
  onSave: () => void
}

/**
 * Inline quick-create for a driver. Quick Create requires the full name, a
 * mobile of 10 digits starting with 05 and the ID number (migration 0228,
 * owner 2026-12-07), and creates a real driver record.
 */
export function QuickDriverForm({
  value,
  onChange,
  errors,
  saving,
  onCancel,
  onSave,
}: QuickDriverFormProps) {
  const { t } = useI18n()
  return (
    <div className="space-y-3 rounded-lg border p-4">
      <p className="font-semibold">{t('quickDriverAdd')}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field
          label={t('fullName')}
          name="fullName"
          required
          error={errors?.fullName && t(errors.fullName)}
        >
          {(control) => (
            <Input
              {...control}
              placeholder={t('fullNamePlaceholder')}
              value={value.fullName}
              onChange={(event) =>
                onChange({ ...value, fullName: event.target.value })
              }
            />
          )}
        </Field>
        <Field
          label={t('mobileNumber')}
          name="mobile"
          required
          error={errors?.mobile && t(errors.mobile)}
          hint={t('quickDriverMobileHint')}
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              placeholder={t('mobileNumberPlaceholder')}
              value={value.mobile}
              onChange={(event) =>
                onChange({
                  ...value,
                  mobile: sanitizeQuickDriverMobile(event.target.value),
                })
              }
            />
          )}
        </Field>
        <Field
          label={t('idNumber')}
          name="idNumber"
          required
          error={errors?.idNumber && t(errors.idNumber)}
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              inputMode="numeric"
              autoComplete="off"
              maxLength={QUICK_DRIVER_ID_MAX}
              placeholder={t('idNumberPlaceholder')}
              value={value.idNumber}
              onChange={(event) =>
                onChange({
                  ...value,
                  idNumber: sanitizeQuickDriverIdNumber(event.target.value),
                })
              }
            />
          )}
        </Field>
      </div>
      <div className="flex gap-2">
        <Button variant="outline" className="flex-1" onClick={onCancel}>
          {t('cancel')}
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          loading={saving}
          onClick={onSave}
        >
          {saving ? t('saving') : t('save')}
        </Button>
      </div>
    </div>
  )
}
