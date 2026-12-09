import { useId, useState } from 'react'
import { AlertCircle } from 'lucide-react'
import {
  DatePicker,
  Field,
  Input,
  Notice,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { FieldErrors } from '@/lib/formValidation'
import {
  RENTAL_REFERENCE_TYPE_LABEL_KEYS,
  RENTAL_REFERENCE_TYPES,
  isRentalReferenceType,
  isRentalShiftMode,
  rentalShiftModeOf,
  type RentalContractFormValues,
  type RentalShiftMode,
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
  /** The SAVED contract's way and figures (the edit dialog only): switching
   *  away from a saved figure warns that saving clears it. */
  saved?: RentalShiftSaved
}

/** The stored «ايجار الدوام الاضافي» of a contract (0235). */
export interface RentalShiftSaved {
  mode: RentalShiftMode
  pct: number | null
  amount: number | null
}

/** The option that clears «نوع المستند المرجعي» (shown once a type is
 *  chosen); never stored. */
const NO_REFERENCE_TYPE = '__none'

/**
 * The shared fields of «عقد تاجير جديد» (the link dialog and «حسب العقود»)
 * and of the contract's edit form: «نوع المستند المرجعي» (optional since
 * 0227), «الرقم المرجعي» (optional since 0227: every contract gets its
 * internal number), «تاريخ البداية» (required), «ايجار الدوام الاضافي»
 * (optional; 0235: «نسبة» or «مبلغ ثابت», `RentalShiftField`) and the
 * optional notes. Two per row from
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
  saved,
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
      <RentalShiftField
        values={values}
        errors={errors}
        onChange={onChange}
        disabled={disabled}
        saved={saved}
      />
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

/**
 * «ايجار الدوام الاضافي» (owner 2026-12-09, approved in Figma; 0235): ONE
 * field whose row holds the way — a segmented «نسبة» / «مبلغ ثابت» — and,
 * beside it, the figure of that way with its own small label («النسبة %»,
 * about 96 px; «المبلغ», about 128 px), bottom-aligned with the segmented
 * control. One muted hint under the row. Switching the way empties the
 * figure of the way left (the database keeps only one) and, when that figure
 * held a value — typed here or SAVED on the contract — a compact warning
 * says saving clears it; switching back brings the typed value back and the
 * warning goes.
 */
function RentalShiftField({
  values,
  errors,
  onChange,
  disabled,
  saved,
}: {
  values: RentalContractFormValues
  errors: FieldErrors<RentalContractFormValues>
  onChange: (patch: Partial<RentalContractFormValues>) => void
  disabled?: boolean
  saved?: RentalShiftSaved
}) {
  const { t } = useI18n()
  const id = useId()
  const labelId = `${id}-label`
  const inputId = `${id}-input`
  const hintId = `${id}-hint`
  const errorId = `${id}-error`
  const mode = rentalShiftModeOf(values.additional_shift_mode)
  // The figure of each way as it was when the user switched away from it.
  const [left, setLeft] = useState<{ pct: string; amount: string }>({
    pct: '',
    amount: '',
  })

  const switchTo = (next: RentalShiftMode) => {
    if (next === mode) return
    const patch: Partial<RentalContractFormValues> = {
      additional_shift_mode: next,
    }
    if (next === 'amount') {
      setLeft((current) => ({ ...current, pct: values.additional_shift_pct }))
      patch.additional_shift_pct = ''
      patch.additional_shift_amount = left.amount
    } else {
      setLeft((current) => ({
        ...current,
        amount: values.additional_shift_amount,
      }))
      patch.additional_shift_amount = ''
      patch.additional_shift_pct = left.pct
    }
    onChange(patch)
  }

  const clearsPct =
    mode === 'amount' &&
    (left.pct.trim() !== '' || (saved?.mode === 'pct' && saved.pct !== null))
  const clearsAmount =
    mode === 'pct' &&
    (left.amount.trim() !== '' ||
      (saved?.mode === 'amount' && saved.amount !== null))

  const figureField =
    mode === 'amount' ? 'additional_shift_amount' : 'additional_shift_pct'
  const error =
    errors.additional_shift_mode ??
    (mode === 'amount'
      ? errors.additional_shift_amount
      : errors.additional_shift_pct)
  const describedBy = [error ? errorId : null, hintId]
    .filter(Boolean)
    .join(' ')

  return (
    <div
      data-field="additional_shift_mode"
      role="group"
      aria-labelledby={labelId}
      className="min-w-0"
    >
      <p id={labelId} className="label">
        {t('rentalShift')}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Tabs
          value={mode}
          onValueChange={(value) => {
            if (isRentalShiftMode(value)) switchTo(value)
          }}
        >
          <TabsList variant="segmented" aria-label={t('rentalShift')}>
            <TabsTrigger value="pct" disabled={disabled}>
              {t('rentalShiftModePct')}
            </TabsTrigger>
            <TabsTrigger value="amount" disabled={disabled}>
              {t('rentalShiftModeAmount')}
            </TabsTrigger>
          </TabsList>
        </Tabs>
        <div data-field={figureField} className="min-w-0">
          <label htmlFor={inputId} className="mb-1 block text-xs text-muted">
            {mode === 'amount'
              ? t('rentalShiftAmountLabel')
              : t('rentalShiftPctLabel')}
          </label>
          <Input
            id={inputId}
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            placeholder={mode === 'amount' ? '0.00' : '0'}
            disabled={disabled}
            invalid={Boolean(error)}
            aria-describedby={describedBy}
            className={mode === 'amount' ? 'w-32 text-end' : 'w-24 text-end'}
            value={
              mode === 'amount'
                ? values.additional_shift_amount
                : values.additional_shift_pct
            }
            onChange={(event) =>
              onChange(
                mode === 'amount'
                  ? { additional_shift_amount: event.target.value }
                  : { additional_shift_pct: event.target.value },
              )
            }
          />
        </div>
      </div>
      {error && (
        <p
          id={errorId}
          className="mt-1 flex items-center gap-1 text-xs text-danger"
        >
          <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
          {t(error)}
        </p>
      )}
      <p id={hintId} className="mt-1 text-xs text-muted">
        {mode === 'amount'
          ? t('rentalShiftAmountOneHint')
          : t('rentalShiftPctOneHint')}
      </p>
      {(clearsPct || clearsAmount) && (
        <Notice tone="warning" size="compact" className="mt-2">
          {clearsPct
            ? t('rentalShiftSwitchClearsPct')
            : t('rentalShiftSwitchClearsAmount')}
        </Notice>
      )}
    </div>
  )
}
