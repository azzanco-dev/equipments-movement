import { useCallback, useMemo, useRef, useState } from 'react'
import { FileText, Paperclip } from 'lucide-react'
import {
  AsyncSearchSelect,
  type AsyncSearchSelectOption,
} from '@/components/AsyncSearchSelect'
import { Button, Input, Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { localizedName } from '@/lib/localizedName'
import { matchWorkMonths, RECEIVABLE_FILE_TYPES } from '@/lib/receivables'
import {
  openReceivableFile,
  ReceivableFileError,
  uploadReceivableFile,
  searchReceivableClients,
  searchReceivableProjects,
  type ReceivableNamedRow,
} from '@/lib/receivablesData'
import { invoiceMonthLabel } from '@/lib/salesInvoices'
import { saudiDateKey } from '@/lib/saudiTime'

/** A picked client or project with its label (the selectors show it). */
export type NamedPick = AsyncSearchSelectOption | null

export function namedOption(
  lang: 'ar' | 'en',
  row: ReceivableNamedRow,
): AsyncSearchSelectOption {
  return { value: row.id, label: localizedName(lang, row.name_ar, row.name_en) }
}

/** «العميل»: the clients, searched in the database (20 at most). */
export function ReceivableClientSelect({
  id,
  value,
  onChange,
  invalid,
  disabled,
}: {
  id?: string
  value: NamedPick
  onChange: (value: NamedPick) => void
  invalid?: boolean
  disabled?: boolean
}) {
  const { t, lang } = useI18n()
  const load = useCallback(
    async (query: string) =>
      (await searchReceivableClients(query)).map((row) => namedOption(lang, row)),
    [lang],
  )
  return (
    <AsyncSearchSelect
      id={id}
      value={value?.value ?? ''}
      selectedOption={value}
      onChange={(_, option) => onChange(option)}
      loadOptions={load}
      placeholder={t('rcvPickClient')}
      invalid={invalid}
      disabled={disabled}
      size="md"
    />
  )
}

/** «المشروع»: every project, the client's own first, searched in the
 *  database. Disabled until a client is picked. */
export function ReceivableProjectSelect({
  id,
  companyId,
  value,
  onChange,
  invalid,
  disabled,
  placeholder,
  className,
}: {
  id?: string
  companyId: string | null
  value: NamedPick
  onChange: (value: NamedPick) => void
  invalid?: boolean
  disabled?: boolean
  placeholder?: string
  /** The box around the trigger (a fill on a tinted card). */
  className?: string
}) {
  const { t, lang } = useI18n()
  const load = useCallback(
    async (query: string) =>
      companyId
        ? (await searchReceivableProjects(companyId, query)).map((row) =>
            namedOption(lang, row),
          )
        : [],
    [companyId, lang],
  )
  return (
    <AsyncSearchSelect
      // A new client starts a new search.
      key={companyId ?? 'none'}
      id={id}
      value={value?.value ?? ''}
      selectedOption={value}
      onChange={(_, option) => onChange(option)}
      loadOptions={load}
      placeholder={placeholder ?? t('rcvPickProject')}
      className={className}
      invalid={invalid}
      disabled={disabled || !companyId}
      size="md"
    />
  )
}

/** The «no month» choice of «شهر الاعمال». */
export const NO_WORK_MONTH = 'none'

/**
 * «شهر الاعمال», searched in the browser (owner 2026-12-23, «شهر الاعمال
 * خلي فيه بحث, لو دخلت 2018 يعطيني كل الاشهر حقها»): nothing typed = the
 * recent months; a year, a month or both in any order and form
 * (`matchWorkMonths`). Optional: «بدون شهر» is the empty field, its X clears
 * a chosen month. Stored as before (YYYY-MM-01 or `NO_WORK_MONTH`).
 */
export function WorkMonthSelect({
  id,
  value,
  onChange,
  disabled,
  className,
}: {
  id?: string
  value: string
  onChange: (value: string) => void
  disabled?: boolean
  /** The box around the trigger (a fill on a tinted card). */
  className?: string
}) {
  const { t, lang } = useI18n()
  const match = useCallback(
    (query: string) =>
      matchWorkMonths(query, saudiDateKey()).map((month) => ({
        value: month,
        label: invoiceMonthLabel(month, lang),
      })),
    [lang],
  )
  const picked = useMemo(
    () =>
      value && value !== NO_WORK_MONTH
        ? { value, label: invoiceMonthLabel(value, lang) }
        : null,
    [lang, value],
  )
  return (
    <AsyncSearchSelect
      id={id}
      value={picked?.value ?? ''}
      selectedOption={picked}
      onChange={(next) => onChange(next || NO_WORK_MONTH)}
      matchOptions={match}
      placeholder={t('rcvNoWorkMonth')}
      searchPlaceholder={t('rcvWorkMonthSearch')}
      className={className}
      disabled={disabled}
      size="md"
    />
  )
}

/** An amount field: Latin digits, left to right, a decimal keyboard. */
export function AmountInput({
  value,
  onChange,
  ...control
}: {
  id?: string
  name?: string
  value: string
  onChange: (value: string) => void
  invalid?: boolean
  disabled?: boolean
  className?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}) {
  return (
    <Input
      {...control}
      dir="ltr"
      inputMode="decimal"
      autoComplete="off"
      value={value}
      onChange={(event) => onChange(event.target.value)}
    />
  )
}

/** The dialog's own message (a refusal that belongs to no field). */
export function DialogMessage({
  message,
  values,
}: {
  message: TranslationKey | null
  /** Placeholders of the message («{limit}» → its text). */
  values?: Readonly<Record<string, string>>
}) {
  const { t } = useI18n()
  if (!message) return null
  let text = t(message)
  for (const [name, value] of Object.entries(values ?? {}))
    text = text.replace(`{${name}}`, value)
  return (
    <Notice tone="danger" size="compact">
      {text}
    </Notice>
  )
}

/** A stored file's name as a button that opens it (signed link). */
export function StoredFileButton({
  path,
  name,
  label,
}: {
  path: string
  name: string | null
  label?: string
}) {
  const { t } = useI18n()
  return (
    <Button
      variant="ghost"
      size="sm"
      icon={<FileText size={14} aria-hidden="true" />}
      onClick={(event) => {
        event.stopPropagation()
        void openReceivableFile(path)
      }}
      title={name ?? undefined}
    >
      {label ?? t('rcvOpenFile')}
    </Button>
  )
}

/**
 * «ارفاق ملف» on a posted payment saved without its transfer file (or whose
 * upload failed): picks a file and stores it through
 * `set_receivable_payment_file` (`receivables.payments`).
 */
export function AttachPaymentFileButton({
  paymentId,
  kind = 'payment',
  onDone,
}: {
  /** The row the file goes on: a payment, or (0290) a credit note. */
  paymentId: string
  kind?: 'payment' | 'credit'
  onDone: (message: TranslationKey) => void
}) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  return (
    <>
      <input
        ref={input}
        type="file"
        accept={RECEIVABLE_FILE_TYPES.join(',')}
        className="sr-only"
        tabIndex={-1}
        aria-hidden="true"
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ''
          if (!file) return
          setBusy(true)
          try {
            await uploadReceivableFile(kind, paymentId, file)
            onDone('rcvFileAttached')
          } catch (error) {
            onDone(
              error instanceof ReceivableFileError ? error.key : 'rcvErrUploadFailed',
            )
          }
          setBusy(false)
        }}
      />
      <Button
        variant="ghost"
        size="sm"
        loading={busy}
        icon={<Paperclip size={14} aria-hidden="true" />}
        onClick={() => input.current?.click()}
      >
        {t('rcvAttachFile')}
      </Button>
    </>
  )
}
