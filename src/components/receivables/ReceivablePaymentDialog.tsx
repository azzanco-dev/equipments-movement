import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, RotateCcw } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Badge,
  Button,
  DatePicker,
  Dialog,
  Field,
  Input,
  MultiSelect,
  Notice,
  Select,
  Spinner,
  Textarea,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  focusFieldControl,
  receivablePaymentSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  amountOf,
  amountText,
  distributePayment,
  parseReceivableAmount,
  paymentBalance,
  RECEIVABLE_METHOD_LABEL,
  RECEIVABLE_NOTE_MAX,
  RECEIVABLE_REFERENCE_MAX,
  receivableErrorField,
  receivableErrorItem,
  receivableErrorMessage,
  receivableFileError,
  round2,
  withOwnShares,
  type ReceivableItemRow,
  type ReceivablePaymentListRow,
  type ReceivablePaymentMethod,
  type ReceivableProjectRow,
} from '@/lib/receivables'
import {
  clearReceivableFile,
  fetchReceivableOpenItems,
  fetchReceivablePayment,
  fetchReceivableProjects,
  recordReceivablePayment,
  updateReceivablePayment,
  uploadReceivableFile,
} from '@/lib/receivablesData'
import { gridKeyDownCapture } from '@/lib/gridNav'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  AmountInput,
  DialogMessage,
  ReceivableClientSelect,
  type NamedPick,
} from './dialogParts'
import { clientName, projectName } from './parts'

interface Values {
  company_id: string
  amount: string
  paid_on: string
  method: string
  reference: string
  note: string
}

const FIELD_ORDER: readonly (keyof Values)[] = [
  'company_id',
  'amount',
  'paid_on',
  'method',
  'reference',
  'note',
]

const FIELD_OF_TOKEN: Readonly<Record<string, keyof Values>> = {
  invalid_company: 'company_id',
  invalid_amount: 'amount',
  invalid_payment_date: 'paid_on',
  invalid_method: 'method',
  invalid_reference: 'reference',
  invalid_note: 'note',
}

const METHODS: readonly ReceivablePaymentMethod[] = ['transfer', 'cheque', 'cash']

/** The «no project» value of the account select. */
const NO_PROJECT_LINE = 'none'

/**
 * «تسجيل سداد» (`receivables.payments`, the Figma dialog `589:32733`): one
 * received amount (method, date, reference, the transfer file, a note) over
 * SEVERAL open items of one client + project — oldest first, each share
 * editable, the shares adding up to the amount (owner «يتوزع»); the
 * unlisted part of an opening balance is offered as «من الرصيد». From the
 * main page the client and his line are picked first; from the client +
 * project page they are fixed. Saved through `record_receivable_payment`;
 * the file is uploaded after.
 *
 * «تعديل السداد» (0284, 2026-12-23, «حذف سداد وتعديل سداد»): the same
 * dialog opened on a posted payment (`paymentId`): its client + project
 * stay, its fields, items and shares are filled in, and each item offers
 * its remaining plus this payment's own share on it. Saved through
 * `update_receivable_payment`; a new file replaces the stored one, a
 * removed one is cleared.
 */
export function ReceivablePaymentDialog({
  open,
  onOpenChange,
  fixed,
  startClient = null,
  preselect,
  paymentId = null,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The client + project of the page it opens from. */
  fixed?: { client: NamedPick; projectId: string | null; projectLabel: string } | null
  /** The company of the card it opens from («تسديد» on a company card,
   *  2026-12-24): picked at first, his line still chosen in the dialog. */
  startClient?: NamedPick
  /** An item to pay («تسديد» on its card): the only one picked at first. */
  preselect?: string | null
  /** «تعديل السداد»: the posted payment to change. */
  paymentId?: string | null
  onSaved: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const [client, setClient] = useState<NamedPick>(null)
  const [accounts, setAccounts] = useState<ReceivableProjectRow[] | null>(null)
  const [account, setAccount] = useState<string>('')
  const [items, setItems] = useState<ReceivableItemRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const [shares, setShares] = useState<Record<string, string>>({})
  const [sharesTouched, setSharesTouched] = useState(false)
  const [shareErrors, setShareErrors] = useState<Record<string, TranslationKey>>({})
  const [values, setValues] = useState<Values>(() => emptyValues())
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  /** «تعديل السداد»: the payment as stored, and its file taken off. */
  const [editing, setEditing] = useState<ReceivablePaymentListRow | null>(null)
  const [storedCleared, setStoredCleared] = useState(false)
  const ticket = useRef(0)
  const isEdit = Boolean(paymentId)

  const projectOfAccount = (value: string): string | null =>
    value === NO_PROJECT_LINE ? null : value

  /** The open items of a client + project, oldest first. */
  const loadItems = async (
    companyId: string,
    projectId: string | null,
    first: string | null,
  ) => {
    const mine = (ticket.current += 1)
    setLoading(true)
    setLoadError(false)
    setItems(null)
    try {
      const rows = await fetchReceivableOpenItems(companyId, projectId)
      if (mine !== ticket.current) return
      setItems(rows)
      const start =
        first && rows.some((row) => row.id === first)
          ? [first]
          : rows.map((row) => row.id)
      setPicked(start)
      setShares({})
      setSharesTouched(false)
      setShareErrors({})
    } catch {
      if (mine === ticket.current) setLoadError(true)
    }
    if (mine === ticket.current) setLoading(false)
  }

  /** «تعديل السداد»: the payment, then its line's open items and the ones
   *  it covers, each offering its remaining plus this payment's share. */
  const loadPayment = async (id: string) => {
    const mine = (ticket.current += 1)
    setLoading(true)
    setLoadError(false)
    setItems(null)
    try {
      const payment = await fetchReceivablePayment(id)
      if (mine !== ticket.current) return
      if (!payment || payment.status !== 'posted') {
        setMessage(payment ? 'rcvErrAlreadyVoided' : 'rcvErrNotFound')
        setLoading(false)
        return
      }
      const own = (payment.shares ?? []).map((share) => ({
        item_id: share.item_id,
        amount: share.amount,
      }))
      const rows = withOwnShares(
        await fetchReceivableOpenItems(
          payment.company_id,
          payment.project_id,
          own.map((share) => share.item_id),
        ),
        own,
      )
      if (mine !== ticket.current) return
      setEditing(payment)
      setAccount(payment.project_id ?? NO_PROJECT_LINE)
      setValues({
        company_id: payment.company_id,
        amount: amountText(amountOf(payment.amount)),
        paid_on: payment.paid_on,
        method: payment.method,
        reference: payment.reference ?? '',
        note: payment.note ?? '',
      })
      setItems(rows)
      const ownIds = new Set(own.map((share) => share.item_id))
      setPicked(rows.filter((row) => ownIds.has(row.id)).map((row) => row.id))
      setShares(
        Object.fromEntries(
          own.map((share) => [share.item_id, amountText(amountOf(share.amount))]),
        ),
      )
      // His shares stay as typed: no spread oldest first over them.
      setSharesTouched(true)
      setShareErrors({})
    } catch {
      if (mine === ticket.current) setLoadError(true)
    }
    if (mine === ticket.current) setLoading(false)
  }

  /** The client's lines with something open (the main page's picker). */
  const loadAccounts = async (companyId: string) => {
    const mine = (ticket.current += 1)
    setLoading(true)
    setLoadError(false)
    setAccounts(null)
    setItems(null)
    try {
      const rows = (await fetchReceivableProjects([companyId])).filter(
        (row) => row.open_items > 0,
      )
      if (mine !== ticket.current) return
      setAccounts(rows)
      setLoading(false)
      if (rows.length === 1) {
        const only = rows[0].project_id ?? NO_PROJECT_LINE
        setAccount(only)
        void loadItems(companyId, rows[0].project_id, null)
      }
    } catch {
      if (mine === ticket.current) {
        setLoadError(true)
        setLoading(false)
      }
    }
  }

  useEffect(() => {
    if (!open) return
    ticket.current += 1
    setClient(fixed?.client ?? startClient ?? null)
    setAccounts(null)
    setAccount(fixed ? (fixed.projectId ?? NO_PROJECT_LINE) : '')
    setItems(null)
    setPicked([])
    setShares({})
    setSharesTouched(false)
    setShareErrors({})
    setValues({
      ...emptyValues(),
      company_id: fixed?.client?.value ?? startClient?.value ?? '',
      paid_on: saudiDateKey(),
    })
    setFile(null)
    setFileError(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
    setLoading(false)
    setLoadError(false)
    setEditing(null)
    setStoredCleared(false)
    if (paymentId) void loadPayment(paymentId)
    else if (fixed?.client)
      void loadItems(fixed.client.value, fixed.projectId, preselect ?? null)
    else if (startClient) void loadAccounts(startClient.value)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const amount = parseReceivableAmount(values.amount)
  const amountValue = amount !== null && !Number.isNaN(amount) ? amount : 0
  const pickedItems = useMemo(
    () => (items ?? []).filter((item) => picked.includes(item.id)),
    [items, picked],
  )

  // The shares follow the amount and the picked items (oldest first) until
  // one is typed by hand.
  useEffect(() => {
    if (sharesTouched) return
    const spread = distributePayment(
      amountValue,
      pickedItems.map((item) => ({ id: item.id, remaining: amountOf(item.remaining) })),
    )
    setShares(
      Object.fromEntries(
        Object.entries(spread).map(([id, share]) => [id, amountText(share)]),
      ),
    )
  }, [amountValue, pickedItems, sharesTouched])

  const shareOf = (id: string) => {
    const value = parseReceivableAmount(shares[id] ?? '')
    return value !== null && !Number.isNaN(value) ? value : 0
  }
  const totals = paymentBalance(
    amountValue,
    pickedItems.map((item) => shareOf(item.id)),
  )

  const set = (field: keyof Values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const itemLabel = (item: ReceivableItemRow) =>
    item.kind === 'balance' ? t('rcvFromBalanceChoice') : (item.invoice_number ?? '—')

  const save = async () => {
    if (saving || loading) return
    setMessage(null)
    const found = validateWithSchema<Values>(receivablePaymentSchema, values)
    const pickedError = file ? receivableFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`rcv-payment-${first}`))
      return
    }
    if (pickedError || amount === null || Number.isNaN(amount)) return
    if (!account) {
      setMessage('rcvErrPickAccount')
      return
    }
    // Each share: a number, not above what remains on its item.
    const nextErrors: Record<string, TranslationKey> = {}
    for (const item of pickedItems) {
      const value = parseReceivableAmount(shares[item.id] ?? '')
      if (value !== null && Number.isNaN(value)) nextErrors[item.id] = 'rcvErrAmount'
      else if ((value ?? 0) > amountOf(item.remaining))
        nextErrors[item.id] = 'rcvErrShareAbove'
    }
    setShareErrors(nextErrors)
    if (Object.keys(nextErrors).length > 0) return
    const allocations = pickedItems
      .map((item) => ({ item_id: item.id, amount: round2(shareOf(item.id)) }))
      .filter((share) => share.amount > 0)
    if (allocations.length === 0) {
      setMessage('rcvErrPickInvoices')
      return
    }
    if (totals.difference !== 0) {
      setMessage('rcvErrSharesNotEqual')
      return
    }

    setSaving(true)
    if (editing) {
      const updated = await updateReceivablePayment({
        paymentId: editing.id,
        amount,
        paidOn: values.paid_on,
        method: values.method as ReceivablePaymentMethod,
        reference: values.reference.trim() || null,
        note: values.note.trim() || null,
        allocations,
      })
      if (updated.error) {
        setSaving(false)
        const field = receivableErrorField(updated.error, FIELD_OF_TOKEN)
        const key = receivableErrorMessage(updated.error)
        const itemId = receivableErrorItem(updated.error)
        if (field) {
          setErrors({ [field]: key })
          requestAnimationFrame(() => focusFieldControl(`rcv-payment-${field}`))
        } else if (itemId && picked.includes(itemId))
          setShareErrors({ [itemId]: key })
        else setMessage(key)
        return
      }
      try {
        if (file) await uploadReceivableFile('payment', editing.id, file)
        else if (storedCleared && editing.file_path) {
          const cleared = await clearReceivableFile('payment', editing.id)
          if (cleared.error) throw cleared.error
        }
      } catch {
        setSaving(false)
        onSaved('rcvPaymentSavedFileFailed')
        return
      }
      setSaving(false)
      onSaved('rcvPaymentSaved')
      return
    }
    const result = await recordReceivablePayment({
      companyId: values.company_id,
      projectId: projectOfAccount(account),
      amount,
      paidOn: values.paid_on,
      method: values.method as ReceivablePaymentMethod,
      reference: values.reference.trim() || null,
      note: values.note.trim() || null,
      allocations,
    })
    if (result.error) {
      setSaving(false)
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      const key = receivableErrorMessage(result.error)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-payment-${field}`))
      } else setMessage(key)
      return
    }
    if (file) {
      try {
        await uploadReceivableFile('payment', result.data, file)
      } catch {
        setSaving(false)
        onSaved('rcvPaymentSavedFileFailed')
        return
      }
    }
    setSaving(false)
    onSaved('rcvPaymentRecorded')
  }

  const today = saudiDateKey()
  const control = (field: keyof Values) => ({
    name: `rcv-payment-${field}`,
    error: errors[field] ? t(errors[field]) : undefined,
  })
  const busy = saving

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={isEdit ? t('rcvEditPaymentTitle') : t('rcvPaymentTitle')}
      description={
        editing
          ? `${clientName(lang, editing)} · ${projectName(lang, t, editing)}`
          : fixed?.client
            ? `${fixed.client.label} · ${fixed.projectLabel}`
            : undefined
      }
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
            disabled={loading || !items || (isEdit && !editing)}
            onClick={() => void save()}
          >
            {isEdit ? t('save') : t('rcvRecordPayment')}
          </Button>
        </>
      }
    >
      {/* «خلي التنقل بين الحقول … بالاسهم»: the payment row and the shares. */}
      <div className="space-y-4" onKeyDownCapture={gridKeyDownCapture}>
        <DialogMessage message={message} />
        {!fixed && !isEdit && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('rcvClient')} required {...control('company_id')}>
              {(props) => (
                <ReceivableClientSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={busy}
                  value={client}
                  onChange={(next) => {
                    setClient(next)
                    setAccount('')
                    setItems(null)
                    set('company_id', next?.value ?? '')
                    if (next) void loadAccounts(next.value)
                    else ticket.current += 1
                  }}
                />
              )}
            </Field>
            <Field label={t('rcvProject')} required name="rcv-payment-account">
              {(props) => (
                <Select
                  id={props.id}
                  value={account || undefined}
                  placeholder={
                    client && accounts?.length === 0
                      ? t('rcvNothingOpen')
                      : t('rcvPickProject')
                  }
                  disabled={busy || !accounts || accounts.length === 0}
                  options={(accounts ?? []).map((row) => ({
                    value: row.project_id ?? NO_PROJECT_LINE,
                    label: projectName(lang, t, row),
                    description: t('rcvRemainingIs').replace(
                      '{amount}',
                      amountText(amountOf(row.remaining)),
                    ),
                  }))}
                  onValueChange={(next) => {
                    setAccount(next)
                    if (client) void loadItems(client.value, projectOfAccount(next), null)
                  }}
                />
              )}
            </Field>
          </div>
        )}

        <div data-grid-row className="grid gap-4 sm:grid-cols-3">
          <div data-grid-col="amount" className="min-w-0">
            <Field label={t('rcvAmountReceived')} required {...control('amount')}>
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
          <div data-grid-col="method" className="min-w-0">
            <Field label={t('rcvMethod')} required {...control('method')}>
              {(props) => (
                <Select
                  id={props.id}
                  invalid={props.invalid}
                  value={values.method}
                  disabled={busy}
                  options={METHODS.map((method) => ({
                    value: method,
                    label: t(RECEIVABLE_METHOD_LABEL[method]),
                  }))}
                  onValueChange={(value) => set('method', value)}
                />
              )}
            </Field>
          </div>
          <div data-grid-col="date" className="min-w-0">
            <Field label={t('rcvPaidOn')} required {...control('paid_on')}>
              {(props) => (
                <DatePicker
                  allowTyping
                  id={props.id}
                  invalid={props.invalid}
                  value={values.paid_on}
                  max={today}
                  disabled={busy}
                  onChange={(value) => set('paid_on', value)}
                />
              )}
            </Field>
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('rcvReference')} {...control('reference')}>
            {(props) => (
              <Input
                {...props}
                dir="auto"
                value={values.reference}
                maxLength={RECEIVABLE_REFERENCE_MAX + 10}
                disabled={busy}
                onChange={(event) => set('reference', event.target.value)}
              />
            )}
          </Field>
          <Field
            label={t('rcvTransferFile')}
            name="rcv-payment-file"
            error={fileError ? t(fileError) : undefined}
          >
            {(props) => (
              <SalesInvoiceFileField
                id={props.id}
                file={file}
                stored={
                  editing?.file_name && !storedCleared
                    ? { name: editing.file_name, size: editing.file_size ?? null }
                    : null
                }
                invalid={props.invalid}
                disabled={busy}
                onPick={(next) => {
                  setFile(next)
                  setFileError(receivableFileError(next))
                }}
                onRemove={() => {
                  // A picked file goes first; then the stored one.
                  if (file) setFile(null)
                  else if (editing?.file_name) setStoredCleared(true)
                  setFileError(null)
                }}
              />
            )}
          </Field>
        </div>

        <section className="space-y-2" aria-label={t('rcvInvoicesColumn')}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <Field label={t('rcvInvoicesColumn')} required name="rcv-payment-items">
              {(props) => (
                <MultiSelect
                  id={props.id}
                  className="w-64"
                  disabled={busy || !items || items.length === 0}
                  value={picked}
                  allLabel={t('rcvPickInvoices')}
                  options={(items ?? []).map((item) => ({
                    value: item.id,
                    label: itemLabel(item),
                    description: `${formatDate(item.issue_date)} · ${t(
                      'rcvRemainingIs',
                    ).replace('{amount}', amountText(amountOf(item.remaining)))}`,
                  }))}
                  summaryLabel={(count) =>
                    t('rcvPickedCount').replace('{count}', String(count))
                  }
                  onValueChange={(next) => {
                    // Keep the oldest-first order of the list.
                    const order = (items ?? []).map((item) => item.id)
                    setPicked(order.filter((id) => next.includes(id)))
                    setShareErrors({})
                  }}
                />
              )}
            </Field>
            {sharesTouched && (
              <Button
                variant="ghost"
                size="sm"
                icon={<RotateCcw size={14} aria-hidden="true" />}
                disabled={busy}
                onClick={() => {
                  setSharesTouched(false)
                  setShareErrors({})
                }}
              >
                {t('rcvSpreadOldestFirst')}
              </Button>
            )}
          </div>

          {loading ? (
            <div className="flex items-center gap-2 py-4 text-sm text-muted">
              <Spinner size="sm" />
              {t('loading')}
            </div>
          ) : loadError ? (
            <Notice tone="danger" size="compact">
              {t('rcvErrItemsLoad')}
            </Notice>
          ) : items && items.length === 0 ? (
            <p className="py-3 text-sm text-muted">{t('rcvNothingOpen')}</p>
          ) : pickedItems.length > 0 ? (
            <div className="overflow-x-auto rounded-lg border">
              <table className="w-full text-[13px]">
                <thead className="bg-surface text-xs text-muted">
                  <tr>
                    <th className="px-3 py-2 text-start font-medium">{t('rcvInvoice')}</th>
                    <th className="px-3 py-2 text-start font-medium">{t('rcvDate')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('rcvRemaining')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('rcvFromThisPayment')}</th>
                    <th className="px-3 py-2 text-end font-medium">{t('rcvLeftAfter')}</th>
                  </tr>
                </thead>
                <tbody>
                  {pickedItems.map((item) => {
                    const left = round2(amountOf(item.remaining) - shareOf(item.id))
                    const error = shareErrors[item.id]
                    return (
                      <tr key={item.id} data-grid-row className="border-t">
                        <td className="px-3 py-2 font-semibold">
                          <bdi dir="auto">{itemLabel(item)}</bdi>
                        </td>
                        <td className="px-3 py-2">
                          <bdi dir="ltr" className="tabular-nums">
                            {formatDate(item.issue_date)}
                          </bdi>
                        </td>
                        <td className="px-3 py-2 text-end">
                          <Price value={item.remaining} />
                        </td>
                        <td data-grid-col="amount" className="px-3 py-2 text-end">
                          <AmountInput
                            aria-label={t('rcvShareOf').replace('{invoice}', itemLabel(item))}
                            className="ms-auto w-32 text-end"
                            invalid={Boolean(error)}
                            value={shares[item.id] ?? ''}
                            disabled={busy}
                            onChange={(value) => {
                              setSharesTouched(true)
                              setShares((current) => ({ ...current, [item.id]: value }))
                              setShareErrors((current) => {
                                const next = { ...current }
                                delete next[item.id]
                                return next
                              })
                            }}
                          />
                          {error && (
                            <p className="mt-1 text-xs text-danger">{t(error)}</p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-end">
                          <Price
                            value={left}
                            className={cn(left < 0 ? 'text-danger' : 'text-muted')}
                          />
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          ) : null}

          <dl className="grid grid-cols-3 gap-3 rounded-lg bg-surface p-3 text-sm">
            <div>
              <dt className="text-xs text-muted">{t('rcvReceived')}</dt>
              <dd className="font-semibold">
                <Price value={totals.received} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t('rcvSpread')}</dt>
              <dd className="font-semibold">
                <Price value={totals.spread} />
              </dd>
            </div>
            <div>
              <dt className="text-xs text-muted">{t('rcvDifference')}</dt>
              <dd className="flex flex-wrap items-center gap-2 font-semibold">
                <Price
                  value={totals.difference}
                  className={cn(totals.difference !== 0 && 'text-danger')}
                />
                {totals.difference === 0 && totals.received > 0 && (
                  <Badge size="sm" tone="success" icon={<Check size={12} />}>
                    {t('rcvMatched')}
                  </Badge>
                )}
              </dd>
            </div>
          </dl>
        </section>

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
  )
}

function emptyValues(): Values {
  return {
    company_id: '',
    amount: '',
    paid_on: '',
    method: 'transfer',
    reference: '',
    note: '',
  }
}
