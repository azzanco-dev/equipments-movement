import { useEffect, useRef, useState } from 'react'
import { Price } from '@/components/purchasing/Price'
import {
  Button,
  DatePicker,
  Dialog,
  Field,
  Input,
  Notice,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  supplierPoEditFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  isValidSupplierPoPrice,
  SUPPLIER_PO_EDIT_FIELD_ORDER,
  SUPPLIER_PO_EDIT_FIELD_RULES,
  supplierPoErrorOutcome,
  type SupplierPoEditFormValues,
  type SupplierPoRateUnit,
} from '@/lib/purchasing'
import { updateSupplierPo, type SupplierPoRow } from '@/lib/purchasingData'

/**
 * «تعديل الامر» (owner 2026-10-22, migration 0142): the start date and the
 * notes of an open PO; the party, company and project never change (the
 * cards and lines depend on them). Saves through `update_supplier_po`,
 * which records the old and new values as the event `updated`.
 *
 * Owner 2026-11-14 (migration 0194): a DRAFT PO's start date is free, with or
 * without units; an approved PO keeps it (the field is disabled, the database
 * refuses with `po_approved_locked`); only the notes stay editable.
 *
 * 0235 (owner 2026-12-09): «ايجار الدوام الاضافي» between the start date and
 * the notes, editable on an approved PO too; sent only when it changed.
 */
export function EditSupplierPoDialog({
  po,
  approved,
  rateUnit = null,
  open,
  onOpenChange,
  onSaved,
}: {
  po: Pick<
    SupplierPoRow,
    'id' | 'po_number' | 'start_date' | 'notes' | 'additional_shift_amount'
  >
  /** An approved PO keeps its start date (0160); a draft's is free (0194). */
  approved: boolean
  /** 0235: the one price unit all the PO's units share, shown after the
   *  amount's preview; null when they differ or there is none. */
  rateUnit?: SupplierPoRateUnit | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<SupplierPoEditFormValues>({
    start_date: '',
    additional_shift_amount: '',
    notes: '',
  })
  const [errors, setErrors] = useState<FieldErrors<SupplierPoEditFormValues>>(
    {},
  )
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const {
    start_date: poStartDate,
    notes: poNotes,
    additional_shift_amount: poAdditionalAmount,
  } = po

  useEffect(() => {
    if (!open) return
    setForm({
      start_date: poStartDate,
      additional_shift_amount:
        poAdditionalAmount === null || poAdditionalAmount === undefined
          ? ''
          : String(poAdditionalAmount),
      notes: poNotes ?? '',
    })
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open, poStartDate, poNotes, poAdditionalAmount])

  const update = (patch: Partial<SupplierPoEditFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof SupplierPoEditFormValues)[],
      ),
    )
  }

  const save = async () => {
    const invalid = validateWithSchema(supplierPoEditFormSchema, form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, SUPPLIER_PO_EDIT_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    setSaving(true)
    setMessage(null)
    const result = await updateSupplierPo({
      poId: po.id,
      startDate: form.start_date,
      notes: form.notes,
      additionalShiftAmount: form.additional_shift_amount,
      currentAdditionalShiftAmount: poAdditionalAmount,
    })
    setSaving(false)
    if (!result.error) {
      onSaved()
      return
    }
    const outcome = supplierPoErrorOutcome(result.error, (error) =>
      mapDatabaseErrorToField(error, SUPPLIER_PO_EDIT_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, SUPPLIER_PO_EDIT_FIELD_ORDER, {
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
          {t('supplierPoEdit')} <bdi dir="ltr">{po.po_number}</bdi>
        </span>
      }
      description={t('supplierPoEditDesc')}
      size="sm"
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
        <Field
          label={t('supplierPoStartDate')}
          name="start_date"
          required
          hint={approved ? t('supplierPoStartDateApprovedHint') : undefined}
          error={errors.start_date && t(errors.start_date)}
        >
          {(control) => (
            <DatePicker
              {...control}
              disabled={approved}
              value={form.start_date}
              onChange={(value) => update({ start_date: value })}
            />
          )}
        </Field>
        {/* 0235 (owner 2026-12-09): «ايجار الدوام الاضافي», one amount for
            every unit; it changes on an approved PO too, like the notes. */}
        <Field
          label={t('supplierPoAdditionalAmount')}
          name="additional_shift_amount"
          hint={t('supplierPoAdditionalAmountEditHint')}
          error={
            errors.additional_shift_amount && t(errors.additional_shift_amount)
          }
        >
          {(control) => (
            <>
              <Input
                {...control}
                dir="ltr"
                inputMode="decimal"
                placeholder="0.00"
                className="text-end"
                value={form.additional_shift_amount}
                onChange={(event) =>
                  update({ additional_shift_amount: event.target.value })
                }
              />
              {isValidSupplierPoPrice(form.additional_shift_amount) && (
                <p dir="ltr" className="mt-1 text-start text-xs text-muted">
                  <Price
                    value={Number(form.additional_shift_amount.trim())}
                    unit={rateUnit ?? undefined}
                    className="font-semibold text-fg"
                  />
                </p>
              )}
            </>
          )}
        </Field>
        <Field
          label={t('notes')}
          name="notes"
          error={errors.notes && t(errors.notes)}
        >
          {(control) => (
            <Textarea
              {...control}
              value={form.notes}
              placeholder={t('notesPlaceholder')}
              onChange={(event) => update({ notes: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
