import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Building2, CalendarDays, Truck } from 'lucide-react'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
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
  firstErrorField,
  mapDatabaseErrorToField,
  supplierFiguresFormSchema,
  supplierMonthPriceFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  CANDIDATE_BLOCKED_LABEL_KEYS,
  candidateValue,
  currentlyMovedParts,
  formatAmount,
  formatFigure,
  figureTotals,
  formatPriceShort,
  initialMonthPrice,
  monthAdditionalPricePreview,
  monthPriceChanged,
  monthPricePreview,
  movedParts,
  parseFigure,
  quantityWords,
  rowFigures,
  SUPPLIER_FIGURES_FIELD_RULES,
  SUPPLIER_FIGURES_NOTE_MAX,
  SUPPLIER_FIGURES_REASONS,
  SUPPLIER_FIGURES_REASON_LABEL_KEYS,
  SUPPLIER_MONTH_PRICE_FIELD_RULES,
  SUPPLIER_MONTH_PRICE_REASONS,
  SUPPLIER_MONTH_PRICE_REASON_LABEL_KEYS,
  supplierFiguresCall,
  supplierFiguresErrorMessage,
  supplierMonthPriceCall,
  supplierMonthPriceErrorMessage,
  targetBaseAfter,
  toNumber,
  typedFigures,
  type SupplierFiguresFormValues,
  type SupplierMonthPriceFormValues,
  type SupplierTransferCandidate,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import {
  fetchSupplierTransferCandidates,
  setCardMonthSupplierFigures,
  setCardMonthSupplierPrice,
} from '@/lib/supplierInvoicesData'
import { SUPPLIER_PO_PER_UNIT_KEYS } from '@/lib/purchasing'

type Errors = FieldErrors<SupplierFiguresFormValues>
type PriceErrors = FieldErrors<SupplierMonthPriceFormValues>

/** The form's starting values for a row. */
function initialValues(row: SupplierWaitingRow): SupplierFiguresFormValues {
  const figures = rowFigures(row)
  const typed = typedFigures(row)
  return {
    base: typed.base,
    additional: typed.additional,
    reason: row.supplier_figures_reason ?? '',
    target: row.supplier_transfer_target_month_id ?? '',
    note: row.supplier_figures_note ?? '',
    client_base: figures.client,
    client_additional: figures.clientAdditional,
    // 0278 (owner 2026-12-22, «افتح تعديل الاضافي»): always open, also when
    // the client's month has no additional.
    has_additional: true,
    days: figures.days,
    target_blocked: null,
  }
}

/** `11 / 2026` from `2026-11-01`. */
function monthNumbers(month: string): string {
  const [year, number] = month.split('-')
  return `${Number(number)} / ${year}`
}

/**
 * «تعديل ساعات المورد» (Figma `474:10258` / `477:13249`, approved by the
 * owner 2026-12-13): the unit, its supplier and the month; the client's
 * figure (read only, «من صفحة الساعات») beside the supplier's (a deduction:
 * lower, or empty to follow the client's); «سبب الخصم» — «تعويض مخالفة» or
 * «تعويض معدة اخرى», the latter with the unit of the same company, project
 * and month the hours go to (`supplier_transfer_candidates`, the units that
 * cannot receive marked with why) and one line saying how many hours go
 * where; an optional note. Saves through `set_card_month_supplier_figures`;
 * every refusal token lands on its field or as a safe form message.
 *
 * 0278 (owner 2026-12-22, «زي مافتحنا تعديل ساعات المورد للاساسي افتح
 * تعديل الاضافي / بتصير تسوي تحت حقلين اضافي العميل, اضافي المورد / ويقدر
 * يقسم حق الاساسي على الاساسي والاضافي»): under the basic pair, the
 * additional pair is always there; the supplier's additional may be above
 * the client's when it comes out of the basic (basic + additional at most
 * the client's), a live line shows both totals and refuses a larger one,
 * and «سبب الخصم» (with the unit) shows only when the total goes down. No
 * hint lines and no «اختياري» word (the lead's look rules of that day).
 *
 * Stage 2 of the screens (0244; `490:48031` / `490:48101` / `490:48199`):
 * under the figures, «ايجار الشهر (اختياري)» — one month's supplier price
 * below the PO price — and, since 0261 (owner 2026-12-20, «بيصير حقلين»),
 * «ايجار الشهر للاضافي (اختياري)» below the PO line's additional amount,
 * shown only when the line has one; ONE «سبب التخفيض» and optional note for
 * both once either is typed, and the due each gives against the PO's. Saved through
 * `set_card_month_supplier_price` after the figures (each part only when it
 * changed; emptying the field clears the month price). When the figures save
 * and the price is refused, the dialog stays open on the price's message and
 * closing it still reloads the page.
 */
export function SupplierFiguresDialog({
  row,
  partyName,
  onOpenChange,
  onSaved,
}: {
  /** The unit-month being edited; null closes the dialog. */
  row: SupplierWaitingRow | null
  partyName: string
  onOpenChange: (open: boolean) => void
  onSaved: (changed: boolean) => void
}) {
  const { t, lang } = useI18n()
  const [values, setValues] = useState<SupplierFiguresFormValues | null>(null)
  const [errors, setErrors] = useState<Errors>({})
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const [price, setPrice] = useState<SupplierMonthPriceFormValues | null>(null)
  const [priceErrors, setPriceErrors] = useState<PriceErrors>({})
  // What is stored now (the row's, then what this dialog saved): a part is
  // written only when it differs.
  const savedFiguresRef = useRef<string>('')
  const savedPriceRef = useRef<SupplierMonthPriceFormValues | null>(null)
  const savedSomethingRef = useRef(false)
  const [candidates, setCandidates] = useState<SupplierTransferCandidate[]>([])
  const [candidatesState, setCandidatesState] = useState<
    'idle' | 'loading' | 'error' | 'ready'
  >('idle')
  const rootRef = useRef<HTMLDivElement>(null)

  const loadCandidates = useCallback(async (monthId: string) => {
    setCandidatesState('loading')
    try {
      setCandidates(await fetchSupplierTransferCandidates(monthId))
      setCandidatesState('ready')
    } catch {
      setCandidatesState('error')
    }
  }, [])

  useEffect(() => {
    if (!row) return
    const start = initialValues(row)
    const startPrice = initialMonthPrice(row)
    setValues(start)
    setPrice(startPrice)
    setPriceErrors({})
    savedFiguresRef.current = JSON.stringify(
      supplierFiguresCall(row.card_month_id, start),
    )
    savedPriceRef.current = startPrice
    savedSomethingRef.current = false
    setErrors({})
    setFormError(null)
    setCandidates([])
    setCandidatesState('idle')
    void loadCandidates(row.card_month_id)
  }, [row, loadCandidates])

  const figures = row ? rowFigures(row) : null
  const days = figures?.days ?? false

  const candidateOf = useCallback(
    (value: string) =>
      candidates.find((candidate) => candidateValue(candidate) === value) ??
      null,
    [candidates],
  )

  const toOption = useCallback(
    (candidate: SupplierTransferCandidate): AsyncSearchSelectOption => {
      const client = days ? toNumber(candidate.days) : toNumber(candidate.hours)
      return {
        value: candidateValue(candidate),
        label: [candidate.equipment_code, candidate.equipment_plate_number]
          .filter(Boolean)
          .join(' - '),
        description: [
          candidate.equipment_type,
          candidate.owned ? t('supplierFigTargetOwned') : candidate.party_name,
          client !== null
            ? t('supplierFigClientShort').replace(
                '{value}',
                formatFigure(client),
              )
            : null,
        ]
          .filter(Boolean)
          .join(' - '),
        badge: candidate.blocked_reason
          ? {
              label: t(CANDIDATE_BLOCKED_LABEL_KEYS[candidate.blocked_reason]),
              tone: 'warning',
            }
          : undefined,
      }
    },
    [days, t],
  )

  // The unit list is one month of one project (bounded): searched here.
  const loadOptions = useCallback(
    async (query: string) => {
      if (candidatesState === 'error') throw new Error('candidates')
      const text = query.trim().toLowerCase()
      return candidates
        .filter(
          (candidate) =>
            !text ||
            [
              candidate.equipment_code,
              candidate.equipment_plate_number,
              candidate.contractor_equipment_code,
              candidate.equipment_type,
            ]
              .filter(Boolean)
              .join(' ')
              .toLowerCase()
              .includes(text),
        )
        .slice(0, 20)
        .map(toOption)
    },
    [candidates, candidatesState, toOption],
  )

  const target = values ? candidateOf(values.target) : null
  const selectedOption = useMemo(
    () => (target ? toOption(target) : null),
    [target, toOption],
  )

  if (!row || !values || !figures || !price) return null

  const set = <K extends keyof SupplierFiguresFormValues>(
    key: K,
    value: SupplierFiguresFormValues[K],
  ) => {
    setValues((current) => (current ? { ...current, [key]: value } : current))
    setErrors((current) => ({ ...current, [key]: undefined }))
    setFormError(null)
  }

  const setPriceValue = <K extends keyof SupplierMonthPriceFormValues>(
    key: K,
    value: SupplierMonthPriceFormValues[K],
  ) => {
    setPrice((current) => (current ? { ...current, [key]: value } : current))
    setPriceErrors((current) => ({ ...current, [key]: undefined }))
    setFormError(null)
  }

  // The month price needs a priced PO line (0244 refuses the others); the
  // month additional price a line with an additional amount (0261).
  const poPrice = price.po_price
  const poAdditional = price.po_additional_amount
  const priceUnit = row.supplier_rate_unit
  const showBasicPrice = poPrice !== null && priceUnit !== null
  const showAdditionalPrice = poAdditional !== null && priceUnit !== null
  const showPrice = showBasicPrice || showAdditionalPrice
  const perUnitText = (amount: number | null) =>
    amount === null
      ? ''
      : `${formatPriceShort(amount)}${priceUnit ? ` ${t(SUPPLIER_PO_PER_UNIT_KEYS[priceUnit])}` : ''}`
  const poPriceText = perUnitText(poPrice)
  const poAdditionalText = perUnitText(poAdditional)
  const pricePreview = monthPricePreview(row, price, values.base)
  const additionalPreview = monthAdditionalPricePreview(
    row,
    price,
    values.additional,
  )
  const priceTyped =
    price.price.trim() !== '' || price.additional_price.trim() !== ''
  const previewText = (preview: {
    due: number
    poDue: number
    discount: number
  }) =>
    t('supplierPricePreview')
      .replace('{due}', formatAmount(preview.due))
      .replace('{po}', formatAmount(preview.poDue))
      .replace('{discount}', formatAmount(preview.discount))

  const close = (open: boolean) => {
    if (saving || open) return
    if (savedSomethingRef.current) onSaved(true)
    else onOpenChange(false)
  }

  const moved = movedParts(values)
  const movedTotal = moved.base + moved.additional
  // The live total line (0278): the client's basic + additional against the
  // supplier's; a figure being typed that is not a number counts as empty.
  const typedNumber = (text: string) => {
    const value = parseFigure(text)
    return value === null || Number.isNaN(value) ? null : value
  }
  const totals = figureTotals(
    figures.client,
    figures.clientAdditional,
    typedNumber(values.base),
    typedNumber(values.additional),
  )
  const totalAbove = totals.supplier > totals.client
  const deducting = !totalAbove && movedTotal > 0
  const splitOnly =
    !totalAbove &&
    movedTotal === 0 &&
    totals.supplier === totals.client &&
    (values.base.trim() !== '' || values.additional.trim() !== '') &&
    typedNumber(values.additional) !== null &&
    (typedNumber(values.additional) ?? 0) > (figures.clientAdditional ?? 0)
  // An additional on a PO line with no additional rent: its due waits.
  const additionalWaits =
    poAdditional === null && (typedNumber(values.additional) ?? 0) > 0
  const quantityKey: TranslationKey = days
    ? 'supplierFigDays'
    : 'supplierFigHours'
  const clientKey: TranslationKey = days
    ? 'supplierFigClientDays'
    : 'supplierFigClientHours'

  // «تروح 20 ساعة الى U091 وتصير ساعات المورد عندها 325».
  let transferLine: string | undefined
  if (
    values.reason === 'other_unit' &&
    target &&
    !target.blocked_reason &&
    movedTotal > 0
  ) {
    const after = targetBaseAfter(
      target,
      days,
      currentlyMovedParts(row).base,
      moved.base,
    )
    transferLine = t('supplierFigTransferLine')
      .replace('{quantity}', quantityWords(movedTotal, days, lang))
      .replace('{code}', target.equipment_code ?? '—')
    if (after !== null && moved.additional === 0)
      transferLine += t('supplierFigTransferAfter')
        .replace('{figure}', t(quantityKey))
        .replace('{value}', formatFigure(after))
  }

  const submit = async () => {
    const checked: SupplierFiguresFormValues = {
      ...values,
      target_blocked: target?.blocked_reason
        ? CANDIDATE_BLOCKED_LABEL_KEYS[target.blocked_reason]
        : null,
    }
    const found = validateWithSchema(supplierFiguresFormSchema, checked)
    const foundPrice = showPrice
      ? validateWithSchema(supplierMonthPriceFormSchema, price)
      : {}
    setErrors(found)
    setPriceErrors(foundPrice)
    const focus = (field: string) =>
      rootRef.current
        ?.querySelector<HTMLElement>(
          `[data-field="${field}"] input, [data-field="${field}"] textarea, [data-field="${field}"] button`,
        )
        ?.focus()
    const first = firstErrorField(found, [
      'base',
      'additional',
      'reason',
      'target',
      'note',
    ])
    if (first) {
      focus(String(first))
      return
    }
    const firstPrice = firstErrorField(foundPrice, [
      'price',
      'additional_price',
      'reason',
      'note',
    ])
    if (firstPrice) {
      focus(`month_${String(firstPrice)}`)
      return
    }
    const figuresCall = supplierFiguresCall(row.card_month_id, checked)
    const figuresChanged =
      JSON.stringify(figuresCall) !== savedFiguresRef.current
    const priceChanged =
      showPrice &&
      savedPriceRef.current !== null &&
      monthPriceChanged(savedPriceRef.current, price)
    if (!figuresChanged && !priceChanged) {
      close(false)
      return
    }
    setSaving(true)
    setFormError(null)
    let changed = savedSomethingRef.current
    if (figuresChanged) {
      const result = await setCardMonthSupplierFigures(figuresCall)
      if (result.error) {
        setSaving(false)
        const mapped = mapDatabaseErrorToField(
          result.error,
          SUPPLIER_FIGURES_FIELD_RULES,
        )
        if (mapped) setErrors(mapped)
        else setFormError(supplierFiguresErrorMessage(result.error))
        return
      }
      savedFiguresRef.current = JSON.stringify(figuresCall)
      if (result.data) changed = savedSomethingRef.current = true
    }
    if (priceChanged) {
      const result = await setCardMonthSupplierPrice(
        supplierMonthPriceCall(row.card_month_id, price),
      )
      if (result.error) {
        setSaving(false)
        const mapped = mapDatabaseErrorToField(
          result.error,
          SUPPLIER_MONTH_PRICE_FIELD_RULES,
        )
        // «اكتب سعرا اقل من سعر امر الشراء (14,500)»: the PO price of the
        // refusal is the one shown in the field's placeholder.
        if (mapped) setPriceErrors(mapped)
        else setFormError(supplierMonthPriceErrorMessage(result.error))
        if (changed && mapped) setFormError('supplierPriceFiguresSaved')
        return
      }
      savedPriceRef.current = price
      if (result.data) changed = true
    }
    setSaving(false)
    onSaved(changed)
  }

  const errorText = (key: keyof SupplierFiguresFormValues) =>
    errors[key] ? t(errors[key] as TranslationKey) : undefined
  const priceErrorText = (key: keyof SupplierMonthPriceFormValues) => {
    const found = priceErrors[key] as TranslationKey | undefined
    if (!found) return undefined
    const shown = key === 'additional_price' ? poAdditional : poPrice
    return t(found).replace(
      '{price}',
      shown === null ? '' : formatPriceShort(shown),
    )
  }

  return (
    <Dialog
      open
      onOpenChange={close}
      title={t(days ? 'supplierFigTitleDays' : 'supplierFigTitle')}
      description={t('supplierFigDesc')}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => close(false)}
            disabled={saving}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={totalAbove}
            onClick={() => void submit()}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div ref={rootRef} className="flex flex-col gap-4">
        {formError && (
          <Notice
            tone={
              formError === 'supplierPriceFiguresSaved' ? 'warning' : 'danger'
            }
            size="compact"
          >
            {t(formError)}
          </Notice>
        )}
        {/* One line per fact, the label at the start and the value at the
            end (owner 2026-12-20, «المعدة F107 / المورد xxxx»). */}
        <dl className="flex flex-col divide-y divide-border rounded-lg border border-border px-3">
          {[
            {
              key: 'unit',
              icon: <Truck size={16} aria-hidden="true" />,
              label: t('supplierFigUnit'),
              value: <bdi dir="ltr">{row.equipment_code ?? '—'}</bdi>,
            },
            {
              key: 'supplier',
              icon: <Building2 size={16} aria-hidden="true" />,
              label: t('supplierFigSupplier'),
              value: partyName,
            },
            {
              key: 'month',
              icon: <CalendarDays size={16} aria-hidden="true" />,
              label: t('supplierFigMonth'),
              value: <bdi dir="ltr">{monthNumbers(row.month)}</bdi>,
            },
          ].map((fact) => (
            <div
              key={fact.key}
              className="flex items-center justify-between gap-3 py-2 text-sm"
            >
              <dt className="flex shrink-0 items-center gap-2 text-muted">
                {fact.icon}
                {fact.label}
              </dt>
              <dd className="min-w-0 text-end font-medium text-fg">
                {fact.value}
              </dd>
            </div>
          ))}
        </dl>

        <div className="grid grid-cols-2 gap-3">
          <Field label={t(clientKey)}>
            {(control) => (
              <Input
                {...control}
                value={formatFigure(figures.client)}
                readOnly
                disabled
                dir="ltr"
                className="text-end tabular-nums"
              />
            )}
          </Field>
          <div data-field="base">
            <Field label={t(quantityKey)} error={errorText('base')}>
              {(control) => (
                <Input
                  {...control}
                  value={values.base}
                  inputMode="decimal"
                  dir="ltr"
                  className="text-end tabular-nums"
                  placeholder={formatFigure(figures.client)}
                  onChange={(event) => set('base', event.target.value)}
                />
              )}
            </Field>
          </div>
          {values.has_additional && (
            <>
              <Field label={t('supplierFigClientAdditional')}>
                {(control) => (
                  <Input
                    {...control}
                    value={formatFigure(figures.clientAdditional ?? 0)}
                    readOnly
                    disabled
                    dir="ltr"
                    className="text-end tabular-nums"
                  />
                )}
              </Field>
              <div data-field="additional">
                <Field
                  label={t('supplierFigSupplierAdditional')}
                  error={errorText('additional')}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={values.additional}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      placeholder={formatFigure(figures.clientAdditional ?? 0)}
                      onChange={(event) =>
                        set('additional', event.target.value)
                      }
                    />
                  )}
                </Field>
              </div>
            </>
          )}
        </div>

        {/* The totals (0278): «المجموع: العميل 300 ساعة، المورد 300 ساعة —
            توزيع بدون خصم»; red when the supplier's is larger. */}
        <p
          data-figures-total=""
          aria-live="polite"
          className={`-mt-1 text-sm ${totalAbove ? 'text-danger' : 'text-muted'}`}
        >
          {[
            t('supplierFigTotalLine')
              .replace('{client}', quantityWords(totals.client, days, lang))
              .replace(
                '{supplier}',
                quantityWords(totals.supplier, days, lang),
              ),
            deducting
              ? t('supplierFigTotalDeducted').replace(
                  '{quantity}',
                  quantityWords(movedTotal, days, lang),
                )
              : null,
            splitOnly ? t('supplierFigTotalSplit') : null,
          ]
            .filter(Boolean)
            .join(lang === 'en' ? ', ' : '، ')}
          {/* Refused before the save; once saved, the field says it. */}
          {totalAbove && !errors.additional && (
            <span className="block">{t('supplierFigErrTotalAbove')}</span>
          )}
        </p>
        {additionalWaits && (
          <Notice tone="warning" size="compact">
            {t('supplierFigNoAdditionalAmount')}
          </Notice>
        )}

        {showPrice && (
          <div className="flex flex-col gap-3">
            {showBasicPrice && (
              <div data-field="month_price">
                <Field
                  label={t('supplierPriceLabel')}
                  hint={pricePreview ? previewText(pricePreview) : undefined}
                  error={priceErrorText('price')}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={price.price}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      placeholder={t('supplierPricePlaceholder').replace(
                        '{price}',
                        poPriceText,
                      )}
                      onChange={(event) =>
                        setPriceValue('price', event.target.value)
                      }
                    />
                  )}
                </Field>
              </div>
            )}
            {showAdditionalPrice && (
              <div data-field="month_additional_price">
                <Field
                  label={t('supplierPriceAdditionalLabel')}
                  hint={
                    additionalPreview
                      ? previewText(additionalPreview)
                      : undefined
                  }
                  error={priceErrorText('additional_price')}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={price.additional_price}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      placeholder={t('supplierPricePlaceholder').replace(
                        '{price}',
                        poAdditionalText,
                      )}
                      onChange={(event) =>
                        setPriceValue('additional_price', event.target.value)
                      }
                    />
                  )}
                </Field>
              </div>
            )}
            {priceTyped && (
              <div className="grid grid-cols-2 gap-3">
                <div data-field="month_reason">
                  <Field
                    label={t('supplierPriceReason')}
                    required
                    error={priceErrorText('reason')}
                  >
                    {(control) => (
                      <Select
                        {...control}
                        value={price.reason}
                        onValueChange={(value) =>
                          setPriceValue('reason', value)
                        }
                        placeholder={t('supplierPriceReasonPlaceholder')}
                        options={SUPPLIER_MONTH_PRICE_REASONS.map((reason) => ({
                          value: reason,
                          label: t(
                            SUPPLIER_MONTH_PRICE_REASON_LABEL_KEYS[reason],
                          ),
                        }))}
                      />
                    )}
                  </Field>
                </div>
                <div data-field="month_note">
                  <Field
                    label={t('supplierPriceNote')}
                    error={priceErrorText('note')}
                  >
                    {(control) => (
                      <Input
                        {...control}
                        value={price.note}
                        maxLength={SUPPLIER_FIGURES_NOTE_MAX}
                        onChange={(event) =>
                          setPriceValue('note', event.target.value)
                        }
                      />
                    )}
                  </Field>
                </div>
              </div>
            )}
          </div>
        )}

        {deducting && (
          <div data-field="reason">
            <Field
              label={t('supplierFigReason')}
              required
              error={errorText('reason')}
            >
              {(control) => (
                <Select
                  {...control}
                  value={values.reason}
                  onValueChange={(value) => set('reason', value)}
                  placeholder={t('supplierFigReasonPlaceholder')}
                  options={SUPPLIER_FIGURES_REASONS.map((reason) => ({
                    value: reason,
                    label: t(SUPPLIER_FIGURES_REASON_LABEL_KEYS[reason]),
                  }))}
                />
              )}
            </Field>
          </div>
        )}

        {deducting && values.reason === 'other_unit' && (
          <div data-field="target">
            <Field
              label={t(days ? 'supplierFigTargetDays' : 'supplierFigTarget')}
              required
              hint={transferLine}
              error={
                errorText('target') ??
                (candidatesState === 'error'
                  ? t('supplierFigTargetsLoadError')
                  : undefined)
              }
            >
              {(control) => (
                <AsyncSearchSelect
                  {...control}
                  key={`${candidatesState}-${candidates.length}`}
                  value={values.target}
                  selectedOption={selectedOption}
                  onChange={(value) => set('target', value)}
                  loadOptions={loadOptions}
                  placeholder={t('supplierFigTargetPlaceholder')}
                  disabled={candidatesState === 'loading'}
                />
              )}
            </Field>
          </div>
        )}

        <div data-field="note">
          <Field label={t('supplierFigNote')} error={errorText('note')}>
            {(control) => (
              <Textarea
                {...control}
                value={values.note}
                rows={3}
                maxLength={SUPPLIER_FIGURES_NOTE_MAX}
                placeholder={t('supplierFigNotePlaceholder')}
                onChange={(event) => set('note', event.target.value)}
              />
            )}
          </Field>
        </div>

        {deducting && values.reason === 'fine' && (
          <Notice tone="info" size="compact">
            {t('supplierFigNoticeFine')}
          </Notice>
        )}
        {deducting && values.reason === 'other_unit' && (
          <Notice tone="info" size="compact">
            {t('supplierFigNoticeOtherUnit')}
          </Notice>
        )}
      </div>
    </Dialog>
  )
}
