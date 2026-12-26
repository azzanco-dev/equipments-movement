import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { Check } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { Price } from '@/components/purchasing/Price'
import { AmountInput } from '@/components/receivables/dialogParts'
import { InvoiceableMonthsCard } from '@/components/salesInvoices/InvoiceableMonthsCard'
import {
  SalesInvoiceFileField,
  SalesInvoicePreviewCard,
} from '@/components/salesInvoices/SalesInvoiceFormParts'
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
  salesInvoiceFormErrors,
  type FieldErrors,
} from '@/lib/formValidation'
import {
  allowanceKey,
  groupAllowances,
  type MonthAllowance,
} from '@/lib/hoursAllowances'
import { fetchMonthAllowances } from '@/lib/hoursAllowancesData'
import { localizedName } from '@/lib/localizedName'
import {
  initialInvoiceChoices,
  invoiceMonthBlock,
  invoiceMonthLabel,
  needsHoldReason,
  newSalesInvoiceHref,
  parseNewSalesInvoiceQuery,
  SALES_INVOICE_FIELD_RULES,
  SALES_INVOICE_NUMBER_MAX,
  salesInvoiceErrorMessage,
  salesInvoiceFileError,
  salesInvoicePath,
  salesInvoicePreview,
  salesInvoiceSavePayload,
  typedTotalValue,
  unitsCountText,
  type InvoiceableMonth,
  type InvoiceMonthChoice,
  type InvoiceMonthChoices,
  type SalesInvoiceFormValues,
  type SalesInvoiceHoldReason,
} from '@/lib/salesInvoices'
import {
  createSalesInvoice,
  fetchInvoiceableMonths,
  fetchInvoiceableScopes,
  fetchSalesInvoiceCompany,
  fetchSalesInvoiceHoldReasons,
  fetchTypedTotalReady,
  loadSalesInvoiceCompanies,
  uploadSalesInvoiceFile,
} from '@/lib/salesInvoicesData'
import { saudiDateKey } from '@/lib/saudiTime'

export interface SalesInvoiceNewScreenProps {
  onBack: () => void
  /** After the save: the URL to open (the hours page that opened the form,
   *  else the new invoice's page). */
  onSaved: (target: string) => void
}

/** Refusals that mean the shown months are stale: the list reloads. */
const STALE_KEYS: ReadonlySet<TranslationKey> = new Set([
  'salesInvoiceErrMonthGone',
  'salesInvoiceErrAlreadyInvoiced',
  'salesInvoiceErrNotReady',
  'salesInvoiceErrUnpriced',
  'salesInvoiceErrAdditionalMissing',
  'salesInvoiceErrItems',
])

const FIELD_ORDER: readonly (keyof SalesInvoiceFormValues)[] = [
  'company_id',
  'invoice_number',
  'invoice_date',
  'typed_total',
]

/**
 * «فاتورة جديدة» (/sales/invoices/new, migration 0236, the Figma frame the
 * owner approved on 2026-12-03): a PAGE. The client (required) and two
 * optional filters, project and month, list the client's months «جاهز
 * للفوترة», every invoiceable one ticked; a ready month left out needs a
 * reason (a note for «اخرى») and is held; a held month ticked is released.
 * «بيانات الفاتورة» (number, date, optional file) and «خلاصة الفاتورة»
 * (live totals) sit beside them, and a sticky bar saves.
 *
 * Opened by the hours page («اصدار فاتورة») as
 * `?company=<id>&months=<id,id>&back=<path>`: the list is EXACTLY those
 * months, and the save returns to `back`. A file that fails to upload after
 * the invoice is saved is reported on the invoice page, never as a failed
 * invoice. Writes need `sales.manage`; holding or releasing `sales.approve`
 * (the database checks both again).
 */
export function SalesInvoiceNewScreen({
  onBack,
  onSaved,
}: SalesInvoiceNewScreenProps) {
  const { t, lang } = useI18n()
  const router = useRouter()
  const searchParams = useSearchParams()
  const query = useMemo(
    () => parseNewSalesInvoiceQuery(searchParams.toString()),
    [searchParams],
  )
  const monthIdsKey = query.monthIds.join(',')
  const fromHours = query.monthIds.length > 0
  const { can } = usePermissions()
  const canManage = can('sales.manage')
  const canApprove = can('hours.approve')

  // The client and the two filters.
  const [companyId, setCompanyId] = useState(query.companyId ?? '')
  const [companyOption, setCompanyOption] =
    useState<AsyncSearchSelectOption | null>(null)
  const [projectId, setProjectId] = useState('')
  const [month, setMonth] = useState('')
  const [scopes, setScopes] = useState<{
    projects: { id: string; name_ar: string | null; name_en: string | null }[]
    months: string[]
  }>({ projects: [], months: [] })

  // The months and the choices.
  const [rows, setRows] = useState<InvoiceableMonth[]>([])
  const [rowsState, setRowsState] = useState<
    'idle' | 'loading' | 'ready' | 'failed'
  >('idle')
  const [choices, setChoices] = useState<InvoiceMonthChoices>({})
  const [reasons, setReasons] = useState<SalesInvoiceHoldReason[]>([])
  const [reasonsFailed, setReasonsFailed] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)

  // «بيانات الفاتورة».
  const [invoiceNumber, setInvoiceNumber] = useState('')
  const [invoiceDate, setInvoiceDate] = useState(() => saudiDateKey())
  // 0294: «مبلغ الفاتورة شامل الضريبة», offered once the database has it.
  const [typedTotal, setTypedTotal] = useState('')
  const [typedReady, setTypedReady] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [fileError, setFileError] = useState<TranslationKey | null>(null)

  const [fieldErrors, setFieldErrors] = useState<
    FieldErrors<SalesInvoiceFormValues>
  >({})
  const [rowErrors, setRowErrors] = useState<Record<string, TranslationKey>>(
    {},
  )
  const [formError, setFormError] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  // The client given by the URL: its name for the selector.
  useEffect(() => {
    if (!query.companyId) return
    let active = true
    fetchSalesInvoiceCompany(query.companyId, lang)
      .then((option) => {
        if (active && option) setCompanyOption(option)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [query.companyId, lang])

  // Whether the typed total exists yet (0294 applied); hidden otherwise.
  useEffect(() => {
    const controller = new AbortController()
    fetchTypedTotalReady(controller.signal)
      .then((ready) => {
        if (!controller.signal.aborted) setTypedReady(ready)
      })
      .catch(() => undefined)
    return () => controller.abort()
  }, [])

  // The hold reasons, once.
  useEffect(() => {
    const controller = new AbortController()
    fetchSalesInvoiceHoldReasons(controller.signal)
      .then((list) => {
        setReasons(list)
        setReasonsFailed(false)
      })
      .catch(() => {
        if (!controller.signal.aborted) setReasonsFailed(true)
      })
    return () => controller.abort()
  }, [])

  // The project and month choices of the client.
  useEffect(() => {
    if (!companyId || fromHours) {
      setScopes({ projects: [], months: [] })
      return
    }
    const controller = new AbortController()
    fetchInvoiceableScopes(companyId, controller.signal)
      .then(setScopes)
      .catch(() => {
        if (!controller.signal.aborted) setScopes({ projects: [], months: [] })
      })
    return () => controller.abort()
  }, [companyId, fromHours])

  // The months: the client's ready ones (filtered), or exactly the URL's.
  const requestRef = useRef(0)
  useEffect(() => {
    if (!companyId && !fromHours) {
      setRows([])
      setChoices({})
      setRowsState('idle')
      return
    }
    const request = ++requestRef.current
    const controller = new AbortController()
    setRowsState('loading')
    fetchInvoiceableMonths(
      {
        companyId: companyId || null,
        projectId: projectId || null,
        month: month || null,
        monthIds: monthIdsKey ? monthIdsKey.split(',') : undefined,
      },
      controller.signal,
    )
      .then((list) => {
        if (request !== requestRef.current) return
        setRows(list)
        setChoices(initialInvoiceChoices(list))
        setRowErrors({})
        setRowsState('ready')
        // Months given without their client: the client of the first.
        if (!companyId && list[0]) setCompanyId(list[0].company_id)
      })
      .catch(() => {
        if (request !== requestRef.current || controller.signal.aborted) return
        setRowsState('failed')
      })
    return () => controller.abort()
  }, [companyId, projectId, month, monthIdsKey, fromHours, reloadKey])

  // 0296: the allowances of the listed months, read on their own so the page
  // loads as before the migration; a failure shows none (the amounts already
  // include them).
  const allowanceRowsKey = rows
    .map((row) => `${row.card_id}:${row.month.slice(0, 10)}`)
    .sort()
    .join(',')
  const [allowances, setAllowances] = useState<
    Map<string, MonthAllowance[]>
  >(() => new Map())
  useEffect(() => {
    if (!allowanceRowsKey) {
      setAllowances(new Map())
      return
    }
    const pairs = allowanceRowsKey.split(',')
    const controller = new AbortController()
    fetchMonthAllowances(
      pairs.map((pair) => pair.split(':')[0]),
      pairs.map((pair) => pair.split(':')[1]),
      controller.signal,
    )
      .then((read) => {
        if (!controller.signal.aborted)
          setAllowances(groupAllowances(read.rows))
      })
      .catch(() => {
        if (!controller.signal.aborted) setAllowances(new Map())
      })
    return () => controller.abort()
  }, [allowanceRowsKey])
  const allowancesOf = useCallback(
    (row: InvoiceableMonth) =>
      allowances.get(allowanceKey(row.card_id, row.month)) ?? [],
    [allowances],
  )

  // A client found through the months: its name.
  useEffect(() => {
    if (!companyId || companyOption?.value === companyId) return
    let active = true
    fetchSalesInvoiceCompany(companyId, lang)
      .then((option) => {
        if (active && option) setCompanyOption(option)
      })
      .catch(() => undefined)
    return () => {
      active = false
    }
  }, [companyId, companyOption, lang])

  const loadCompanies = useCallback(
    (text: string) => loadSalesInvoiceCompanies(text, lang),
    [lang],
  )

  const typedValue = typedReady ? typedTotalValue(typedTotal) : null
  const preview = useMemo(
    () => salesInvoicePreview(rows, choices, typedValue),
    [rows, choices, typedValue],
  )

  const setChoice = (id: string, patch: Partial<InvoiceMonthChoice>) => {
    setChoices((current) => ({
      ...current,
      [id]: { ...(current[id] ?? { ticked: false, reasonId: '', note: '' }), ...patch },
    }))
    setRowErrors((current) => {
      if (!current[id]) return current
      const next = { ...current }
      delete next[id]
      return next
    })
    setFormError(null)
  }
  const setAll = (ticked: boolean) => {
    setChoices((current) => {
      const next = { ...current }
      for (const row of rows)
        if (!invoiceMonthBlock(row))
          next[row.id] = { ...(next[row.id] ?? { reasonId: '', note: '' }), ticked }
      return next
    })
    setRowErrors({})
    setFormError(null)
  }

  const clearField = (field: keyof SalesInvoiceFormValues) =>
    setFieldErrors((current) => {
      if (!current[field]) return current
      const next = { ...current }
      delete next[field]
      return next
    })

  const changeCompany = (value: string, option: AsyncSearchSelectOption | null) => {
    setCompanyId(value)
    setCompanyOption(option)
    setProjectId('')
    setMonth('')
    clearField('company_id')
    setFormError(null)
    // Another client: the months of the hours page no longer apply.
    if (fromHours)
      router.replace(
        newSalesInvoiceHref({ companyId: value || null, back: query.back }),
      )
  }

  const showAllReady = () =>
    router.replace(newSalesInvoiceHref({ companyId, back: query.back }))

  const formValues = (): SalesInvoiceFormValues => ({
    company_id: companyId,
    invoice_number: invoiceNumber,
    invoice_date: invoiceDate,
    typed_total: typedReady ? typedTotal : '',
    rows: rows
      .filter((row) => !invoiceMonthBlock(row))
      .map((row) => {
        const choice = choices[row.id]
        const reason = reasons.find((item) => item.id === choice?.reasonId)
        return {
          id: row.id,
          ticked: Boolean(choice?.ticked),
          needs_reason: needsHoldReason(row, choice),
          reason_id: choice?.reasonId ?? '',
          requires_note: Boolean(reason?.requires_note),
          note: choice?.note ?? '',
        }
      }),
  })

  const focusRow = (id: string, key: TranslationKey) =>
    requestAnimationFrame(() => {
      const target =
        key === 'salesInvoiceErrNoteRequired' ||
        key === 'salesInvoiceErrNoteTooLong'
          ? `note-${id}`
          : `reason-${id}`
      if (!focusFieldControl(target)) focusFieldControl(`row-${id}`)
    })

  const save = async () => {
    if (saving || !canManage) return
    setFormError(null)
    const values = formValues()
    const errors = salesInvoiceFormErrors(values)
    const pickedFileError = file ? salesInvoiceFileError(file) : null
    setFieldErrors(errors.fields)
    setRowErrors(errors.rows)
    setFileError(pickedFileError)
    const firstField = FIELD_ORDER.find((field) => errors.fields[field])
    if (firstField) {
      requestAnimationFrame(() => focusFieldControl(String(firstField)))
      return
    }
    const firstRow = values.rows.find((row) => errors.rows[row.id])
    if (firstRow) {
      focusRow(firstRow.id, errors.rows[firstRow.id])
      return
    }
    if (errors.fields.rows) {
      requestAnimationFrame(() => focusFieldControl('rows'))
      return
    }
    if (pickedFileError) {
      requestAnimationFrame(() => focusFieldControl('file'))
      return
    }

    const payload = salesInvoiceSavePayload(rows, choices)
    setSaving(true)
    const result = await createSalesInvoice({
      companyId,
      invoiceNumber,
      invoiceDate,
      monthIds: payload.monthIds,
      holds: payload.holds,
      typedTotal: typedValue,
    })
    if (result.error) {
      setSaving(false)
      const mapped = mapDatabaseErrorToField(
        result.error,
        SALES_INVOICE_FIELD_RULES,
      )
      if (mapped && !mapped.rows) {
        setFieldErrors(mapped)
        const field = FIELD_ORDER.find((item) => mapped[item])
        if (field) requestAnimationFrame(() => focusFieldControl(String(field)))
        return
      }
      const key = mapped?.rows ?? salesInvoiceErrorMessage(result.error)
      setFormError(key)
      if (STALE_KEYS.has(key)) setReloadKey((value) => value + 1)
      return
    }
    const id = result.data
    if (file) {
      try {
        await uploadSalesInvoiceFile(id, file)
      } catch {
        // The invoice is saved: its page says the file is missing.
        onSaved(`${salesInvoicePath(id)}?upload=failed`)
        return
      }
    }
    onSaved(query.back ?? `${salesInvoicePath(id)}?saved=1`)
  }

  const projectOptions = [
    { value: '', label: t('salesInvoiceAllProjects') },
    ...scopes.projects.map((project) => ({
      value: project.id,
      label: localizedName(lang, project.name_ar, project.name_en) || '—',
    })),
  ]
  const monthOptions = [
    { value: '', label: t('salesInvoiceAllMonths') },
    ...scopes.months.map((value) => ({
      value,
      label: invoiceMonthLabel(value, lang),
    })),
  ]
  const missingFromHours =
    fromHours && rowsState === 'ready' && rows.length < query.monthIds.length

  return (
    <div className="space-y-4">
      <PageTrailBar onBack={onBack} fallbackLabel={t('salesInvoices')} />
      <PageHeader
        title={t('salesInvoiceNew')}
        description={t('salesInvoiceNewDesc')}
      />
      {!canManage && (
        <Notice tone="warning" size="compact">
          {t('salesInvoiceManageRequired')}
        </Notice>
      )}
      {formError && (
        <Notice
          tone="danger"
          size="compact"
          onDismiss={() => setFormError(null)}
        >
          {t(formError)}
        </Notice>
      )}

      <div className="grid gap-4 xl:grid-cols-3 xl:items-start">
        <div className="space-y-4 xl:col-span-2">
          {/* «العميل والفترة». */}
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('salesInvoiceClientCard')} />
            <div className="grid gap-3 md:grid-cols-3">
              <Field
                label={t('salesInvoiceCompany')}
                required
                name="company_id"
                error={
                  fieldErrors.company_id ? t(fieldErrors.company_id) : undefined
                }
              >
                {(control) => (
                  <AsyncSearchSelect
                    id={control.id}
                    size="md"
                    value={companyId}
                    selectedOption={companyOption}
                    placeholder={t('salesInvoiceCompanyPlaceholder')}
                    loadOptions={loadCompanies}
                    invalid={control.invalid}
                    disabled={saving}
                    onChange={changeCompany}
                  />
                )}
              </Field>
              {!fromHours && (
                <>
                  <Field
                    label={
                      <>
                        {t('salesInvoiceProject')}{' '}
                        <span className="text-xs font-normal text-muted">
                          {t('salesInvoiceOptional')}
                        </span>
                      </>
                    }
                    name="project_id"
                  >
                    {(control) => (
                      <Select
                        {...control}
                        value={projectId}
                        options={projectOptions}
                        disabled={!companyId || saving}
                        onValueChange={setProjectId}
                      />
                    )}
                  </Field>
                  <Field
                    label={
                      <>
                        {t('salesInvoiceMonth')}{' '}
                        <span className="text-xs font-normal text-muted">
                          {t('salesInvoiceOptional')}
                        </span>
                      </>
                    }
                    name="month"
                  >
                    {(control) => (
                      <Select
                        {...control}
                        value={month}
                        options={monthOptions}
                        disabled={!companyId || saving}
                        onValueChange={setMonth}
                      />
                    )}
                  </Field>
                </>
              )}
            </div>
            <p className="text-xs text-muted">
              {fromHours ? t('salesInvoiceFromHours') : t('salesInvoiceClientHint')}
            </p>
          </Card>

          <InvoiceableMonthsCard
            rows={rows}
            choices={choices}
            onChoice={setChoice}
            onAll={setAll}
            state={rowsState}
            onRetry={() => setReloadKey((value) => value + 1)}
            reasons={reasons}
            reasonsFailed={reasonsFailed}
            canApprove={canApprove}
            errors={rowErrors}
            listError={fieldErrors.rows ?? null}
            allowancesOf={allowancesOf}
            extra={
              fromHours ? (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
                  {missingFromHours && (
                    <span className="text-warning">
                      {t('salesInvoiceSomeNotReady')}
                    </span>
                  )}
                  {companyId && (
                    <Button variant="ghost" size="sm" onClick={showAllReady}>
                      {t('salesInvoiceShowAllReady')}
                    </Button>
                  )}
                </div>
              ) : undefined
            }
          />
        </div>

        <div className="space-y-4">
          {/* «بيانات الفاتورة». */}
          <Card className="space-y-3 p-4" as="section">
            <SectionHeader title={t('salesInvoiceDataCard')} />
            <Field
              label={t('salesInvoiceNumber')}
              required
              name="invoice_number"
              error={
                fieldErrors.invoice_number
                  ? t(fieldErrors.invoice_number)
                  : undefined
              }
            >
              {(control) => (
                <Input
                  {...control}
                  dir="auto"
                  value={invoiceNumber}
                  maxLength={SALES_INVOICE_NUMBER_MAX + 10}
                  disabled={saving}
                  onChange={(event) => {
                    setInvoiceNumber(event.target.value)
                    clearField('invoice_number')
                  }}
                />
              )}
            </Field>
            <Field
              label={t('salesInvoiceDate')}
              required
              name="invoice_date"
              error={
                fieldErrors.invoice_date ? t(fieldErrors.invoice_date) : undefined
              }
            >
              {(control) => (
                <DatePicker
                  id={control.id}
                  invalid={control.invalid}
                  value={invoiceDate}
                  disabled={saving}
                  onChange={(value) => {
                    setInvoiceDate(value)
                    clearField('invoice_date')
                  }}
                />
              )}
            </Field>
            {typedReady && (
              <Field
                label={
                  <>
                    {t('salesInvoiceTypedTotal')}{' '}
                    <span className="text-xs font-normal text-muted">
                      {t('salesInvoiceOptional')}
                    </span>
                  </>
                }
                name="typed_total"
                hint={t('salesInvoiceTypedTotalHint')}
                error={
                  fieldErrors.typed_total ? t(fieldErrors.typed_total) : undefined
                }
              >
                {(control) => (
                  <AmountInput
                    {...control}
                    value={typedTotal}
                    disabled={saving}
                    onChange={(value) => {
                      setTypedTotal(value)
                      clearField('typed_total')
                    }}
                  />
                )}
              </Field>
            )}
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
                  onPick={(picked) => {
                    setFile(picked)
                    setFileError(salesInvoiceFileError(picked))
                  }}
                  onRemove={() => {
                    setFile(null)
                    setFileError(null)
                  }}
                />
              )}
            </Field>
          </Card>
          <SalesInvoicePreviewCard preview={preview} />
        </div>
      </div>

      {/* The sticky bar: the count and the total, «الغاء», «حفظ الفاتورة». */}
      <div
        className="sticky bottom-0 z-10 -mx-4 flex flex-wrap items-center gap-3 border-t bg-bg px-4 pt-3"
        style={{ paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom))' }}
      >
        <span className="flex items-baseline gap-2 text-sm">
          <span className="text-muted">
            {unitsCountText(preview.count, t)}
          </span>
          <Price value={preview.total} className="text-base font-bold" />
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
            disabled={!canManage || rowsState !== 'ready' || preview.count === 0}
            onClick={() => void save()}
          >
            {t('salesInvoiceSave')}
          </Button>
        </div>
      </div>
    </div>
  )
}
