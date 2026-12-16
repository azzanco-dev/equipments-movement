import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { useMovementFormOptions } from '@/components/movement/useMovementFormOptions'
import { PricePreview, PricesByUnit } from '@/components/purchasing/Price'
import { SupplierPoAdditionalLine } from '@/components/purchasing/SupplierPoAdditionalLine'
import {
  Button,
  Checkbox,
  DatePicker,
  Dialog,
  EmptyState,
  ErrorState,
  Field,
  Input,
  Notice,
  Select,
  Skeleton,
  cn,
} from '@/components/ui'
import { EquipmentIdentifierTag } from '@/components/data-list/EquipmentIdentifierTag'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  supplierPoFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  SUPPLIER_PO_CREATE_FIELD_RULES,
  SUPPLIER_PO_FIELD_ORDER,
  SUPPLIER_PO_NEW_OWNER_CLASSES,
  SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS,
  existingPosByUnit,
  isValidSupplierPoPrice,
  SUPPLIER_PO_DEFAULT_RATE_UNIT,
  SUPPLIER_PO_RATE_UNIT_LABEL_KEYS,
  SUPPLIER_PO_RATE_UNITS,
  supplierPoRateUnitOf,
  supplierPoTotalsByUnit,
  type SupplierPoRateUnit,
  supplierPoErrorOutcome,
  unitsWithExistingPo,
  type ExistingUnitPo,
  type SupplierPoCreateLine,
  type SupplierPoFormValues,
  type SupplierPoOwnerClass,
} from '@/lib/purchasing'
import {
  createSupplierPo,
  fetchExistingUnitPos,
  fetchPartyVisits,
  staticOptionLoader,
  supplierPoParty,
  visitCompanyOptions,
  visitEntryDay,
  visitProjectOptions,
  type PartyVisit,
} from '@/lib/purchasingData'
import { saudiDateKey } from '@/lib/saudiTime'

/** `create_supplier_po` refuses an empty unit list with `po_has_no_lines`
 *  (0193); the approval's message for the same token does not fit here. */
function isNoLinesError(
  error: { message?: string | null; details?: string | null } | null | undefined,
): boolean {
  return Boolean(
    error &&
      `${error.message ?? ''} ${error.details ?? ''}`.includes('po_has_no_lines'),
  )
}

/** The line note's limit, as the line dialogs' schema (500). */
const SUPPLIER_PO_LINE_NOTE_MAX = 500

const EMPTY_FORM: SupplierPoFormValues = {
  lessor_id: '',
  owner_class: '',
  company_id: '',
  project_id: '',
  start_date: '',
  notes: '',
}

/** By unit; `entry_day` is the Saudi day of the visit it was ticked on
 *  (0188: a unit may have visits of the project on several days). */
type Picked = Record<
  string,
  {
    price: string
    /** Owner 2026-12-09: the unit's «ايجار الدوام الاضافي», as typed. */
    additional_shift_amount: string
    note: string
    rate_unit: SupplierPoRateUnit
    entry_day: string
  }
>

/** Whether this visit is the one its unit was ticked on (its unit and its
 *  entry day, 0188). */
function isPicked(picked: Picked, visit: PartyVisit): boolean {
  const line = picked[visit.equipment_id]
  return Boolean(line) && line.entry_day === visitEntryDay(visit)
}

/**
 * «المعدات في المشاريع» (2026-10-24): a new PO for one unit with no PO and
 * no open PO of its party there. The dialog opens on the unit's party,
 * company and project with the unit ticked and the start date at its entry;
 * the user can still change everything.
 */
export interface CreateSupplierPoPreset {
  /** One of the fixed owners, or null for a lessor party. */
  ownerClass: SupplierPoOwnerClass | null
  /** The lessor party (id + name for the select), or null for an owner. */
  lessor: AsyncSearchSelectOption | null
  companyId: string
  projectId: string
  equipmentId: string
  /** yyyy-mm-dd (Saudi day) of the unit's open entry. */
  startDate: string
}

/** The owner select: one of the four fixed owners, or «مورد خارجي». */
const EXTERNAL = 'external_supplier'
type OwnerChoice = '' | SupplierPoOwnerClass | typeof EXTERNAL

/**
 * «امر شراء جديد» (owner review 2026-10-20): the party first (a supplier
 * from the list or one of the fixed owners), then only the companies and
 * projects where that party has units right now, then those units ticked
 * with an optional price each, and notes. Every unit of one PO still entered
 * on the same Saudi day — once a unit is ticked only the units of ITS entry
 * day stay selectable — but since 2026-11-14 (0194) the start date is free:
 * pre-filled with that day, editable. Saved in ONE call
 * (`create_supplier_po` with `p_equipment`): the PO and its lines, or
 * nothing.
 */
export function CreateSupplierPoDialog({
  open,
  onOpenChange,
  onCreated,
  preset = null,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (poId: string) => void
  preset?: CreateSupplierPoPreset | null
}) {
  const { t, lang } = useI18n()
  const { loadLessors } = useMovementFormOptions()
  const [form, setForm] = useState<SupplierPoFormValues>(EMPTY_FORM)
  const [owner, setOwner] = useState<OwnerChoice>('')
  const [supplier, setSupplier] = useState<AsyncSearchSelectOption | null>(null)
  const external = owner === EXTERNAL
  const ownerOptions = useMemo(
    () => [
      // 0252: no «العزاني» — an Al-Azani unit has its card without a
      // supplier PO (alazani_card_only).
      ...SUPPLIER_PO_NEW_OWNER_CLASSES.map((owner) => ({
        value: owner,
        label: t(SUPPLIER_PO_OWNER_CLASS_LABEL_KEYS[owner]),
      })),
      { value: EXTERNAL, label: t('supplierPoOwnerExternal') },
    ],
    [t],
  )
  const [visits, setVisits] = useState<PartyVisit[]>([])
  const [visitsState, setVisitsState] = useState<'idle' | 'loading' | 'error' | 'ready'>(
    'idle',
  )
  const [picked, setPicked] = useState<Picked>({})
  // Owner 2026-11-11: the party's lines in the chosen company and project,
  // for the duplicate warning (a warning only; saving is never blocked).
  const [existingPos, setExistingPos] = useState<ExistingUnitPo[]>([])
  const [existingFailed, setExistingFailed] = useState(false)
  // 0157 (owner 2026-10-28): the unit a newly ticked unit's price takes;
  // each unit can still be changed next to its price.
  const [defaultUnit, setDefaultUnit] = useState<SupplierPoRateUnit>(
    SUPPLIER_PO_DEFAULT_RATE_UNIT,
  )
  const [errors, setErrors] = useState<FieldErrors<SupplierPoFormValues>>({})
  const [lineErrors, setLineErrors] = useState<Record<string, TranslationKey>>({})
  // Owner 2026-12-09: the error of a unit's additional-shift amount.
  const [additionalErrors, setAdditionalErrors] = useState<
    Record<string, TranslationKey>
  >({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const [visitsRetry, setVisitsRetry] = useState(0)
  const bodyRef = useRef<HTMLDivElement>(null)
  // Whether the user picked the start date himself (a later tick of a unit
  // does not overwrite it). Cleared by a reset of the party, company or
  // project and when the dialog opens.
  const startTouched = useRef(false)

  const companyOptions = useMemo(
    () => visitCompanyOptions(visits, lang),
    [visits, lang],
  )
  const projectOptions = useMemo(
    () => visitProjectOptions(visits, form.company_id, lang),
    [visits, form.company_id, lang],
  )
  const loadCompanies = useMemo(
    () => staticOptionLoader(companyOptions),
    [companyOptions],
  )
  const loadProjects = useMemo(
    () => staticOptionLoader(projectOptions),
    [projectOptions],
  )
  const unitsAtProject = useMemo(
    () =>
      form.company_id && form.project_id
        ? visits.filter(
            (visit) =>
              visit.company_id === form.company_id &&
              visit.project_id === form.project_id,
          )
        : [],
    [visits, form.company_id, form.project_id],
  )
  const pickedCount = Object.keys(picked).length
  // Only the ticked visits that are actually loaded are sent; the button and
  // its count follow these lines, never the ticks alone (a preset unit
  // ticked before its units load would otherwise create an EMPTY PO).
  const sendLines = useMemo(
    () => unitsAtProject.filter((visit) => isPicked(picked, visit)),
    [unitsAtProject, picked],
  )
  const sendCount = sendLines.length
  const rateUnitOptions = useMemo(
    () =>
      SUPPLIER_PO_RATE_UNITS.map((unit) => ({
        value: unit,
        label: t(SUPPLIER_PO_RATE_UNIT_LABEL_KEYS[unit]),
      })),
    [t],
  )
  /** 0148: the entry day of the ticked units (they all share it), or null
   *  while none is ticked. */
  const pickedDay = useMemo(() => {
    const first = unitsAtProject.find((visit) => isPicked(picked, visit))
    return first ? visitEntryDay(first) : null
  }, [unitsAtProject, picked])
  // Owner 2026-10-31 («اظهر الي في نفس اليوم بعد»): once a unit is ticked
  // the list keeps the units of ITS entry day only (they used to stay,
  // greyed, as «دخلت في يوم اخر»); a line under the list counts the rest.
  const sameDayUnits = useMemo(
    () =>
      pickedDay === null
        ? unitsAtProject
        : unitsAtProject.filter(
            (visit) => visitEntryDay(visit) === pickedDay,
          ),
    [unitsAtProject, pickedDay],
  )
  const otherDayCount = unitsAtProject.length - sameDayUnits.length

  useEffect(() => {
    if (!open) return
    startTouched.current = false
    setForm(
      preset
        ? {
            ...EMPTY_FORM,
            lessor_id: preset.lessor?.value ?? '',
            owner_class: preset.ownerClass ?? '',
            company_id: preset.companyId,
            project_id: preset.projectId,
            start_date: preset.startDate,
          }
        : { ...EMPTY_FORM, start_date: saudiDateKey() },
    )
    setOwner(preset ? (preset.ownerClass ?? EXTERNAL) : '')
    setSupplier(preset?.lessor ?? null)
    // The visits are not cleared here: the loading effect below reloads them
    // on every open, so reopening on the same party shows them again.
    setDefaultUnit(SUPPLIER_PO_DEFAULT_RATE_UNIT)
    setPicked(
      preset
        ? {
            [preset.equipmentId]: {
              price: '',
              additional_shift_amount: '',
              note: '',
              rate_unit: SUPPLIER_PO_DEFAULT_RATE_UNIT,
              entry_day: preset.startDate,
            },
          }
        : {},
    )
    setErrors({})
    setLineErrors({})
    setAdditionalErrors({})
    setMessage(null)
    setSaving(false)
    // The preset is read only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  // The party's open visits drive the company, project and unit choices.
  // Reloaded on every open as well as on a party change (owner 2026-10-31,
  // «اذا قفلت الـdialog وفتحت نفس المعدة معاد يظهر لي شي»: the same unit is
  // the same party, so a party-only key never refetched after a reopen).
  const partyKey = `${form.lessor_id}|${form.owner_class}`
  useEffect(() => {
    if (!open) return
    const current = supplierPoParty({
      lessor_id: form.lessor_id || null,
      owner_class: form.owner_class || null,
    })
    if (!current) {
      setVisits([])
      setVisitsState('idle')
      return
    }
    let cancelled = false
    setVisitsState('loading')
    fetchPartyVisits(current, { sinceDay: preset?.startDate })
      .then((rows) => {
        if (cancelled) return
        setVisits(rows)
        setVisitsState('ready')
      })
      .catch(() => {
        if (cancelled) return
        setVisits([])
        setVisitsState('error')
      })
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, partyKey, visitsRetry])

  // The duplicate check: reloaded when the party, company or project changes
  // and on every open; a stale answer is ignored, a failure is never read as
  // «no existing PO».
  useEffect(() => {
    setExistingPos([])
    setExistingFailed(false)
    if (!open || !form.company_id || !form.project_id) return
    const current = supplierPoParty({
      lessor_id: form.lessor_id || null,
      owner_class: form.owner_class || null,
    })
    if (!current) return
    const controller = new AbortController()
    fetchExistingUnitPos(
      current,
      form.company_id,
      form.project_id,
      {},
      controller.signal,
    )
      .then((rows) => {
        if (!controller.signal.aborted) setExistingPos(rows)
      })
      .catch(() => {
        if (!controller.signal.aborted) setExistingFailed(true)
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, partyKey, form.company_id, form.project_id])
  const existingByUnit = useMemo(() => existingPosByUnit(existingPos), [existingPos])
  const duplicateUnits = useMemo(() => {
    const ids = unitsWithExistingPo(Object.keys(picked), existingByUnit)
    return ids.map((id) => ({
      id,
      code:
        unitsAtProject.find((visit) => visit.equipment_id === id)
          ?.equipment_code ?? id,
    }))
  }, [picked, existingByUnit, unitsAtProject])
  const duplicateNames = duplicateUnits.slice(0, 5).map(({ id, code }) => {
    const first = existingByUnit.get(id)?.[0]
    return first ? `${code} (${first.po_number})` : code
  })
  const duplicateRest = duplicateUnits.length - duplicateNames.length

  const update = (patch: Partial<SupplierPoFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof SupplierPoFormValues)[],
      ),
    )
  }

  // 2026-11-14 (0194): the start date is pre-filled with the entry day of the
  // first ticked unit, never overwritten once the user set it himself.
  useEffect(() => {
    if (!pickedDay || startTouched.current) return
    setForm((current) =>
      current.start_date === pickedDay
        ? current
        : { ...current, start_date: pickedDay },
    )
    setErrors((current) => clearFieldErrors(current, ['start_date']))
  }, [pickedDay])

  const toggle = (visit: PartyVisit, checked: boolean) => {
    setPicked((current) => {
      const next = { ...current }
      if (checked)
        next[visit.equipment_id] = {
          price: '',
          additional_shift_amount: '',
          note: '',
          rate_unit: defaultUnit,
          entry_day: visitEntryDay(visit),
        }
      else delete next[visit.equipment_id]
      return next
    })
    setLineErrors((current) => {
      const next = { ...current }
      delete next[visit.equipment_id]
      return next
    })
    setAdditionalErrors((current) => {
      const next = { ...current }
      delete next[visit.equipment_id]
      return next
    })
  }

  const setLineUnit = (equipmentId: string, rateUnit: SupplierPoRateUnit) => {
    setPicked((current) => ({
      ...current,
      [equipmentId]: { ...current[equipmentId], rate_unit: rateUnit },
    }))
  }

  /** A new default also moves the ticked units still on the old one; a unit
   *  changed by hand keeps its own. */
  const changeDefaultUnit = (next: SupplierPoRateUnit) => {
    const previous = defaultUnit
    setDefaultUnit(next)
    setPicked((current) =>
      Object.fromEntries(
        Object.entries(current).map(([equipmentId, line]) => [
          equipmentId,
          line.rate_unit === previous ? { ...line, rate_unit: next } : line,
        ]),
      ),
    )
  }

  const setLinePrice = (equipmentId: string, price: string) => {
    setPicked((current) => ({
      ...current,
      [equipmentId]: { ...current[equipmentId], price },
    }))
    setLineErrors((current) => {
      const next = { ...current }
      delete next[equipmentId]
      return next
    })
  }

  /** The unit's «ايجار الدوام الاضافي» (owner 2026-12-09, «على مستوى
   *  المعدة»): optional, in the unit's own price unit, sent with the unit. */
  const setLineAdditional = (equipmentId: string, value: string) => {
    setPicked((current) => ({
      ...current,
      [equipmentId]: { ...current[equipmentId], additional_shift_amount: value },
    }))
    setAdditionalErrors((current) => {
      const next = { ...current }
      delete next[equipmentId]
      return next
    })
  }

  /** The unit's own note on the PO (owner 2026-11-14, «لما اضيف معدة لPO
   *  ابغى اضيف الملاحظة من صفحة انشاء الPO»): the line's note, the one the
   *  PO page shows and edits; sent with the unit in the same call. */
  const setLineNote = (equipmentId: string, note: string) => {
    setPicked((current) => ({
      ...current,
      [equipmentId]: { ...current[equipmentId], note },
    }))
  }

  const save = async () => {
    if (saving || visitsState !== 'ready' || sendCount === 0) return
    const invalid = validateWithSchema(supplierPoFormSchema, form)
    const badLines: Record<string, TranslationKey> = {}
    const badAdditional: Record<string, TranslationKey> = {}
    for (const [equipmentId, line] of Object.entries(picked)) {
      if (line.price.trim() && !isValidSupplierPoPrice(line.price))
        badLines[equipmentId] = 'supplierPoPriceInvalid'
      if (
        line.additional_shift_amount.trim() &&
        !isValidSupplierPoPrice(line.additional_shift_amount)
      )
        badAdditional[equipmentId] = 'supplierPoAdditionalAmountInvalid'
    }
    if (
      hasErrors(invalid) ||
      Object.keys(badLines).length ||
      Object.keys(badAdditional).length
    ) {
      setErrors(invalid)
      setLineErrors(badLines)
      setAdditionalErrors(badAdditional)
      setMessage(null)
      focusFirstError(invalid, SUPPLIER_PO_FIELD_ORDER, {
        root: bodyRef.current,
      })
      return
    }
    setSaving(true)
    setMessage(null)
    const lines: SupplierPoCreateLine[] = sendLines
      .map((visit) => ({
        equipment_id: visit.equipment_id,
        entry_log_id: visit.entry_id,
        price: picked[visit.equipment_id].price,
        rate_unit: picked[visit.equipment_id].rate_unit,
        additional_shift_amount:
          picked[visit.equipment_id].additional_shift_amount,
        note: picked[visit.equipment_id].note,
      }))
    const result = await createSupplierPo(form, lines)
    setSaving(false)
    if (!result.error && result.data) {
      onCreated(result.data)
      return
    }
    const outcome = supplierPoErrorOutcome(result.error, (error) =>
      mapDatabaseErrorToField(error, SUPPLIER_PO_CREATE_FIELD_RULES),
    )
    if ('fieldErrors' in outcome) {
      setErrors(outcome.fieldErrors)
      focusFirstError(outcome.fieldErrors, SUPPLIER_PO_FIELD_ORDER, {
        root: bodyRef.current,
      })
    } else if (isNoLinesError(result.error))
      setMessage('supplierPoErrorPickOneUnit')
    else setMessage(outcome.message)
  }

  const hasParty = Boolean(form.lessor_id || form.owner_class)

  /** ArrowDown / ArrowUp in a price field moves to the price field of the
   *  unit below / above (owner 2026-10-20), so a column of prices is typed
   *  without the mouse. */
  const movePriceFocus = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
    const inputs = [
      ...(bodyRef.current?.querySelectorAll<HTMLInputElement>(
        'input[data-price-input]',
      ) ?? []),
    ]
    const index = inputs.indexOf(event.currentTarget)
    if (index < 0) return
    const next = inputs[index + (event.key === 'ArrowDown' ? 1 : -1)]
    if (!next) return
    event.preventDefault()
    next.focus()
    next.select()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={onOpenChange}
      title={t('supplierPoNew')}
      description={t('supplierPoCreateDesc')}
      size="lg"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={visitsState !== 'ready' || sendCount === 0}
            onClick={save}
          >
            {t('supplierPoCreate')}
            {sendCount > 0 ? ` (${sendCount})` : ''}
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
        {/* The owner first, like the log's owner filter (owner 2026-10-21):
            the four fixed owners or «مورد خارجي»; the supplier field slides
            in under it only for an external supplier. */}
        <Field
          label={t('ownershipStatus')}
          name="lessor_id"
          required
          error={!owner && errors.lessor_id ? t(errors.lessor_id) : undefined}
        >
          {(control) => (
            <Select
              {...control}
              value={owner}
              placeholder={t('supplierPoOwnerPlaceholder')}
              options={ownerOptions}
              onValueChange={(value) => {
                setOwner(value as OwnerChoice)
                setSupplier(null)
                startTouched.current = false
                // A new owner resets the party, the places and the units.
                update({
                  lessor_id: '',
                  owner_class: value === EXTERNAL ? '' : value,
                  company_id: '',
                  project_id: '',
                })
                setPicked({})
              }}
            />
          )}
        </Field>
        <div
          className={cn(
            'grid transition-[grid-template-rows,opacity,transform] duration-300 ease-out',
            external
              ? 'translate-y-0 grid-rows-[1fr] opacity-100'
              : 'pointer-events-none -translate-y-1 grid-rows-[0fr] opacity-0',
          )}
          aria-hidden={!external}
        >
          <div className="min-h-0 overflow-hidden">
            <Field
              label={t('supplierPoSupplier')}
              name="supplier"
              required
              error={
                external && errors.lessor_id
                  ? t('supplierPoSupplierRequired')
                  : undefined
              }
              className="pb-1"
            >
              {(control) => (
                <AsyncSearchSelect
                  {...control}
                  value={form.lessor_id}
                  selectedOption={supplier}
                  placeholder={t('supplierPoSupplierPlaceholder')}
                  loadOptions={loadLessors}
                  disabled={!external}
                  onChange={(value, option) => {
                    setSupplier(option)
                    startTouched.current = false
                    update({ lessor_id: value, company_id: '', project_id: '' })
                    setPicked({})
                  }}
                />
              )}
            </Field>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('company')}
            name="company_id"
            required
            error={errors.company_id && t(errors.company_id)}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={form.company_id}
                selectedOption={
                  companyOptions.find((option) => option.value === form.company_id) ??
                  null
                }
                placeholder={t('supplierPoCompanyPlaceholder')}
                loadOptions={loadCompanies}
                disabled={!hasParty || visitsState !== 'ready'}
                onChange={(value) => {
                  startTouched.current = false
                  update({ company_id: value, project_id: '' })
                  setPicked({})
                }}
              />
            )}
          </Field>
          <Field
            label={t('project')}
            name="project_id"
            required
            error={errors.project_id && t(errors.project_id)}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={form.project_id}
                selectedOption={
                  projectOptions.find((option) => option.value === form.project_id) ??
                  null
                }
                placeholder={t('supplierPoProjectPlaceholder')}
                loadOptions={loadProjects}
                disabled={!form.company_id}
                onChange={(value) => {
                  startTouched.current = false
                  update({ project_id: value })
                  setPicked({})
                }}
              />
            )}
          </Field>
        </div>

        {/* The party's units inside the chosen project, ticked with a price. */}
        <div className="space-y-2">
          <div>
            <p className="text-sm font-medium">{t('supplierPoCreateEquipment')}</p>
            <p className="text-xs text-muted">{t('supplierPoCreateEquipmentDesc')}</p>
          </div>
          {/* The units matter only once a project is chosen: until then the
              section keeps its hint, whatever the visits request is doing
              (owner 2026-10-21: no loading flash on picking the owner). */}
          {visitsState === 'error' ? (
            <ErrorState
              description={t('supplierPoUnitsLoadError')}
              className="p-4"
              onRetry={() => setVisitsRetry((count) => count + 1)}
            />
          ) : !form.project_id ? (
            <p className="rounded-xl border border-dashed p-3 text-sm text-muted">
              {t('supplierPoPickProjectFirst')}
            </p>
          ) : visitsState === 'loading' ? (
            <div className="space-y-2" aria-busy="true">
              <Skeleton className="h-12 w-full rounded-xl" />
              <Skeleton className="h-12 w-full rounded-xl" />
            </div>
          ) : unitsAtProject.length === 0 ? (
            <EmptyState title={t('supplierPoNoUnitsAtProject')} className="p-4" />
          ) : (
            <>
            <Field
              label={t('supplierPoDefaultRateUnit')}
              name="default_rate_unit"
              hint={t('supplierPoDefaultRateUnitHint')}
            >
              {(control) => (
                <Select
                  {...control}
                  value={defaultUnit}
                  options={rateUnitOptions}
                  onValueChange={(value) =>
                    changeDefaultUnit(supplierPoRateUnitOf(value))
                  }
                />
              )}
            </Field>
            <ul className="space-y-2">
              {sameDayUnits.map((visit) => {
                const line = isPicked(picked, visit)
                  ? picked[visit.equipment_id]
                  : undefined
                const id = `po-unit-${visit.entry_id}`
                // 0148: once a unit is ticked, only the units of its entry
                // day are listed (sameDayUnits), so every row can be ticked.
                return (
                  <li
                    key={visit.entry_id}
                    className="rounded-xl border bg-bg p-3"
                  >
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                      <label
                        htmlFor={id}
                        className="flex min-w-0 flex-1 cursor-pointer items-center gap-3"
                      >
                        <Checkbox
                          id={id}
                          checked={Boolean(line)}
                          onCheckedChange={(checked) => toggle(visit, checked === true)}
                        />
                        <span className="flex min-w-0 flex-col text-start">
                          <span className="flex flex-wrap items-baseline gap-x-1.5">
                            <bdi dir="ltr" className="font-semibold">
                              {visit.equipment_code}
                            </bdi>
                            <EquipmentIdentifierTag
                              row={{
                                equipment_plate_number: visit.equipment_plate_number,
                              }}
                            />
                          </span>
                          <span className="text-xs text-muted">
                            {visit.equipment_type ?? '—'} · {t('supplierPoEntryDate')}{' '}
                            <bdi dir="ltr">{formatDate(visit.entry_at)}</bdi>
                            {/* 0188: a unit that left the project. */}
                            {visit.exit_at && (
                              <>
                                {' · '}
                                {t('siteUnitsExited')}{' '}
                                <bdi dir="ltr">{formatDate(visit.exit_at)}</bdi>
                              </>
                            )}
                          </span>
                          {(() => {
                            const existing = existingByUnit.get(visit.equipment_id)
                            if (!existing?.length) return null
                            return (
                              <span className="text-xs text-warning">
                                {t('supplierPoDupUnitLine')
                                  .replace('{date}', formatDate(existing[0].start_date))
                                  .split('{po}')
                                  .map((part, index) => (
                                    <span key={index}>
                                      {index > 0 && (
                                        <bdi dir="ltr">{existing[0].po_number}</bdi>
                                      )}
                                      {part}
                                    </span>
                                  ))}
                                {existing.length > 1 &&
                                  ` · ${t('supplierPoDupMore').replace('{count}', String(existing.length - 1))}`}
                              </span>
                            )
                          })()}
                        </span>
                      </label>
                      {line && (
                        <div className="w-full sm:w-64">
                          <div className="flex gap-2">
                            <Input
                              dir="ltr"
                              inputMode="decimal"
                              placeholder="0.00"
                              aria-label={`${t('supplierPoPrice')} ${visit.equipment_code}`}
                              value={line.price}
                              invalid={Boolean(lineErrors[visit.equipment_id])}
                              data-price-input=""
                              className="min-w-0 flex-1"
                              onChange={(event) =>
                                setLinePrice(visit.equipment_id, event.target.value)
                              }
                              onKeyDown={movePriceFocus}
                            />
                            {/* 0157: this unit's price per month or per day. */}
                            <Select
                              aria-label={`${t('supplierPoRateUnit')} ${visit.equipment_code}`}
                              className="w-24 shrink-0"
                              value={line.rate_unit}
                              options={rateUnitOptions}
                              onValueChange={(value) =>
                                setLineUnit(visit.equipment_id, supplierPoRateUnitOf(value))
                              }
                            />
                          </div>
                          {/* Under the LTR field, at its own start (left),
                              like the digits above it (owner 2026-10-20). */}
                          <p dir="ltr" className="mt-1 min-h-4 text-start text-xs text-muted">
                            {lineErrors[visit.equipment_id] ? (
                              <span className="text-danger">
                                {t(lineErrors[visit.equipment_id])}
                              </span>
                            ) : line.price.trim() ? (
                              <PricePreview value={line.price} />
                            ) : (
                              t('supplierPoNoPrice')
                            )}
                          </p>
                          {/* Owner 2026-12-09 (approved in Figma): this unit's
                              «ايجار الدوام الاضافي», in its own price unit;
                              not part of the total. */}
                          <Input
                            dir="ltr"
                            inputMode="decimal"
                            aria-label={`${t('supplierPoAdditionalAmount')} ${visit.equipment_code}`}
                            placeholder={t('supplierPoAdditionalAmountPlaceholder')}
                            value={line.additional_shift_amount}
                            invalid={Boolean(additionalErrors[visit.equipment_id])}
                            data-additional-input=""
                            className="mt-1 text-end"
                            onChange={(event) =>
                              setLineAdditional(visit.equipment_id, event.target.value)
                            }
                          />
                          <p dir="ltr" className="mt-1 min-h-4 text-start text-xs text-muted">
                            {additionalErrors[visit.equipment_id] ? (
                              <span className="text-danger">
                                {t(additionalErrors[visit.equipment_id])}
                              </span>
                            ) : (
                              <SupplierPoAdditionalLine
                                value={line.additional_shift_amount}
                                unit={line.rate_unit}
                                showEmpty
                              />
                            )}
                          </p>
                          <Input
                            aria-label={`${t('supplierPoLineNote')} ${visit.equipment_code}`}
                            placeholder={t('supplierPoLineNoteOptional')}
                            maxLength={SUPPLIER_PO_LINE_NOTE_MAX}
                            value={line.note}
                            data-line-note=""
                            className="mt-1"
                            onChange={(event) =>
                              setLineNote(visit.equipment_id, event.target.value)
                            }
                          />
                        </div>
                      )}
                    </div>
                  </li>
                )
              })}
            </ul>
            {otherDayCount > 0 && (
              <p className="text-xs text-muted">
                {t('supplierPoOtherDayHidden').replace(
                  '{count}',
                  String(otherDayCount),
                )}
              </p>
            )}
            </>
          )}
          {pickedCount > 0 && (
            <p className="text-xs text-muted">
              {t('supplierPoSelectedCount')}: {pickedCount}
            </p>
          )}
        </div>

        <Field
          label={t('supplierPoStartDate')}
          name="start_date"
          required
          hint={t('supplierPoStartDateHint')}
          error={errors.start_date && t(errors.start_date)}
        >
          {(control) => (
            <DatePicker
              {...control}
              value={form.start_date}
              onChange={(value) => {
                startTouched.current = true
                update({ start_date: value })
              }}
            />
          )}
        </Field>
        {/* Owner 2026-11-14 («اخفي ملاحظة الPO من انشاء الPO ومن صفحة تفاصيل
            الPO»): no PO-level note here — each unit carries its own note
            above. `form.notes` stays empty and is sent as NULL. */}
        {duplicateUnits.length > 0 && (
          <Notice tone="warning" size="compact">
            {t('supplierPoDupCreateNotice')
              .replace('{count}', String(duplicateUnits.length))
              .replace(
                '{units}',
                duplicateNames.join('، ') +
                  (duplicateRest > 0
                    ? ` ${t('supplierPoDupMore').replace('{count}', String(duplicateRest))}`
                    : ''),
              )}
          </Notice>
        )}
        {existingFailed && (
          <Notice tone="info" size="compact">
            {t('supplierPoDupCheckFailed')}
          </Notice>
        )}
        {pickedCount > 0 && (
          <p className="text-sm text-muted">
            {t('supplierPoSummaryTotal')}:{' '}
            {/* 0157: one total per unit, never a month and a day added. */}
            <PricesByUnit
              className="text-base font-semibold text-fg"
              parts={
                supplierPoTotalsByUnit(
                  Object.values(picked).map((line) => ({
                    price: isValidSupplierPoPrice(line.price) ? Number(line.price) : null,
                    rate_unit: line.rate_unit,
                  })),
                ).parts
              }
            />
          </p>
        )}
      </div>
    </Dialog>
  )
}
