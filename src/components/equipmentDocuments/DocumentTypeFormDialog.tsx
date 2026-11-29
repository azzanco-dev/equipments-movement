import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertCircle } from 'lucide-react'
import { RadioGroup as RadixRadioGroup } from 'radix-ui'
import {
  Button,
  Dialog,
  Field,
  Input,
  MultiSelect,
  Notice,
  RadioGroup,
  RadioGroupItem,
  Select,
  cn,
  useConfirm,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  DOCUMENT_CONDITIONS,
  DOCUMENT_CONDITION_KEYS,
  DOCUMENT_EXPIRIES,
  DOCUMENT_EXPIRY_KEYS,
  DOCUMENT_REQUIREMENTS,
  DOCUMENT_REQUIREMENT_HINT_KEYS,
  DOCUMENT_REQUIREMENT_KEYS,
  DOCUMENT_TYPE_NAME_MAX,
  type DocumentCondition,
  type DocumentExpiry,
  type DocumentRequirement,
  type EquipmentCategory,
  type EquipmentDocumentType,
} from '@/lib/equipmentDocuments'
import {
  equipmentDocumentMessageKey,
  saveDocumentType,
} from '@/lib/equipmentDocumentsData'
import {
  documentTypeFormSchema,
  focusFirstError,
  hasErrors,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'

/** The values of the «نوع مستند» form (`condition` '' = none chosen). */
export interface DocumentTypeFormValues {
  name: string
  requirement: DocumentRequirement
  categoryIds: string[]
  condition: string
  expiry: DocumentExpiry
}

const FIELD_ORDER: readonly (keyof DocumentTypeFormValues)[] = [
  'name',
  'requirement',
  'categoryIds',
  'condition',
  'expiry',
]

const EMPTY_FORM: DocumentTypeFormValues = {
  name: '',
  requirement: 'all',
  categoryIds: [],
  condition: '',
  expiry: 'required',
}

/** True when the requirement is read against a list of categories. */
export function usesCategories(requirement: DocumentRequirement): boolean {
  return requirement === 'categories' || requirement === 'all_except_categories'
}

/** The form values of a stored type (or of a new one). */
export function documentTypeFormValues(
  type: EquipmentDocumentType | null,
): DocumentTypeFormValues {
  if (!type) return EMPTY_FORM
  return {
    name: type.name,
    requirement: type.requirement,
    categoryIds: usesCategories(type.requirement) ? [...type.category_ids] : [],
    condition: type.requirement === 'condition' ? (type.condition ?? '') : '',
    expiry: type.expiry,
  }
}

/** The field a refused save points at (null = a message for the form). */
export function documentTypeErrorField(
  key: TranslationKey,
): keyof DocumentTypeFormValues | null {
  switch (key) {
    case 'eqDocTypeErrDuplicate':
    case 'eqDocTypeErrName':
      return 'name'
    case 'eqDocTypeErrCategories':
    case 'eqDocTypeErrCategory':
      return 'categoryIds'
    case 'eqDocTypeErrCondition':
      return 'condition'
    default:
      return null
  }
}

/** What will be sent: the categories and the condition only where they count. */
function comparable(values: DocumentTypeFormValues) {
  return JSON.stringify({
    name: values.name.trim(),
    requirement: values.requirement,
    categoryIds: usesCategories(values.requirement)
      ? [...values.categoryIds].sort()
      : [],
    condition: values.requirement === 'condition' ? values.condition : '',
    expiry: values.expiry,
  })
}

/**
 * «اضافة نوع مستند» / «تعديل نوع مستند» (Settings › «انواع المستندات»,
 * migration 0216; the design approved in Figma): the name, «مطلوب لـ» as
 * five radio cards — with the categories under «تصنيفات معينة» / «كل المعدات
 * ما عدا تصنيفات» and the condition under «حسب شرط» — and the expiry rule.
 * Saved in ONE save_equipment_document_type call; a refusal shows its own
 * message on its field. Editing a type keeps its order.
 */
export function DocumentTypeFormDialog({
  open,
  onOpenChange,
  type,
  categories,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The type to edit; null adds a new one. */
  type: EquipmentDocumentType | null
  categories: readonly EquipmentCategory[]
  /** After a save; `created` tells a new type from an edit. */
  onSaved: (created: boolean) => void
}) {
  const { t } = useI18n()
  const [form, setForm] = useState<DocumentTypeFormValues>(EMPTY_FORM)
  const [initial, setInitial] = useState<DocumentTypeFormValues>(EMPTY_FORM)
  const [errors, setErrors] = useState<FieldErrors<DocumentTypeFormValues>>({})
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)
  const { confirm, confirmDialog } = useConfirm()

  useEffect(() => {
    if (!open) return
    const values = documentTypeFormValues(type)
    setForm(values)
    setInitial(values)
    setErrors({})
    setFormError(null)
    setSaving(false)
    // The type is read only when the dialog opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const changed = comparable(form) !== comparable(initial)

  const update = (patch: Partial<DocumentTypeFormValues>) => {
    setForm((current) => ({ ...current, ...patch }))
    setErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch) as (keyof DocumentTypeFormValues)[])
        delete next[key]
      if ('requirement' in patch) {
        delete next.categoryIds
        delete next.condition
      }
      return next
    })
    setFormError(null)
  }

  const categoryOptions = useMemo(
    () =>
      categories.map((category) => ({
        value: category.id,
        // English in both languages (owner 2026-11-29)
        label: category.name_en,
      })),
    [categories],
  )
  const conditionOptions = DOCUMENT_CONDITIONS.map((condition) => ({
    value: condition,
    label: t(DOCUMENT_CONDITION_KEYS[condition]),
  }))

  async function requestClose() {
    if (saving) return
    if (
      type &&
      changed &&
      !(await confirm({
        title: t('unsavedChanges'),
        description: t('dialogDescUnsavedChanges'),
        tone: 'danger',
      }))
    )
      return
    onOpenChange(false)
  }

  async function save() {
    if (saving) return
    const invalid = validateWithSchema<DocumentTypeFormValues>(
      documentTypeFormSchema,
      form,
    )
    if (hasErrors(invalid)) {
      setErrors(invalid)
      focusFirstError(invalid, FIELD_ORDER, { root: formRef.current })
      return
    }
    setSaving(true)
    setFormError(null)
    try {
      await saveDocumentType({
        id: type?.id ?? null,
        name: form.name,
        requirement: form.requirement,
        condition:
          form.requirement === 'condition'
            ? (form.condition as DocumentCondition)
            : null,
        expiry: form.expiry,
        categoryIds: usesCategories(form.requirement) ? form.categoryIds : [],
        position: type?.position ?? null,
      })
    } catch (error) {
      setSaving(false)
      const key = equipmentDocumentMessageKey(error, 'eqDocTypeErrGeneric')
      const field = documentTypeErrorField(key)
      if (field) {
        const next = { [field]: key } as FieldErrors<DocumentTypeFormValues>
        setErrors(next)
        focusFirstError(next, FIELD_ORDER, { root: formRef.current })
      } else setFormError(key)
      return
    }
    setSaving(false)
    onSaved(!type)
  }

  const fieldError = (field: keyof DocumentTypeFormValues) =>
    errors[field] ? t(errors[field]) : undefined

  // The control that follows the chosen card: the categories or the condition.
  const followUp = (requirement: DocumentRequirement): ReactNode => {
    if (requirement !== form.requirement) return null
    if (usesCategories(requirement))
      return (
        <InlineField name="categoryIds" error={fieldError('categoryIds')}>
          {(describedBy) => (
            <MultiSelect
              options={categoryOptions}
              value={form.categoryIds}
              onValueChange={(categoryIds) => update({ categoryIds })}
              allLabel={t('docTypeCategoriesPlaceholder')}
              summaryLabel={(count) =>
                t('docTypeCategoriesCount').replace('{count}', String(count))
              }
              chips
              rowToggle
              heading={t('docTypeCategoriesLabel')}
              invalid={!!errors.categoryIds}
              aria-label={t('docTypeCategoriesLabel')}
              aria-describedby={describedBy}
            />
          )}
        </InlineField>
      )
    if (requirement === 'condition')
      return (
        <InlineField name="condition" error={fieldError('condition')}>
          {(describedBy) => (
            <Select
              options={conditionOptions}
              value={form.condition || undefined}
              onValueChange={(condition) => update({ condition })}
              placeholder={t('docTypeConditionPlaceholder')}
              invalid={!!errors.condition}
              aria-label={t('docTypeConditionLabel')}
              aria-describedby={describedBy}
            />
          )}
        </InlineField>
      )
    return null
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) onOpenChange(true)
          else void requestClose()
        }}
        title={type ? t('docTypeEditTitle') : t('docTypeNewTitle')}
        size="md"
        footer={
          <>
            <Button
              variant="outline"
              disabled={saving}
              onClick={() => void requestClose()}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={saving}
              disabled={!!type && !changed}
              onClick={save}
            >
              {t('save')}
            </Button>
          </>
        }
      >
        <div ref={formRef} className="space-y-5">
          {formError && (
            <Notice tone="danger" size="compact">
              {t(formError)}
            </Notice>
          )}
          <Field
            label={t('docTypeNameLabel')}
            name="name"
            required
            error={fieldError('name')}
          >
            {(control) => (
              <Input
                {...control}
                maxLength={DOCUMENT_TYPE_NAME_MAX}
                autoComplete="off"
                value={form.name}
                onChange={(event) => update({ name: event.target.value })}
              />
            )}
          </Field>

          <div data-field="requirement">
            <p id="doc-type-requirement" className="label">
              {t('docTypeRequiredForLabel')}
            </p>
            <RadixRadioGroup.Root
              aria-labelledby="doc-type-requirement"
              value={form.requirement}
              onValueChange={(value) =>
                update({ requirement: value as DocumentRequirement })
              }
              className="flex flex-col gap-2"
            >
              {DOCUMENT_REQUIREMENTS.map((requirement) => (
                <div key={requirement} className="space-y-2">
                  <RequirementCard
                    value={requirement}
                    title={t(DOCUMENT_REQUIREMENT_KEYS[requirement])}
                    hint={t(DOCUMENT_REQUIREMENT_HINT_KEYS[requirement])}
                  />
                  {followUp(requirement)}
                </div>
              ))}
            </RadixRadioGroup.Root>
          </div>

          <Field
            label={t('docTypeExpiryLabel')}
            name="expiry"
            hint={
              form.expiry === 'optional'
                ? t('docTypeExpiryOptionalHint')
                : undefined
            }
          >
            {(control) => (
              <RadioGroup
                aria-describedby={control['aria-describedby']}
                value={form.expiry}
                onValueChange={(value) =>
                  update({ expiry: value as DocumentExpiry })
                }
                className="flex-row flex-wrap gap-x-6 gap-y-0"
              >
                {DOCUMENT_EXPIRIES.map((expiry) => (
                  <RadioGroupItem
                    key={expiry}
                    value={expiry}
                    label={t(DOCUMENT_EXPIRY_KEYS[expiry])}
                  />
                ))}
              </RadioGroup>
            )}
          </Field>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  )
}

/**
 * One choice of «مطلوب لـ»: the whole card is the radio (arrow keys, focus and
 * screen readers as a plain radio list); the chosen card has a primary border
 * on a light surface.
 */
function RequirementCard({
  value,
  title,
  hint,
}: {
  value: DocumentRequirement
  title: ReactNode
  hint: ReactNode
}) {
  return (
    <RadixRadioGroup.Item
      value={value}
      className={cn(
        'group flex w-full items-center gap-3 rounded-lg border bg-bg px-3 py-2.5 text-start transition-colors',
        'hover:bg-surface-hover',
        'data-[state=checked]:border-[1.5px] data-[state=checked]:border-primary data-[state=checked]:bg-surface',
      )}
    >
      <span
        aria-hidden="true"
        className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full border bg-bg group-data-[state=checked]:border-primary"
      >
        <RadixRadioGroup.Indicator className="h-2.5 w-2.5 rounded-full bg-primary" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-muted">{hint}</span>
      </span>
    </RadixRadioGroup.Item>
  )
}

/** A control under a card: no label of its own, its error under it. */
function InlineField({
  name,
  error,
  children,
}: {
  name: string
  error?: string
  children: (describedBy: string | undefined) => ReactNode
}) {
  const errorId = error ? `doc-type-${name}-error` : undefined
  return (
    <div data-field={name} className="min-w-0">
      {children(errorId)}
      {error ? (
        <p
          id={errorId}
          className="mt-1 flex items-center gap-1 text-xs text-danger"
        >
          <AlertCircle size={13} aria-hidden="true" className="shrink-0" />
          {error}
        </p>
      ) : null}
    </div>
  )
}
