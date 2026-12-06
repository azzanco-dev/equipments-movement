import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { namedRelationFilter } from '@/components/data-list/relationFilters'
import { RentalContractFields } from '@/components/sales/RentalContractFields'
import { Button, Dialog, Field, Notice, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  clearFieldErrors,
  focusFirstError,
  hasErrors,
  mapDatabaseErrorToField,
  rentalContractFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  EMPTY_RENTAL_CONTRACT_FORM,
  RENTAL_CONTRACT_FIELD_ORDER,
  type RentalContractFormValues,
} from '@/lib/rentalContracts'
import {
  RENTAL_CONTRACT_FIELD_RULES,
  clientPoErrorOutcome,
} from '@/lib/sales'
import { createRentalContract } from '@/lib/salesData'
import { saudiDateKey } from '@/lib/saudiTime'

interface CreateForm extends RentalContractFormValues {
  company_id: string
  project_id: string
}

const FIELD_ORDER: readonly (keyof CreateForm)[] = [
  'company_id',
  'project_id',
  ...RENTAL_CONTRACT_FIELD_ORDER,
]

/**
 * «عقد تاجير جديد» from «حسب العقود»: the company and the project (searched
 * on the server), then the shared contract fields. NO units here: they are
 * linked from «حسب المعدات» or from the contract page. Saved through
 * `createRentalContract`; on success a toast and `onCreated(id)`.
 */
export function CreateRentalContractDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onCreated: (contractId: string) => void
}) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const [values, setValues] = useState<RentalContractFormValues>(
    EMPTY_RENTAL_CONTRACT_FORM,
  )
  const [company, setCompany] = useState<AsyncSearchSelectOption | null>(null)
  const [project, setProject] = useState<AsyncSearchSelectOption | null>(null)
  const [errors, setErrors] = useState<FieldErrors<CreateForm>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const bodyRef = useRef<HTMLDivElement>(null)

  const loadCompanies = useMemo(
    () => namedRelationFilter('companies', lang).loadOptions,
    [lang],
  )
  const loadProjects = useMemo(
    () => namedRelationFilter('projects', lang).loadOptions,
    [lang],
  )

  useEffect(() => {
    if (!open) return
    setValues({ ...EMPTY_RENTAL_CONTRACT_FORM, start_date: saudiDateKey() })
    setCompany(null)
    setProject(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open])

  const update = (patch: Partial<RentalContractFormValues>) => {
    setValues((current) => ({ ...current, ...patch }))
    setErrors((current) =>
      clearFieldErrors(
        current,
        Object.keys(patch) as (keyof RentalContractFormValues)[],
      ),
    )
  }

  const save = async () => {
    const invalid: FieldErrors<CreateForm> = {
      ...validateWithSchema(rentalContractFormSchema, values),
    }
    if (!company) invalid.company_id = 'supplierPoCompanyRequired'
    if (!project) invalid.project_id = 'supplierPoProjectRequired'
    if (hasErrors(invalid)) {
      setErrors(invalid)
      setMessage(null)
      focusFirstError(invalid, FIELD_ORDER, { root: bodyRef.current })
      return
    }
    if (!company || !project) return
    setSaving(true)
    setMessage(null)
    const result = await createRentalContract({
      companyId: company.value,
      projectId: project.value,
      values,
    })
    setSaving(false)
    if (!result.error && result.data) {
      toast({ title: t('rentalContractCreated'), tone: 'success' })
      onCreated(result.data)
      return
    }
    const outcome = clientPoErrorOutcome<RentalContractFormValues>(
      result.error,
      (error) => mapDatabaseErrorToField(error, RENTAL_CONTRACT_FIELD_RULES),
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
      open={open}
      onOpenChange={onOpenChange}
      title={t('clientPoNew')}
      description={t('rentalContractCreateDesc')}
      size="md"
      footer={
        <>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={save}>
            {t('clientPoCreate')}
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
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label={t('clientPoCompany')}
            name="company_id"
            required
            error={errors.company_id && t(errors.company_id)}
          >
            {(control) => (
              <AsyncSearchSelect
                {...control}
                value={company?.value ?? ''}
                selectedOption={company}
                placeholder={t('rentalContractCompanyPlaceholder')}
                loadOptions={loadCompanies}
                disabled={saving}
                onChange={(value, option) => {
                  setCompany(value ? option : null)
                  setErrors((current) =>
                    clearFieldErrors(current, ['company_id']),
                  )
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
                value={project?.value ?? ''}
                selectedOption={project}
                placeholder={t('rentalContractProjectPlaceholder')}
                loadOptions={loadProjects}
                disabled={saving}
                onChange={(value, option) => {
                  setProject(value ? option : null)
                  setErrors((current) =>
                    clearFieldErrors(current, ['project_id']),
                  )
                }}
              />
            )}
          </Field>
        </div>
        <RentalContractFields
          values={values}
          errors={errors}
          onChange={update}
          disabled={saving}
        />
      </div>
    </Dialog>
  )
}
