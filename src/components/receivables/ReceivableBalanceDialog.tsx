import { useEffect, useRef, useState } from 'react'
import { ChevronDown, Plus, Trash2 } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Badge,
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
  receivableCompanyBalanceLineSchema,
  receivableCompanyBalanceSchema,
  receivableCompanyTotalSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import { gridKeyDownCapture } from '@/lib/gridNav'
import { localizedName } from '@/lib/localizedName'
import {
  amountOf,
  amountText,
  companySplitSums,
  parseReceivableAmount,
  RECEIVABLE_BALANCE_LINES_MAX,
  RECEIVABLE_COMPANY_LINES_MAX,
  RECEIVABLE_NOTE_MAX,
  RECEIVABLE_NUMBER_MAX,
  receivableErrorField,
  receivableErrorLine,
  receivableErrorMessage,
  receivableFileError,
  round2,
} from '@/lib/receivables'
import {
  clearReceivableFile,
  fetchReceivableCompanyBalances,
  saveReceivableCompanyBalances,
  uploadReceivableFile,
  type ReceivableCompanyBalance,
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

/** One invoice listed under a line's balance, as typed. */
interface InvoiceRow {
  key: string
  id: string | null
  invoice_number: string
  issue_date: string
  work_month: string
  total: string
  /** What posted payments cover: such a row cannot be removed. */
  paid: number
  numberError?: TranslationKey
  totalError?: TranslationKey
}

type LineField = 'project' | 'date' | 'amount' | 'note' | 'file'

/** One line: a whole opening balance of one project (or «بدون مشروع»). */
interface Line {
  key: string
  /** The company's existing balance, if any: its project is fixed. */
  id: string | null
  noProject: boolean
  project: NamedPick
  balance_date: string
  amount: string
  note: string
  invoices: InvoiceRow[]
  /** Posted shares on all its items (a balance with any is not removed)
   *  and on its unlisted part (its amount stays at least listed + this). */
  paid: number
  balancePaid: number
  stored: { name: string; size: number | null } | null
  file: File | null
  removeStored: boolean
  /** «التفاصيل» (the invoices, the file, the note) shown. */
  open: boolean
  errors: Partial<Record<LineField, TranslationKey>>
  /** A refusal of the database that belongs to the line as a whole (one of
   *  its invoices). */
  message?: TranslationKey
}

/** Where a line's refusal of the database is shown. */
const LINE_FIELD_OF_TOKEN: Readonly<Record<string, LineField>> = {
  duplicate_project: 'project',
  receivable_balance_exists: 'project',
  invalid_project: 'project',
  invalid_balance_date: 'date',
  invalid_amount: 'amount',
  breakdown_exceeds_balance: 'amount',
  receivable_below_paid: 'amount',
  invalid_note: 'note',
}

const FIELD_OF_TOKEN: Readonly<Record<string, 'company_id' | 'total'>> = {
  invalid_company: 'company_id',
  split_total_mismatch: 'total',
}

/** «بدون مشروع» in the line schema (a project is required otherwise). */
const NO_PROJECT_MARK = 'none'

let keySeq = 0
const newKey = () => `balance-${(keySeq += 1)}`

/**
 * «رصيد افتتاحي» (`receivables.manage`, migration 0282) — ONE dialog per
 * company (owner 2026-12-23, «سوي النافذة اللي فيها الشركة وتحتها اسطر
 * المشاريع», then «لا خليه واحد ليش نموذجين»). The client once, then one
 * line per project («بدون مشروع» a line too), each a whole balance: project,
 * date, amount and, under «التفاصيل», the invoices listed under it
 * («تفصيل الرصيد»), its file and note. Picking the client loads his
 * balances as lines (project fixed); a line may be removed (not one with a
 * payment). With two lines or more «اجمالي رصيد الشركة» appears and the
 * lines must add up to it («المتبقي للتوزيع» live). The whole dialog is one
 * call, `save_receivable_company_balances`, all or nothing; the picked
 * files are uploaded after. Opened from a client + project page it starts
 * on that client with that project's line first and open.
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
  const { t, lang } = useI18n()
  const { confirm, confirmDialog } = useConfirm()
  const [client, setClient] = useState<NamedPick>(null)
  const [total, setTotal] = useState('')
  const [lines, setLines] = useState<Line[]>([])
  const [removed, setRemoved] = useState<Line[]>([])
  const [looking, setLooking] = useState(false)
  const [lookError, setLookError] = useState(false)
  const [errors, setErrors] = useState<FieldErrors<{ company_id: string; total: string }>>({})
  const [linesError, setLinesError] = useState<TranslationKey | null>(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const lookup = useRef(0)

  /** Loads the company's balances as lines; `focus` = the project of the
   *  page it opened from (undefined = none). */
  const look = async (companyId: string, focus?: NamedPick) => {
    const ticket = (lookup.current += 1)
    setLooking(true)
    setLookError(false)
    try {
      const found = await fetchReceivableCompanyBalances(companyId)
      if (ticket !== lookup.current) return
      let loaded = found.map((row) => lineOf(row, lang))
      if (focus !== undefined) {
        const match = (line: Line) =>
          focus ? line.project?.value === focus.value : line.noProject
        const at = loaded.findIndex(match)
        if (at >= 0)
          loaded = [{ ...loaded[at], open: true }, ...loaded.filter((_, i) => i !== at)]
        else loaded = [{ ...emptyLine(!focus, ''), project: focus ?? null }, ...loaded]
      }
      if (loaded.length === 0) loaded = [emptyLine(false, '')]
      setLines(loaded)
      setTotal(
        found.length > 1
          ? amountText(round2(found.reduce((sum, row) => sum + amountOf(row.amount), 0)))
          : '',
      )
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
    setClient(fixed?.client ?? null)
    setTotal('')
    setLines([])
    setRemoved([])
    setLooking(false)
    setLookError(false)
    setErrors({})
    setLinesError(null)
    setMessage(null)
    setSaving(false)
    if (fixed?.client) void look(fixed.client.value, fixed.project)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const setLine = (key: string, patch: Partial<Line>) => {
    setLines((current) =>
      current.map((line) => (line.key === key ? { ...line, ...patch } : line)),
    )
    setLinesError(null)
  }
  const setLineField = (key: string, field: LineField, patch: Partial<Line>) =>
    setLines((current) =>
      current.map((line) =>
        line.key === key
          ? {
              ...line,
              ...patch,
              errors: { ...line.errors, [field]: undefined, ...patch.errors },
            }
          : line,
      ),
    )
  const setInvoice = (key: string, rowKey: string, patch: Partial<InvoiceRow>) =>
    setLines((current) =>
      current.map((line) =>
        line.key === key
          ? {
              ...line,
              message: undefined,
              invoices: line.invoices.map((row) =>
                row.key === rowKey ? { ...row, ...patch } : row,
              ),
            }
          : line,
      ),
    )

  const many = lines.length > 1
  const sums = companySplitSums(
    total,
    lines.map((line) => line.amount),
  )
  const totalValue = parseReceivableAmount(total)
  const hasNoProject = lines.some((line) => line.noProject)

  const removeLine = async (line: Line) => {
    if (line.id) {
      const sure = await confirm({
        title: t('rcvDeleteBalanceTitle'),
        description: t('rcvDeleteBalanceBody'),
        confirmLabel: t('rcvDeleteBalanceAction'),
        tone: 'danger',
      })
      if (!sure) return
      setRemoved((current) => [...current, line])
    }
    setLines((current) => current.filter((other) => other.key !== line.key))
    setLinesError(null)
  }

  const save = async () => {
    if (saving || looking || lookError) return
    setMessage(null)
    const found: FieldErrors<{ company_id: string; total: string }> = {
      ...validateWithSchema(receivableCompanyBalanceSchema, { company_id: client?.value ?? '' }),
      ...(many ? validateWithSchema(receivableCompanyTotalSchema, { total }) : {}),
    }
    const seenProjects = new Set<string>()
    const seenNumbers = new Set<string>()
    const checked = lines.map((line) => {
      const projectId = line.noProject ? NO_PROJECT_MARK : line.project?.value ?? ''
      const lineErrors = validateWithSchema(receivableCompanyBalanceLineSchema, {
        project_id: projectId,
        balance_date: line.balance_date,
        amount: line.amount,
        note: line.note,
      })
      const next: Line['errors'] = {
        project: lineErrors.project_id,
        date: lineErrors.balance_date,
        amount: lineErrors.amount,
        note: lineErrors.note,
        file: line.file ? receivableFileError(line.file) ?? undefined : undefined,
      }
      if (!next.project && projectId) {
        if (seenProjects.has(projectId)) next.project = 'rcvErrDuplicateProject'
        seenProjects.add(projectId)
      }
      const invoices = line.invoices.map((row) => {
        const rowErrors = validateWithSchema(receivableBalanceLineSchema, row)
        let numberError = rowErrors.invoice_number
        const number = row.invoice_number.trim().toUpperCase()
        if (!numberError && number) {
          if (seenNumbers.has(number)) numberError = 'rcvErrDuplicateNumber'
          seenNumbers.add(number)
        }
        return { ...row, numberError, totalError: rowErrors.total }
      })
      const amount = parseReceivableAmount(line.amount)
      const listed = listedOf(invoices)
      if (!next.amount && amount !== null && !Number.isNaN(amount)) {
        if (listed > amount) next.amount = 'rcvErrBreakdownAbove'
        else if (round2(amount - listed) < line.balancePaid) next.amount = 'rcvErrBelowPaid'
      }
      const badInvoice = invoices.some((row) => row.numberError || row.totalError)
      return {
        ...line,
        invoices,
        errors: next,
        message: undefined,
        open: line.open || badInvoice || Boolean(next.note || next.file),
      }
    })
    setLines(checked)
    const listError: TranslationKey | null =
      checked.length === 0 && removed.length === 0 ? 'rcvErrSplitNoLines' : null
    if (many && !found.total && sums.left !== null && sums.left !== 0)
      found.total = 'rcvErrSplitMismatch'
    setErrors(found)
    setLinesError(listError)
    if (found.company_id || found.total) {
      const field = found.company_id ? 'company_id' : 'total'
      requestAnimationFrame(() => focusFieldControl(`rcv-ob-${field}`))
      return
    }
    for (const line of checked) {
      const field = (['project', 'date', 'amount'] as const).find((f) => line.errors[f])
      const row = line.invoices.find((r) => r.numberError || r.totalError)
      const target = field
        ? `rcv-ob-${line.key}-${field}`
        : row
          ? `rcv-ob-${line.key}-inv-${row.key}-${row.numberError ? 'number' : 'total'}`
          : line.errors.file
            ? `rcv-ob-${line.key}-file`
            : line.errors.note
              ? `rcv-ob-${line.key}-note`
              : null
      if (target) {
        requestAnimationFrame(() => focusFieldControl(target))
        return
      }
    }
    if (listError || !client) return

    setSaving(true)
    const result = await saveReceivableCompanyBalances({
      companyId: client.value,
      total: many ? totalValue : null,
      remove: removed.map((line) => line.id).filter((id): id is string => Boolean(id)),
      lines: checked.map((line) => ({
        id: line.id,
        projectId: line.noProject ? null : line.project?.value ?? null,
        balanceDate: line.balance_date,
        amount: parseReceivableAmount(line.amount) ?? 0,
        note: line.note.trim() || null,
        invoices: line.invoices.map((row) => ({
          id: row.id,
          invoice_number: row.invoice_number.trim(),
          issue_date: row.issue_date || null,
          work_month: row.work_month === NO_WORK_MONTH ? null : row.work_month,
          total: parseReceivableAmount(row.total) ?? 0,
        })),
      })),
    })
    if (result.error) {
      setSaving(false)
      const key = receivableErrorMessage(result.error)
      const index = receivableErrorLine(result.error)
      const line = index !== null ? checked[index] : undefined
      if (line) {
        const field = receivableErrorField(result.error, LINE_FIELD_OF_TOKEN)
        setLines((current) =>
          current.map((other) =>
            other.key !== line.key
              ? other
              : field
                ? { ...other, errors: { ...other.errors, [field]: key } }
                : { ...other, message: key, open: true },
          ),
        )
        if (field)
          requestAnimationFrame(() => focusFieldControl(`rcv-ob-${line.key}-${field}`))
        return
      }
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-ob-${field}`))
      } else setMessage(key)
      return
    }
    // The files of each line, after the one save.
    let fileFailed = false
    for (const [index, line] of checked.entries()) {
      const id = result.data[index]
      if (!id) continue
      try {
        if (line.file) await uploadReceivableFile('balance', id, line.file)
        else if (line.removeStored && line.stored) {
          const cleared = await clearReceivableFile('balance', id)
          if (cleared.error) throw cleared.error
        }
      } catch {
        fileFailed = true
      }
    }
    setSaving(false)
    onSaved(fileFailed ? 'rcvSavedFileFailed' : 'rcvBalanceUpdated')
  }

  const today = saudiDateKey()
  const busy = saving || looking
  const ready = Boolean(client) && !looking && !lookError
  const addLine = (noProject: boolean) => {
    setLines((current) => [...current, emptyLine(noProject, current[0]?.balance_date ?? '')])
    setLinesError(null)
  }

  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && saving) return
          onOpenChange(next)
        }}
        title={t('rcvOpeningBalance')}
        description={t('rcvBalanceDialogDesc')}
        // «زيد العرض حق رصيد افتتاحي»: 1024 px, the room to the project
        // name and the invoice number.
        size="xl"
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
        {/* «خلي التنقل بين الحقول … بالاسهم»: the rows below move by arrows. */}
        <div className="space-y-4" onKeyDownCapture={gridKeyDownCapture}>
          <DialogMessage message={message} />
          {lookError && (
            <Notice
              tone="danger"
              size="compact"
              action={
                client ? (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void look(client.value, fixed?.project)}
                  >
                    {t('retry')}
                  </Button>
                ) : undefined
              }
            >
              {t('rcvErrCompanyBalancesLoad')}
            </Notice>
          )}
          <div
            data-grid-row
            className={cn('grid gap-4', many && 'sm:grid-cols-[minmax(0,1fr)_minmax(10rem,14rem)]')}
          >
            <div data-grid-col="name" className="min-w-0">
              <Field
                label={t('rcvClient')}
                required
                name="rcv-ob-company_id"
                error={errors.company_id ? t(errors.company_id) : undefined}
              >
                {(props) => (
                  <ReceivableClientSelect
                    id={props.id}
                    invalid={props.invalid}
                    disabled={busy || Boolean(fixed)}
                    value={client}
                    onChange={(next) => {
                      setClient(next)
                      setTotal('')
                      setLines([])
                      setRemoved([])
                      setErrors({})
                      setLinesError(null)
                      setLookError(false)
                      lookup.current += 1
                      if (next) void look(next.value)
                    }}
                  />
                )}
              </Field>
            </div>
            {many && (
              <div data-grid-col="amount" className="min-w-0">
                <Field
                  label={t('rcvCompanyTotal')}
                  required
                  name="rcv-ob-total"
                  error={errors.total ? t(errors.total) : undefined}
                >
                  {(props) => (
                    <AmountInput
                      {...props}
                      value={total}
                      disabled={busy}
                      onChange={(value) => {
                        setTotal(value)
                        setErrors((current) => ({ ...current, total: undefined }))
                      }}
                    />
                  )}
                </Field>
              </div>
            )}
          </div>

          <section className="space-y-2" aria-label={t('rcvSplitTitle')}>
            <div className="flex items-center justify-between gap-3">
              <h3 className="text-sm font-semibold">{t('rcvSplitTitle')}</h3>
              {looking && <Spinner size="sm" />}
            </div>
            {removed.length > 0 && (
              <Notice
                tone="warning"
                size="compact"
                action={
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => {
                      setLines((current) => [...current, ...removed])
                      setRemoved([])
                    }}
                  >
                    {t('rcvUndoRemove')}
                  </Button>
                }
              >
                {t('rcvRemovedOnSave').replace('{count}', String(removed.length))}
              </Notice>
            )}
            {lines.length > 0 && (
              <ul className="space-y-2">
                {lines.map((line) => (
                  <BalanceLine
                    key={line.key}
                    line={line}
                    clientId={client?.value ?? null}
                    today={today}
                    busy={busy}
                    onField={(field, patch) => setLineField(line.key, field, patch)}
                    onToggle={() => setLine(line.key, { open: !line.open })}
                    onRemove={() => void removeLine(line)}
                    onInvoice={(rowKey, patch) => setInvoice(line.key, rowKey, patch)}
                    onInvoices={(invoices) => setLine(line.key, { invoices, message: undefined })}
                  />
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
                onClick={() => addLine(false)}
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
                onClick={() => addLine(true)}
              >
                {t('rcvAddNoProjectLine')}
              </Button>
            </div>
            {many && (
              <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface p-3 text-sm">
                <div>
                  <dt className="text-xs text-muted">{t('rcvCompanyTotal')}</dt>
                  <dd className="font-semibold">
                    {totalValue !== null && !Number.isNaN(totalValue) ? (
                      <Price value={totalValue} />
                    ) : (
                      '—'
                    )}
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
            )}
          </section>
        </div>
      </Dialog>
      {confirmDialog}
    </>
  )
}

/** One line of the dialog: project, date, amount, and its details. */
function BalanceLine({
  line,
  clientId,
  today,
  busy,
  onField,
  onToggle,
  onRemove,
  onInvoice,
  onInvoices,
}: {
  line: Line
  clientId: string | null
  today: string
  busy: boolean
  onField: (field: LineField, patch: Partial<Line>) => void
  onToggle: () => void
  onRemove: () => void
  onInvoice: (rowKey: string, patch: Partial<InvoiceRow>) => void
  onInvoices: (invoices: InvoiceRow[]) => void
}) {
  const { t } = useI18n()
  const name = (field: string) => `rcv-ob-${line.key}-${field}`
  const error = (field: LineField) => (line.errors[field] ? t(line.errors[field]) : undefined)
  const amount = parseReceivableAmount(line.amount)
  const listed = listedOf(line.invoices)
  const unlisted = amount !== null && !Number.isNaN(amount) ? round2(amount - listed) : null
  const hasFile = Boolean(line.file || (line.stored && !line.removeStored))
  const stored = line.stored && !line.removeStored ? line.stored : null
  const detailsId = `${name('details')}-panel`

  return (
    // Owner 2026-12-23, «مربع المشروع في رصيد افتتاحي ميزة بلون خلفية خفيف»:
    // each project line on the light surface, its fields back on `bg` so
    // they still read as fields, its inner blocks on `bg` with a border.
    <li className="space-y-3 rounded-lg border bg-surface p-3 [&_.input]:bg-bg">
      <div
        data-grid-row
        className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(9rem,11rem)_minmax(9rem,11rem)_auto] sm:items-start"
      >
        <div data-grid-col="name" className="min-w-0">
          <Field
            label={t('rcvProject')}
            required={!line.noProject && !line.id}
            name={name('project')}
            error={error('project')}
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
                  className="rounded-lg bg-bg"
                  id={props.id}
                  invalid={props.invalid}
                  disabled={busy}
                  companyId={clientId}
                  value={line.project}
                  onChange={(next) => onField('project', { project: next })}
                />
              )
            }
          </Field>
        </div>
        <div data-grid-col="date" className="min-w-0">
          <Field label={t('rcvBalanceDate')} required name={name('date')} error={error('date')}>
            {(props) => (
              <DatePicker
                allowTyping
                id={props.id}
                invalid={props.invalid}
                value={line.balance_date}
                max={today}
                disabled={busy}
                onChange={(value) => onField('date', { balance_date: value })}
              />
            )}
          </Field>
        </div>
        <div data-grid-col="amount" className="min-w-0">
          <Field label={t('rcvBalanceAmount')} required name={name('amount')} error={error('amount')}>
            {(props) => (
              <AmountInput
                {...props}
                value={line.amount}
                disabled={busy}
                onChange={(value) => onField('amount', { amount: value })}
              />
            )}
          </Field>
        </div>
        <IconButton
          className="sm:mt-6"
          variant="ghost"
          label={t('rcvDeleteBalanceAction')}
          icon={<Trash2 size={16} aria-hidden="true" />}
          disabled={busy || line.paid > 0}
          title={line.paid > 0 ? t('rcvBalancePaidKept') : undefined}
          onClick={onRemove}
        />
      </div>

      <button
        type="button"
        className="flex items-center gap-2 text-xs font-medium text-muted hover:text-fg"
        aria-expanded={line.open}
        aria-controls={detailsId}
        onClick={onToggle}
      >
        <ChevronDown
          size={14}
          aria-hidden="true"
          className={cn('transition-transform', line.open && 'rotate-180')}
        />
        {t('rcvLineDetails')}
        {line.invoices.length > 0 && (
          <Badge size="sm">
            {t('rcvBreakdown')}: {line.invoices.length}
          </Badge>
        )}
        {hasFile && <Badge size="sm">{t('rcvBalanceFile')}</Badge>}
        {line.note.trim() && <Badge size="sm">{t('rcvNote')}</Badge>}
      </button>

      {line.open && (
        <div id={detailsId} className="space-y-3 border-t pt-3">
          <section className="space-y-2" aria-label={t('rcvBreakdown')}>
            <h4 className="text-sm font-semibold">{t('rcvBreakdown')}</h4>
            {line.invoices.length > 0 && (
              <ul className="space-y-2">
                {line.invoices.map((row) => (
                  <li
                    key={row.key}
                    data-grid-row
                    className="grid gap-2 rounded-lg border bg-bg p-3 sm:grid-cols-[minmax(0,1fr)_minmax(8.5rem,10rem)_minmax(9rem,11rem)_minmax(8rem,11rem)_auto] sm:items-start"
                  >
                    <div data-grid-col="name" className="min-w-0">
                      <Field
                        label={t('rcvInvoiceNumber')}
                        required
                        name={name(`inv-${row.key}-number`)}
                        error={row.numberError ? t(row.numberError) : undefined}
                      >
                        {(props) => (
                          <Input
                            {...props}
                            dir="auto"
                            value={row.invoice_number}
                            maxLength={RECEIVABLE_NUMBER_MAX + 10}
                            disabled={busy}
                            onChange={(event) =>
                              onInvoice(row.key, {
                                invoice_number: event.target.value,
                                numberError: undefined,
                              })
                            }
                          />
                        )}
                      </Field>
                    </div>
                    <div data-grid-col="date" className="min-w-0">
                      <Field label={t('rcvIssueDate')} name={name(`inv-${row.key}-date`)}>
                        {(props) => (
                          <DatePicker
                            allowTyping
                            id={props.id}
                            value={row.issue_date}
                            max={today}
                            disabled={busy}
                            onChange={(value) => onInvoice(row.key, { issue_date: value })}
                          />
                        )}
                      </Field>
                    </div>
                    <div data-grid-col="month" className="min-w-0">
                      <Field label={t('rcvWorkMonth')} name={name(`inv-${row.key}-month`)}>
                        {(props) => (
                          <WorkMonthSelect
                            id={props.id}
                            value={row.work_month}
                            className="rounded-lg bg-bg"
                            disabled={busy}
                            onChange={(value) => onInvoice(row.key, { work_month: value })}
                          />
                        )}
                      </Field>
                    </div>
                    <div data-grid-col="amount" className="min-w-0">
                      <Field
                        label={t('rcvAmount')}
                        required
                        name={name(`inv-${row.key}-total`)}
                        error={row.totalError ? t(row.totalError) : undefined}
                      >
                        {(props) => (
                          <AmountInput
                            {...props}
                            value={row.total}
                            disabled={busy}
                            onChange={(value) =>
                              onInvoice(row.key, { total: value, totalError: undefined })
                            }
                          />
                        )}
                      </Field>
                    </div>
                    <IconButton
                      className="sm:mt-6"
                      variant="ghost"
                      label={t('rcvRemoveLine')}
                      icon={<Trash2 size={16} aria-hidden="true" />}
                      disabled={busy || row.paid > 0}
                      title={row.paid > 0 ? t('rcvLinePaid') : undefined}
                      onClick={() =>
                        onInvoices(line.invoices.filter((other) => other.key !== row.key))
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
              disabled={busy || line.invoices.length >= RECEIVABLE_BALANCE_LINES_MAX}
              onClick={() => onInvoices([...line.invoices, emptyInvoice()])}
            >
              {t('rcvAddLine')}
            </Button>
            {line.invoices.length > 0 && (
              <dl className="grid grid-cols-2 gap-3 rounded-lg border bg-bg p-3 text-sm">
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
            )}
          </section>
          <Field label={t('rcvBalanceFile')} name={name('file')} error={error('file')}>
            {(props) => (
              <SalesInvoiceFileField
                id={props.id}
                file={line.file}
                stored={stored}
                invalid={props.invalid}
                disabled={busy}
                onPick={(picked) =>
                  onField('file', {
                    file: picked,
                    errors: { file: receivableFileError(picked) ?? undefined },
                  })
                }
                onRemove={() =>
                  onField('file', line.file ? { file: null } : { removeStored: true })
                }
              />
            )}
          </Field>
          <div data-grid-row>
            <div data-grid-col="note" className="min-w-0">
              <Field label={t('rcvNote')} name={name('note')} error={error('note')}>
                {(props) => (
                  <Textarea
                    {...props}
                    rows={2}
                    value={line.note}
                    maxLength={RECEIVABLE_NOTE_MAX + 10}
                    disabled={busy}
                    onChange={(event) => onField('note', { note: event.target.value })}
                  />
                )}
              </Field>
            </div>
          </div>
        </div>
      )}
      {line.message && (
        <p className="text-xs text-danger" role="alert">
          {t(line.message)}
        </p>
      )}
    </li>
  )
}

function listedOf(invoices: readonly InvoiceRow[]): number {
  return round2(
    invoices.reduce((sum, row) => {
      const value = parseReceivableAmount(row.total)
      return sum + (value !== null && !Number.isNaN(value) ? value : 0)
    }, 0),
  )
}

function lineOf(row: ReceivableCompanyBalance, lang: 'ar' | 'en'): Line {
  return {
    key: newKey(),
    id: row.id,
    noProject: row.project_id === null,
    project: row.project_id
      ? {
          value: row.project_id,
          label: localizedName(lang, row.project_name_ar, row.project_name_en) || '—',
        }
      : null,
    balance_date: row.balance_date,
    amount: amountText(amountOf(row.amount)),
    note: row.note ?? '',
    invoices: row.lines.map((item) => ({
      key: newKey(),
      id: item.id,
      invoice_number: item.invoice_number ?? '',
      issue_date: item.issue_date,
      work_month: item.work_month_from ?? NO_WORK_MONTH,
      total: amountText(amountOf(item.total)),
      paid: amountOf(item.paid),
    })),
    paid: amountOf(row.paid),
    balancePaid: amountOf(row.balance_paid),
    stored: row.file_path && row.file_name ? { name: row.file_name, size: row.file_size } : null,
    file: null,
    removeStored: false,
    open: false,
    errors: {},
  }
}

function emptyLine(noProject: boolean, balanceDate: string): Line {
  return {
    key: newKey(),
    id: null,
    noProject,
    project: null,
    balance_date: balanceDate,
    amount: '',
    note: '',
    invoices: [],
    paid: 0,
    balancePaid: 0,
    stored: null,
    file: null,
    removeStored: false,
    open: false,
    errors: {},
  }
}

function emptyInvoice(): InvoiceRow {
  return {
    key: newKey(),
    id: null,
    invoice_number: '',
    issue_date: '',
    work_month: NO_WORK_MONTH,
    total: '',
    paid: 0,
  }
}
