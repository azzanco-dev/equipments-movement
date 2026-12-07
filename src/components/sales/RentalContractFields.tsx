import { DatePicker, Field, Input, Select, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { FieldErrors } from '@/lib/formValidation'
import {
  RENTAL_REFERENCE_TYPE_LABEL_KEYS,
  RENTAL_REFERENCE_TYPES,
  isRentalReferenceType,
  type RentalContractFormValues,
} from '@/lib/rentalContracts'

export interface RentalContractFieldsProps {
  /** The typed values (`EMPTY_RENTAL_CONTRACT_FORM` or
   *  `rentalContractFormValuesOf(stored)`). */
  values: RentalContractFormValues
  /** Field messages from `validateWithSchema(rentalContractFormSchema, …)`
   *  or `mapDatabaseErrorToField(…, RENTAL_CONTRACT_FIELD_RULES)`. */
  errors: FieldErrors<RentalContractFormValues>
  onChange: (patch: Partial<RentalContractFormValues>) => void
  /** All fields read only (while saving). */
  disabled?: boolean
  /** The optional notes field; shown unless false. */
  showNotes?: boolean
}

/** The option that clears «نوع المستند المرجعي» (shown once a type is
 *  chosen); never stored. */
const NO_REFERENCE_TYPE = '__none'

/**
 * The shared fields of «عقد تاجير جديد» (the link dialog and «حسب العقود»)
 * and of the contract's edit form: «نوع المستند المرجعي» (optional since
 * 0227), «الرقم المرجعي» (optional since 0227: every contract gets its
 * internal number), «تاريخ البداية» (required), «نسبة ايجار
 * الدوام الاضافي %» (optional) and the optional notes. Two per row from
 * `sm`, one on a phone. Controlled: the caller owns the values, the
 * validation and the save. Each field carries `name` so `focusFirstError`
 * reaches it.
 */
export function RentalContractFields({
  values,
  errors,
  onChange,
  disabled,
  showNotes = true,
}: RentalContractFieldsProps) {
  const { t } = useI18n()
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field
        label={t('rentalReferenceType')}
        name="reference_type"
        error={errors.reference_type && t(errors.reference_type)}
      >
        {(control) => (
          <Select
            {...control}
            disabled={disabled}
            value={values.reference_type}
            placeholder={t('rentalReferenceTypePlaceholder')}
            options={[
              ...RENTAL_REFERENCE_TYPES.map((type) => ({
                value: type,
                label: t(RENTAL_REFERENCE_TYPE_LABEL_KEYS[type]),
              })),
              // Radix reserves '' for «no value»: a sentinel clears the type.
              ...(values.reference_type
                ? [
                    {
                      value: NO_REFERENCE_TYPE,
                      label: t('rentalReferenceTypeNone'),
                    },
                  ]
                : []),
            ]}
            onValueChange={(value) =>
              onChange({
                reference_type: isRentalReferenceType(value) ? value : '',
              })
            }
          />
        )}
      </Field>
      <Field
        label={t('rentalReferenceNumber')}
        name="reference_number"
        hint={t('rentalReferenceNumberOptionalHint')}
        error={errors.reference_number && t(errors.reference_number)}
      >
        {(control) => (
          <Input
            {...control}
            dir="ltr"
            className="text-end"
            disabled={disabled}
            maxLength={60}
            value={values.reference_number}
            onChange={(event) =>
              onChange({ reference_number: event.target.value })
            }
          />
        )}
      </Field>
      <Field
        label={t('rentalStartDate')}
        name="start_date"
        required
        error={errors.start_date && t(errors.start_date)}
      >
        {(control) => (
          <DatePicker
            {...control}
            disabled={disabled}
            value={values.start_date}
            onChange={(value) => onChange({ start_date: value })}
          />
        )}
      </Field>
      <Field
        label={t('rentalShiftPct')}
        name="additional_shift_pct"
        hint={t('rentalShiftPctHint')}
        error={errors.additional_shift_pct && t(errors.additional_shift_pct)}
      >
        {(control) => (
          <Input
            {...control}
            dir="ltr"
            className="text-end"
            inputMode="decimal"
            disabled={disabled}
            placeholder="0"
            value={values.additional_shift_pct}
            onChange={(event) =>
              onChange({ additional_shift_pct: event.target.value })
            }
          />
        )}
      </Field>
      {showNotes && (
        <Field
          label={t('notes')}
          name="notes"
          className="sm:col-span-2"
          error={errors.notes && t(errors.notes)}
        >
          {(control) => (
            <Textarea
              {...control}
              rows={2}
              disabled={disabled}
              value={values.notes}
              placeholder={t('notesPlaceholder')}
              onChange={(event) => onChange({ notes: event.target.value })}
            />
          )}
        </Field>
      )}
    </div>
  )
}
