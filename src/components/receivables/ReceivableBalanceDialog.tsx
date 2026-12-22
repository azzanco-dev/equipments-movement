import { useEffect, useRef, useState } from 'react'
import { Plus, Trash2 } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Button,
  DatePicker,
  Dialog,
  Field,
  IconButton,
  Input,
  Notice,
  Spinner,
  Textarea,
  cn,
  useConfirm,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  receivableBalanceLineSchema,
  receivableBalanceSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  amountOf,
  amountText,
  parseReceivableAmount,
  RECEIVABLE_BALANCE_LINES_MAX,
  RECEIVABLE_NOTE_MAX,
  RECEIVABLE_NUMBER_MAX,
  receivableErrorField,
  receivableErrorMessage,
  receivableFileError,
  round2,
} from '@/lib/receivables'
import {
  clearReceivableFile,
  deleteReceivableOpeningBalance,
  fetchReceivableOpeningBalance,
  saveReceivableOpeningBalance,
  uploadReceivableFile,
  type ReceivableOpeningBalance,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  AmountInput,
  DialogMessage,
  NO_WORK_MONTH,
  ReceivableClientSelect,
  ReceivableProjectSelect,
  WorkMonthSelect,
  type NamedPick,
} from './dialogParts'

interface Values {
  company_id: string
  project_id: string
  balance_date: string
  amount: string
  note: string
}

/** One invoice listed under the balance, as typed. */
interface Line {
  key: string
  id: string | null
  invoice_number: string
  issue_date: string
  work_month: string
  total: string
  /** What posted payments cover: such a line cannot be removed. */
  paid: number
  numberError?: TranslationKey
  totalError?: TranslationKey
}

const FIELD_ORDER: readonly (keyof Values)[] = [
  'company_id',
  'balance_date',
  'amount',
  'note',
]

const FIELD_OF_TOKEN: Readonly<Record<string, keyof Values>> = {
  invalid_company: 'company_id',
  invalid_project: 'project_id',
  invalid_balance_date: 'balance_date',
  invalid_amount: 'amount',
  breakdown_exceeds_balance: 'amount',
  receivable_below_paid: 'amount',
  invalid_note: 'note',
}

let lineSeq = 0
const newKey = () => `line-${(lineSeq += 1)}`

/**
 * «رصيد افتتاحي» (`receivables.manage`, the Figma dialog `589:31873`): ONE
 * balance per client + project, and one «بدون مشروع» per client (the
 * project left empty; owner «الخيار الثاني»). Picking a client + project
 * that already has one loads it for editing (owner «واحد»). Invoices may be
 * listed under it («تفصيل الرصيد»: number, date, work month, amount); the
 * rest is «غير مفصل», paid through «من الرصيد». Saved as a whole through
 * `save_receivable_opening_balance`; a picked file is uploaded after.
 */
export function ReceivableBalanceDialog({
  open,
  onOpenChange,
  fixed,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The client and project of the page it opens from (project null =
   *  «بدون مشروع»). */
  fixed?: { client: NamedPick; project: NamedPick } | null
  onSaved: (message: TranslationKey) => void
}) {
  const { t } = useI18n()
  const { confirm, confirmDialog } = useConfirm()
  const [client, setClient] = useState<NamedPick>(null)
  const [project, setProject] = useState<NamedPick>(null)
  const [existing, setExisting] = useState<ReceivableOpeningBalance | null>(null)
  const [looking, setLooking] = useState(false)
  const [lookError, setLookError] = useState(false)
  const [values, setValues] = useState<Values>(emptyValues)
  const [lines, setLines] = useState<Line[]>([])
  const [file, setFile] = useState<File | null>(null)
  const [removeStored, setRemoveStored] = useState(false)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const lookup = useRef(0)

  /** Loads the balance of a client + project into the form, if any. */
  const look = async (companyId: string, projectId: string | null) => {
    const ticket = (lookup.current += 1)
    setLooking(true)
    setLookError(false)
    try {
      const found = await fetchReceivableOpeningBalance(companyId, projectId)
      if (ticket !== lookup.current) return
      setExisting(found)
      if (found) {
        setValues({
          company_id: found.company_id,
          project_id: found.project_id ?? '',
          balance_date: found.balance_date,
          amount: amountText(amountOf(found.amount)),
          note: found.note ?? '',
        })
        setLines(
          found.lines.map((line) => ({
            key: newKey(),
            id: line.id,
            invoice_number: line.invoice_number ?? '',
            issue_date: line.issue_date,
            work_month: line.work_month_from ?? NO_WORK_MONTH,
            total: amountText(amountOf(line.total)),
            paid: amountOf(line.paid),
          })),
        )
      } else {
        setValues((current) => ({
          ...emptyValues(),
          company_id: current.company_id,
          project_id: current.project_id,
        }))
        setLines([])
      }
      setFile(null)
      setRemoveStored(false)
    } catch {
      if (ticket === lookup.current) setLookError(true)
    }
    if (ticket === lookup.current) setLooking(false)
  }

  useEffect(() => {
    if (!open) return
    lookup.current += 1
    setClient(fixed?.client ?? null)
    setProject(fixed?.project ?? null)
    setExisting(null)
    setLooking(false)
    setLookError(false)
    setValues({
      ...emptyValues(),
      company_id: fixed?.client?.value ?? '',
      project_id: fixed?.project?.value ?? '',
    })
    setLines([])
    setFile(null)
    setRemoveStored(false)
    setFileError(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
    if (fixed?.client)
      void look(fixed.client.value, fixed.project?.value ?? null)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const set = (field: keyof Values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }
  const setLine = (key: string, patch: Partial<Line>) =>
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    )

  const amount = parseReceivableAmount(values.amount)
  const listed = round2(
    lines.reduce((sum, line) => {
      const value = parseReceivableAmount(line.total)
      return sum + (value !== null && !Number.isNaN(value) ? value : 0)
    }, 0),
  )
  const unlisted =
    amount !== null && !Number.isNaN(amount) ? round2(amount - listed) : null

  const stored =
    existing?.file_path && !removeStored && existing.file_name
      ? { name: existing.file_name, size: existing.file_size }
      : null

  const save = async () => {
    if (saving || looking) return
    setMessage(null)
    const found = validateWithSchema<Values>(receivableBalanceSchema, values)
    const checked = lines.map((line) => {
      const lineErrors = validateWithSchema(receivableBalanceLineSchema, line)
      return {
        ...line,
        numberError: lineErrors.invoice_number,
        totalError: lineErrors.total,
      }
    })
    const numbers = new Set<string>()
    for (const line of checked) {
      const number = line.invoice_number.trim().toUpperCase()
      if (number && numbers.has(number) && !line.numberError)
        line.numberError = 'rcvErrDuplicateNumber'
      numbers.add(number)
    }
    setLines(checked)
    if (!found.amount && unlisted !== null && unlisted < 0)
      found.amount = 'rcvErrBreakdownAbove'
    const pickedError = file ? receivableFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`rcv-balance-${first}`))
      return
    }
    const badLine = checked.find((line) => line.numberError || line.totalError)
    if (badLine) {
      requestAnimationFrame(() =>
        focusFieldControl(
          `rcv-balance-line-${badLine.key}-${badLine.numberError ? 'number' : 'total'}`,
        ),
      )
      return
    }
    if (pickedError || amount === null) return

    setSaving(true)
    const result = await saveReceivableOpeningBalance({
      id: existing?.id ?? null,
      companyId: values.company_id,
      projectId: values.project_id || null,
      balanceDate: values.balance_date,
      amount,
      note: values.note.trim() || null,
      lines: checked.map((line) => ({
        id: line.id,
        invoice_number: line.invoice_number.trim(),
        issue_date: line.issue_date || null,
        work_month: line.work_month === NO_WORK_MONTH ? null : line.work_month,
        total: parseReceivableAmount(line.total) ?? 0,
      })),
    })
    if (result.error) {
      setSaving(false)
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      const key = receivableErrorMessage(result.error)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-balance-${field}`))
      } else setMessage(key)
      return
    }
    try {
      if (file) await uploadReceivableFile('balance', result.data, file)
      else if (removeStored && existing?.file_path) {
        const cleared = await clearReceivableFile('balance', result.data)
        if (cleared.error) throw cleared.error
      }
    } catch {
      setSaving(false)
      onSaved('rcvSavedFileFailed')
      return
    }
    setSaving(false)
    onSaved(existing ? 'rcvBalanceUpdated' : 'rcvBalanceAdded')
  }

  const remove = async () => {
    if (!existing || saving) return
    const sure = await confirm({
      title: t('rcvDeleteBalanceTitle'),
      description: t('rcvDeleteBalanceBody'),
      confirmLabel: t('rcvDeleteBalanceAction'),
      tone: 'danger',
    })
    if (!sure) return
    setSaving(true)
    const result = await deleteReceivableOpeningBalance(existing.id)
    setSaving(false)
    if (result.error) {
      setMessage(receivableErrorMessage(result.error, 'rcvErrDeleteFailed'))
      return
    }
    onSaved('rcvBalanceDeleted')
  }

  const today = saudiDateKey()
  const control = (field: keyof Values) => ({
    name: `rcv-balance-${field}`,
    error: errors[field] ? t(errors[field]) : undefined,
  })
  const busy = saving || looking

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && saving) return
          onOpenChange(next)
        }}
        title={existing ? t('rcvEditBalanceTitle') : t('rcvAddBalanceTitle')}
        size="lg"
        footer={
          <>
            {existing && (
              <Button
                variant="danger"
                className="me-auto"
                icon={<Trash2 size={16} aria-hidden="true" />}
                disabled={busy}
                onClick={() => void remove()}
              >
                {t('rcvDeleteBalanceAction')}
              </Button>
            )}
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
              disabled={looking || lookError}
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
            <Notice tone="danger" size="compact">
              {t('rcvErrBalanceLoad')}
            </Notice>
          )}
          {existing && !fixed && (
            <Notice tone="info" size="compact">
              {t('rcvBalanceExistsNotice')}
            </Notice>
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('rcvClient')} required {...control('company_id')}>
              {(props) => (
                <ReceivableClientSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={busy || Boolean(fixed)}
                  value={client}
                  onChange={(next) => {
                    setClient(next)
                    setProject(null)
                    setExisting(null)
                    setValues({
                      ...emptyValues(),
                      company_id: next?.value ?? '',
                    })
                    setLines([])
                    setErrors({})
                    if (next) void look(next.value, null)
                  }}
                />
              )}
            </Field>
            <Field label={t('rcvProject')} {...control('project_id')}>
              {(props) => (
                <ReceivableProjectSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={busy || Boolean(fixed)}
                  companyId={client?.value ?? null}
                  value={project}
                  placeholder={t('rcvNoProject')}
                  onChange={(next) => {
                    setProject(next)
                    set('project_id', next?.value ?? '')
                    if (client) void look(client.value, next?.value ?? null)
                  }}
                />
              )}
            </Field>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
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
            <Field label={t('rcvBalanceAmount')} required {...control('amount')}>
              {(props) => (
                <AmountInput
                  {...props}
                  value={values.amount}
                  disabled={busy}
                  onChange={(value) => set('amount', value)}
                />
              )}
            </Field>
          </div>

          <section className="space-y-2" aria-label={t('rcvBreakdown')}>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">{t('rcvBreakdown')}</h3>
              {looking && <Spinner size="sm" />}
            </div>
            {lines.length > 0 && (
              <ul className="space-y-2">
                {lines.map((line) => (
                  <li
                    key={line.key}
                    className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[1.2fr_1fr_1fr_1fr_auto] sm:items-start"
                  >
                    <Field
                      label={t('rcvInvoiceNumber')}
                      required
                      name={`rcv-balance-line-${line.key}-number`}
                      error={line.numberError ? t(line.numberError) : undefined}
                    >
                      {(props) => (
                        <Input
                          {...props}
                          dir="auto"
                          value={line.invoice_number}
                          maxLength={RECEIVABLE_NUMBER_MAX + 10}
                          disabled={busy}
                          onChange={(event) =>
                            setLine(line.key, {
                              invoice_number: event.target.value,
                              numberError: undefined,
                            })
                          }
                        />
                      )}
                    </Field>
                    <Field
                      label={t('rcvIssueDate')}
                      name={`rcv-balance-line-${line.key}-date`}
                    >
                      {(props) => (
                        <DatePicker
                          id={props.id}
                          value={line.issue_date}
                          max={today}
                          disabled={busy}
                          onChange={(value) => setLine(line.key, { issue_date: value })}
                        />
                      )}
                    </Field>
                    <Field
                      label={t('rcvWorkMonth')}
                      name={`rcv-balance-line-${line.key}-month`}
                    >
                      {(props) => (
                        <WorkMonthSelect
                          id={props.id}
                          value={line.work_month}
                          disabled={busy}
                          onChange={(value) => setLine(line.key, { work_month: value })}
                        />
                      )}
                    </Field>
                    <Field
                      label={t('rcvAmount')}
                      required
                      name={`rcv-balance-line-${line.key}-total`}
                      error={line.totalError ? t(line.totalError) : undefined}
                    >
                      {(props) => (
                        <AmountInput
                          {...props}
                          value={line.total}
                          disabled={busy}
                          onChange={(value) =>
                            setLine(line.key, { total: value, totalError: undefined })
                          }
                        />
                      )}
                    </Field>
                    <IconButton
                      className="sm:mt-6"
                      variant="ghost"
                      label={t('rcvRemoveLine')}
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      disabled={busy || line.paid > 0}
                      title={line.paid > 0 ? t('rcvLinePaid') : undefined}
                      onClick={() =>
                        setLines((current) =>
                          current.filter((other) => other.key !== line.key),
                        )
                      }
                    />
                  </li>
                ))}
              </ul>
            )}
            <Button
              variant="outline"
              size="sm"
              icon={<Plus size={14} aria-hidden="true" />}
              disabled={busy || lines.length >= RECEIVABLE_BALANCE_LINES_MAX}
              onClick={() =>
                setLines((current) => [
                  ...current,
                  {
                    key: newKey(),
                    id: null,
                    invoice_number: '',
                    issue_date: '',
                    work_month: NO_WORK_MONTH,
                    total: '',
                    paid: 0,
                  },
                ])
              }
            >
              {t('rcvAddLine')}
            </Button>
            <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface p-3 text-sm">
              <div>
                <dt className="text-xs text-muted">{t('rcvBalanceAmount')}</dt>
                <dd className="font-semibold">
                  {amount !== null && !Number.isNaN(amount) ? (
                    <Price value={amount} />
                  ) : (
                    '—'
                  )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t('rcvListed')}</dt>
                <dd className="font-semibold">
                  <Price value={listed} />
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted">{t('rcvUnlisted')}</dt>
                <dd
                  className={cn(
                    'font-semibold',
                    unlisted !== null && unlisted < 0 && 'text-danger',
                  )}
                >
                  {unlisted === null ? '—' : <Price value={unlisted} />}
                </dd>
              </div>
            </dl>
          </section>

          <Field
            label={t('rcvBalanceFile')}
            name="rcv-balance-file"
            error={fileError ? t(fileError) : undefined}
          >
            {(props) => (
              <SalesInvoiceFileField
                id={props.id}
                file={file}
                stored={stored}
                invalid={props.invalid}
                disabled={busy}
                onPick={(picked) => {
                  setFile(picked)
                  setFileError(receivableFileError(picked))
                }}
                onRemove={() => {
                  if (file) setFile(null)
                  else setRemoveStored(true)
                  setFileError(null)
                }}
              />
            )}
          </Field>
          <Field label={t('rcvNote')} {...control('note')}>
            {(props) => (
              <Textarea
                {...props}
                rows={2}
                value={values.note}
                maxLength={RECEIVABLE_NOTE_MAX + 10}
                disabled={busy}
                onChange={(event) => set('note', event.target.value)}
              />
            )}
          </Field>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  )
}

function emptyValues(): Values {
  return {
    company_id: '',
    project_id: '',
    balance_date: '',
    amount: '',
    note: '',
  }
}
