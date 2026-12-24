import { useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { AmountInput } from '@/components/receivables/dialogParts'
import {
  SalesInvoiceFileField,
  TypedTotalCheck,
} from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  Button,
  DatePicker,
  Dialog,
  Field,
  Input,
  Notice,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  mapDatabaseErrorToField,
  salesInvoiceEditSchema,
  type PostgresLikeError,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  SALES_INVOICE_FIELD_RULES,
  SALES_INVOICE_NUMBER_MAX,
  salesInvoiceErrorMessage,
  salesInvoiceFileError,
  typedTotalText,
  typedTotalValue,
  type SalesInvoiceFormValues,
  type SalesInvoiceRow,
} from '@/lib/salesInvoices'
import {
  clearSalesInvoiceFile,
  deleteSalesInvoice,
  SalesInvoiceFileError,
  updateSalesInvoice,
  uploadSalesInvoiceFile,
} from '@/lib/salesInvoicesData'

type EditValues = Pick<
  SalesInvoiceFormValues,
  'invoice_number' | 'invoice_date' | 'typed_total'
>

const EDIT_FIELD_ORDER = ['invoice_number', 'invoice_date', 'typed_total'] as const

/**
 * «تعديل الفاتورة»: the number, the date, «مبلغ الفاتورة شامل الضريبة»
 * (0294, shown once the database has it; empty = the calculated total, with
 * the calculated total and the difference under it) and the file
 * (`sales.manage`). The number, the date and the typed total go through
 * `update_sales_invoice`; a picked file is
 * uploaded and replaces the stored one, a removed file is taken off. The
 * months of an invoice are not edited here. A refusal stays inside the
 * dialog: a field message when a rule matches, else one message.
 */
export function EditSalesInvoiceDialog({
  invoice,
  open,
  onOpenChange,
  onSaved,
  onChanged,
}: {
  invoice: SalesInvoiceRow
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Everything saved: the page closes the dialog, refetches and says so. */
  onSaved: () => void
  /** Part of the edit was saved (the page refetches; the dialog stays). */
  onChanged: () => void
}) {
  const { t } = useI18n()
  const [number, setNumber] = useState(invoice.invoice_number)
  const [date, setDate] = useState(invoice.invoice_date)
  const typedSupported = invoice.typed_total !== undefined
  const storedTyped = typedTotalText(invoice.typed_total)
  const [typed, setTyped] = useState(storedTyped)
  const [file, setFile] = useState<File | null>(null)
  const [removeStored, setRemoveStored] = useState(false)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<EditValues>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setNumber(invoice.invoice_number)
    setDate(invoice.invoice_date)
    setTyped(storedTyped)
    setFile(null)
    setRemoveStored(false)
    setFileError(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [open, invoice.invoice_number, invoice.invoice_date, storedTyped])

  const stored =
    invoice.file_path && !removeStored && invoice.file_name
      ? { name: invoice.file_name, size: invoice.file_size }
      : null

  const save = async () => {
    if (saving) return
    setMessage(null)
    const values: EditValues = {
      invoice_number: number,
      invoice_date: date,
      typed_total: typedSupported ? typed : '',
    }
    const found = validateWithSchema<EditValues>(salesInvoiceEditSchema, values)
    const pickedError = file ? salesInvoiceFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const first = EDIT_FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`edit-${first}`))
      return
    }
    if (pickedError) return

    setSaving(true)
    const typedValue = typedTotalValue(typed)
    const typedChanged =
      typedSupported && typedTotalText(typedValue) !== storedTyped
    const headChanged =
      number.trim() !== invoice.invoice_number ||
      date !== invoice.invoice_date ||
      typedChanged
    if (headChanged) {
      const result = await updateSalesInvoice({
        id: invoice.id,
        invoiceNumber: number,
        invoiceDate: date,
        ...(typedChanged ? { typedTotal: typedValue } : {}),
      })
      if (result.error) {
        setSaving(false)
        const mapped = mapDatabaseErrorToField<SalesInvoiceFormValues>(
          result.error,
          SALES_INVOICE_FIELD_RULES,
        )
        if (
          mapped?.invoice_number ||
          mapped?.invoice_date ||
          (typedChanged && mapped?.typed_total)
        ) {
          setErrors({
            invoice_number: mapped.invoice_number,
            invoice_date: mapped.invoice_date,
            typed_total: mapped.typed_total,
          })
          const field = EDIT_FIELD_ORDER.find((item) => mapped[item])
          if (field)
            requestAnimationFrame(() => focusFieldControl(`edit-${field}`))
          return
        }
        setMessage(salesInvoiceErrorMessage(result.error))
        return
      }
    }
    try {
      if (file) await uploadSalesInvoiceFile(invoice.id, file)
      else if (removeStored && invoice.file_path) {
        const cleared = await clearSalesInvoiceFile(invoice.id)
        if (cleared.error) throw cleared.error
      }
    } catch (error) {
      setSaving(false)
      setMessage(
        error instanceof SalesInvoiceFileError
          ? error.error
            ? salesInvoiceErrorMessage(error.error, error.key)
            : error.key
          : salesInvoiceErrorMessage(error as PostgresLikeError),
      )
      if (headChanged) onChanged()
      return
    }
    setSaving(false)
    onSaved()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('salesInvoiceEditTitle')}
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
            {t('save')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        <Field
          label={t('salesInvoiceNumber')}
          required
          name="edit-invoice_number"
          error={errors.invoice_number ? t(errors.invoice_number) : undefined}
        >
          {(control) => (
            <Input
              {...control}
              dir="auto"
              value={number}
              maxLength={SALES_INVOICE_NUMBER_MAX + 10}
              disabled={saving}
              onChange={(event) => {
                setNumber(event.target.value)
                setErrors((current) => ({ ...current, invoice_number: undefined }))
              }}
            />
          )}
        </Field>
        <Field
          label={t('salesInvoiceDate')}
          required
          name="edit-invoice_date"
          error={errors.invoice_date ? t(errors.invoice_date) : undefined}
        >
          {(control) => (
            <DatePicker
              id={control.id}
              invalid={control.invalid}
              value={date}
              disabled={saving}
              onChange={(value) => {
                setDate(value)
                setErrors((current) => ({ ...current, invoice_date: undefined }))
              }}
            />
          )}
        </Field>
        {typedSupported && (
          <Field
            label={
              <>
                {t('salesInvoiceTypedTotal')}{' '}
                <span className="text-xs font-normal text-muted">
                  {t('salesInvoiceOptional')}
                </span>
              </>
            }
            name="edit-typed_total"
            hint={t('salesInvoiceTypedTotalHint')}
            error={errors.typed_total ? t(errors.typed_total) : undefined}
          >
            {(control) => (
              <AmountInput
                {...control}
                value={typed}
                disabled={saving}
                onChange={(value) => {
                  setTyped(value)
                  setErrors((current) => ({ ...current, typed_total: undefined }))
                }}
              />
            )}
          </Field>
        )}
        {typedSupported && typedTotalValue(typed) !== null && (
          <TypedTotalCheck
            typedTotal={typedTotalValue(typed) ?? 0}
            calculatedTotal={invoice.calculated_total ?? invoice.total}
            className="rounded-lg bg-surface p-3"
          />
        )}
        <Field
          label={t('salesInvoiceFileLabel')}
          name="edit-file"
          hint={t('salesInvoiceFileHint')}
          error={fileError ? t(fileError) : undefined}
        >
          {(control) => (
            <SalesInvoiceFileField
              id={control.id}
              file={file}
              stored={stored}
              invalid={control.invalid}
              disabled={saving}
              onPick={(picked) => {
                setFile(picked)
                setFileError(salesInvoiceFileError(picked))
              }}
              onRemove={() => {
                if (file) setFile(null)
                else setRemoveStored(true)
                setFileError(null)
              }}
            />
          )}
        </Field>
      </div>
    </Dialog>
  )
}

/**
 * «حذف الفاتورة»: a destructive confirm. `delete_sales_invoice` returns
 * every month of the invoice to «جاهز للفوترة»; the file's object is removed
 * after. A refusal shows its mapped message.
 */
export function DeleteSalesInvoiceDialog({
  invoice,
  open,
  onOpenChange,
  onDeleted,
  onRefused,
}: {
  invoice: Pick<SalesInvoiceRow, 'id' | 'invoice_number'>
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
  onRefused?: (message: TranslationKey) => void
}) {
  const { t } = useI18n()
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setMessage(null)
    setSaving(false)
  }, [open])

  const remove = async () => {
    if (saving) return
    setSaving(true)
    setMessage(null)
    const result = await deleteSalesInvoice(invoice.id)
    setSaving(false)
    if (result.error) {
      const key = salesInvoiceErrorMessage(result.error)
      setMessage(key)
      onRefused?.(key)
      return
    }
    onDeleted()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={
        <span className="inline-flex items-center gap-2">
          <Trash2 size={18} aria-hidden="true" className="text-danger" />
          <span>
            {t('salesInvoiceDelete')}{' '}
            <bdi dir="ltr">{invoice.invoice_number}</bdi>
          </span>
        </span>
      }
      description={t('salesInvoiceDeleteDesc')}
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
          <Button variant="danger" loading={saving} onClick={() => void remove()}>
            {t('salesInvoiceDelete')}
          </Button>
        </>
      }
    >
      {message && (
        <Notice tone="danger" size="compact">
          {t(message)}
        </Notice>
      )}
    </Dialog>
  )
}
