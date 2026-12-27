import { useEffect, useMemo, useRef, useState } from 'react'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import { ContractRateUnitSelect } from '@/components/sales/ContractRateUnitSelect'
import { RentalContractFields } from '@/components/sales/RentalContractFields'
import { SalePrice, SalePricePreview } from '@/components/sales/SalePrice'
import { UnitIdentityCell } from '@/components/sales/UnitIdentityCell'
import {
  Button,
  Dialog,
  Field,
  Input,
  Notice,
  RadioGroup,
  RadioGroupItem,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { companyProjectNames } from '@/lib/companyProject'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  rentalContractFormSchema,
  rentalLinkItemSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  EMPTY_RENTAL_CONTRACT_FORM,
  RENTAL_CONTRACT_FIELD_ORDER,
  contractQuantityUnitWord,
  initialContractUnit,
  linkSelectionBlocker,
  rentalLinkButtonLabel,
  rentalLinkedMessage,
  type LinkCardsDialogProps,
  type LinkableCard,
  type RentalContractFormValues,
  type RentalLinkItem,
  type RentalLinkItemFormValues,
} from '@/lib/rentalContracts'
import {
  RENTAL_CONTRACT_FIELD_RULES,
  RENTAL_LINK_ITEM_FIELD_RULES,
  SALE_PER_UNIT_KEYS,
  cardNotAtProjectCode,
  clientPoFormMessage,
  type SaleRateUnit,
} from '@/lib/sales'
import {
  createRentalContract,
  linkCardsToContract,
  openRentalContractsOptionLoader,
  type RentalContractOption,
} from '@/lib/salesData'

type LinkMode = 'new' | 'existing'

/** The `data-field` names of one unit's two inputs (focus on error). */
const priceFieldName = (cardId: string) => `link-price-${cardId}`
const quantityFieldName = (cardId: string) => `link-quantity-${cardId}`
const unitFieldName = (cardId: string) => `link-unit-${cardId}`
const CONTRACT_FIELD = 'contract_id'

const EMPTY_ITEM: RentalLinkItemFormValues = {
  price: '',
  quantity: '',
  note: '',
}

const itemOf = (card: LinkableCard): RentalLinkItemFormValues => ({
  price: card.price === null ? '' : String(card.price),
  quantity: '',
  note: '',
})

const numberOrNull = (value: string): number | null =>
  value.trim() ? Number(value.trim()) : null

/**
 * «ربط … بعقد تاجير» (Figma frame `368:59715`, stage 2 of the rental cycle):
 * the selected cards of ONE company and project go onto a NEW rental
 * contract («عقد تاجير جديد», `createRentalContract` with the cards) or onto
 * an OPEN one of that company and project («عقد مسجل من قبل»,
 * `linkCardsToContract`). Each unit carries its rent value — SAVED ON THE
 * CONTRACT LINE, in the card's unit (purchasing's; never chosen here) — and
 * its optional «الكمية التعاقدية». The form is reset on every open; the
 * caller must render it under a `ToastProvider`.
 * Owner 2026-12-27: an AL-AZANI card has no supplier line, so its unit is
 * chosen here (`ContractRateUnitSelect`, sent as the item's `rateUnit`) —
 * required, and empty at first for a card no contract has taken yet
 * (`initialContractUnit`).
 */
export function LinkCardsToContractDialog({
  open,
  onOpenChange,
  cards,
  onLinked,
}: LinkCardsDialogProps) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const [mode, setMode] = useState<LinkMode>('new')
  const [form, setForm] = useState<RentalContractFormValues>(
    EMPTY_RENTAL_CONTRACT_FORM,
  )
  const [errors, setErrors] = useState<FieldErrors<RentalContractFormValues>>(
    {},
  )
  const [contract, setContract] = useState<AsyncSearchSelectOption | null>(null)
  const [contractError, setContractError] = useState<TranslationKey | null>(
    null,
  )
  // The chosen contract's extra-shift way and figure (read-only here).
  const chosen = contract as RentalContractOption | null
  const contractPct = chosen?.additionalShiftPct
  const contractMode = chosen?.additionalShiftMode ?? 'pct'
  const contractAmount = chosen?.additionalShiftAmount ?? null
  const [items, setItems] = useState<Record<string, RentalLinkItemFormValues>>(
    {},
  )
  const [itemErrors, setItemErrors] = useState<
    Record<string, FieldErrors<RentalLinkItemFormValues>>
  >({})
  // The unit of each Al-Azani card (null = not chosen yet), and the cards
  // whose unit was still missing on the last submit.
  const [units, setUnits] = useState<Record<string, SaleRateUnit | null>>({})
  const [unitMissing, setUnitMissing] = useState<Record<string, boolean>>({})
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  // A second press before React re-renders the disabled button is refused.
  const sendingRef = useRef(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const first = cards[0] ?? null
  const blocker = cards.length === 0 ? null : linkSelectionBlocker(cards)
  const blocked = cards.length === 0 || blocker !== null
  const place = first ? companyProjectNames(lang, first.place) : null
  const placeLine = place
    ? [place.company, place.project].filter(Boolean).join(' · ')
    : ''

  const loadContracts = useMemo(
    () =>
      first
        ? openRentalContractsOptionLoader(first.companyId, first.projectId)
        : async () => [],
    [first?.companyId, first?.projectId], // eslint-disable-line react-hooks/exhaustive-deps
  )

  // Every open starts clean, from the cards handed in at that moment.
  useEffect(() => {
    if (!open) return
    setMode('new')
    setForm(EMPTY_RENTAL_CONTRACT_FORM)
    setErrors({})
    setContract(null)
    setContractError(null)
    setItems(
      Object.fromEntries(cards.map((card) => [card.cardId, itemOf(card)])),
    )
    setItemErrors({})
    setUnits(
      Object.fromEntries(
        cards.map((card) => [card.cardId, initialContractUnit(card)]),
      ),
    )
    setUnitMissing({})
    setMessage(null)
    setSaving(false)
    sendingRef.current = false
    // The cards are read only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const updateForm = (patch: Partial<RentalContractFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof RentalContractFormValues)[],
      ),
    )
  }

  const updateItem = (
    cardId: string,
    patch: Partial<RentalLinkItemFormValues>,
  ) => {
    setItems((current) => ({
      ...current,
      [cardId]: { ...(current[cardId] ?? EMPTY_ITEM), ...patch },
    }))
    setItemErrors((current) => ({
      ...current,
      [cardId]: clearFieldErrors(
        current[cardId] ?? {},
        Object.keys(patch) as (keyof RentalLinkItemFormValues)[],
      ),
    }))
  }

  /** The unit of a card's line: the chosen one for an Al-Azani card, the
   *  card's own (purchasing's) for any other. */
  const unitOf = (card: LinkableCard): SaleRateUnit | null =>
    card.alazani ? (units[card.cardId] ?? null) : card.rateUnit

  const chooseUnit = (cardId: string, unit: SaleRateUnit) => {
    setUnits((current) => ({ ...current, [cardId]: unit }))
    setUnitMissing((current) => ({ ...current, [cardId]: false }))
  }

  /** The `data-field` order of the whole dialog, top to bottom. */
  const focusOrder = (): string[] => [
    ...(mode === 'new'
      ? RENTAL_CONTRACT_FIELD_ORDER.map(String)
      : [CONTRACT_FIELD]),
    ...cards.flatMap((card) => [
      unitFieldName(card.cardId),
      priceFieldName(card.cardId),
      quantityFieldName(card.cardId),
    ]),
  ]

  const focusFirst = (named: Record<string, TranslationKey | undefined>) =>
    focusFirstError<Record<string, string>>(
      named as FieldErrors<Record<string, string>>,
      focusOrder(),
      { root: bodyRef.current },
    )

  const namedItemErrors = (
    byCard: Record<string, FieldErrors<RentalLinkItemFormValues>>,
  ): Record<string, TranslationKey | undefined> =>
    Object.fromEntries(
      Object.entries(byCard).flatMap(([cardId, fieldErrors]) => [
        [priceFieldName(cardId), fieldErrors.price],
        [quantityFieldName(cardId), fieldErrors.quantity],
      ]),
    )

  const submit = async () => {
    if (blocked || sendingRef.current) return
    setMessage(null)

    const formErrors =
      mode === 'new'
        ? validateWithSchema<RentalContractFormValues>(
            rentalContractFormSchema,
            form,
          )
        : {}
    const missingContract: TranslationKey | null =
      mode === 'existing' && !contract ? 'rentalLinkContractRequired' : null
    const byCard: Record<string, FieldErrors<RentalLinkItemFormValues>> = {}
    for (const card of cards) {
      const invalid = validateWithSchema<RentalLinkItemFormValues>(
        rentalLinkItemSchema,
        items[card.cardId] ?? EMPTY_ITEM,
      )
      if (hasErrors(invalid)) byCard[card.cardId] = invalid
    }
    // An Al-Azani card must have its unit chosen: nothing is assumed.
    const noUnit: Record<string, boolean> = {}
    for (const card of cards) if (unitOf(card) === null) noUnit[card.cardId] = true
    if (
      hasErrors(formErrors) ||
      missingContract ||
      Object.keys(byCard).length > 0 ||
      Object.keys(noUnit).length > 0
    ) {
      setErrors(formErrors)
      setContractError(missingContract)
      setItemErrors(byCard)
      setUnitMissing(noUnit)
      focusFirst({
        ...formErrors,
        [CONTRACT_FIELD]: missingContract ?? undefined,
        ...Object.fromEntries(
          Object.keys(noUnit).map((cardId) => [
            unitFieldName(cardId),
            'rentalUnitRequired' as TranslationKey,
          ]),
        ),
        ...namedItemErrors(byCard),
      })
      return
    }

    const linkItems: RentalLinkItem[] = cards.map((card) => {
      const item = items[card.cardId] ?? EMPTY_ITEM
      return {
        cardId: card.cardId,
        price: numberOrNull(item.price),
        quantity: numberOrNull(item.quantity),
        note: item.note,
        // 0252: only an Al-Azani card sends its unit; any other keeps the
        // card's own in the database.
        ...(card.alazani ? { rateUnit: unitOf(card) } : {}),
      }
    })

    sendingRef.current = true
    setSaving(true)
    const result =
      mode === 'new' && first
        ? await createRentalContract({
            companyId: first.companyId,
            projectId: first.projectId,
            values: form,
            cards: linkItems,
          })
        : await linkCardsToContract({
            contractId: contract?.value ?? '',
            items: linkItems,
          })
    setSaving(false)
    sendingRef.current = false

    if (!result.error) {
      const contractId =
        mode === 'new' ? String(result.data) : (contract?.value ?? '')
      const contractNumber =
        mode === 'new'
          ? form.reference_number.trim()
          : String(contract?.label ?? '')
      const linked =
        mode === 'existing' && typeof result.data === 'number'
          ? result.data
          : cards.length
      toast({ title: rentalLinkedMessage(linked, lang), tone: 'success' })
      onLinked({ contractId, contractNumber, created: mode === 'new', linked })
      onOpenChange(false)
      return
    }

    const error = result.error
    // card_not_at_po_project names the unit in its DETAIL.
    const code = cardNotAtProjectCode(error)
    if (code) {
      setMessage(t('rentalErrorCardNotAtProject').replace('{code}', code))
      return
    }
    if (mode === 'new') {
      const fieldErrors = mapDatabaseErrorToField(
        error,
        RENTAL_CONTRACT_FIELD_RULES,
      )
      if (fieldErrors) {
        setErrors(fieldErrors)
        focusFirst(fieldErrors)
        return
      }
    }
    // The item tokens do not name their card: shown on the unit only when
    // there is one unit, else as the form's message.
    const itemFieldErrors = mapDatabaseErrorToField(
      error,
      RENTAL_LINK_ITEM_FIELD_RULES,
    )
    if (itemFieldErrors && cards.length === 1 && first) {
      const single = { [first.cardId]: itemFieldErrors }
      setItemErrors(single)
      focusFirst(namedItemErrors(single))
      return
    }
    setMessage(t(clientPoFormMessage(error)))
  }

  const count = cards.length

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
      title={rentalLinkButtonLabel(count, lang)}
      description={placeLine || undefined}
      size="lg"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={blocked || saving}
            onClick={submit}
          >
            {t('rentalLinkSubmit')}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-5">
        {blocker && (
          <Notice tone="danger" size="compact">
            {t(blocker)}
          </Notice>
        )}
        {message && (
          <Notice tone="danger" size="compact">
            {message}
          </Notice>
        )}

        <RadioGroup
          value={mode}
          disabled={saving}
          aria-label={t('opsCardsContract')}
          onValueChange={(value) => {
            setMode(value === 'existing' ? 'existing' : 'new')
            setMessage(null)
          }}
        >
          <div className="flex flex-wrap gap-x-6 gap-y-1">
            {/* Owner 2026-12-06 («مفروض جنب بعض»): the two choices side by
              side, the fields of the chosen one under them. */}
            <RadioGroupItem value="new" label={t('rentalLinkModeNew')} />
            <RadioGroupItem
              value="existing"
              label={t('rentalLinkModeExisting')}
            />
          </div>
        </RadioGroup>
        {mode === 'new' && (
          <RentalContractFields
            values={form}
            errors={errors}
            onChange={updateForm}
            disabled={saving}
            showNotes={false}
          />
        )}
        {mode === 'existing' && (
          <div className="space-y-2">
            <Field
              label={t('opsCardsContract')}
              name={CONTRACT_FIELD}
              required
              hint={t('rentalLinkContractHint')}
              error={contractError && t(contractError)}
            >
              {(control) => (
                <AsyncSearchSelect
                  {...control}
                  size="md"
                  value={contract?.value ?? ''}
                  selectedOption={contract}
                  placeholder={t('rentalLinkContractPlaceholder')}
                  loadOptions={loadContracts}
                  disabled={saving || blocked}
                  onChange={(_value, option) => {
                    setContract(option)
                    setContractError(null)
                  }}
                />
              )}
            </Field>
            {contract && (
              <p className="rounded-lg bg-surface px-3 py-2 text-xs text-muted">
                {contractMode === 'amount' ? (
                  // 0235: a contract on «مبلغ ثابت» (nothing asked here).
                  <>
                    {t('rentalShift')}: {t('rentalFactShiftAmount')}{' '}
                    {contractAmount === null ? (
                      '—'
                    ) : (
                      <SalePrice
                        value={contractAmount}
                        className="font-semibold text-fg"
                      />
                    )}
                  </>
                ) : contractPct === null || contractPct === undefined ? (
                  t('rentalLinkContractNoPct')
                ) : (
                  <>
                    {t('rentalLinkContractPctBefore')}{' '}
                    <bdi dir="ltr" className="font-semibold text-fg">
                      {contractPct}%
                    </bdi>{' '}
                    {t('rentalLinkContractPctAfter')}
                  </>
                )}
              </p>
            )}
          </div>
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">
            {t('rentalLinkSelectedUnits')}{' '}
            <bdi dir="ltr" className="tabular-nums">
              ({count})
            </bdi>
          </h3>
          <div className="overflow-hidden rounded-lg border">
            <div
              aria-hidden="true"
              className="hidden grid-cols-[minmax(0,1fr)_14rem_10rem] gap-4 border-b bg-surface px-4 py-2 text-xs font-medium text-muted sm:grid"
            >
              <span className="text-start">{t('rentalLinkColUnit')}</span>
              <span className="text-start">{t('opsCardsRentValue')}</span>
              <span className="text-start">{t('clientPoQuantity')}</span>
            </div>
            <ul className="divide-y">
              {cards.map((card) => (
                <LinkUnitRow
                  key={card.cardId}
                  card={card}
                  item={items[card.cardId] ?? EMPTY_ITEM}
                  errors={itemErrors[card.cardId] ?? {}}
                  unit={unitOf(card)}
                  unitMissing={Boolean(unitMissing[card.cardId])}
                  disabled={saving}
                  onChange={(patch) => updateItem(card.cardId, patch)}
                  onUnit={(unit) => chooseUnit(card.cardId, unit)}
                />
              ))}
            </ul>
          </div>
        </section>

        <Notice tone="info" size="compact">
          {(mode === 'new' ? form.additional_shift_mode : contractMode) ===
          'amount'
            ? t('rentalLinkInfoAmount')
            : t('rentalLinkInfo')}
        </Notice>
      </div>
    </Dialog>
  )
}

/**
 * One unit: the identity, the rent value (pre-filled from the card, the
 * card's unit after it) and «الكمية التعاقدية». From `sm` a row under the
 * table header; on a phone stacked, each input with its own label. A
 * supplier card never gets a unit select (its unit is purchasing's); an
 * Al-Azani card gets one in place of the unit text, and it must be chosen.
 */
function LinkUnitRow({
  card,
  item,
  errors,
  unit,
  unitMissing,
  disabled,
  onChange,
  onUnit,
}: {
  card: LinkableCard
  item: RentalLinkItemFormValues
  errors: FieldErrors<RentalLinkItemFormValues>
  /** The line's unit; null = an Al-Azani card whose unit is not chosen. */
  unit: SaleRateUnit | null
  unitMissing: boolean
  disabled: boolean
  onChange: (patch: Partial<RentalLinkItemFormValues>) => void
  onUnit: (unit: SaleRateUnit) => void
}) {
  const { t, lang } = useI18n()
  const priceId = `link-price-input-${card.cardId}`
  const quantityId = `link-quantity-input-${card.cardId}`
  const priceHintId = `${priceId}-hint`
  const quantityErrorId = `${quantityId}-error`
  const code = card.unit.code ?? ''
  return (
    <li className="grid gap-3 px-4 py-3 sm:grid-cols-[minmax(0,1fr)_14rem_10rem] sm:items-start sm:gap-4">
      <div className="min-w-0 sm:pt-2">
        <UnitIdentityCell
          code={card.unit.code}
          type={card.unit.type}
          plate={card.unit.plate}
          chassis={card.unit.chassis}
        />
      </div>

      <div data-field={priceFieldName(card.cardId)} className="min-w-0">
        <label htmlFor={priceId} className="label sm:sr-only">
          {t('opsCardsRentValue')}
          <span className="sr-only"> {code}</span>
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={priceId}
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            placeholder="0.00"
            disabled={disabled}
            value={item.price}
            invalid={Boolean(errors.price)}
            aria-describedby={priceHintId}
            className="min-w-0 flex-1 text-end"
            onChange={(event) => onChange({ price: event.target.value })}
          />
          {card.alazani ? (
            <span data-field={unitFieldName(card.cardId)} className="shrink-0">
              <ContractRateUnitSelect
                value={unit}
                placeholder={t('rentalUnitPick')}
                aria-label={`${t('supplierPoRateUnit')} ${code}`}
                aria-required
                invalid={unitMissing}
                disabled={disabled}
                className="w-28"
                onValueChange={onUnit}
              />
            </span>
          ) : (
            <span className="shrink-0 whitespace-nowrap text-xs text-muted">
              {t(SALE_PER_UNIT_KEYS[card.rateUnit])}
            </span>
          )}
        </div>
        <div id={priceHintId} className="mt-1 min-h-4 text-xs">
          {unitMissing ? (
            <span className="text-danger">{t('rentalUnitRequired')}</span>
          ) : errors.price ? (
            <span className="text-danger">{t(errors.price)}</span>
          ) : card.otherUnitPrice && !item.price.trim() ? (
            <span className="flex flex-col items-start gap-0.5 text-warning">
              <SalePrice
                value={card.otherUnitPrice.price}
                unit={card.otherUnitPrice.unit}
                className="font-semibold"
              />
              <span>{t('rentalUnitRetypePrice')}</span>
            </span>
          ) : item.price.trim() ? (
            <SalePricePreview value={item.price} />
          ) : (
            <span className="text-muted">{t('poUnitsNeedsPrice')}</span>
          )}
        </div>
      </div>

      <div data-field={quantityFieldName(card.cardId)} className="min-w-0">
        <label htmlFor={quantityId} className="label sm:sr-only">
          {t('clientPoQuantity')}
          <span className="sr-only"> {code}</span>
        </label>
        <div className="flex items-center gap-2">
          <Input
            id={quantityId}
            dir="ltr"
            inputMode="decimal"
            autoComplete="off"
            placeholder={t('rentalLinkQuantityPlaceholder')}
            disabled={disabled}
            value={item.quantity}
            invalid={Boolean(errors.quantity)}
            className="min-w-0 flex-1 text-end"
            aria-describedby={errors.quantity ? quantityErrorId : undefined}
            onChange={(event) => onChange({ quantity: event.target.value })}
          />
          {unit && (
            <span className="shrink-0 whitespace-nowrap text-xs text-muted">
              {contractQuantityUnitWord(unit, lang)}
            </span>
          )}
        </div>
        {errors.quantity && (
          <p id={quantityErrorId} className="mt-1 text-xs text-danger">
            {t(errors.quantity)}
          </p>
        )}
      </div>
    </li>
  )
}
