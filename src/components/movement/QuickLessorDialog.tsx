import type { Ref } from 'react'
import { useI18n } from '@/i18n/I18nContext'
import { Button, Dialog, Field, Input } from '@/components/ui'
import type { FieldErrors } from '@/lib/formValidation'
import { PARTY_CONTACT_PERSON_MAX } from '@/lib/partyFields'
import {
  sanitizeQuickLessorNumber,
  type QuickLessorFormValues,
} from '@/lib/lessorForm'

export interface QuickLessorDraft extends QuickLessorFormValues {
  open: boolean
}

/** `quick_create_lessor_by_name` accepts at most 150 characters (0109). */
export const QUICK_LESSOR_NAME_MAX = 150

/** The longest a typed contact mobile can usefully be: `+` and 15 digits. */
const QUICK_LESSOR_NUMBER_MAX = 16

export const EMPTY_QUICK_LESSOR: QuickLessorDraft = {
  open: false,
  name: '',
  contactPerson: '',
  contactNumber: '',
}

export interface QuickLessorDialogProps {
  value: QuickLessorDraft
  onChange: (value: QuickLessorDraft) => void
  /** Per-field messages, set on save only. */
  errors?: FieldErrors<QuickLessorFormValues>
  /** Wraps the fields, so the first invalid one can be focused. */
  fieldsRef?: Ref<HTMLDivElement>
  saving: boolean
  onClose: () => void
  onSave: () => void
}

/**
 * Quick-create for an external supplier, opened from the supplier selector.
 * The name, the contact person and his mobile are required (migration 0228,
 * owner 2026-12-07).
 */
export function QuickLessorDialog({
  value,
  onChange,
  errors,
  fieldsRef,
  saving,
  onClose,
  onSave,
}: QuickLessorDialogProps) {
  const { t } = useI18n()
  return (
    <Dialog
      open={value.open}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
      title={t('addNewSupplier')}
      description={t('dialogDescQuickLessorContact')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={onSave}>
            {saving ? t('saving') : t('save')}
          </Button>
        </>
      }
    >
      <div ref={fieldsRef} className="space-y-3">
        <Field
          label={t('lessorName')}
          name="name"
          required
          error={errors?.name && t(errors.name)}
        >
          {(control) => (
            <Input
              {...control}
              value={value.name}
              maxLength={QUICK_LESSOR_NAME_MAX}
              placeholder={t('lessorNamePlaceholder')}
              onChange={(event) =>
                onChange({ ...value, name: event.target.value })
              }
              autoFocus
            />
          )}
        </Field>
        <Field
          label={t('contactPerson')}
          name="contactPerson"
          required
          error={errors?.contactPerson && t(errors.contactPerson)}
        >
          {(control) => (
            <Input
              {...control}
              value={value.contactPerson}
              maxLength={PARTY_CONTACT_PERSON_MAX}
              placeholder={t('contactPersonPlaceholder')}
              onChange={(event) =>
                onChange({ ...value, contactPerson: event.target.value })
              }
            />
          )}
        </Field>
        <Field
          label={t('quickLessorContactMobile')}
          name="contactNumber"
          required
          error={errors?.contactNumber && t(errors.contactNumber)}
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              inputMode="tel"
              autoComplete="off"
              value={value.contactNumber}
              maxLength={QUICK_LESSOR_NUMBER_MAX}
              placeholder={t('contactNumberPlaceholder')}
              onChange={(event) =>
                onChange({
                  ...value,
                  contactNumber: sanitizeQuickLessorNumber(event.target.value),
                })
              }
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
