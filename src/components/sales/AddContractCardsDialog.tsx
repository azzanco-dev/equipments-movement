import { useEffect, useRef, useState } from 'react'
import { ContractRateUnitSelect } from '@/components/sales/ContractRateUnitSelect'
import { SalePrice } from '@/components/sales/SalePrice'
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  SearchInput,
  Skeleton,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  rentalLinkItemSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  contractQuantityUnitWord,
  initialContractUnit,
  linkableCardOf,
  rentalLinkedMessage,
  type LinkableCard,
  type RentalLinkItem,
  type RentalLinkItemFormValues,
} from '@/lib/rentalContracts'
import {
  RENTAL_LINK_ITEM_FIELD_RULES,
  SALE_PER_UNIT_KEYS,
  cardNotAtProjectCode,
  clientPoErrorOutcome,
  type SaleRateUnit,
} from '@/lib/sales'
import {
  fetchLinkableCards,
  linkCardsToContract,
  type RentalContractRow,
  type RentalUnitRow,
} from '@/lib/salesData'

interface Picked {
  card: LinkableCard
  price: string
  quantity: string
  /** 0252: the line's unit — chosen for an Al-Azani card, else the card's.
   *  null = an Al-Azani card whose unit is not chosen yet (owner
   *  2026-12-27: never assumed, `initialContractUnit`). */
  rateUnit: SaleRateUnit | null
}

const SEARCH_DEBOUNCE_MS = 300

/**
 * «ربط معدات» from the contract page: the cards of the contract's company
 * and project that sit on no open contract (server-side search, first 20),
 * ticked one by one. Each ticked unit takes its rent value (proposed from
 * its current effective price when that is in the card's unit; the suffix is
 * the card's unit, never chosen here) and an optional contract quantity in
 * that unit. Saved through `linkCardsToContract`. The ticks survive a new
 * search. 0252: an Al-Azani card has no supplier line, so its unit is chosen
 * here (`ContractRateUnitSelect`) and sent as the item's `rate_unit`; a
 * supplier card keeps its unit, read only. Owner 2026-12-27: that choice is
 * required, and it starts empty for a card no contract has taken yet.
 */
export function AddContractCardsDialog({
  open,
  onOpenChange,
  contract,
  onLinked,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  contract: Pick<RentalContractRow, 'id' | 'company_id' | 'project_id'>
  /** Called once after the link, with the number of units linked. */
  onLinked: (count: number) => void
}) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [term, setTerm] = useState('')
  const [rows, setRows] = useState<RentalUnitRow[]>([])
  const [loading, setLoading] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const [picked, setPicked] = useState<Record<string, Picked>>({})
  const [itemErrors, setItemErrors] = useState<
    Record<string, FieldErrors<RentalLinkItemFormValues>>
  >({})
  // The ticked Al-Azani cards whose unit was still missing on the last save.
  const [unitMissing, setUnitMissing] = useState<Record<string, boolean>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [messageText, setMessageText] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setSearch('')
    setTerm('')
    setPicked({})
    setItemErrors({})
    setUnitMissing({})
    setMessage(null)
    setMessageText(null)
    setSaving(false)
  }, [open])

  useEffect(() => {
    const timer = window.setTimeout(() => setTerm(search), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [search])

  const {
    id: contractId,
    company_id: companyId,
    project_id: projectId,
  } = contract

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setLoading(true)
    setLoadFailed(false)
    fetchLinkableCards({ companyId, projectId, search: term, limit: 20 })
      .then((next) => {
        if (cancelled) return
        setRows(next)
        setLoading(false)
      })
      .catch(() => {
        if (cancelled) return
        setRows([])
        setLoadFailed(true)
        setLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [open, companyId, projectId, term, reloadKey])

  const toggle = (row: RentalUnitRow, checked: boolean) => {
    setPicked((current) => {
      const next = { ...current }
      if (checked) {
        const card = linkableCardOf(row)
        next[row.card_id] = {
          card,
          price: card.price === null ? '' : String(card.price),
          quantity: '',
          rateUnit: initialContractUnit(card),
        }
      } else delete next[row.card_id]
      return next
    })
    setItemErrors((current) => {
      const next = { ...current }
      delete next[row.card_id]
      return next
    })
    setUnitMissing((current) => ({ ...current, [row.card_id]: false }))
  }

  const setItem = (cardId: string, patch: Partial<Picked>) => {
    setPicked((current) => ({
      ...current,
      [cardId]: { ...current[cardId], ...patch },
    }))
    setItemErrors((current) => {
      const next = { ...current }
      delete next[cardId]
      return next
    })
    if (patch.rateUnit)
      setUnitMissing((current) => ({ ...current, [cardId]: false }))
  }

  const pickedList = Object.values(picked)

  const save = async () => {
    if (pickedList.length === 0) {
      setMessage('rentalAddCardsPickOne')
      setMessageText(null)
      return
    }
    const invalid: Record<string, FieldErrors<RentalLinkItemFormValues>> = {}
    for (const item of pickedList) {
      const errors = validateWithSchema<RentalLinkItemFormValues>(
        rentalLinkItemSchema,
        { price: item.price, quantity: item.quantity, note: '' },
      )
      if (hasErrors(errors)) invalid[item.card.cardId] = errors
    }
    // An Al-Azani card must have its unit chosen: nothing is assumed.
    const noUnit: Record<string, boolean> = {}
    for (const item of pickedList)
      if (item.rateUnit === null) noUnit[item.card.cardId] = true
    const firstNoUnit = Object.keys(noUnit)[0]
    if (firstNoUnit) {
      setItemErrors(invalid)
      setUnitMissing(noUnit)
      setMessage(null)
      setMessageText(null)
      focusFirstError(
        { [`rate_unit_${firstNoUnit}`]: 'rentalUnitRequired' } as FieldErrors<
          Record<string, string>
        >,
        [`rate_unit_${firstNoUnit}`],
        { root: bodyRef.current },
      )
      return
    }
    if (Object.keys(invalid).length > 0) {
      setItemErrors(invalid)
      setMessage(null)
      setMessageText(null)
      // Each field carries its unit's card id in its name, so the focus
      // reaches the first invalid field of the first invalid unit.
      const [firstId, firstErrors] = Object.entries(invalid)[0]
      const flat: FieldErrors<Record<string, string>> = {}
      for (const [field, key] of Object.entries(firstErrors))
        flat[`${field}_${firstId}`] = key
      focusFirstError(
        flat,
        ['price', 'quantity', 'note'].map((field) => `${field}_${firstId}`),
        { root: bodyRef.current },
      )
      return
    }
    setSaving(true)
    setMessage(null)
    setMessageText(null)
    const items: RentalLinkItem[] = pickedList.map((item) => ({
      cardId: item.card.cardId,
      price: item.price.trim() ? Number(item.price.trim()) : null,
      quantity: item.quantity.trim() ? Number(item.quantity.trim()) : null,
      note: '',
      ...(item.card.alazani ? { rateUnit: item.rateUnit } : {}),
    }))
    const result = await linkCardsToContract({ contractId, items })
    setSaving(false)
    if (!result.error) {
      const linked = result.data ?? items.length
      toast({ title: rentalLinkedMessage(linked, lang), tone: 'success' })
      onLinked(linked)
      return
    }
    const code = cardNotAtProjectCode(result.error)
    if (code) {
      setMessageText(t('rentalErrorCardNotAtProject').replace('{code}', code))
      return
    }
    const outcome = clientPoErrorOutcome<RentalLinkItemFormValues>(
      result.error,
      (error) => mapDatabaseErrorToField(error, RENTAL_LINK_ITEM_FIELD_RULES),
    )
    // The database names no unit for a price / quantity / note error, so it
    // is shown on the form, not on one unit.
    setMessage(
      'fieldErrors' in outcome
        ? (Object.values(outcome.fieldErrors).find(Boolean) as TranslationKey)
        : outcome.message,
    )
  }

  const filtered = Boolean(term.trim())

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('rentalLinkUnits')}
      description={t('rentalAddCardsDesc')}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t('rentalLinkUnits')}
            {pickedList.length > 0 && (
              <>
                {' '}
                (<bdi dir="ltr">{pickedList.length}</bdi>)
              </>
            )}
          </Button>
        </>
      }
    >
      <div ref={bodyRef} className="space-y-4">
        {(message || messageText) && (
          <Notice tone="danger" size="compact">
            {messageText ?? (message ? t(message) : null)}
          </Notice>
        )}
        <SearchInput
          value={search}
          onValueChange={setSearch}
          placeholder={t('supplierPoEquipmentPlaceholder')}
          aria-label={t('supplierPoEquipmentField')}
        />
        {loadFailed ? (
          <ErrorState
            description={t('rentalAddCardsLoadError')}
            onRetry={() => setReloadKey((key) => key + 1)}
          />
        ) : loading && rows.length === 0 ? (
          <div className="space-y-2" aria-busy="true">
            <span className="sr-only" role="status">
              {t('loading')}
            </span>
            {[0, 1, 2].map((index) => (
              <Skeleton key={index} className="h-14 w-full rounded-xl" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <EmptyState
            title={
              filtered
                ? t('rentalAddCardsEmptySearch')
                : t('rentalAddCardsEmpty')
            }
            className="p-6"
          />
        ) : (
          <ul className="space-y-2">
            {rows.map((row) => {
              const item = picked[row.card_id]
              const errors = itemErrors[row.card_id] ?? {}
              const alazani = row.equipment_ownership_status === 'alazani'
              // An Al-Azani card shows the unit chosen here; before a choice
              // it shows none (the card's default is not a decision).
              const rateUnit: SaleRateUnit | null = alazani
                ? (item?.rateUnit ?? initialContractUnit(linkableCardOf(row)))
                : row.card_rate_unit
              const unitKey = rateUnit ? SALE_PER_UNIT_KEYS[rateUnit] : null
              const otherUnit = item?.card.otherUnitPrice ?? null
              return (
                <li key={row.card_id} className="rounded-xl border bg-bg p-3">
                  <div className="flex items-start gap-3">
                    <Checkbox
                      checked={Boolean(item)}
                      aria-label={row.equipment_code ?? ''}
                      onCheckedChange={(checked) =>
                        toggle(row, checked === true)
                      }
                    />
                    <div className="flex min-w-0 flex-1 flex-col text-start">
                      <span className="flex flex-wrap items-center gap-x-2">
                        <bdi dir="ltr" className="font-semibold">
                          {row.equipment_code ?? '—'}
                        </bdi>
                        {row.equipment_type && (
                          <span className="text-sm text-muted">
                            {row.equipment_type}
                          </span>
                        )}
                      </span>
                      {row.equipment_plate_number && (
                        <bdi dir="ltr" className="text-xs text-muted">
                          {row.equipment_plate_number}
                        </bdi>
                      )}
                    </div>
                    {unitKey && (
                      <Badge size="sm" tone="neutral">
                        {t(unitKey)}
                      </Badge>
                    )}
                  </div>
                  {item && alazani && (
                    <div className="mt-3">
                      <Field
                        label={t('supplierPoRateUnit')}
                        name={`rate_unit_${row.card_id}`}
                        required
                        hint={t('cardRateUnitFromContractHint')}
                        error={
                          unitMissing[row.card_id]
                            ? t('rentalUnitRequired')
                            : undefined
                        }
                      >
                        {(control) => (
                          <ContractRateUnitSelect
                            {...control}
                            value={item.rateUnit}
                            placeholder={t('rentalUnitPick')}
                            disabled={saving}
                            onValueChange={(unit) =>
                              setItem(row.card_id, { rateUnit: unit })
                            }
                          />
                        )}
                      </Field>
                    </div>
                  )}
                  {item && (
                    <div className="mt-3 grid gap-3 sm:grid-cols-2">
                      <Field
                        label={t('opsCardsRentValue')}
                        name={`price_${row.card_id}`}
                        hint={
                          otherUnit ? (
                            <span className="text-warning">
                              {t('rentalUnitRetypePrice')}{' '}
                              <SalePrice
                                value={otherUnit.price}
                                unit={otherUnit.unit}
                              />
                            </span>
                          ) : undefined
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
                              value={item.price}
                              onChange={(event) =>
                                setItem(row.card_id, {
                                  price: event.target.value,
                                })
                              }
                            />
                            {unitKey && (
                              <span className="shrink-0 text-xs text-muted">
                                {t(unitKey)}
                              </span>
                            )}
                          </div>
                        )}
                      </Field>
                      <Field
                        label={t('clientPoQuantity')}
                        name={`quantity_${row.card_id}`}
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
                              value={item.quantity}
                              onChange={(event) =>
                                setItem(row.card_id, {
                                  quantity: event.target.value,
                                })
                              }
                            />
                            {rateUnit && (
                              <span className="shrink-0 text-xs text-muted">
                                {contractQuantityUnitWord(rateUnit, lang)}
                              </span>
                            )}
                          </div>
                        )}
                      </Field>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </Dialog>
  )
}
