import { useEffect, useRef, useState } from 'react'
import { Price, PricePreview } from '@/components/purchasing/Price'
import { PurchasingUnitCell } from '@/components/purchasing/PurchasingUnitCell'
import { SupplierPoAdditionalLine } from '@/components/purchasing/SupplierPoAdditionalLine'
import {
  Button,
  Dialog,
  Field,
  Input,
  Notice,
  Select,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  supplierPoLineEditFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  SUPPLIER_PO_DEFAULT_RATE_UNIT,
  SUPPLIER_PO_LINE_EDIT_FIELD_ORDER,
  SUPPLIER_PO_LINE_EDIT_FIELD_RULES,
  SUPPLIER_PO_RATE_UNIT_LABEL_KEYS,
  SUPPLIER_PO_RATE_UNITS,
  supplierPoAdditionalAmountChanged,
  supplierPoErrorOutcome,
  supplierPoRateUnitOf,
  type SupplierPoLineEditFormValues,
} from '@/lib/purchasing'
import {
  setSupplierPoLineAdditionalAmount,
  updateSupplierPoEquipment,
  type SupplierPoLineRow,
} from '@/lib/purchasingData'

/**
 * «تعديل المعدة» of a line on an open PO (owner 2026-10-22: the note is
 * edited with the price, migration 0142): the price excluding VAT (empty =
 * «تحتاج تسعير») and the note, saved in one call through
 * `update_supplier_po_equipment`, which records a price change as
 * `price_changed` and a note-only change as `line_updated`. 0157 (owner
 * 2026-10-28): the price unit, month or day, is edited with them.
 *
 * Owner 2026-12-09 («ايجار الاضافي حق الموردين على مستوى المعدة»): the
 * unit's optional «ايجار الدوام الاضافي», in its price unit, after the unit.
 * On a draft it goes with the rest through `update_supplier_po_equipment`
 * (the amount, or the clear flag, only when it changed). On an APPROVED PO
 * the price, the unit and the note stay locked (disabled) and only the
 * amount saves, through `set_supplier_po_line_additional_amount`.
 */
export function EditLineDialog({
  line,
  approved = false,
  onOpenChange,
  onSaved,
}: {
  /** The line being edited; null closes the dialog. */
  line: SupplierPoLineRow | null
  /** The PO is approved: only the additional-shift amount is editable. */
  approved?: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<SupplierPoLineEditFormValues>({
    price: '',
    rate_unit: SUPPLIER_PO_DEFAULT_RATE_UNIT,
    additional_shift_amount: '',
    note: '',
  })
  const [errors, setErrors] = useState<
    FieldErrors<SupplierPoLineEditFormValues>
  >({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const unit = line?.card?.equipment ?? null
  const lineId = line?.id ?? null
  const linePrice = line?.price
  const lineNote = line?.note
  const lineRateUnit = line?.rate_unit
  const lineAdditional = line?.additional_shift_amount

  useEffect(() => {
    if (!lineId) return
    setForm({
      price: linePrice === undefined || linePrice === null ? '' : String(linePrice),
      rate_unit: supplierPoRateUnitOf(lineRateUnit),
      additional_shift_amount:
        lineAdditional === undefined || lineAdditional === null
          ? ''
          : String(lineAdditional),
      note: lineNote ?? '',
    })
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [lineId, linePrice, lineNote, lineRateUnit, lineAdditional])

  const update = (patch: Partial<SupplierPoLineEditFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof SupplierPoLineEditFormValues)[],
      ),
    )
  }

  const save = async () => {
    if (!line) return
    const invalid = validateWithSchema(supplierPoLineEditFormSchema, form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, SUPPLIER_PO_LINE_EDIT_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    const current = line.additional_shift_amount ?? null
    // An approved PO saves the amount only, and only when it changed.
    if (
      approved &&
      !supplierPoAdditionalAmountChanged(form.additional_shift_amount, current)
    ) {
      onOpenChange(false)
      return
    }
    setSaving(true)
    setMessage(null)
    const result = approved
      ? await setSupplierPoLineAdditionalAmount({
          lineId: line.id,
          additionalShiftAmount: form.additional_shift_amount,
        })
      : await updateSupplierPoEquipment({
          lineId: line.id,
          price: form.price.trim() ? Number(form.price.trim()) : null,
          rateUnit: form.rate_unit,
          note: form.note,
          additionalShiftAmount: form.additional_shift_amount,
          currentAdditionalShiftAmount: current,
        })
    setSaving(false)
    if (!result.error) {
      onSaved()
      return
    }
    const outcome = supplierPoErrorOutcome(result.error, (error) =>
      mapDatabaseErrorToField(error, SUPPLIER_PO_LINE_EDIT_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, SUPPLIER_PO_LINE_EDIT_FIELD_ORDER, {
        root: bodyRef.current,
      })
    } else setMessage(outcome.message)
  }

  return (
    <Dialog
      open={line !== null}
      onOpenChange={onOpenChange}
      title={t('supplierPoEditLine')}
      description={t('supplierPoEditLineDesc')}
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
        {approved && (
          <Notice tone="info" size="compact">
            {t('supplierPoLineApprovedAdditionalOnly')}
          </Notice>
        )}
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        {line && (
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-surface px-3 py-2 text-sm">
            <PurchasingUnitCell unit={unit} />
            <span className="text-muted">
              {t('supplierPoCurrentPrice')}:{' '}
              {line.price === null ? (
                t('supplierPoNoPrice')
              ) : (
                <Price value={line.price} unit={supplierPoRateUnitOf(line.rate_unit)} />
              )}
            </span>
          </div>
        )}
        <Field
          label={t('supplierPoPrice')}
          name="price"
          hint={
            form.price.trim() ? (
              <PricePreview value={form.price} />
            ) : (
              t('supplierPoNoPrice')
            )
          }
          error={errors.price && t(errors.price)}
        >
          {(control) => (
            <Input
              {...control}
              dir="ltr"
              inputMode="decimal"
              placeholder="0.00"
              disabled={approved}
              value={form.price}
              onChange={(event) => update({ price: event.target.value })}
            />
          )}
        </Field>
        <Field
          label={t('supplierPoRateUnit')}
          name="rate_unit"
          required
          error={errors.rate_unit && t(errors.rate_unit)}
        >
          {(control) => (
            <Select
              {...control}
              disabled={approved}
              value={form.rate_unit}
              options={SUPPLIER_PO_RATE_UNITS.map((unit) => ({
                value: unit,
                label: t(SUPPLIER_PO_RATE_UNIT_LABEL_KEYS[unit]),
              }))}
              onValueChange={(value) =>
                update({ rate_unit: supplierPoRateUnitOf(value) })
              }
            />
          )}
        </Field>
        {/* Owner 2026-12-09 (approved in Figma): the unit's «ايجار الدوام
            الاضافي», in the unit chosen above; editable on an approved PO. */}
        <Field
          label={t('supplierPoAdditionalAmount')}
          name="additional_shift_amount"
          hint={
            <span className="flex flex-col gap-0.5">
              {form.additional_shift_amount.trim() && (
                <span dir="ltr" className="text-start">
                  <SupplierPoAdditionalLine
                    value={form.additional_shift_amount}
                    unit={form.rate_unit}
                  />
                </span>
              )}
              <span>{t('supplierPoAdditionalAmountHint')}</span>
            </span>
          }
          error={
            errors.additional_shift_amount && t(errors.additional_shift_amount)
          }
        >
          {(control) => (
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
          )}
        </Field>
        <Field
          label={t('supplierPoLineNote')}
          name="note"
          error={errors.note && t(errors.note)}
        >
          {(control) => (
            <Textarea
              {...control}
              disabled={approved}
              rows={2}
              value={form.note}
              onChange={(event) => update({ note: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
