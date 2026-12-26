import { useEffect, useRef, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { SalePrice } from '@/components/sales/SalePrice'
import { Button, Dialog, Field, Input, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  ALLOWANCE_NAME_MAX,
  allowanceAmountText,
  allowanceErrorField,
  cleanAllowanceName,
  parseAllowanceAmount,
  type MonthAllowance,
} from '@/lib/hoursAllowances'
import { fetchAllowanceNames } from '@/lib/hoursAllowancesData'
import {
  allowanceFormSchema,
  focusFieldControl,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'

type AllowanceForm = { name: string; amount: string }

/** The suggestions wait this long after the last key (the selectors' 300 ms). */
const NAMES_DEBOUNCE_MS = 300

/**
 * «اضافة بدل» / «تعديل البدل» of one unit-month (owner 2026-12-26, «اضافة
 * بدل, الاسم والقيمة»): the name, free text with the names used before as
 * suggestions (server side, at most 20), and the amount typed as it is, the
 * formatted amount as the hint while typing. The container calls the 0296
 * writers and passes back the mapped refusal.
 */
export function HoursAllowanceDialog({
  open,
  onOpenChange,
  code,
  monthText,
  allowance,
  saving,
  error,
  onSave,
  onDelete,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  code: string
  monthText: string
  /** The allowance to edit; null = a new one. */
  allowance: MonthAllowance | null
  saving: boolean
  /** The mapped refusal of the last try. */
  error: TranslationKey | null
  onSave: (input: { name: string; amount: number }) => void
  /** «حذف البدل» (edit only); the container confirms first. */
  onDelete?: (() => void) | null
}) {
  const { t } = useI18n()
  const [values, setValues] = useState<AllowanceForm>({ name: '', amount: '' })
  const [fieldErrors, setFieldErrors] = useState<FieldErrors<AllowanceForm>>({})
  const [names, setNames] = useState<string[]>([])
  const [namesFailed, setNamesFailed] = useState(false)
  const formRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    setValues(
      allowance
        ? { name: allowance.name, amount: allowanceAmountText(allowance.amount) }
        : { name: '', amount: '' },
    )
    setFieldErrors({})
  }, [open, allowance])

  // A refusal of a field shows under it; any other above the form.
  const errorField = error ? allowanceErrorField(error) : null
  useEffect(() => {
    if (error && errorField) setFieldErrors({ [errorField]: error })
  }, [error, errorField])

  // The names used before, filtered by what is typed (server side).
  const search = values.name.trim()
  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      fetchAllowanceNames(search, controller.signal)
        .then((found) => {
          if (controller.signal.aborted) return
          setNames(found)
          setNamesFailed(false)
        })
        .catch(() => {
          if (controller.signal.aborted) return
          setNames([])
          setNamesFailed(true)
        })
    }, NAMES_DEBOUNCE_MS)
    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [open, search])
  const suggestions = names.filter((name) => name !== search)

  const set = (patch: Partial<AllowanceForm>) => {
    setValues((current) => ({ ...current, ...patch }))
    setFieldErrors((current) => {
      const next = { ...current }
      for (const key of Object.keys(patch) as (keyof AllowanceForm)[])
        delete next[key]
      return next
    })
  }

  const submit = () => {
    const errors = validateWithSchema<AllowanceForm>(allowanceFormSchema, values)
    setFieldErrors(errors)
    const first = (['name', 'amount'] as const).find((key) => errors[key])
    if (first) {
      focusFieldControl(first, formRef.current)
      return
    }
    const amount = parseAllowanceAmount(values.amount)
    if (amount === null || Number.isNaN(amount)) return
    onSave({ name: cleanAllowanceName(values.name), amount })
  }

  const typedAmount = parseAllowanceAmount(values.amount)
  const amountHint =
    typedAmount !== null && !Number.isNaN(typedAmount) && typedAmount > 0 ? (
      <SalePrice value={typedAmount} className="font-semibold text-fg" />
    ) : null

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!saving) onOpenChange(next)
      }}
      title={t(allowance ? 'allowanceEditTitle' : 'allowanceAddTitle').replace(
        '{code}',
        code,
      )}
      description={t('allowanceDialogDesc').replace('{month}', monthText)}
      footer={
        <>
          {allowance && onDelete && (
            <Button
              variant="danger"
              className="me-auto"
              icon={<Trash2 size={14} aria-hidden="true" />}
              disabled={saving}
              onClick={onDelete}
            >
              {t('allowanceDelete')}
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {allowance ? t('save') : t('allowanceAdd')}
          </Button>
        </>
      }
    >
      <div
        ref={formRef}
        className="flex flex-col gap-4"
        onKeyDown={(event) => {
          if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
            event.preventDefault()
            submit()
          }
        }}
      >
        {error && !errorField && (
          <Notice tone="danger" size="compact">
            {t(error)}
          </Notice>
        )}
        <Field
          label={t('allowanceName')}
          name="name"
          required
          error={fieldErrors.name ? t(fieldErrors.name) : undefined}
          hint={namesFailed ? t('allowanceNamesError') : undefined}
        >
          {(control) => (
            <Input
              {...control}
              value={values.name}
              maxLength={ALLOWANCE_NAME_MAX}
              autoComplete="off"
              placeholder={t('allowanceNamePlaceholder')}
              onChange={(event) => set({ name: event.target.value })}
            />
          )}
        </Field>
        {suggestions.length > 0 && (
          <div className="-mt-2 flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted">{t('allowanceNamesUsed')}</span>
            {suggestions.map((name) => (
              <Button
                key={name}
                size="sm"
                variant="outline"
                className="max-md:h-10"
                onClick={() => set({ name })}
              >
                {name}
              </Button>
            ))}
          </div>
        )}
        <Field
          label={t('allowanceAmount')}
          name="amount"
          required
          error={fieldErrors.amount ? t(fieldErrors.amount) : undefined}
          hint={amountHint}
        >
          {(control) => (
            <Input
              {...control}
              value={values.amount}
              type="text"
              inputMode="decimal"
              dir="ltr"
              autoComplete="off"
              placeholder="0"
              className="text-start tabular-nums"
              onChange={(event) => set({ amount: event.target.value })}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
