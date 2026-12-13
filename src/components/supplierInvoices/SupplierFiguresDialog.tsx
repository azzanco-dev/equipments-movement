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
  DescriptionList,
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
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  CANDIDATE_BLOCKED_LABEL_KEYS,
  candidateValue,
  currentlyMovedParts,
  formatFigure,
  hasAdditional,
  movedParts,
  quantityWords,
  rowFigures,
  SUPPLIER_FIGURES_FIELD_RULES,
  SUPPLIER_FIGURES_NOTE_MAX,
  SUPPLIER_FIGURES_REASONS,
  SUPPLIER_FIGURES_REASON_LABEL_KEYS,
  supplierFiguresCall,
  supplierFiguresErrorMessage,
  targetBaseAfter,
  toNumber,
  typedFigures,
  type SupplierFiguresFormValues,
  type SupplierTransferCandidate,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import {
  fetchSupplierTransferCandidates,
  setCardMonthSupplierFigures,
} from '@/lib/supplierInvoicesData'

type Errors = FieldErrors<SupplierFiguresFormValues>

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
    has_additional: hasAdditional(figures),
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
    setValues(initialValues(row))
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
      const client = days
        ? toNumber(candidate.days)
        : toNumber(candidate.hours)
      return {
        value: candidateValue(candidate),
        label: [candidate.equipment_code, candidate.equipment_plate_number]
          .filter(Boolean)
          .join(' - '),
        description: [
          candidate.equipment_type,
          candidate.owned ? t('supplierFigTargetOwned') : candidate.party_name,
          client !== null
            ? t('supplierFigClientShort').replace('{value}', formatFigure(client))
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

  if (!row || !values || !figures) return null

  const set = <K extends keyof SupplierFiguresFormValues>(
    key: K,
    value: SupplierFiguresFormValues[K],
  ) => {
    setValues((current) => (current ? { ...current, [key]: value } : current))
    setErrors((current) => ({ ...current, [key]: undefined }))
    setFormError(null)
  }

  const moved = movedParts(values)
  const movedTotal = moved.base + moved.additional
  const quantityKey: TranslationKey = days ? 'supplierFigDays' : 'supplierFigHours'
  const clientKey: TranslationKey = days
    ? 'supplierFigClientDays'
    : 'supplierFigClientHours'

  // «تروح 20 ساعة الى U091 وتصير ساعات المورد عندها 325».
  let transferLine: string | undefined
  if (values.reason === 'other_unit' && target && !target.blocked_reason && movedTotal > 0) {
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
      transferLine +=
        t('supplierFigTransferAfter')
          .replace('{figure}', t(quantityKey))
          .replace('{value}', formatFigure(after))
  }

  const submit = async () => {
    const checked: SupplierFiguresFormValues = {
      ...values,
      target_blocked:
        target?.blocked_reason
          ? CANDIDATE_BLOCKED_LABEL_KEYS[target.blocked_reason]
          : null,
    }
    const found = validateWithSchema(supplierFiguresFormSchema, checked)
    setErrors(found)
    const first = firstErrorField(found, [
      'base',
      'additional',
      'reason',
      'target',
      'note',
    ])
    if (first) {
      rootRef.current
        ?.querySelector<HTMLElement>(`[data-field="${String(first)}"] input, [data-field="${String(first)}"] textarea, [data-field="${String(first)}"] button`)
        ?.focus()
      return
    }
    setSaving(true)
    setFormError(null)
    const result = await setCardMonthSupplierFigures(
      supplierFiguresCall(row.card_month_id, checked),
    )
    setSaving(false)
    if (result.error) {
      const mapped = mapDatabaseErrorToField(
        result.error,
        SUPPLIER_FIGURES_FIELD_RULES,
      )
      if (mapped) setErrors(mapped)
      else setFormError(supplierFiguresErrorMessage(result.error))
      return
    }
    onSaved(result.data)
  }

  const errorText = (key: keyof SupplierFiguresFormValues) =>
    errors[key] ? t(errors[key] as TranslationKey) : undefined

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!saving) onOpenChange(open)
      }}
      title={t(days ? 'supplierFigTitleDays' : 'supplierFigTitle')}
      description={t('supplierFigDesc')}
      footer={
        <>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={saving}
          >
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void submit()}>
            {t('save')}
          </Button>
        </>
      }
    >
      <div ref={rootRef} className="flex flex-col gap-4">
        {formError && (
          <Notice tone="danger" size="compact">
            {t(formError)}
          </Notice>
        )}
        <DescriptionList
          dense
          items={[
            {
              key: 'unit',
              icon: <Truck size={16} aria-hidden="true" />,
              label: t('supplierFigUnit'),
              value: row.equipment_code ?? '—',
              dir: 'ltr',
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
              value: monthNumbers(row.month),
              dir: 'ltr',
            },
          ]}
        />

        <div className="grid grid-cols-2 gap-3">
          <Field label={t(clientKey)} hint={t('supplierFigClientHint')}>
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
            <Field
              label={t(quantityKey)}
              hint={t('supplierFigSupplierHint')}
              error={errorText('base')}
            >
              {(control) => (
                <Input
                  {...control}
                  value={values.base}
                  inputMode="decimal"
                  dir="ltr"
                  className="text-end tabular-nums"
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
                  hint={t('supplierFigSupplierHint')}
                  error={errorText('additional')}
                >
                  {(control) => (
                    <Input
                      {...control}
                      value={values.additional}
                      inputMode="decimal"
                      dir="ltr"
                      className="text-end tabular-nums"
                      onChange={(event) => set('additional', event.target.value)}
                    />
                  )}
                </Field>
              </div>
            </>
          )}
        </div>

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

        {values.reason === 'other_unit' && (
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
          <Field
            label={
              <>
                {t('supplierFigNote')}{' '}
                <span className="text-xs font-normal text-muted">
                  ({t('optional')})
                </span>
              </>
            }
            hint={t('supplierFigNoteHint')}
            error={errorText('note')}
          >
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

        {values.reason === 'fine' && (
          <Notice tone="info" size="compact">
            {t('supplierFigNoticeFine')}
          </Notice>
        )}
        {values.reason === 'other_unit' && (
          <Notice tone="info" size="compact">
            {t('supplierFigNoticeOtherUnit')}
          </Notice>
        )}
      </div>
    </Dialog>
  )
}
