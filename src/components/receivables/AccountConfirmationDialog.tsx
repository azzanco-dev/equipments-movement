import { useEffect, useState } from 'react'
import { Printer } from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { Price } from '@/components/purchasing/Price'
import { Button, Checkbox, DatePicker, Dialog, Field, Notice, Spinner } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { translations, type TranslationKey } from '@/i18n/translations'
import {
  accountConfirmationErrorKey,
  type AccountConfirmationRow,
} from '@/lib/accountConfirmation'
import { fetchCompanyStamp, fetchOwnSignature, hasOwnSignature } from '@/lib/companyStamp'
import { statementTotals } from '@/lib/receivables'
import {
  fetchCompanyRegister,
  fetchReceivableCompanyStatement,
  fetchReceivableStatement,
  issueAccountConfirmation,
} from '@/lib/receivablesData'
import { saudiDateKey } from '@/lib/saudiTime'
import { AccountConfirmationSheet } from './AccountConfirmationSheet'
import { DialogMessage } from './dialogParts'

type Balance =
  | { status: 'loading' }
  | { status: 'ready'; amount: number }
  | { status: 'failed' }

/**
 * «مصادقة حساب» of the company page (`receivables.view`, migration 0297),
 * beside «كشف حساب» and at the same two levels: the whole client
 * (`wholeCompany`, the balance of `receivable_company_statement`) or one
 * line (`receivable_statement`; project null = «بدون مشروع»). The dialog
 * asks «تاريخ الرصيد» (today by default, a Saudi day) and shows the balance
 * the statement gives for it; a balance of zero or in the client's favour
 * cannot be asked. «طباعة» issues the number on the server (the amount is
 * read there again) and prints the approved sheet (Figma 630:6523). Until
 * 0297 is applied the page loads as before and «طباعة» says
 * «مصادقة الحساب غير متاحة بعد». «مع ختم الشركة» (owner 2026-12-28,
 * «باختيار»; off every time the dialog opens) reads the stamp from its
 * private bucket (0303) before the number is issued and prints it in our
 * stamp box; a stamp that cannot be read stops the print with its own line.
 * «مع توقيعي» (owner 2026-12-28, «خليه مربوط بحسابهم»; migration 0304) shows
 * only to an account that has a signature of its own, and prints THAT
 * signature in our signature box: the database lets an account read its own
 * file only, so a letter never carries someone else's signature.
 */
export function AccountConfirmationDialog({
  open,
  onOpenChange,
  companyId,
  projectId,
  client,
  clientNames,
  project,
  wholeCompany = false,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  companyId: string
  projectId: string | null
  client: string
  /** The client's two names, printed on the sheet after «السادة». */
  clientNames: { ar: string | null; en: string | null }
  /** The project's name or «بدون مشروع»; unused with `wholeCompany`. */
  project: string
  wholeCompany?: boolean
}) {
  const { t } = useI18n()
  const { user } = useAuth()
  const userId = user?.id ?? null
  const today = saudiDateKey()
  const [date, setDate] = useState(today)
  const [balance, setBalance] = useState<Balance>({ status: 'loading' })
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [loading, setLoading] = useState(false)
  const [withStamp, setWithStamp] = useState(false)
  /** Whether this account has a signature of its own (0304). */
  const [canSign, setCanSign] = useState(false)
  const [withSignature, setWithSignature] = useState(false)
  const [sheet, setSheet] = useState<{
    confirmation: AccountConfirmationRow
    words: string
    wordsEn: string
    stamp: string | null
    signature: string | null
    register: string | null
  } | null>(null)

  useEffect(() => {
    if (!open) return
    setDate(saudiDateKey())
    setMessage(null)
    setLoading(false)
    setWithStamp(false)
    setWithSignature(false)
  }, [open])

  // «مع توقيعي» is offered only to an account that has its own signature.
  useEffect(() => {
    if (!open || !userId) {
      setCanSign(false)
      return
    }
    let live = true
    void hasOwnSignature(userId).then((has) => {
      if (live) setCanSign(has)
    })
    return () => {
      live = false
    }
  }, [open, userId])

  // The balance the statement gives on the chosen day.
  useEffect(() => {
    if (!open || !date) return
    let live = true
    setBalance({ status: 'loading' })
    const read = wholeCompany
      ? fetchReceivableCompanyStatement(companyId, null, date)
      : fetchReceivableStatement(companyId, projectId, null, date)
    read.then(
      (rows) => {
        if (live) setBalance({ status: 'ready', amount: statementTotals(rows).closing })
      },
      () => {
        if (live) setBalance({ status: 'failed' })
      },
    )
    return () => {
      live = false
    }
  }, [open, date, companyId, projectId, wholeCompany])

  const notDue = balance.status === 'ready' && balance.amount <= 0

  const print = async () => {
    if (loading || notDue) return
    if (!date || date > today) {
      setMessage('rcvConfirmDateInvalid')
      return
    }
    setMessage(null)
    setLoading(true)
    try {
      // The words first: a number is never taken for a sheet that cannot print.
      const { amountInWordsAr, amountInWordsEn } = await import('@/lib/tafqeet')
      // The stamp too, for the same reason.
      let stamp: string | null = null
      if (withStamp) {
        try {
          stamp = await fetchCompanyStamp()
        } catch {
          setLoading(false)
          setMessage('rcvConfirmStampLoadError')
          return
        }
      }
      let signature: string | null = null
      if (withSignature && canSign && userId) {
        try {
          signature = await fetchOwnSignature(userId)
        } catch {
          setLoading(false)
          setMessage('rcvConfirmSignatureLoadError')
          return
        }
      }
      // The client's unified national number, under its name (none: the name alone).
      const register = await fetchCompanyRegister(companyId)
      let confirmation: AccountConfirmationRow
      try {
        confirmation = await issueAccountConfirmation(companyId, projectId, wholeCompany, date)
      } catch (error) {
        setLoading(false)
        setMessage(
          accountConfirmationErrorKey(error as { code?: string; message?: string }),
        )
        return
      }
      setSheet({
        confirmation,
        words: amountInWordsAr(Number(confirmation.amount)),
        wordsEn: amountInWordsEn(Number(confirmation.amount)),
        stamp,
        signature,
        register,
      })
      setLoading(false)
      onOpenChange(false)
    } catch {
      setLoading(false)
      setMessage('rcvConfirmFailed')
    }
  }

  const scope = wholeCompany ? t('rcvAllProjects') : project
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (!next && loading) return
          onOpenChange(next)
        }}
        title={t('rcvConfirmButton')}
        description={`${client} · ${scope}`}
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
              disabled={notDue}
              icon={<Printer size={16} aria-hidden="true" />}
              onClick={() => void print()}
            >
              {t('rcvConfirmPrint')}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <DialogMessage message={message} />
          {notDue && !message && (
            <Notice tone="warning" size="compact">
              {t('rcvConfirmNotDue')}
            </Notice>
          )}
          <Field label={t('rcvConfirmBalanceDate')} name="rcv-confirm-date">
            {(props) => (
              <DatePicker
                allowTyping
                id={props.id}
                value={date}
                max={today}
                disabled={loading}
                onChange={(next) => {
                  setMessage(null)
                  setDate(next)
                }}
              />
            )}
          </Field>
          <div className="flex items-center justify-between gap-3 rounded-lg bg-surface px-3 py-2.5">
            <span className="text-sm text-muted">{t('rcvConfirmBalanceOnDate')}</span>
            <span className="text-base font-semibold">
              {!date ? (
                '—'
              ) : balance.status === 'loading' ? (
                <Spinner size="sm" />
              ) : balance.status === 'failed' ? (
                <span className="text-sm font-normal text-danger">
                  {t('rcvConfirmBalanceLoadError')}
                </span>
              ) : (
                <Price value={balance.amount} />
              )}
            </span>
          </div>
          <Checkbox
            checked={withStamp}
            disabled={loading}
            onCheckedChange={(next) => {
              setMessage(null)
              setWithStamp(next === true)
            }}
            label={t('rcvConfirmWithStamp')}
          />
          {canSign && (
            <Checkbox
              checked={withSignature}
              disabled={loading}
              onCheckedChange={(next) => {
                setMessage(null)
                setWithSignature(next === true)
              }}
              label={t('rcvConfirmWithSignature')}
            />
          )}
        </div>
      </Dialog>
      {sheet && (
        <AccountConfirmationSheet
          client={client}
          clientNames={clientNames}
          clientRegister={sheet.register}
          project={wholeCompany ? translations.ar.rcvAllProjects : project}
          confirmation={sheet.confirmation}
          words={sheet.words}
          wordsEn={sheet.wordsEn}
          stamp={sheet.stamp}
          signature={sheet.signature}
          onDone={() => setSheet(null)}
        />
      )}
    </>
  )
}
