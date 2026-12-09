import { useEffect, useRef, useState } from 'react'
import { RentalContractFields } from '@/components/sales/RentalContractFields'
import { Button, Dialog, Field, Input, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  rentalContractEditFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  EMPTY_RENTAL_CONTRACT_FORM,
  RENTAL_CONTRACT_FIELD_ORDER,
  rentalContractDisplayNumber,
  rentalContractFormValuesOf,
  rentalShiftModeOf,
  type RentalContractFormValues,
} from '@/lib/rentalContracts'
import { RENTAL_CONTRACT_FIELD_RULES, clientPoErrorOutcome } from '@/lib/sales'
import { updateRentalContract, type RentalContractRow } from '@/lib/salesData'

/**
 * «تعديل عقد التاجير»: the reference type and number, the start date,
 * «ايجار الدوام الاضافي» (its way and figure, 0235) and the notes of an
 * open contract; the company
 * and the project never change. Saved through `updateRentalContract`, which
 * sends the stored end date back unchanged. The reference type and number
 * are optional (0227); the internal number (`contract_number`) shows read
 * only above them.
 */
export function EditClientPoDialog({
  po,
  open,
  onOpenChange,
  onSaved,
}: {
  po: Pick<
    RentalContractRow,
    | 'id'
    | 'po_number'
    | 'contract_number'
    | 'issue_date'
    | 'expiry_date'
    | 'notes'
    | 'reference_type'
    | 'additional_shift_pct'
    | 'additional_shift_mode'
    | 'additional_shift_amount'
  >
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<RentalContractFormValues>(
    EMPTY_RENTAL_CONTRACT_FORM,
  )
  const [errors, setErrors] = useState<FieldErrors<RentalContractFormValues>>(
    {},
  )
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setForm(rentalContractFormValuesOf(po))
    setErrors({})
    setMessage(null)
    setSaving(false)
    // Read when the dialog opens (and when the stored row changes).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    open,
    po.id,
    po.po_number,
    po.issue_date,
    po.notes,
    po.reference_type,
    po.additional_shift_pct,
    po.additional_shift_mode,
    po.additional_shift_amount,
  ])

  const update = (patch: Partial<RentalContractFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof RentalContractFormValues)[],
      ),
    )
  }

  const save = async () => {
    const invalid = validateWithSchema(rentalContractEditFormSchema, form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, RENTAL_CONTRACT_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    setSaving(true)
    setMessage(null)
    const result = await updateRentalContract({
      stored: {
        id: po.id,
        issue_date: po.issue_date,
        expiry_date: po.expiry_date,
        additional_shift_pct: po.additional_shift_pct,
        additional_shift_mode: po.additional_shift_mode,
        additional_shift_amount: po.additional_shift_amount,
      },
      values: form,
    })
    setSaving(false)
    if (!result.error) {
      onSaved()
      return
    }
    const outcome = clientPoErrorOutcome<RentalContractFormValues>(
      result.error,
      (error) => mapDatabaseErrorToField(error, RENTAL_CONTRACT_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, RENTAL_CONTRACT_FIELD_ORDER, {
        root: bodyRef.current,
      })
    } else setMessage(outcome.message)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={
        <span>
          {t('clientPoEdit')}{' '}
          <bdi dir="ltr">{rentalContractDisplayNumber(po)}</bdi>
        </span>
      }
      description={t('rentalEditDesc')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-4">
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        {po.contract_number && (
          <Field label={t('rentalInternalNumber')} name="contract_number">
            {(control) => (
              <Input
                {...control}
                dir="ltr"
                className="text-end"
                readOnly
                disabled
                value={po.contract_number ?? ''}
              />
            )}
          </Field>
        )}
        <RentalContractFields
          values={form}
          errors={errors}
          onChange={update}
          disabled={saving}
          saved={{
            mode: rentalShiftModeOf(po.additional_shift_mode),
            pct: po.additional_shift_pct,
            amount: po.additional_shift_amount,
          }}
        />
      </div>
    </Dialog>
  )
}
