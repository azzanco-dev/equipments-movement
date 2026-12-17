import { useCallback, useEffect, useMemo, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import { SupplierUnitsPicker } from '@/components/supplierInvoices/SupplierUnitsPicker'
import {
  Button,
  Checkbox,
  DatePicker,
  Dialog,
  Field,
  Input,
  Notice,
  Select,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  mapDatabaseErrorToField,
  supplierInvoiceEditSchema,
  validateWithSchema,
  type FieldErrors,
  type PostgresLikeError,
} from '@/lib/formValidation'
import { localizedName } from '@/lib/localizedName'
import {
  monthKeyOf,
  monthLabel,
  monthStartOf,
  type MonthKey,
} from '@/lib/sales'
import { recentMonthStarts, salesInvoiceFileError } from '@/lib/salesInvoices'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  amountText,
  canTick,
  headerChanged,
  isCashInvoice,
  partyKeyOf,
  refusedMonthId,
  SUPPLIER_INVOICE_FIELD_RULES,
  SUPPLIER_INVOICE_NUMBER_MAX,
  SUPPLIER_INVOICE_STALE_TOKENS,
  supplierInvoiceErrorMessage,
  supplierInvoiceErrorText,
  supplierInvoiceErrorToken,
  updateSupplierInvoiceCall,
  type SupplierInvoiceFormValues,
  type SupplierInvoiceLine,
  type SupplierInvoiceRow,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import {
  addSupplierInvoiceMonths,
  clearSupplierInvoiceFile,
  deleteSupplierInvoice,
  fetchPartyWaitingRows,
  removeSupplierInvoiceMonths,
  SupplierInvoiceFileError,
  updateSupplierInvoice,
  uploadSupplierInvoiceFile,
} from '@/lib/supplierInvoicesData'

type EditValues = Pick<
  SupplierInvoiceFormValues,
  'invoice_number' | 'invoice_date' | 'supplier_amount'
>
const EDIT_ORDER = [
  'invoice_number',
  'invoice_date',
  'supplier_amount',
] as const

/** A message naming the unit a refusal is about, when the DETAIL names one. */
export function withUnitCode(
  text: string,
  error: PostgresLikeError | null | undefined,
  codeOf: (monthId: string) => string | null | undefined,
): string {
  const id = refusedMonthId(error)
  const code = id ? codeOf(id) : null
  return code ? `${text} (${code})` : text
}

/** The work months a list may choose: the current Saudi month and the 23
 *  before it, newest first. */
export function recentMonthKeys(): MonthKey[] {
  return recentMonthStarts(saudiDateKey(), 24).map((start) => monthKeyOf(start))
}

/**
 * «تعديل الفاتورة» (`purchasing.manage`): the supplier's number, the date,
 * the supplier's amount (emptied = cleared) through `update_supplier_invoice`,
 * and the file — a picked file replaces the stored one, a removed file is
 * taken off. A refusal stays inside the dialog: under its field when a rule
 * matches, else one message.
 */
export function EditSupplierInvoiceDialog({
  invoice,
  open,
  onOpenChange,
  onSaved,
  onChanged,
}: {
  invoice: SupplierInvoiceRow
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaved: () => void
  /** Part of the edit was saved (the page refetches; the dialog stays). */
  onChanged: () => void
}) {
  const { t } = useI18n()
  // 0256 «نقدي»: the program's number stays, no supplier's amount, no file:
  // only the date is edited.
  const cash = isCashInvoice(invoice)
  const [values, setValues] = useState<EditValues>({
    invoice_number: invoice.invoice_number,
    invoice_date: invoice.invoice_date,
    supplier_amount: amountText(invoice.supplier_amount),
  })
  const [file, setFile] = useState<File | null>(null)
  const [removeStored, setRemoveStored] = useState(false)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<EditValues>>({})
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setValues({
      invoice_number: invoice.invoice_number,
      invoice_date: invoice.invoice_date,
      supplier_amount: amountText(invoice.supplier_amount),
    })
    setFile(null)
    setRemoveStored(false)
    setFileError(null)
    setErrors({})
    setMessage(null)
    setSaving(false)
  }, [
    open,
    invoice.invoice_number,
    invoice.invoice_date,
    invoice.supplier_amount,
  ])

  const set = (field: keyof EditValues, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const stored =
    invoice.file_path && !removeStored && invoice.file_name
      ? { name: invoice.file_name, size: invoice.file_size }
      : null

  const save = async () => {
    if (saving) return
    setMessage(null)
    const found = validateWithSchema<EditValues>(
      supplierInvoiceEditSchema,
      values,
    )
    const pickedError = file ? salesInvoiceFileError(file) : null
    setErrors(found)
    setFileError(pickedError)
    const first = EDIT_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(`edit-${first}`))
      return
    }
    if (pickedError) return

    setSaving(true)
    const changed = headerChanged(invoice, values)
    if (changed) {
      const result = await updateSupplierInvoice(
        updateSupplierInvoiceCall(invoice.id, values),
      )
      if (result.error) {
        setSaving(false)
        const mapped = mapDatabaseErrorToField<SupplierInvoiceFormValues>(
          result.error,
          SUPPLIER_INVOICE_FIELD_RULES,
        )
        const field = EDIT_ORDER.find((item) => mapped?.[item])
        if (mapped && field) {
          setErrors({ [field]: mapped[field] })
          requestAnimationFrame(() => focusFieldControl(`edit-${field}`))
          return
        }
        setMessage(supplierInvoiceErrorMessage(result.error))
        return
      }
    }
    try {
      if (file) await uploadSupplierInvoiceFile(invoice.id, file)
      else if (removeStored && invoice.file_path) {
        const cleared = await clearSupplierInvoiceFile(invoice.id)
        if (cleared.error) throw cleared.error
      }
    } catch (error) {
      setSaving(false)
      setMessage(
        error instanceof SupplierInvoiceFileError
          ? error.error
            ? supplierInvoiceErrorMessage(error.error, error.key)
            : error.key
          : supplierInvoiceErrorMessage(error as PostgresLikeError),
      )
      if (changed) onChanged()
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
      title={t('supplierInvEditTitle')}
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
          <Button
            variant="primary"
            loading={saving}
            onClick={() => void save()}
          >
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
          label={t('supplierInvNumber')}
          required
          name="edit-invoice_number"
          hint={cash ? t('supplierCashNumberHint') : undefined}
          error={errors.invoice_number ? t(errors.invoice_number) : undefined}
        >
          {(control) => (
            <Input
              {...control}
              dir="auto"
              value={values.invoice_number}
              maxLength={SUPPLIER_INVOICE_NUMBER_MAX + 10}
              disabled={saving || cash}
              onChange={(event) => set('invoice_number', event.target.value)}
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
              value={values.invoice_date}
              disabled={saving}
              onChange={(value) => set('invoice_date', value)}
            />
          )}
        </Field>
        {!cash && (
          <SupplierAmountField
            name="edit-supplier_amount"
            value={values.supplier_amount}
            error={
              errors.supplier_amount ? t(errors.supplier_amount) : undefined
            }
            disabled={saving}
            onChange={(value) => set('supplier_amount', value)}
          />
        )}
        {!cash && (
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
        )}
      </div>
    </Dialog>
  )
}

/** «مبلغ الفاتورة الاجمالي» (the total with VAT as the supplier's invoice
 *  shows it; no hint under it, owner 2026-12-14). Still optional, but the
 *  label carries no «اختياري» mark (owner 2026-12-14, «شيل كلمة اختياري»). */
export function SupplierAmountField({
  name,
  value,
  error,
  disabled,
  onChange,
}: {
  name: string
  value: string
  error?: string
  disabled?: boolean
  onChange: (value: string) => void
}) {
  const { t } = useI18n()
  return (
    <Field
      label={t('supplierInvAmount')}
      name={name}
      error={error}
    >
      {(control) => (
        <Input
          {...control}
          dir="ltr"
          inputMode="decimal"
          className="tabular-nums"
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </Field>
  )
}

/**
 * «حذف الفاتورة»: a destructive confirm. `delete_supplier_invoice` puts every
 * month of the invoice back on «بانتظار الفوترة»; the file's object is
 * removed after.
 */
export function DeleteSupplierInvoiceDialog({
  invoice,
  open,
  onOpenChange,
  onDeleted,
  onRefused,
}: {
  invoice: Pick<SupplierInvoiceRow, 'id' | 'invoice_number'>
  open: boolean
  onOpenChange: (open: boolean) => void
  onDeleted: () => void
  onRefused?: (message: TranslationKey) => void
}) {
  const { t } = useI18n()
  const [message, setMessage] = useState<string | null>(null)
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
    const result = await deleteSupplierInvoice(invoice.id)
    setSaving(false)
    if (result.error) {
      // A paid invoice (0246) is named from the refusal's DETAIL.
      setMessage(supplierInvoiceErrorText(result.error, t))
      onRefused?.(supplierInvoiceErrorMessage(result.error))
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
            {t('supplierInvDelete')}{' '}
            <bdi dir="ltr">{invoice.invoice_number}</bdi>
          </span>
        </span>
      }
      description={t('supplierInvDeleteDesc')}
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
          <Button
            variant="danger"
            loading={saving}
            onClick={() => void remove()}
          >
            {t('supplierInvDelete')}
          </Button>
        </>
      }
    >
      {message && (
        <Notice tone="danger" size="compact">
          {message}
        </Notice>
      )}
    </Dialog>
  )
}

/**
 * «اضافة معدات»: the ready unit-months of the invoice's supplier in a month
 * (the invoice's last month by default) that are on no supplier invoice,
 * through `add_supplier_invoice_months`.
 */
export function AddSupplierInvoiceMonthsDialog({
  invoice,
  open,
  onOpenChange,
  onAdded,
}: {
  invoice: SupplierInvoiceRow
  open: boolean
  onOpenChange: (open: boolean) => void
  onAdded: (count: number) => void
}) {
  const { t, lang } = useI18n()
  const months = useMemo(() => recentMonthKeys(), [])
  const startMonth = invoice.month_to ? monthKeyOf(invoice.month_to) : months[1]
  const [month, setMonth] = useState<MonthKey>(startMonth)
  const [rows, setRows] = useState<SupplierWaitingRow[]>([])
  const [state, setState] = useState<'loading' | 'failed' | 'ready'>('loading')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const party = partyKeyOf(invoice)

  useEffect(() => {
    if (!open) return
    setMonth(startMonth)
    setError(null)
    setSaving(false)
  }, [open, startMonth])

  const load = useCallback(async () => {
    setState('loading')
    try {
      const found = await fetchPartyWaitingRows(party, monthStartOf(month))
      setRows(found)
      setPicked(new Set())
      setState('ready')
    } catch {
      setState('failed')
    }
  }, [party, month])

  useEffect(() => {
    if (open) void load()
  }, [open, load])

  const add = async () => {
    if (saving) return
    setError(null)
    const ids = rows
      .filter((row) => canTick(row) && picked.has(row.card_month_id))
      .map((row) => row.card_month_id)
    if (ids.length === 0) {
      setError(t('supplierInvErrNoUnits'))
      return
    }
    setSaving(true)
    const result = await addSupplierInvoiceMonths(invoice.id, ids)
    setSaving(false)
    if (result.error) {
      setError(
        withUnitCode(
          supplierInvoiceErrorText(result.error, t),
          result.error,
          (id) => rows.find((row) => row.card_month_id === id)?.equipment_code,
        ),
      )
      const token = supplierInvoiceErrorToken(result.error)
      if (token && SUPPLIER_INVOICE_STALE_TOKENS.includes(token)) void load()
      return
    }
    onAdded(result.data ?? ids.length)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('supplierInvAddUnits')}
      description={t('supplierInvAddUnitsDesc')}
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
            disabled={state !== 'ready' || picked.size === 0}
            onClick={() => void add()}
          >
            {t('supplierInvAddUnitsSave')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label={t('salesInvoiceMonth')} name="add-month">
          {(control) => (
            <Select
              {...control}
              value={month}
              disabled={saving}
              onValueChange={(value) => setMonth(value)}
              options={months.map((key) => ({
                value: key,
                label: monthLabel(key, lang),
              }))}
            />
          )}
        </Field>
        <SupplierUnitsPicker
          bare
          name="add-rows"
          rows={rows}
          picked={picked}
          state={state}
          disabled={saving}
          error={error}
          onRetry={() => void load()}
          onToggle={(id, on) =>
            setPicked((current) => {
              const next = new Set(current)
              if (on) next.add(id)
              else next.delete(id)
              return next
            })
          }
          onAll={(on) =>
            setPicked(
              on
                ? new Set(rows.filter(canTick).map((row) => row.card_month_id))
                : new Set(),
            )
          }
        />
      </div>
    </Dialog>
  )
}

/**
 * «شيل معدات»: tick the units to take off; they go back to «بانتظار
 * الفوترة» (`remove_supplier_invoice_months`). An invoice keeps at least one
 * unit: removing them all is refused here (delete the invoice instead).
 */
export function RemoveSupplierInvoiceMonthsDialog({
  invoiceId,
  lines,
  open,
  onOpenChange,
  onRemoved,
}: {
  invoiceId: string
  lines: SupplierInvoiceLine[]
  open: boolean
  onOpenChange: (open: boolean) => void
  onRemoved: (count: number) => void
}) {
  const { t, lang } = useI18n()
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setPicked(new Set())
    setError(null)
    setSaving(false)
  }, [open])

  const remove = async () => {
    if (saving) return
    setError(null)
    if (picked.size === 0) {
      setError(t('supplierInvErrNoUnits'))
      return
    }
    if (picked.size >= lines.length) {
      setError(t('supplierInvErrEmpty'))
      return
    }
    setSaving(true)
    const result = await removeSupplierInvoiceMonths(invoiceId, [...picked])
    setSaving(false)
    if (result.error) {
      setError(supplierInvoiceErrorText(result.error, t))
      return
    }
    onRemoved(result.data ?? picked.size)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('supplierInvRemoveUnits')}
      description={t('supplierInvRemoveUnitsDesc')}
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
          <Button
            variant="danger"
            loading={saving}
            disabled={picked.size === 0}
            onClick={() => void remove()}
          >
            {t('supplierInvRemoveUnitsSave')}
          </Button>
        </>
      }
    >
      <div className="space-y-2">
        {error && (
          <Notice tone="danger" size="compact">
            {error}
          </Notice>
        )}
        <ul className="divide-y rounded-lg border">
          {lines.map((line) => (
            <li key={line.card_month_id} className="px-3 py-1">
              <Checkbox
                checked={picked.has(line.card_month_id)}
                disabled={saving}
                onCheckedChange={(on) =>
                  setPicked((current) => {
                    const next = new Set(current)
                    if (on === true) next.add(line.card_month_id)
                    else next.delete(line.card_month_id)
                    return next
                  })
                }
                label={
                  <span className="flex flex-wrap items-baseline gap-x-2">
                    <bdi dir="ltr" className="font-semibold">
                      {line.equipment_code || '—'}
                    </bdi>
                    <span className="text-xs text-muted">
                      {[
                        line.equipment?.type,
                        localizedName(
                          lang,
                          line.project?.name_ar,
                          line.project?.name_en,
                        ),
                        monthLabel(monthKeyOf(line.month), lang),
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </span>
                  </span>
                }
              />
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}
