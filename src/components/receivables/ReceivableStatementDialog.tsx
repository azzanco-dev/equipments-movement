import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { Button, DatePicker, Dialog, Field } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import type { ReceivableAgeBand, ReceivableStatementRow } from '@/lib/receivables'
import { fetchReceivableStatement } from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import { DialogMessage } from './dialogParts'
import { ReceivableStatementSheet } from './ReceivableStatementSheet'

/**
 * «كشف حساب» of the client + project page (`receivables.view`): the period
 * (both dates may stay empty: the whole account; a start date brings
 * «رصيد اول الفترة»), then `receivable_statement` is read and the sheet
 * prints. A «بدون مشروع» line has its own statement, like a project.
 */
export function ReceivableStatementDialog({
  open,
  onOpenChange,
  companyId,
  projectId,
  client,
  project,
  bands,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  projectId: string | null
  client: string
  project: string
  bands: Readonly<Record<ReceivableAgeBand, number>>
}) {
  const { t } = useI18n()
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [sheet, setSheet] = useState<{
    rows: ReceivableStatementRow[]
    from: string | null
    to: string | null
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
      const rows = await fetchReceivableStatement(
        companyId,
        projectId,
        from || null,
        to || null,
      )
      setSheet({ rows, from: from || null, to: to || null })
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
        title={t('rcvStatementTitle')}
        description={`${client} · ${project}`}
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
          project={project}
          from={sheet.from}
          to={sheet.to}
          rows={sheet.rows}
          bands={bands}
          onDone={() => setSheet(null)}
        />
      )}
    </>
  )
}
