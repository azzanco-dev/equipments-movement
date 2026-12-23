import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import {
  Badge,
  Button,
  DatePicker,
  Dialog,
  Field,
  IconButton,
  Notice,
  Spinner,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  receivableCompanyBalanceLineSchema,
  receivableCompanyBalanceSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import {
  amountOf,
  amountText,
  companySplitSums,
  parseReceivableAmount,
  RECEIVABLE_COMPANY_LINES_MAX,
  receivableErrorField,
  receivableErrorLine,
  receivableErrorMessage,
  round2,
} from '@/lib/receivables'
import {
  fetchReceivableCompanyBalances,
  saveReceivableCompanyBalances,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  AmountInput,
  DialogMessage,
  ReceivableClientSelect,
  ReceivableProjectSelect,
  type NamedPick,
} from './dialogParts'
import { formatAmount } from './parts'

interface Values {
  company_id: string
  balance_date: string
  total: string
}

/** One line: a project (or «بدون مشروع») and its amount. */
interface Line {
  key: string
  /** The company's existing balance on this project, if any: its project
   *  is fixed and it cannot be removed here. */
  id: string | null
  noProject: boolean
  project: NamedPick
  amount: string
  /** The least amount an existing balance may take (0 for a new line). */
  min: number
  projectError?: TranslationKey
  amountError?: TranslationKey
}

const FIELD_ORDER: readonly (keyof Values)[] = ['company_id', 'balance_date', 'total']

const FIELD_OF_TOKEN: Readonly<Record<string, keyof Values>> = {
  invalid_company: 'company_id',
  invalid_balance_date: 'balance_date',
  split_total_mismatch: 'total',
}

/** The tokens of a line's refusal that belong to its project, not its amount. */
const PROJECT_TOKENS = ['duplicate_project', 'receivable_balance_exists', 'invalid_project']

/** «بدون مشروع» in the line schema (a project is required otherwise). */
const NO_PROJECT_MARK = 'none'

let lineSeq = 0
const newKey = () => `company-line-${(lineSeq += 1)}`

/**
 * «رصيد افتتاحي للشركة» (`receivables.manage`, migration 0282; owner
 * 2026-12-23, «سوي النافذة اللي فيها الشركة وتحتها اسطر المشاريع»): the
 * company once, its whole balance and one balance date, then lines of
 * «مشروع + مبلغ» («بدون مشروع» a line too) that must add up to the total
 * before the save. Picking the company loads its existing balances as lines
 * whose AMOUNT may change here (not under `min_amount`: the invoices listed
 * under it and what is paid on it); their project, date, invoices and file
 * stay, and removing one is the «رصيد افتتاحي» dialog's. Saved in one call,
 * `save_receivable_company_balances`, all or nothing.
 */
export function ReceivableCompanyBalanceDialog({
  open,
  onOpenChange,
  fixedClient,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The client of the page it opens from. */
  fixedClient?: NamedPick
  onSaved: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const [client, setClient] = useState<NamedPick>(null)
  const [values, setValues] = useState<Values>(emptyValues)
  const [lines, setLines] = useState<Line[]>([])
  const [looking, setLooking] = useState(false)
  const [lookError, setLookError] = useState(false)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [linesError, setLinesError] = useState<TranslationKey | null>(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const lookup = useRef(0)

  /** Loads the company's existing balances as lines. */
  const look = async (companyId: string) => {
    const ticket = (lookup.current += 1)
    setLooking(true)
    setLookError(false)
    try {
      const found = await fetchReceivableCompanyBalances(companyId)
      if (ticket !== lookup.current) return
      const existing: Line[] = found.map((row) => ({
        key: newKey(),
        id: row.id,
        noProject: row.project_id === null,
        project: row.project_id
          ? {
              value: row.project_id,
              label: localizedName(lang, row.project_name_ar, row.project_name_en) || '—',
            }
          : null,
        amount: amountText(amountOf(row.amount)),
        min: amountOf(row.min_amount),
      }))
      setLines(existing.length > 0 ? existing : [emptyLine(false)])
      const sum = round2(found.reduce((total, row) => total + amountOf(row.amount), 0))
      // The latest date of the existing balances, for the new lines.
      const latest = found.reduce<string>(
        (last, row) => (row.balance_date > last ? row.balance_date : last),
        '',
      )
      setValues((current) => ({
        ...current,
        balance_date: latest || current.balance_date,
        total: found.length > 0 ? amountText(sum) : current.total,
      }))
    } catch {
      if (ticket === lookup.current) {
        setLines([])
        setLookError(true)
      }
    }
    if (ticket === lookup.current) setLooking(false)
  }

  useEffect(() => {
    if (!open) return
    lookup.current += 1
    setClient(fixedClient ?? null)
    setValues({ ...emptyValues(), company_id: fixedClient?.value ?? '' })
    setLines([])
    setLooking(false)
    setLookError(false)
    setErrors({})
    setLinesError(null)
    setMessage(null)
    setSaving(false)
    if (fixedClient) void look(fixedClient.value)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const set = (field: keyof Values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }
  const setLine = (key: string, patch: Partial<Line>) => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    )
    setLinesError(null)
    setErrors((current) => ({ ...current, total: undefined }))
  }

  const sums = companySplitSums(
    values.total,
    lines.map((line) => line.amount),
  )
  const total = parseReceivableAmount(values.total)
  const hasNoProject = lines.some((line) => line.noProject)
  const hasExisting = lines.some((line) => line.id)

  const save = async () => {
    if (saving || looking || lookError) return
    setMessage(null)
    const found = validateWithSchema<Values>(receivableCompanyBalanceSchema, values)
    const seen = new Set<string>()
    const checked = lines.map((line) => {
      const projectId = line.noProject ? NO_PROJECT_MARK : line.project?.value ?? ''
      const lineErrors = validateWithSchema(receivableCompanyBalanceLineSchema, {
        project_id: projectId,
        amount: line.amount,
      })
      let projectError = lineErrors.project_id
      let amountError = lineErrors.amount
      if (!projectError && projectId) {
        if (seen.has(projectId)) projectError = 'rcvErrDuplicateProject'
        seen.add(projectId)
      }
      const value = parseReceivableAmount(line.amount)
      if (!amountError && line.id && value !== null && value < line.min)
        amountError = 'rcvExistingLineMin'
      return { ...line, projectError, amountError }
    })
    setLines(checked)
    let listError: TranslationKey | null = null
    if (checked.length === 0) listError = 'rcvErrSplitNoLines'
    if (!found.total && checked.length > 0 && sums.left !== null && sums.left !== 0)
      found.total = 'rcvErrSplitMismatch'
    setErrors(found)
    setLinesError(listError)
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`rcv-company-${first}`))
      return
    }
    const badLine = checked.find((line) => line.projectError || line.amountError)
    if (badLine) {
      requestAnimationFrame(() =>
        focusFieldControl(
          `rcv-company-line-${badLine.key}-${badLine.projectError ? 'project' : 'amount'}`,
        ),
      )
      return
    }
    if (listError || total === null) return

    setSaving(true)
    const result = await saveReceivableCompanyBalances({
      companyId: values.company_id,
      balanceDate: values.balance_date,
      total,
      lines: checked.map((line) => ({
        project_id: line.noProject ? null : line.project?.value ?? null,
        amount: parseReceivableAmount(line.amount) ?? 0,
      })),
    })
    setSaving(false)
    if (result.error) {
      const key = receivableErrorMessage(result.error)
      const index = receivableErrorLine(result.error)
      const line = index !== null ? checked[index] : undefined
      if (line) {
        const text = [result.error.message, result.error.hint].filter(Boolean).join(' ')
        const onProject = PROJECT_TOKENS.some((token) => text.includes(token))
        setLine(line.key, onProject ? { projectError: key } : { amountError: key })
        requestAnimationFrame(() =>
          focusFieldControl(
            `rcv-company-line-${line.key}-${onProject ? 'project' : 'amount'}`,
          ),
        )
        return
      }
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-company-${field}`))
      } else setMessage(key)
      return
    }
    onSaved('rcvCompanyBalanceSaved')
  }

  const today = saudiDateKey()
  const control = (field: keyof Values) => ({
    name: `rcv-company-${field}`,
    error: errors[field] ? t(errors[field]) : undefined,
  })
  const busy = saving || looking
  const ready = Boolean(client) && !looking && !lookError

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('rcvCompanyBalance')}
      description={t('rcvCompanyBalanceDesc')}
      size="lg"
      footer={
        <>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!ready}
            onClick={() => void save()}
          >
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <DialogMessage message={message} />
        {lookError && (
          <Notice
            tone="danger"
            size="compact"
            action={
              client ? (
                <Button variant="outline" size="sm" onClick={() => void look(client.value)}>
                  {t('retry')}
                </Button>
              ) : undefined
            }
          >
            {t('rcvErrCompanyBalancesLoad')}
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label={t('rcvClient')} required {...control('company_id')}>
            {(props) => (
              <ReceivableClientSelect
                id={props.id}
                invalid={props.invalid}
                disabled={busy || Boolean(fixedClient)}
                value={client}
                onChange={(next) => {
                  setClient(next)
                  setValues({ ...emptyValues(), company_id: next?.value ?? '' })
                  setLines([])
                  setErrors({})
                  setLinesError(null)
                  setLookError(false)
                  lookup.current += 1
                  if (next) void look(next.value)
                }}
              />
            )}
          </Field>
          <Field label={t('rcvBalanceDate')} required {...control('balance_date')}>
            {(props) => (
              <DatePicker
                id={props.id}
                invalid={props.invalid}
                value={values.balance_date}
                max={today}
                disabled={busy}
                onChange={(value) => set('balance_date', value)}
              />
            )}
          </Field>
          <Field label={t('rcvCompanyTotal')} required {...control('total')}>
            {(props) => (
              <AmountInput
                {...props}
                value={values.total}
                disabled={busy}
                onChange={(value) => set('total', value)}
              />
            )}
          </Field>
        </div>

        <section className="space-y-2" aria-label={t('rcvSplitTitle')}>
          <div className="flex items-center justify-between gap-3">
            <h3 className="text-sm font-semibold">{t('rcvSplitTitle')}</h3>
            {looking && <Spinner size="sm" />}
          </div>
          {hasExisting && (
            <Notice tone="info" size="compact">
              {t('rcvExistingLineKept')}
            </Notice>
          )}
          {lines.length > 0 && (
            <ul className="space-y-2">
              {lines.map((line) => (
                <li
                  key={line.key}
                  className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[2fr_1fr_auto] sm:items-start"
                >
                  <Field
                    label={t('rcvProject')}
                    required={!line.noProject && !line.id}
                    name={`rcv-company-line-${line.key}-project`}
                    error={line.projectError ? t(line.projectError) : undefined}
                  >
                    {(props) =>
                      line.id || line.noProject ? (
                        <div
                          id={props.id}
                          className="flex min-h-10 items-center gap-2 rounded-lg border bg-surface px-3 text-sm md:min-h-9"
                        >
                          <span className="truncate font-medium">
                            {line.noProject ? t('rcvNoProject') : line.project?.label}
                          </span>
                          {line.id && (
                            <Badge size="sm" tone="info">
                              {t('rcvExistingBalance')}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <ReceivableProjectSelect
                          id={props.id}
                          invalid={props.invalid}
                          disabled={busy}
                          companyId={client?.value ?? null}
                          value={line.project}
                          onChange={(next) =>
                            setLine(line.key, { project: next, projectError: undefined })
                          }
                        />
                      )
                    }
                  </Field>
                  <Field
                    label={t('rcvAmount')}
                    required
                    name={`rcv-company-line-${line.key}-amount`}
                    error={
                      line.amountError
                        ? t(line.amountError).replace('{amount}', formatAmount(line.min))
                        : undefined
                    }
                  >
                    {(props) => (
                      <AmountInput
                        {...props}
                        value={line.amount}
                        disabled={busy}
                        onChange={(value) =>
                          setLine(line.key, { amount: value, amountError: undefined })
                        }
                      />
                    )}
                  </Field>
                  <IconButton
                    className="sm:mt-6"
                    variant="ghost"
                    label={t('rcvRemoveLine')}
                    icon={<Trash2 size={16} aria-hidden="true" />}
                    disabled={busy || Boolean(line.id)}
                    title={line.id ? t('rcvExistingLineDelete') : undefined}
                    onClick={() =>
                      setLines((current) => current.filter((other) => other.key !== line.key))
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          {linesError && (
            <p className="text-xs text-danger" role="alert">
              {t(linesError)}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={14} aria-hidden="true" />}
              disabled={!ready || busy || lines.length >= RECEIVABLE_COMPANY_LINES_MAX}
              onClick={() => {
                setLines((current) => [...current, emptyLine(false)])
                setLinesError(null)
              }}
            >
              {t('rcvAddProjectLine')}
            </Button>
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={14} aria-hidden="true" />}
              disabled={
                !ready || busy || hasNoProject || lines.length >= RECEIVABLE_COMPANY_LINES_MAX
              }
              onClick={() => {
                setLines((current) => [...current, emptyLine(true)])
                setLinesError(null)
              }}
            >
              {t('rcvAddNoProjectLine')}
            </Button>
          </div>
          <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface p-3 text-sm">
            <div>
              <dt className="text-xs text-muted">{t('rcvCompanyTotal')}</dt>
              <dd className="font-semibold">
                {total !== null && !Number.isNaN(total) ? <Price value={total} /> : '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t('rcvSplitSum')}</dt>
              <dd className="font-semibold">
                <Price value={sums.lines} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t('rcvSplitLeft')}</dt>
              <dd
                className={cn(
                  'font-semibold',
                  sums.left !== null && sums.left < 0 && 'text-danger',
                  sums.left === 0 && 'text-success',
                )}
                aria-live="polite"
              >
                {sums.left === null ? '—' : <Price value={sums.left} />}
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </Dialog>
  )
}

function emptyValues(): Values {
  return { company_id: '', balance_date: '', total: '' }
}

function emptyLine(noProject: boolean): Line {
  return { key: newKey(), id: null, noProject, project: null, amount: '', min: 0 }
}
