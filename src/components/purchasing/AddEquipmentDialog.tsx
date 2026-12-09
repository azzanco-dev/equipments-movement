import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { PricePreview } from '@/components/purchasing/Price'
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
import { formatDate } from '@/lib/dateFormat'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  supplierPoLineFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  SUPPLIER_PO_DEFAULT_RATE_UNIT,
  SUPPLIER_PO_LINE_FIELD_ORDER,
  SUPPLIER_PO_LINE_FIELD_RULES,
  SUPPLIER_PO_RATE_UNIT_LABEL_KEYS,
  SUPPLIER_PO_RATE_UNITS,
  existingPosByUnit,
  supplierPoErrorOutcome,
  supplierPoRateUnitOf,
  type ExistingUnitPo,
  type SupplierPoLineFormValues,
} from '@/lib/purchasing'
import {
  addSupplierPoEquipment,
  equipmentAtProjectOptionLoader,
  fetchExistingUnitPos,
  supplierPoParty,
  type EquipmentVisitOption,
  type SupplierPoRow,
} from '@/lib/purchasingData'

const EMPTY_FORM: SupplierPoLineFormValues = {
  equipment_id: '',
  price: '',
  rate_unit: SUPPLIER_PO_DEFAULT_RATE_UNIT,
  additional_shift_amount: '',
  note: '',
}

/**
 * «اضافة معدة» on an open PO: the unit (server-side search, limited to the
 * PO party's units inside the PO's company and project right now that
 * entered on the day the PO's units entered — owner rules 2026-10-19/20/25,
 * 2026-11-14, migrations 0137/0138/0148/0194), an optional price excluding
 * VAT («تحتاج سعر» while empty) and a note. Saves through
 * `add_supplier_po_equipment`, which re-checks the rules and creates or
 * reuses the unit's card behind the scenes.
 */
export function AddEquipmentDialog({
  open,
  onOpenChange,
  po,
  excludeEquipmentIds = [],
  unitsEntryDay = null,
  initialUnit = null,
  onAdded,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  po: Pick<
    SupplierPoRow,
    'id' | 'lessor_id' | 'owner_class' | 'company_id' | 'project_id' | 'start_date'
  >
  /** Units already on the PO (owner 2026-10-22): the search leaves them out
   *  instead of offering them and failing on `equipment_already_on_open_po`. */
  excludeEquipmentIds?: readonly string[]
  /** 2026-11-14 (0194): the Saudi day (yyyy-mm-dd) the PO's units entered
   *  on, when they all share one; null (no units, or several days) offers
   *  every visit and the database decides. The start date is not used. */
  unitsEntryDay?: string | null
  /** «المعدات في المشاريع» (2026-10-24): the unit the dialog opens with,
   *  already chosen; the user adds the optional price and note. */
  initialUnit?: AsyncSearchSelectOption | null
  onAdded: () => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<SupplierPoLineFormValues>(EMPTY_FORM)
  const [option, setOption] = useState<AsyncSearchSelectOption | null>(null)
  const [errors, setErrors] = useState<FieldErrors<SupplierPoLineFormValues>>(
    {},
  )
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)
  // Owner 2026-11-11: the unit's other POs of this company and project, a
  // warning only (saving stays allowed).
  const [existing, setExisting] = useState<ExistingUnitPo[]>([])
  const [existingFailed, setExistingFailed] = useState(false)
  const party = useMemo(() => supplierPoParty(po), [po])
  // The exclusion list is keyed by content so a parent re-render with the
  // same lines does not rebuild the loader (and refetch).
  const excludeKey = excludeEquipmentIds.join(',')
  const loadOptions = useMemo(
    () =>
      party
        ? equipmentAtProjectOptionLoader(party, po.company_id, po.project_id, {
            excludeEquipmentIds: excludeKey ? excludeKey.split(',') : [],
            entryDay: unitsEntryDay ?? undefined,
            // 0188: a closed visit of that day is offered too, marked.
            exitedLabel: t('siteUnitsExited'),
          })
        : async () => [],
    [party, po.company_id, po.project_id, unitsEntryDay, excludeKey, t],
  )

  useEffect(() => {
    if (!open) return
    setForm({ ...EMPTY_FORM, equipment_id: initialUnit?.value ?? '' })
    setOption(initialUnit)
    setErrors({})
    setMessage(null)
    setSaving(false)
    // Read only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const chosenUnit = open ? form.equipment_id : ''
  useEffect(() => {
    setExisting([])
    setExistingFailed(false)
    if (!chosenUnit || !party) return
    const controller = new AbortController()
    fetchExistingUnitPos(
      party,
      po.company_id,
      po.project_id,
      { excludePoId: po.id, equipmentId: chosenUnit },
      controller.signal,
    )
      .then((rows) => {
        if (!controller.signal.aborted) setExisting(rows)
      })
      .catch(() => {
        if (!controller.signal.aborted) setExistingFailed(true)
      })
    return () => controller.abort()
  }, [chosenUnit, party, po.id, po.company_id, po.project_id])
  const newestExisting = existingPosByUnit(existing).get(chosenUnit)?.[0]

  const update = (patch: Partial<SupplierPoLineFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof SupplierPoLineFormValues)[],
      ),
    )
  }

  const save = async () => {
    const invalid = validateWithSchema(supplierPoLineFormSchema, form)
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, SUPPLIER_PO_LINE_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    setSaving(true)
    setMessage(null)
    const result = await addSupplierPoEquipment({
      poId: po.id,
      equipmentId: form.equipment_id,
      price: form.price.trim() ? Number(form.price.trim()) : null,
      rateUnit: form.rate_unit,
      note: form.note,
      // Owner 2026-12-09: the unit's «ايجار الدوام الاضافي» (blank = none).
      additionalShiftAmount: form.additional_shift_amount,
      // 0194: the visit the unit was picked on (not known for `initialUnit`).
      entryLogId:
        (option as Partial<EquipmentVisitOption> | null)?.entryLogId ?? null,
    })
    setSaving(false)
    if (!result.error) {
      onAdded()
      return
    }
    const outcome = supplierPoErrorOutcome(result.error, (error) =>
      mapDatabaseErrorToField(error, SUPPLIER_PO_LINE_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, SUPPLIER_PO_LINE_FIELD_ORDER, {
        root: bodyRef.current,
      })
    } else setMessage(outcome.message)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('supplierPoAddEquipment')}
      description={t('supplierPoAddEquipmentDesc')}
      size="sm"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t('supplierPoAddEquipment')}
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
          label={t('supplierPoEquipmentField')}
          name="equipment_id"
          required
          hint={t('supplierPoEquipmentSameDayHint')}
          error={errors.equipment_id && t(errors.equipment_id)}
        >
          {(control) => (
            <AsyncSearchSelect
              {...control}
              value={form.equipment_id}
              selectedOption={option}
              placeholder={t('supplierPoEquipmentPlaceholder')}
              loadOptions={loadOptions}
              onChange={(value, next) => {
                setOption(next)
                update({ equipment_id: value })
              }}
            />
          )}
        </Field>
        {newestExisting && (
          <Notice tone="warning" size="compact">
            {t('supplierPoDupAddNotice')
              .replace('{po}', newestExisting.po_number)
              .replace('{date}', formatDate(newestExisting.start_date))
              .replace(
                '{more}',
                existing.length > 1
                  ? ` ${t('supplierPoDupMore').replace('{count}', String(existing.length - 1))}`
                  : '',
              )}
          </Notice>
        )}
        {existingFailed && (
          <Notice tone="info" size="compact">
            {t('supplierPoDupCheckFailed')}
          </Notice>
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
              value={form.price}
              onChange={(event) => update({ price: event.target.value })}
            />
          )}
        </Field>
        {/* 0157 (owner 2026-10-28): the price is per month or per day. */}
        <Field
          label={t('supplierPoRateUnit')}
          name="rate_unit"
          required
          error={errors.rate_unit && t(errors.rate_unit)}
        >
          {(control) => (
            <Select
              {...control}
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
            الاضافي», in the unit chosen above. */}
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
