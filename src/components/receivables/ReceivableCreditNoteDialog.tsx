import { useEffect, useRef, useState } from 'react'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Button,
  DatePicker,
  Dialog,
  Field,
  Input,
  Notice,
  Select,
  Spinner,
  StatCard,
  Textarea,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  focusFieldControl,
  receivableCreditNoteSchema,
  receivableVoidSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  amountOf,
  creditNoteRemainingAfter,
  parseReceivableAmount,
  RECEIVABLE_CREDIT_NUMBER_MAX,
  RECEIVABLE_REASON_MAX,
  receivableErrorField,
  receivableErrorMessage,
  receivableFileError,
  type ReceivableCreditNoteRow,
  type ReceivableItemRow,
  type ReceivableProjectRow,
} from '@/lib/receivables'
import {
  fetchReceivableOpenItems,
  fetchReceivableProjects,
  recordReceivableCreditNote,
  uploadReceivableFile,
  voidReceivableCreditNote,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  AmountInput,
  DialogMessage,
  ReceivableClientSelect,
  type NamedPick,
} from './dialogParts'
import { formatAmount, projectName } from './parts'

/** The «بدون مشروع» line in the project select. */
const NO_PROJECT_LINE = 'none'

interface Values {
  item_id: string
  note_number: string
  issued_on: string
  amount: string
  reason: string
}

const FIELD_ORDER: readonly (keyof Values)[] = [
  'item_id',
  'note_number',
  'issued_on',
  'amount',
  'reason',
]

/** The refusals of `record_receivable_credit_note` that belong to a field. */
const FIELD_OF_TOKEN: Record<string, keyof Values> = {
  credit_note_invalid_item: 'item_id',
  invalid_item: 'item_id',
  invalid_credit_note_number: 'note_number',
  credit_note_number_taken: 'note_number',
  invalid_credit_note_date: 'issued_on',
  credit_note_exceeds_remaining: 'amount',
  invalid_amount: 'amount',
  reason_required: 'reason',
}

/**
 * «اشعار دائن» (0290, the Figma dialog `574:34920` of the frame
 * `574:35468`, kept from 2026-12-22 and back in scope on 2026-12-24, «رجع
 * اشعار دائن»): a credit note on ONE invoice of the line, which lowers what
 * remains on it. «الفاتورة»* (the line's open invoices, the one of the card
 * picked), its «اجمالي الفاتورة» and «المتبقي», «رقم الاشعار»* (typed),
 * «التاريخ»* (from the invoice's date up to today), «المبلغ»* (at most the
 * remaining), «السبب»*, «ملف الاشعار» (no star, no hint), and the line
 * «المتبقي بعد الاشعار» (the drawing's «الباقي» follows the section's word
 * of 2026-12-23: «المتبقي», never «الباقي»). Saved through `record_receivable_credit_note`
 * (`receivables.payments`), then the file.
 *
 * Opened without `items` (owner 2026-12-24, «خلي زر اشعار دائن يكون في مكان
 * اضافي ايضا, مثل النظرة العامة»: the main page's header), the client and
 * his line are picked first, as «تسجيل سداد» does there: «العميل»* (searched),
 * «المشروع»* (his lines with something open; alone when only one), then that
 * line's open invoices are read.
 */
export function ReceivableCreditNoteDialog({
  open,
  onOpenChange,
  items,
  preselect,
  client,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The line's items; the open invoices are offered. Without them the
   *  client and his line are picked in the dialog. */
  items?: readonly ReceivableItemRow[]
  /** The invoice of the card it opens from. */
  preselect: string | null
  /** The client's name, for the description (the picked one without
   *  `items`). */
  client?: string
  onSaved: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const picking = items === undefined
  const [pickedClient, setPickedClient] = useState<NamedPick>(null)
  const [accounts, setAccounts] = useState<ReceivableProjectRow[] | null>(null)
  const [account, setAccount] = useState('')
  const [loadedItems, setLoadedItems] = useState<ReceivableItemRow[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState(false)
  const [clientError, setClientError] = useState(false)
  const ticket = useRef(0)
  const offered = (items ?? loadedItems ?? []).filter(
    (item) => item.is_open && item.kind !== 'balance',
  )
  const clientLabel = picking ? (pickedClient?.label ?? '') : (client ?? '')
  const [values, setValues] = useState<Values>(emptyValues(preselect))
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  /** The open invoices of one line («بدون مشروع» = null). */
  const loadItems = async (companyId: string, projectId: string | null) => {
    const mine = (ticket.current += 1)
    setLoading(true)
    setLoadError(false)
    setLoadedItems(null)
    try {
      const rows = await fetchReceivableOpenItems(companyId, projectId)
      if (mine !== ticket.current) return
      setLoadedItems(rows)
    } catch {
      if (mine === ticket.current) setLoadError(true)
    }
    if (mine === ticket.current) setLoading(false)
  }

  /** The client's lines with something open; the only one is picked. */
  const loadAccounts = async (companyId: string) => {
    const mine = (ticket.current += 1)
    setLoading(true)
    setLoadError(false)
    setAccounts(null)
    setLoadedItems(null)
    try {
      const rows = (await fetchReceivableProjects([companyId])).filter(
        (row) => row.open_items > 0,
      )
      if (mine !== ticket.current) return
      setAccounts(rows)
      setLoading(false)
      if (rows.length === 1) {
        setAccount(rows[0].project_id ?? NO_PROJECT_LINE)
        void loadItems(companyId, rows[0].project_id)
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
    setPickedClient(null)
    setAccounts(null)
    setAccount('')
    setLoadedItems(null)
    setLoading(false)
    setLoadError(false)
    setClientError(false)
    setValues(emptyValues(preselect))
    setErrors({})
    setFile(null)
    setFileError(null)
    setMessage(null)
    setSaving(false)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const item = offered.find((row) => row.id === values.item_id) ?? null
  const amount = parseReceivableAmount(values.amount)
  const after = item ? creditNoteRemainingAfter(item.remaining, amount) : null
  const today = saudiDateKey()

  const set = (field: keyof Values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const save = async () => {
    if (saving) return
    setMessage(null)
    const found = validateWithSchema<Values>(receivableCreditNoteSchema, values)
    if (!found.amount && item && amount !== null && amount > amountOf(item.remaining))
      found.amount = 'rcvErrCreditAbove'
    if (
      !found.issued_on &&
      item &&
      (values.issued_on < item.issue_date || values.issued_on > today)
    )
      found.issued_on = 'rcvErrCreditDate'
    const pickedError = file ? receivableFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const noClient = picking && !pickedClient
    setClientError(noClient)
    if (noClient) {
      requestAnimationFrame(() => focusFieldControl('rcv-credit-client'))
      return
    }
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`rcv-credit-${first}`))
      return
    }
    if (pickedError || !item || amount === null || Number.isNaN(amount)) return

    setSaving(true)
    const result = await recordReceivableCreditNote({
      itemId: item.id,
      noteNumber: values.note_number.trim(),
      issuedOn: values.issued_on,
      amount,
      reason: values.reason.trim(),
    })
    if (result.error) {
      setSaving(false)
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      const key = receivableErrorMessage(result.error)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-credit-${field}`))
      } else setMessage(key)
      return
    }
    if (file) {
      try {
        await uploadReceivableFile('credit', result.data, file)
      } catch {
        setSaving(false)
        onSaved('rcvCreditSavedFileFailed')
        return
      }
    }
    setSaving(false)
    onSaved('rcvCreditRecorded')
  }

  const control = (field: keyof Values) => ({
    name: `rcv-credit-${field}`,
    error: errors[field] ? t(errors[field]) : undefined,
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('rcvCreditNote')}
      description={
        item
          ? t('rcvCreditNoteOn')
              .replace('{invoice}', item.invoice_number ?? '—')
              .replace('{client}', clientLabel)
          : clientLabel || undefined
      }
      size="md"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {t('rcvCreditSave')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <DialogMessage message={message} />
        {picking && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label={t('rcvClient')}
              required
              name="rcv-credit-client"
              error={clientError ? t('rcvErrClientRequired') : undefined}
            >
              {(props) => (
                <ReceivableClientSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={saving}
                  value={pickedClient}
                  onChange={(next) => {
                    setPickedClient(next)
                    setClientError(false)
                    setAccount('')
                    setAccounts(null)
                    setLoadedItems(null)
                    set('item_id', '')
                    if (next) void loadAccounts(next.value)
                    else ticket.current += 1
                  }}
                />
              )}
            </Field>
            <Field label={t('rcvProject')} required name="rcv-credit-account">
              {(props) => (
                <Select
                  id={props.id}
                  value={account || undefined}
                  placeholder={
                    pickedClient && accounts?.length === 0
                      ? t('rcvNothingOpen')
                      : t('rcvPickProject')
                  }
                  disabled={saving || !accounts || accounts.length === 0}
                  options={(accounts ?? []).map((row) => ({
                    value: row.project_id ?? NO_PROJECT_LINE,
                    label: projectName(lang, t, row),
                    description: t('rcvRemainingIs').replace(
                      '{amount}',
                      formatAmount(amountOf(row.remaining)),
                    ),
                  }))}
                  onValueChange={(next) => {
                    setAccount(next)
                    set('item_id', '')
                    if (pickedClient)
                      void loadItems(
                        pickedClient.value,
                        next === NO_PROJECT_LINE ? null : next,
                      )
                  }}
                />
              )}
            </Field>
          </div>
        )}
        {picking && loading && (
          <div className="flex items-center gap-2 text-sm text-muted">
            <Spinner size="sm" />
            {t('loading')}
          </div>
        )}
        {picking && loadError && (
          <Notice tone="danger" size="compact">
            {t('rcvErrItemsLoad')}
          </Notice>
        )}
        <Field label={t('rcvInvoice')} required {...control('item_id')}>
          {(props) => (
            <Select
              id={props.id}
              invalid={props.invalid}
              value={values.item_id || undefined}
              placeholder={
                picking && loadedItems && offered.length === 0
                  ? t('rcvNothingOpen')
                  : t('rcvErrPickInvoice')
              }
              disabled={saving || offered.length === 0}
              options={offered.map((row) => ({
                value: row.id,
                label: row.invoice_number ?? '—',
                description: `${formatDate(row.issue_date)} · ${t(
                  'rcvRemainingIs',
                ).replace('{amount}', formatAmount(amountOf(row.remaining)))}`,
              }))}
              onValueChange={(value) => set('item_id', value)}
            />
          )}
        </Field>
        {item && (
          <div className="grid grid-cols-2 gap-3">
            <StatCard
              size="sm"
              label={t('rcvInvoiceTotalLabel')}
              value={<Price value={item.total} />}
            />
            <StatCard
              size="sm"
              label={t('rcvRemaining')}
              value={<Price value={item.remaining} />}
            />
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label={t('rcvCreditNumber')} required {...control('note_number')}>
            {(props) => (
              <Input
                {...props}
                dir="auto"
                autoComplete="off"
                value={values.note_number}
                maxLength={RECEIVABLE_CREDIT_NUMBER_MAX + 10}
                disabled={saving}
                onChange={(event) => set('note_number', event.target.value)}
              />
            )}
          </Field>
          <Field label={t('rcvCreditDate')} required {...control('issued_on')}>
            {(props) => (
              <DatePicker
                allowTyping
                id={props.id}
                invalid={props.invalid}
                value={values.issued_on}
                min={item?.issue_date}
                max={today}
                disabled={saving}
                onChange={(value) => set('issued_on', value)}
              />
            )}
          </Field>
        </div>
        <Field label={t('rcvAmount')} required {...control('amount')}>
          {(props) => (
            <AmountInput
              {...props}
              value={values.amount}
              disabled={saving}
              onChange={(value) => set('amount', value)}
            />
          )}
        </Field>
        <Field label={t('rcvCreditReason')} required {...control('reason')}>
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={values.reason}
              maxLength={RECEIVABLE_REASON_MAX + 10}
              disabled={saving}
              onChange={(event) => set('reason', event.target.value)}
            />
          )}
        </Field>
        <Field
          label={t('rcvCreditFile')}
          name="rcv-credit-file"
          error={fileError ? t(fileError) : undefined}
        >
          {(props) => (
            <SalesInvoiceFileField
              id={props.id}
              file={file}
              invalid={props.invalid}
              disabled={saving}
              onPick={(next) => {
                setFile(next)
                setFileError(receivableFileError(next))
              }}
              onRemove={() => {
                setFile(null)
                setFileError(null)
              }}
            />
          )}
        </Field>
        {after !== null && (
          <div className="flex items-baseline justify-between gap-3 rounded-lg bg-surface px-3 py-2.5">
            <span className="text-sm font-medium">{t('rcvCreditRemainingAfter')}</span>
            <Price
              value={after}
              className={cn('text-base font-bold', after < 0 && 'text-danger')}
            />
          </div>
        )}
      </div>
    </Dialog>
  )
}

function emptyValues(preselect: string | null): Values {
  return {
    item_id: preselect ?? '',
    note_number: '',
    issued_on: saudiDateKey(),
    amount: '',
    reason: '',
  }
}

/**
 * «الغاء الاشعار» (`receivables.payments`): a credit note is cancelled with
 * a reason, never deleted (`void_receivable_credit_note`); its invoice's
 * remaining comes back and the line stays, struck, with the reason.
 */
export function ReceivableCreditVoidDialog({
  note,
  onOpenChange,
  onVoided,
}: {
  note: ReceivableCreditNoteRow | null
  onOpenChange: (open: boolean) => void
  onVoided: () => void
}) {
  const { t } = useI18n()
  const [reason, setReason] = useState('')
  const [errors, setErrors] = useState<FieldErrors<{ reason: string }>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)
  const open = note !== null

  useEffect(() => {
    if (!open) return
    setReason('')
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open])

  const save = async () => {
    if (!note || saving) return
    setMessage(null)
    const found = validateWithSchema<{ reason: string }>(receivableVoidSchema, {
      reason,
    })
    setErrors(found)
    if (found.reason) {
      requestAnimationFrame(() => focusFieldControl('rcv-credit-void-reason'))
      return
    }
    setSaving(true)
    const result = await voidReceivableCreditNote(note.id, reason.trim())
    setSaving(false)
    if (result.error) {
      setMessage(receivableErrorMessage(result.error))
      return
    }
    onVoided()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('rcvCreditVoidTitle')}
      description={
        note
          ? t('rcvCreditVoidOf')
              .replace('{number}', note.note_number)
              .replace('{amount}', formatAmount(amountOf(note.amount)))
          : undefined
      }
      size="sm"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button variant="danger" loading={saving} onClick={() => void save()}>
            {t('rcvCreditVoidTitle')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <DialogMessage message={message} />
        <Field
          label={t('rcvVoidReason')}
          required
          name="rcv-credit-void-reason"
          error={errors.reason ? t(errors.reason) : undefined}
        >
          {(props) => (
            <Textarea
              {...props}
              rows={3}
              value={reason}
              maxLength={RECEIVABLE_REASON_MAX + 10}
              disabled={saving}
              onChange={(event) => {
                setReason(event.target.value)
                setErrors({})
              }}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}
