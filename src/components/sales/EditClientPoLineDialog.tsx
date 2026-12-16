import { useEffect, useRef, useState } from 'react'
import { PurchasingUnitCell } from '@/components/purchasing/PurchasingUnitCell'
import { ContractRateUnitSelect } from '@/components/sales/ContractRateUnitSelect'
import { SalePrice, SalePricePreview } from '@/components/sales/SalePrice'
import { Button, Dialog, Field, Input, Notice, Textarea } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  rentalContractLineSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  contractQuantityUnitWord,
  type RentalContractLineFormValues,
} from '@/lib/rentalContracts'
import {
  RENTAL_CONTRACT_LINE_FIELD_RULES,
  SALE_PER_UNIT_KEYS,
  clientPoErrorOutcome,
  saleRateUnitOf,
  type SaleRateUnit,
} from '@/lib/sales'
import { updateContractLine, type ClientPoLineRow } from '@/lib/salesData'

const FIELD_ORDER: readonly (keyof RentalContractLineFormValues)[] = [
  'price',
  'quantity',
  'note',
]

/**
 * «تعديل المعدة» of a line on an open rental contract: the rent value
 * (empty = «تحتاج سعر»), the contract quantity (in the price unit, never
 * converted to hours) and the note, saved through `updateContractLine`. The
 * price unit is purchasing's: shown as read-only text beside the price.
 * 0252: an Al-Azani unit has no supplier line, so its unit is chosen here
 * (`ContractRateUnitSelect`, sent as `p_rate_unit`; the database writes it
 * to the card too).
 */
export function EditClientPoLineDialog({
  line,
  onOpenChange,
  onSaved,
}: {
  /** The line being edited; null closes the dialog. */
  line: ClientPoLineRow | null
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}) {
  const { t, lang } = useI18n()
  const [form, setForm] = useState<RentalContractLineFormValues>({
    price: '',
    quantity: '',
    note: '',
  })
  const [errors, setErrors] = useState<
    FieldErrors<RentalContractLineFormValues>
  >({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  const unit = line?.card?.equipment ?? null
  const lineId = line?.id ?? null
  const linePrice = line?.price
  const lineQuantity = line?.quantity
  const lineNote = line?.note
  const storedRateUnit = saleRateUnitOf(line?.rate_unit)
  const alazani = unit?.ownership_status === 'alazani'
  const [chosenUnit, setChosenUnit] = useState<SaleRateUnit>(storedRateUnit)
  const rateUnit = alazani ? chosenUnit : storedRateUnit

  useEffect(() => {
    if (!lineId) return
    setForm({
      price:
        linePrice === undefined || linePrice === null ? '' : String(linePrice),
      quantity:
        lineQuantity === undefined || lineQuantity === null
          ? ''
          : String(lineQuantity),
      note: lineNote ?? '',
    })
    setChosenUnit(storedRateUnit)
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [lineId, linePrice, lineQuantity, lineNote, storedRateUnit])

  const update = (patch: Partial<RentalContractLineFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof RentalContractLineFormValues)[],
      ),
    )
  }

  const save = async () => {
    if (!line) return
    const invalid = validateWithSchema(rentalContractLineSchema, form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, FIELD_ORDER, { root: bodyRef.current })
      return
    }
    setSaving(true)
    setMessage(null)
    const result = await updateContractLine({
      lineId: line.id,
      price: form.price.trim() ? Number(form.price.trim()) : null,
      quantity: form.quantity.trim() ? Number(form.quantity.trim()) : null,
      note: form.note,
      ...(alazani ? { rateUnit: chosenUnit } : {}),
    })
    setSaving(false)
    if (!result.error) {
      onSaved()
      return
    }
    const outcome = clientPoErrorOutcome<RentalContractLineFormValues>(
      result.error,
      (error) =>
        mapDatabaseErrorToField(error, RENTAL_CONTRACT_LINE_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, FIELD_ORDER, {
        root: bodyRef.current,
      })
    } else setMessage(outcome.message)
  }

  return (
    <Dialog
      open={line !== null}
      onOpenChange={onOpenChange}
      title={t('supplierPoEditLine')}
      description={t('rentalEditLineDesc')}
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
        {line && (
          <div className="flex items-center justify-between gap-3 rounded-lg border bg-surface px-3 py-2 text-sm">
            <PurchasingUnitCell unit={unit} />
            <span className="text-end text-muted">
              {t('supplierPoCurrentPrice')}:{' '}
              {line.price === null ? (
                t('poUnitsNeedsPrice')
              ) : (
                <SalePrice value={line.price} unit={storedRateUnit} />
              )}
            </span>
          </div>
        )}
        <Field
          label={t('opsCardsRentValue')}
          name="price"
          hint={
            form.price.trim() ? (
              <SalePricePreview value={form.price} />
            ) : (
              t('poUnitsNeedsPrice')
            )
          }
          error={errors.price && t(errors.price)}
        >
          {(control) => (
            <div className="flex items-center gap-2">
              <Input
                {...control}
                dir="ltr"
                inputMode="decimal"
                placeholder="0.00"
                disabled={saving}
                value={form.price}
                onChange={(event) => update({ price: event.target.value })}
              />
              <span className="shrink-0 text-sm text-muted">
                {t(SALE_PER_UNIT_KEYS[rateUnit])}
              </span>
            </div>
          )}
        </Field>
        {alazani && (
          <Field
            label={t('supplierPoRateUnit')}
            name="rate_unit"
            hint={t('cardRateUnitFromContractHint')}
          >
            {(control) => (
              <ContractRateUnitSelect
                {...control}
                value={chosenUnit}
                disabled={saving}
                onValueChange={setChosenUnit}
              />
            )}
          </Field>
        )}
        <Field
          label={t('clientPoQuantity')}
          name="quantity"
          hint={t('clientPoQuantityHint')}
          error={errors.quantity && t(errors.quantity)}
        >
          {(control) => (
            <div className="flex items-center gap-2">
              <Input
                {...control}
                dir="ltr"
                inputMode="decimal"
                placeholder={t('rentalQuantityPlaceholder')}
                disabled={saving}
                value={form.quantity}
                onChange={(event) => update({ quantity: event.target.value })}
              />
              <span className="shrink-0 text-sm text-muted">
                {contractQuantityUnitWord(rateUnit, lang)}
              </span>
            </div>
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
              rows={2}
              disabled={saving}
              value={form.note}
              onChange={(event) => update({ note: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
