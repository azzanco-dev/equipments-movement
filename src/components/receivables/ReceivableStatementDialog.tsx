import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button, DatePicker, Dialog, Field } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { translations, type TranslationKey } from '@/i18n/translations'
import {
  bandsOfItems,
  type ReceivableAgeBand,
  type ReceivableStatementRow,
} from '@/lib/receivables'
import {
  fetchReceivableCompanyOpenAges,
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
 * the company's open items).
 */
export function ReceivableStatementDialog({
  open,
  onOpenChange,
  companyId,
  projectId,
  client,
  project,
  bands,
  wholeCompany,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  projectId: string | null
  client: string
  project: string
  /** The project's ages; the company's are read on print. */
  bands?: Readonly<Record<ReceivableAgeBand, number>>
  /** The whole company: the name of each row's project. */
  wholeCompany?: { projectName: (projectId: string | null) => string }
}) {
  const { t } = useI18n()
  const [from, setFrom] = useState(() => `${saudiDateKey().slice(0, 4)}-01-01`)
  const [to, setTo] = useState('')
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [sheet, setSheet] = useState<{
    rows: ReceivableStatementRow[]
    from: string | null
    to: string | null
    bands: Readonly<Record<ReceivableAgeBand, number>>
  } | null>(null)

  useEffect(() => {
    if (!open) return
    setMessage(null)
    setLoading(false)
  }, [open])

  const print = async () => {
    if (loading) return
    if (from && to && from > to) {
      setMessage('rcvErrStatementRange')
      return
    }
    setMessage(null)
    setLoading(true)
    try {
      const [rows, sheetBands] = wholeCompany
        ? await Promise.all([
            fetchReceivableCompanyStatement(companyId, from || null, to || null),
            fetchReceivableCompanyOpenAges(companyId).then(bandsOfItems),
          ])
        : [
            await fetchReceivableStatement(
              companyId,
              projectId,
              from || null,
              to || null,
            ),
            bands ?? bandsOfItems([]),
          ]
      setSheet({ rows, from: from || null, to: to || null, bands: sheetBands })
      setLoading(false)
      onOpenChange(false)
    } catch {
      setLoading(false)
      setMessage('rcvErrStatementLoad')
    }
  }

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
        description={`${client} · ${wholeCompany ? t('rcvAllProjects') : project}`}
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
              icon={<Printer size={16} aria-hidden="true" />}
              onClick={() => void print()}
            >
              {t('rcvStatementPrint')}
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
                  disabled={loading}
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
                  min={from || undefined}
                  max={today}
                  disabled={loading}
                  onChange={setTo}
                />
              )}
            </Field>
          </div>
        </div>
      </Dialog>
      {sheet && (
        <ReceivableStatementSheet
          client={client}
          project={wholeCompany ? translations.ar.rcvAllProjects : project}
          projectOf={wholeCompany?.projectName}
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
