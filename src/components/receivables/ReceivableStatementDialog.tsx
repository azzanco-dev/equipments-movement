import { useEffect, useState } from 'react'
import { FileSpreadsheet, Printer } from 'lucide-react'
import {
  Button,
  DatePicker,
  Dialog,
  Field,
  RadioGroup,
  RadioGroupItem,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  translations,
  type Language,
  type TranslationKey,
} from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { ExportFileType } from '@/lib/exportOptions'
import {
  bandsOfItems,
  openStatementBands,
  openStatementRows,
  RECEIVABLE_STATEMENT_MODE_LABEL,
  statementFileName,
  statementShares,
  type ReceivableAgeBand,
  type ReceivableStatementMode,
  type ReceivableStatementRow,
} from '@/lib/receivables'
import {
  fetchReceivableAgesOnDay,
  fetchReceivableCompanyOpenAges,
  fetchReceivableCompanyShares,
  fetchReceivableCompanyStatement,
  fetchReceivableStatement,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import { DialogMessage } from './dialogParts'
import { ReceivableStatementSheet } from './ReceivableStatementSheet'

/**
 * «كشف حساب» of the company page (`receivables.view`): the period (both
 * dates may stay empty: the whole account; a start date brings «رصيد اول
 * الفترة»), then the ledger is read and the sheet prints. «من تاريخ» starts
 * on the first day of the current Saudi year (owner 2026-12-27, «خلي من
 * تاريخ افتراضي على بداية السنة»); the user may change or clear it. Two levels (owner
 * 2026-12-24, «كشف الحساب خليه متاح للشركة والمشروع»): one project
 * (`receivable_statement`; a «بدون مشروع» line has its own, like a project)
 * or, with `wholeCompany`, every line of the company in one ledger with a
 * project column (0293 `receivable_company_statement`, its ages read from
 * the company's open items). Since 2026-12-29 (owner «كشف PDF عربي انقليزي
 * وكشف EXCEL عربي وانقليزي») it asks the statement's own language and the
 * file type, Arabic and PDF each time it opens; and with «الى تاريخ» the ages
 * are those of that day (`fetchReceivableAgesOnDay`). It also asks what the
 * statement holds: «الكل» (each time it opens) or «المتبقي فقط», the invoices
 * still open on the end date (`openStatementRows`, made from the whole ledger,
 * so «من تاريخ» is off there).
 */
export function ReceivableStatementDialog({
  open,
  onOpenChange,
  companyId,
  projectId,
  names,
  bands,
  wholeCompany,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  projectId: string | null
  /** The client and the project (empty for the whole company) in a language:
   *  the dialog's own for its head, the chosen one for the statement. */
  names: (lang: Language) => { client: string; project: string }
  /** The project's ages today; the company's are read on issue. */
  bands?: Readonly<Record<ReceivableAgeBand, number>>
  /** The whole company: the name of each row's project. */
  wholeCompany?: {
    projectName: (lang: Language, projectId: string | null) => string
  }
}) {
  const { t, lang } = useI18n()
  const [from, setFrom] = useState(() => `${saudiDateKey().slice(0, 4)}-01-01`)
  const [to, setTo] = useState('')
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [mode, setMode] = useState<ReceivableStatementMode>('all')
  const [sheetLang, setSheetLang] = useState<Language>('ar')
  const [fileType, setFileType] = useState<ExportFileType>('pdf')
  const [sheet, setSheet] = useState<{
    lang: Language
    mode: ReceivableStatementMode
    rows: ReceivableStatementRow[]
    from: string | null
    to: string | null
    bands: Readonly<Record<ReceivableAgeBand, number>>
  } | null>(null)

  useEffect(() => {
    if (!open) return
    setMessage(null)
    setLoading(false)
    setMode('all')
    setSheetLang('ar')
    setFileType('pdf')
  }, [open])

  /** What the statement carries in its own language. */
  const statementNames = (language: Language) => {
    const own = names(language)
    return {
      client: own.client,
      project: wholeCompany
        ? translations[language].rcvAllProjects
        : own.project,
      projectOf: wholeCompany
        ? (id: string | null) => wholeCompany.projectName(language, id)
        : undefined,
    }
  }

  const readBands = () => {
    if (to)
      return fetchReceivableAgesOnDay(companyId, projectId, !!wholeCompany, to)
    if (wholeCompany)
      return fetchReceivableCompanyOpenAges(companyId).then(bandsOfItems)
    return Promise.resolve(bands ?? bandsOfItems([]))
  }

  const readRows = (start: string | null, end: string | null) =>
    wholeCompany
      ? fetchReceivableCompanyStatement(companyId, start, end)
      : fetchReceivableStatement(companyId, projectId, start, end)

  /** «المتبقي فقط»: the whole ledger up to the end date, cut to what is
   *  open; its ages are its own lines'. */
  const readOpen = async (
    end: string | null,
  ): Promise<[ReceivableStatementRow[], Record<ReceivableAgeBand, number>]> => {
    const [ledger, shares] = await Promise.all([
      readRows(null, end),
      wholeCompany ? fetchReceivableCompanyShares(companyId, end) : null,
    ])
    const open = openStatementRows(ledger, shares ?? statementShares(ledger))
    return [open, openStatementBands(open, end ?? saudiDateKey())]
  }

  const issue = async () => {
    if (loading) return
    if (mode === 'all' && from && to && from > to) {
      setMessage('rcvErrStatementRange')
      return
    }
    setMessage(null)
    setLoading(true)
    const period = {
      from: mode === 'open' ? null : from || null,
      to: to || null,
    }
    let read: [ReceivableStatementRow[], Record<ReceivableAgeBand, number>]
    try {
      read =
        mode === 'open'
          ? await readOpen(period.to)
          : await Promise.all([readRows(period.from, period.to), readBands()])
    } catch {
      setLoading(false)
      setMessage('rcvErrStatementLoad')
      return
    }
    const [rows, sheetBands] = read
    if (fileType === 'xlsx') {
      try {
        const { downloadStatementExcel } =
          await import('@/lib/receivableStatementWorkbook')
        const day = saudiDateKey()
        const own = statementNames(sheetLang)
        const word = (key: TranslationKey) => translations[sheetLang][key]
        await downloadStatementExcel(
          {
            lang: sheetLang,
            mode,
            t: word,
            ...own,
            ...period,
            today: day,
            rows,
            bands: sheetBands,
          },
          statementFileName(
            `${word('rcvStatementSheetTitle')} - ${word(RECEIVABLE_STATEMENT_MODE_LABEL[mode])}`,
            own.client,
            own.project,
            formatDate(day),
          ),
        )
      } catch {
        setLoading(false)
        setMessage('rcvErrStatementExcel')
        return
      }
    } else {
      setSheet({ lang: sheetLang, mode, rows, ...period, bands: sheetBands })
    }
    setLoading(false)
    onOpenChange(false)
  }

  const shown = names(lang)
  const today = saudiDateKey()
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && loading) return
          onOpenChange(next)
        }}
        title={t(wholeCompany ? 'rcvCompanyStatement' : 'rcvStatementTitle')}
        description={`${shown.client} · ${wholeCompany ? t('rcvAllProjects') : shown.project}`}
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              disabled={loading}
              onClick={() => onOpenChange(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={loading}
              icon={
                fileType === 'xlsx' ? (
                  <FileSpreadsheet size={16} aria-hidden="true" />
                ) : (
                  <Printer size={16} aria-hidden="true" />
                )
              }
              onClick={() => void issue()}
            >
              {t('rcvStatementIssue')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <DialogMessage message={message} />
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={t('rcvStatementFrom')} name="rcv-statement-from">
              {(props) => (
                <DatePicker
                  allowTyping
                  id={props.id}
                  value={from}
                  max={to || today}
                  disabled={loading || mode === 'open'}
                  onChange={setFrom}
                />
              )}
            </Field>
            <Field label={t('rcvStatementTo')} name="rcv-statement-to">
              {(props) => (
                <DatePicker
                  allowTyping
                  id={props.id}
                  value={to}
                  min={mode === 'all' ? from || undefined : undefined}
                  max={today}
                  disabled={loading}
                  onChange={setTo}
                />
              )}
            </Field>
            {/* Owner 2026-12-29: «الكل» or «المتبقي فقط», «اللغة», and «نوع
                الملف», each on a row of its own, not side by side. */}
            <Field
              label={t('rcvStatementMode')}
              name="rcv-statement-mode"
              className="sm:col-span-2"
            >
              {(props) => (
                <RadioGroup
                  id={props.id}
                  aria-label={t('rcvStatementMode')}
                  className="!flex-row gap-5"
                  value={mode}
                  disabled={loading}
                  onValueChange={(value) =>
                    setMode(value as ReceivableStatementMode)
                  }
                >
                  <RadioGroupItem
                    value="all"
                    label={t('rcvStatementModeAll')}
                  />
                  <RadioGroupItem
                    value="open"
                    label={t('rcvStatementModeOpen')}
                  />
                </RadioGroup>
              )}
            </Field>
            <Field
              label={t('rcvStatementLanguage')}
              name="rcv-statement-lang"
              className="sm:col-span-2"
            >
              {(props) => (
                <RadioGroup
                  id={props.id}
                  aria-label={t('rcvStatementLanguage')}
                  className="!flex-row gap-5"
                  value={sheetLang}
                  disabled={loading}
                  onValueChange={(value) => setSheetLang(value as Language)}
                >
                  <RadioGroupItem value="ar" label={t('arabic')} />
                  <RadioGroupItem value="en" label={t('english')} />
                </RadioGroup>
              )}
            </Field>
            <Field
              label={t('exportFileType')}
              name="rcv-statement-type"
              className="sm:col-span-2"
            >
              {(props) => (
                <RadioGroup
                  id={props.id}
                  aria-label={t('exportFileType')}
                  className="!flex-row gap-5"
                  value={fileType}
                  disabled={loading}
                  onValueChange={(value) =>
                    setFileType(value as ExportFileType)
                  }
                >
                  <RadioGroupItem value="pdf" label={t('exportFilePdf')} />
                  <RadioGroupItem value="xlsx" label={t('exportFileExcel')} />
                </RadioGroup>
              )}
            </Field>
          </div>
        </div>
      </Dialog>
      {sheet && (
        <ReceivableStatementSheet
          lang={sheet.lang}
          mode={sheet.mode}
          {...statementNames(sheet.lang)}
          from={sheet.from}
          to={sheet.to}
          rows={sheet.rows}
          bands={sheet.bands}
          onDone={() => setSheet(null)}
        />
      )}
    </>
  )
}
