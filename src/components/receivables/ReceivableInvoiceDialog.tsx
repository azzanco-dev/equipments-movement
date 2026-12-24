import { useEffect, useState } from 'react'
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
  /** «مبلغ الفاتورة شامل الضريبة»: the one amount, its VAT inside. */
  total: string
  note: string
}

const FIELD_ORDER: readonly (keyof Values)[] = [
  'company_id',
  'project_id',
  'invoice_number',
  'issue_date',
  'total',
  'note',
]

/** The refusals of `save_receivable_invoice` that belong to a field. */
const FIELD_OF_TOKEN: Readonly<Record<string, keyof Values>> = {
  receivable_invoice_number_taken: 'invoice_number',
  invalid_invoice_number: 'invoice_number',
  invalid_company: 'company_id',
  invalid_project: 'project_id',
  invalid_issue_date: 'issue_date',
  invalid_amount: 'total',
  invalid_note: 'note',
}

/**
 * «اضافة فاتورة سابقة» / «تعديل الفاتورة» (`receivables.manage`, the Figma
 * dialog `571:30407`): an invoice of the accounting program typed by hand —
 * client, project, number, issue date, «شهر الاعمال» (optional), ONE amount
 * with its VAT inside (owner 2026-12-23, «خليه حقل واحد مبلغ الفاتورة شامل
 * الضريبة»; no split is derived: old invoices are not all at 15%), a file
 * and a note. An edit shows the stored total; 0286 keeps a stored breakdown
 * while the total stays and clears it when the total changes. Saved through `save_receivable_invoice`; a picked file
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
        total: amountText(amountOf(invoice.total)),
        note: invoice.note ?? '',
      })
    } else {
      setClient(fixed?.client ?? null)
      setProject(fixed?.project ?? null)
      setValues({
        ...emptyValues(),
        company_id: fixed?.client?.value ?? '',
        project_id: fixed?.project?.value ?? '',
      })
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
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const total = parseReceivableAmount(values.total)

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
    if (pickedError || total === null || Number.isNaN(total)) return

    setSaving(true)
    const result = await saveReceivableInvoice({
      id: invoice?.id ?? null,
      companyId: values.company_id,
      projectId: values.project_id,
      invoiceNumber: values.invoice_number.trim(),
      issueDate: values.issue_date,
      workMonth: values.work_month === NO_WORK_MONTH ? null : values.work_month,
      total,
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
                  allowTyping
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
            <Field label={t('rcvInvoiceAmountWithVat')} required {...control('total')}>
              {(props) => (
                <AmountInput
                  {...props}
                  value={values.total}
                  disabled={saving}
                  onChange={(value) => set('total', value)}
                />
              )}
            </Field>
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
    total: '',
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
