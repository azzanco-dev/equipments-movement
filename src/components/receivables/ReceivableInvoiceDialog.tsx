import { useEffect, useState } from 'react'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Button,
  ConfirmDialog,
  DatePicker,
  Dialog,
  Field,
  Input,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  receivableInvoiceSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  amountOf,
  amountText,
  parseReceivableAmount,
  RECEIVABLE_NOTE_MAX,
  RECEIVABLE_NUMBER_MAX,
  receivableErrorField,
  receivableErrorMessage,
  receivableFileError,
  receivableVatOf,
  round2,
  type ReceivableItemRow,
} from '@/lib/receivables'
import {
  clearReceivableFile,
  deleteReceivableInvoice,
  saveReceivableInvoice,
  uploadReceivableFile,
} from '@/lib/receivablesData'
import { gridKeyDownCapture } from '@/lib/gridNav'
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
import { clientName, projectName } from './parts'

interface Values {
  company_id: string
  project_id: string
  invoice_number: string
  issue_date: string
  work_month: string
  amount_before_vat: string
  vat_amount: string
  note: string
}

const FIELD_ORDER: readonly (keyof Values)[] = [
  'company_id',
  'project_id',
  'invoice_number',
  'issue_date',
  'amount_before_vat',
  'vat_amount',
  'note',
]

/** The refusals of `save_receivable_invoice` that belong to a field. */
const FIELD_OF_TOKEN: Readonly<Record<string, keyof Values>> = {
  receivable_invoice_number_taken: 'invoice_number',
  invalid_invoice_number: 'invoice_number',
  invalid_company: 'company_id',
  invalid_project: 'project_id',
  invalid_issue_date: 'issue_date',
  invalid_amount: 'amount_before_vat',
  invalid_vat: 'vat_amount',
  invalid_note: 'note',
}

/**
 * «اضافة فاتورة سابقة» / «تعديل الفاتورة» (`receivables.manage`, the Figma
 * dialog `571:30407`): an invoice of the accounting program typed by hand —
 * client, project, number, issue date, «شهر الاعمال» (optional), the amount
 * before VAT and the VAT (15% proposed, editable; the total computed), a
 * file and a note. Saved through `save_receivable_invoice`; a picked file
 * is uploaded after. `fixed` keeps the client and project of the page it
 * opens from.
 */
export function ReceivableInvoiceDialog({
  open,
  onOpenChange,
  invoice,
  fixed,
  onSaved,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The invoice to change; null to add one. */
  invoice: ReceivableItemRow | null
  /** The client and project of the page it opens from. */
  fixed?: { client: NamedPick; project: NamedPick } | null
  /** Saved (fully or the row without its file): the page reads again. */
  onSaved: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const [client, setClient] = useState<NamedPick>(null)
  const [project, setProject] = useState<NamedPick>(null)
  const [values, setValues] = useState<Values>(() => emptyValues())
  const [vatTouched, setVatTouched] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [removeStored, setRemoveStored] = useState(false)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    if (invoice) {
      setClient({ value: invoice.company_id, label: clientName(lang, invoice) })
      setProject(
        invoice.project_id
          ? { value: invoice.project_id, label: projectName(lang, t, invoice) }
          : null,
      )
      setValues({
        company_id: invoice.company_id,
        project_id: invoice.project_id ?? '',
        invoice_number: invoice.invoice_number ?? '',
        issue_date: invoice.issue_date,
        work_month: invoice.work_month_from ?? NO_WORK_MONTH,
        amount_before_vat:
          invoice.amount_before_vat === null
            ? amountText(amountOf(invoice.total))
            : amountText(amountOf(invoice.amount_before_vat)),
        vat_amount: amountText(amountOf(invoice.vat_amount)),
        note: invoice.note ?? '',
      })
      setVatTouched(true)
    } else {
      setClient(fixed?.client ?? null)
      setProject(fixed?.project ?? null)
      setValues({
        ...emptyValues(),
        company_id: fixed?.client?.value ?? '',
        project_id: fixed?.project?.value ?? '',
      })
      setVatTouched(false)
    }
    setFile(null)
    setRemoveStored(false)
    setFileError(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
    // The dialog fills once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  const set = (field: keyof Values, value: string) => {
    setValues((current) => {
      const next = { ...current, [field]: value }
      // The VAT follows the amount until it is typed by hand.
      if (field === 'amount_before_vat' && !vatTouched) {
        const before = parseReceivableAmount(value)
        next.vat_amount =
          before === null || Number.isNaN(before)
            ? ''
            : amountText(receivableVatOf(before))
      }
      return next
    })
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const before = parseReceivableAmount(values.amount_before_vat)
  const vat = parseReceivableAmount(values.vat_amount)
  const total =
    before !== null && !Number.isNaN(before)
      ? round2(before + (vat !== null && !Number.isNaN(vat) ? vat : 0))
      : null

  const stored =
    invoice?.file_path && !removeStored && invoice.file_name
      ? { name: invoice.file_name, size: null }
      : null

  const save = async () => {
    if (saving) return
    setMessage(null)
    const found = validateWithSchema<Values>(receivableInvoiceSchema, values)
    const pickedError = file ? receivableFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`rcv-invoice-${first}`))
      return
    }
    if (pickedError || before === null) return

    setSaving(true)
    const result = await saveReceivableInvoice({
      id: invoice?.id ?? null,
      companyId: values.company_id,
      projectId: values.project_id,
      invoiceNumber: values.invoice_number.trim(),
      issueDate: values.issue_date,
      workMonth: values.work_month === NO_WORK_MONTH ? null : values.work_month,
      amountBeforeVat: before,
      vatAmount: vat === null || Number.isNaN(vat) ? 0 : vat,
      note: values.note.trim() || null,
    })
    if (result.error) {
      setSaving(false)
      const field = receivableErrorField(result.error, FIELD_OF_TOKEN)
      const key = receivableErrorMessage(result.error)
      if (field) {
        setErrors({ [field]: key })
        requestAnimationFrame(() => focusFieldControl(`rcv-invoice-${field}`))
      } else setMessage(key)
      return
    }
    const savedId = result.data
    try {
      if (file) await uploadReceivableFile('invoice', savedId, file)
      else if (removeStored && invoice?.file_path) {
        const cleared = await clearReceivableFile('invoice', savedId)
        if (cleared.error) throw cleared.error
      }
    } catch {
      // The invoice is saved; only its file failed (the toast says so).
      setSaving(false)
      onSaved('rcvSavedFileFailed')
      return
    }
    setSaving(false)
    onSaved(invoice ? 'rcvInvoiceUpdated' : 'rcvInvoiceAdded')
  }

  const today = saudiDateKey()
  const control = (field: keyof Values) => ({
    name: `rcv-invoice-${field}`,
    error: errors[field] ? t(errors[field]) : undefined,
  })

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={invoice ? t('rcvEditInvoiceTitle') : t('rcvAddInvoiceTitle')}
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
          <Button variant="primary" loading={saving} onClick={() => void save()}>
            {invoice ? t('save') : t('rcvAddInvoiceAction')}
          </Button>
        </>
      }
    >
      {/* «خلي التنقل بين الحقول … بالاسهم»: its three rows of fields. */}
      <div className="space-y-4" onKeyDownCapture={gridKeyDownCapture}>
        <DialogMessage message={message} />
        <div data-grid-row className="grid gap-4 sm:grid-cols-2">
          <div data-grid-col="name" className="min-w-0">
            <Field label={t('rcvClient')} required {...control('company_id')}>
              {(props) => (
                <ReceivableClientSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={saving}
                  value={client}
                  onChange={(next) => {
                    setClient(next)
                    if (next?.value !== client?.value) {
                      setProject(null)
                      set('project_id', '')
                    }
                    set('company_id', next?.value ?? '')
                  }}
                />
              )}
            </Field>
          </div>
          <div data-grid-col="project" className="min-w-0">
            <Field label={t('rcvProject')} required {...control('project_id')}>
              {(props) => (
                <ReceivableProjectSelect
                  id={props.id}
                  invalid={props.invalid}
                  disabled={saving}
                  companyId={client?.value ?? null}
                  value={project}
                  onChange={(next) => {
                    setProject(next)
                    set('project_id', next?.value ?? '')
                  }}
                />
              )}
            </Field>
          </div>
        </div>
        <div data-grid-row className="grid gap-4 sm:grid-cols-3">
          <div data-grid-col="name" className="min-w-0">
            <Field label={t('rcvInvoiceNumber')} required {...control('invoice_number')}>
              {(props) => (
                <Input
                  {...props}
                  dir="auto"
                  value={values.invoice_number}
                  maxLength={RECEIVABLE_NUMBER_MAX + 10}
                  disabled={saving}
                  onChange={(event) => set('invoice_number', event.target.value)}
                />
              )}
            </Field>
          </div>
          <div data-grid-col="date" className="min-w-0">
            <Field label={t('rcvIssueDate')} required {...control('issue_date')}>
              {(props) => (
                <DatePicker
                  id={props.id}
                  invalid={props.invalid}
                  value={values.issue_date}
                  max={today}
                  disabled={saving}
                  onChange={(value) => set('issue_date', value)}
                />
              )}
            </Field>
          </div>
          <div data-grid-col="month" className="min-w-0">
            <Field label={t('rcvWorkMonth')} name="rcv-invoice-work_month">
              {(props) => (
                <WorkMonthSelect
                  id={props.id}
                  value={values.work_month}
                  disabled={saving}
                  onChange={(value) => set('work_month', value)}
                />
              )}
            </Field>
          </div>
        </div>
        <div data-grid-row className="grid gap-4 sm:grid-cols-3">
          <div data-grid-col="amount" className="min-w-0">
            <Field
              label={t('rcvBeforeVat')}
              required
              {...control('amount_before_vat')}
            >
              {(props) => (
                <AmountInput
                  {...props}
                  value={values.amount_before_vat}
                  disabled={saving}
                  onChange={(value) => set('amount_before_vat', value)}
                />
              )}
            </Field>
          </div>
          <div data-grid-col="vat" className="min-w-0">
            <Field label={t('rcvVatAmount')} {...control('vat_amount')}>
              {(props) => (
                <AmountInput
                  {...props}
                  value={values.vat_amount}
                  disabled={saving}
                  onChange={(value) => {
                    setVatTouched(true)
                    set('vat_amount', value)
                  }}
                />
              )}
            </Field>
          </div>
          <div className="flex flex-col justify-end rounded-lg bg-surface px-3 py-2">
            <span className="text-xs text-muted">{t('rcvTotalWithVat')}</span>
            {total === null ? (
              <span className="text-lg font-bold text-muted">—</span>
            ) : (
              <Price value={total} className="text-lg font-bold" />
            )}
          </div>
        </div>
        <Field
          label={t('rcvInvoiceFile')}
          name="rcv-invoice-file"
          error={fileError ? t(fileError) : undefined}
        >
          {(props) => (
            <SalesInvoiceFileField
              id={props.id}
              file={file}
              stored={stored}
              invalid={props.invalid}
              disabled={saving}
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
              disabled={saving}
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
    project_id: '',
    invoice_number: '',
    issue_date: '',
    work_month: NO_WORK_MONTH,
    amount_before_vat: '',
    vat_amount: '',
    note: '',
  }
}

/** «حذف الفاتورة»: only a typed invoice with no posted payment
 *  (`delete_receivable_invoice`; a paid one is refused with its message). */
export function DeleteReceivableInvoiceDialog({
  open,
  onOpenChange,
  invoice,
  onDeleted,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoice: ReceivableItemRow | null
  onDeleted: () => void
}) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  useEffect(() => {
    if (open) {
      setBusy(false)
      setMessage(null)
    }
  }, [open])
  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && busy) return
        onOpenChange(next)
      }}
      tone="danger"
      title={t('rcvDeleteInvoiceTitle').replace(
        '{number}',
        invoice?.invoice_number ?? '',
      )}
      description={message ? t(message) : t('rcvDeleteInvoiceBody')}
      confirmLabel={t('rcvDeleteInvoiceAction')}
      cancelLabel={t('cancel')}
      loading={busy}
      onConfirm={async () => {
        if (!invoice || busy) return
        setBusy(true)
        const result = await deleteReceivableInvoice(invoice.id)
        setBusy(false)
        if (result.error) {
          setMessage(receivableErrorMessage(result.error, 'rcvErrDeleteFailed'))
          return
        }
        onDeleted()
      }}
    />
  )
}
