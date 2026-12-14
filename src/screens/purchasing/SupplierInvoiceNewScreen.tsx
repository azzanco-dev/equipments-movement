import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'next/navigation'
import { Check } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import { Price } from '@/components/purchasing/Price'
import { SalesInvoiceFileField } from '@/components/salesInvoices/SalesInvoiceFormParts'
import {
  recentMonthKeys,
  SupplierAmountField,
  withUnitCode,
} from '@/components/supplierInvoices/SupplierInvoiceDialogs'
import { SupplierAmountNotice } from '@/components/supplierInvoices/SupplierAmountNotice'
import { SupplierUnitsPicker } from '@/components/supplierInvoices/SupplierUnitsPicker'
import {
  Button,
  Card,
  DatePicker,
  Field,
  Input,
  Notice,
  PageHeader,
  PageTrailBar,
  SectionHeader,
  Select,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  focusFieldControl,
  mapDatabaseErrorToField,
  supplierInvoiceFormSchema,
  validateWithSchema,
  type FieldErrors,
} from '@/lib/formValidation'
import { monthLabel, monthStartOf } from '@/lib/sales'
import { salesInvoiceFileError } from '@/lib/salesInvoices'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  canTick,
  createSupplierInvoiceCall,
  invoiceTotals,
  parseAmount,
  parseSupplierInvoiceNewQuery,
  SUPPLIER_INVOICE_FIELD_RULES,
  SUPPLIER_INVOICE_NUMBER_MAX,
  SUPPLIER_INVOICE_STALE_TOKENS,
  SUPPLIER_VAT_RATE,
  supplierInvoiceErrorMessage,
  supplierInvoiceErrorToken,
  supplierInvoicePath,
  unitsWords,
  type SupplierInvoiceFormValues,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import {
  createSupplierInvoice,
  fetchFilterNames,
  fetchPartyWaitingRows,
  supplierPartyOptionLoader,
  uploadSupplierInvoiceFile,
} from '@/lib/supplierInvoicesData'

export interface SupplierInvoiceNewScreenProps {
  onBack: () => void
  /** After the save: the app opens the invoice page (`?saved=1`, or
   *  `?upload=failed` when the invoice is saved and its file is not). */
  onSaved: (target: string) => void
}

type Values = SupplierInvoiceFormValues
const FIELD_ORDER = [
  'party',
  'month',
  'invoice_number',
  'invoice_date',
  'supplier_amount',
] as const

/**
 * «فاتورة مورد جديدة» (/purchasing/invoices/new, the frame `365:54075`; a
 * page, not a dialog): the supplier (required) and the work month, the
 * supplier's units of that month that are on no supplier invoice (the ready
 * ones ticked — or only the ones «بانتظار الفوترة» sent with
 * `?pick=`), and beside them the supplier's own number, its date, the
 * amount the supplier wrote (optional, the total with VAT; a difference is a
 * warning, never a block) and the file, with the live summary. Saving calls
 * `create_supplier_invoice` (`purchasing.manage`), then uploads the file to
 * the invoice that now exists: a failed upload still opens the saved
 * invoice, which says the file is missing. Nothing is written before
 * «حفظ الفاتورة».
 */
export function SupplierInvoiceNewScreen({
  onBack,
  onSaved,
}: SupplierInvoiceNewScreenProps) {
  const { t, lang } = useI18n()
  const params = useSearchParams()
  const query = useMemo(() => parseSupplierInvoiceNewQuery(params), [params])
  const { can } = usePermissions()
  const canManage = can('purchasing.manage')
  const months = useMemo(() => recentMonthKeys(), [])

  const [party, setParty] = useState(query.party)
  const [partyName, setPartyName] = useState('')
  const [month, setMonth] = useState<string>(query.month ?? months[1] ?? '')
  // The units «بانتظار الفوترة» sent, until the supplier or the month changes.
  const pickRef = useRef<string[] | null>(query.pick.length ? query.pick : null)
  const [values, setValues] = useState<
    Pick<Values, 'invoice_number' | 'invoice_date' | 'supplier_amount'>
  >({ invoice_number: '', invoice_date: saudiDateKey(), supplier_amount: '' })
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)
  const [errors, setErrors] = useState<FieldErrors<Values>>({})
  const [listError, setListError] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!query.party) return
    let live = true
    fetchFilterNames(
      { party: query.party, companyId: '', projectId: '' },
      lang,
      t,
    )
      .then((names) => {
        if (live) setPartyName(names.party)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [query.party, lang, t])
  const loadParties = useMemo(() => supplierPartyOptionLoader(t), [t])

  // --- The supplier's units of the month.
  const [rows, setRows] = useState<SupplierWaitingRow[]>([])
  const [rowsState, setRowsState] = useState<
    'idle' | 'loading' | 'failed' | 'ready'
  >(party && month ? 'loading' : 'idle')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [missingPicked, setMissingPicked] = useState(false)
  const loadRows = useCallback(async () => {
    if (!party || !month) {
      setRows([])
      setRowsState('idle')
      return
    }
    setRowsState('loading')
    try {
      const found = await fetchPartyWaitingRows(party, monthStartOf(month))
      const ready = found.filter(canTick).map((row) => row.card_month_id)
      const pick = pickRef.current
      setRows(found)
      setPicked(new Set(pick ? ready.filter((id) => pick.includes(id)) : ready))
      setMissingPicked(Boolean(pick && pick.some((id) => !ready.includes(id))))
      setRowsState('ready')
    } catch {
      setRowsState('failed')
    }
  }, [party, month])
  useEffect(() => {
    void loadRows()
  }, [loadRows])

  const pickedRows = rows.filter(
    (row) => canTick(row) && picked.has(row.card_month_id),
  )
  const totals = invoiceTotals(pickedRows.map((row) => row.supplier_due_total))
  const typedAmount = parseAmount(values.supplier_amount)

  const setField = (field: keyof Values, value: string) => {
    setValues((current) => ({ ...current, [field]: value }))
    setErrors((current) => ({ ...current, [field]: undefined }))
  }

  const save = async () => {
    if (saving || !canManage) return
    setFormError(null)
    setListError(null)
    const form = { ...values, party, month, rows: '', file: '' }
    const found = validateWithSchema<Values>(supplierInvoiceFormSchema, form)
    const pickedFileError = file ? salesInvoiceFileError(file) : null
    setErrors(found)
    setFileError(pickedFileError)
    const first = FIELD_ORDER.find((field) => found[field])
    if (first) {
      requestAnimationFrame(() => focusFieldControl(first))
      return
    }
    if (pickedRows.length === 0) {
      setListError(t('supplierInvErrNoUnits'))
      requestAnimationFrame(() => focusFieldControl('rows'))
      return
    }
    if (pickedFileError) {
      requestAnimationFrame(() => focusFieldControl('file'))
      return
    }

    setSaving(true)
    const result = await createSupplierInvoice(
      createSupplierInvoiceCall(
        { ...values, party },
        pickedRows.map((row) => row.card_month_id),
      ),
    )
    if (result.error) {
      setSaving(false)
      const mapped = mapDatabaseErrorToField<Values>(
        result.error,
        SUPPLIER_INVOICE_FIELD_RULES,
      )
      const field = FIELD_ORDER.find((item) => mapped?.[item])
      if (mapped && field) {
        setErrors({ [field]: mapped[field] })
        requestAnimationFrame(() => focusFieldControl(field))
        return
      }
      const text = withUnitCode(
        t(supplierInvoiceErrorMessage(result.error)),
        result.error,
        (id) => rows.find((row) => row.card_month_id === id)?.equipment_code,
      )
      if (mapped?.rows) setListError(text)
      else setFormError(text)
      const token = supplierInvoiceErrorToken(result.error)
      if (token && SUPPLIER_INVOICE_STALE_TOKENS.includes(token)) {
        pickRef.current = null
        void loadRows()
      }
      return
    }
    const id = result.data
    if (file) {
      try {
        await uploadSupplierInvoiceFile(id, file)
      } catch {
        // The invoice is saved: its page says the file is missing.
        onSaved(`${supplierInvoicePath(id)}?upload=failed`)
        return
      }
    }
    onSaved(`${supplierInvoicePath(id)}?saved=1`)
  }

  return (
    <div className="space-y-4">
      <PageTrailBar onBack={onBack} fallbackLabel={t('supplierInvoices')} />
      <PageHeader
        title={t('supplierInvNew')}
        description={t('supplierInvNewDesc')}
      />
      {!canManage && (
        <Notice tone="warning" size="compact">
          {t('supplierInvErrManage')}
        </Notice>
      )}
      {formError && (
        <Notice
          tone="danger"
          size="compact"
          onDismiss={() => setFormError(null)}
        >
          {formError}
        </Notice>
      )}

      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {/* «المورد والفترة». */}
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('supplierInvPartyCard')} />
            <div className="grid gap-3 md:grid-cols-2">
              <Field
                label={t('supplierWaitSupplier')}
                required
                name="party"
                error={errors.party ? t(errors.party) : undefined}
              >
                {(control) => (
                  <AsyncSearchSelect
                    id={control.id}
                    size="md"
                    value={party}
                    selectedOption={
                      party ? { value: party, label: partyName } : null
                    }
                    placeholder={t('supplierInvPartyPlaceholder')}
                    loadOptions={loadParties}
                    invalid={control.invalid}
                    disabled={saving}
                    onChange={(value, option) => {
                      pickRef.current = null
                      setParty(value)
                      setPartyName(String(option?.label ?? ''))
                      setErrors((current) => ({ ...current, party: undefined }))
                      setListError(null)
                    }}
                  />
                )}
              </Field>
              <Field
                label={t('salesInvoiceMonth')}
                required
                name="month"
                error={errors.month ? t(errors.month) : undefined}
              >
                {(control) => (
                  <Select
                    {...control}
                    value={month}
                    disabled={saving}
                    onValueChange={(value) => {
                      pickRef.current = null
                      setMonth(value)
                      setErrors((current) => ({ ...current, month: undefined }))
                      setListError(null)
                    }}
                    options={(months.includes(month) || !month
                      ? months
                      : [month, ...months]
                    ).map((key) => ({
                      value: key,
                      label: monthLabel(key, lang),
                    }))}
                  />
                )}
              </Field>
            </div>
            <p className="text-xs text-muted">{t('supplierInvPartyHint')}</p>
          </Card>

          {missingPicked && rowsState === 'ready' && (
            <Notice tone="warning" size="compact">
              {t('supplierInvSomeNotReady')}
            </Notice>
          )}
          <SupplierUnitsPicker
            rows={rows}
            picked={picked}
            state={rowsState}
            disabled={saving}
            error={listError}
            onRetry={() => void loadRows()}
            onToggle={(id, on) => {
              setListError(null)
              setPicked((current) => {
                const next = new Set(current)
                if (on) next.add(id)
                else next.delete(id)
                return next
              })
            }}
            onAll={(on) => {
              setListError(null)
              setPicked(
                on
                  ? new Set(
                      rows.filter(canTick).map((row) => row.card_month_id),
                    )
                  : new Set(),
              )
            }}
          />
        </div>

        <div className="space-y-4">
          {/* «بيانات فاتورة المورد». */}
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('supplierInvDataCard')} />
            <Field
              label={t('supplierInvNumber')}
              required
              name="invoice_number"
              error={
                errors.invoice_number ? t(errors.invoice_number) : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  dir="auto"
                  value={values.invoice_number}
                  maxLength={SUPPLIER_INVOICE_NUMBER_MAX + 10}
                  disabled={saving}
                  onChange={(event) =>
                    setField('invoice_number', event.target.value)
                  }
                />
              )}
            </Field>
            <Field
              label={t('salesInvoiceDate')}
              required
              name="invoice_date"
              error={errors.invoice_date ? t(errors.invoice_date) : undefined}
            >
              {(control) => (
                <DatePicker
                  id={control.id}
                  invalid={control.invalid}
                  value={values.invoice_date}
                  disabled={saving}
                  onChange={(value) => setField('invoice_date', value)}
                />
              )}
            </Field>
            <SupplierAmountField
              name="supplier_amount"
              value={values.supplier_amount}
              error={
                errors.supplier_amount ? t(errors.supplier_amount) : undefined
              }
              disabled={saving}
              onChange={(value) => setField('supplier_amount', value)}
            />
            <Field
              label={
                <>
                  {t('salesInvoiceFileLabel')}{' '}
                  <span className="text-xs font-normal text-muted">
                    {t('salesInvoiceOptional')}
                  </span>
                </>
              }
              name="file"
              hint={t('salesInvoiceFileHint')}
              error={fileError ? t(fileError) : undefined}
            >
              {(control) => (
                <SalesInvoiceFileField
                  id={control.id}
                  file={file}
                  invalid={control.invalid}
                  disabled={saving}
                  onPick={(next) => {
                    setFile(next)
                    setFileError(salesInvoiceFileError(next))
                  }}
                  onRemove={() => {
                    setFile(null)
                    setFileError(null)
                  }}
                />
              )}
            </Field>
          </Card>

          {/* «خلاصة». */}
          <Card className="space-y-2 p-4" as="section">
            <SectionHeader title={t('supplierInvSummary')} />
            <dl className="space-y-1.5 text-sm">
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-muted">{t('supplierInvUnitsColumn')}</dt>
                <dd className="tabular-nums">{pickedRows.length}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-muted">{t('supplierInvComputed')}</dt>
                <dd>
                  <Price value={totals.subtotal} />
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2">
                <dt className="text-muted">
                  {t('supplierInvVatLine').replace(
                    '{rate}',
                    String(SUPPLIER_VAT_RATE),
                  )}
                </dt>
                <dd>
                  <Price value={totals.vat} />
                </dd>
              </div>
              <div className="flex items-baseline justify-between gap-2 border-t pt-2">
                <dt className="font-semibold">{t('salesInvoiceTotal')}</dt>
                <dd>
                  <Price value={totals.total} className="text-base font-bold" />
                </dd>
              </div>
            </dl>
            {typedAmount !== null &&
              !Number.isNaN(typedAmount) &&
              pickedRows.length > 0 && (
                <SupplierAmountNotice
                  supplierAmount={typedAmount}
                  total={totals.total}
                draft
                />
              )}
          </Card>
        </div>
      </div>

      {/* The sticky bar: the count and the total, «الغاء», «حفظ الفاتورة». */}
      <div
        className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t bg-bg px-4 pt-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <span className="flex items-baseline gap-2 text-sm">
          <span className="text-muted">
            {unitsWords(pickedRows.length, lang)}
          </span>
          <Price value={totals.total} className="text-base font-bold" />
        </span>
        <div className="ms-auto flex items-center gap-2">
          <Button
            variant="outline"
            className="h-11 md:h-9"
            disabled={saving}
            onClick={onBack}
          >
            {t('cancel')}
          </Button>
          <Button
            variant="primary"
            className="h-11 md:h-9"
            icon={<Check size={16} aria-hidden="true" />}
            loading={saving}
            disabled={
              !canManage || rowsState !== 'ready' || pickedRows.length === 0
            }
            onClick={() => void save()}
          >
            {t('supplierInvSave')}
          </Button>
        </div>
      </div>
    </div>
  )
}
