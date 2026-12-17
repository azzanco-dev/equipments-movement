import { useCallback, useEffect, useState, type ReactNode } from 'react'
import {
  AlertTriangle,
  Ban,
  Calendar,
  Check,
  Clock,
  Pencil,
  Undo2,
  UserRound,
  Wallet,
} from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import {
  EventTimeline,
  type TimelineItem,
} from '@/components/sales/EventTimeline'
import {
  Badge,
  Button,
  Card,
  ConfirmDialog,
  DatePicker,
  DescriptionList,
  Dialog,
  Field,
  Notice,
  SectionHeader,
  Textarea,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { PostgresLikeError } from '@/lib/formValidation'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  partyNameOf,
  paymentStatusOf,
  SUPPLIER_HOLD_NOTE_MAX,
  SUPPLIER_INVOICE_EVENT_LABEL_KEYS,
  SUPPLIER_PAYMENT_FIELD_TOKENS,
  SUPPLIER_PAYMENT_LABEL_KEYS,
  SUPPLIER_PAYMENT_TONE,
  supplierInvoiceEventDetail,
  supplierPaymentActions,
  supplierPaymentErrorMessage,
  supplierPaymentErrorToken,
  unitsWords,
  type SupplierInvoiceRow,
  type SupplierPaymentStatus,
} from '@/lib/supplierInvoices'
import {
  fetchSupplierInvoiceEvents,
  releaseSupplierInvoiceHold,
  setSupplierInvoiceHold,
  setSupplierInvoicePaid,
  undoSupplierInvoicePaid,
  type RpcResult,
} from '@/lib/supplierInvoicesData'
import { useAnnounceShare } from './useSheetFile'
import { useSupplierVoucher, VOUCHER_FAILURE_KEYS } from './useSupplierVoucher'

/**
 * «السداد» of a supplier invoice (stage 4 over 0246; the frames `499:55979`
 * «المتبقي للسداد», `499:56504` «مسدد», `499:57024` «موقوف عن السداد» and
 * `499:57230` the dialogs, with their notes). The whole invoice is paid on
 * one date for its total with VAT («ايوه», no part payment); a hold carries
 * a required note and no list of reasons (owner 2026-12-15, «مبدئيا خليه
 * موقوف عن السداد مع ملاحظة»). The actions need `purchasing.manage`; a
 * reader sees the state and the log only. Every write goes through the
 * 0246 functions, which check the permission and the state again.
 */

/** The payment badge of the header, beside «مسجلة». */
export function SupplierPaymentBadge({
  status,
}: {
  status: SupplierPaymentStatus
}) {
  const { t } = useI18n()
  return (
    <Badge tone={SUPPLIER_PAYMENT_TONE[status]} size="sm">
      {t(SUPPLIER_PAYMENT_LABEL_KEYS[status])}
    </Badge>
  )
}

/** «اسم، 10/12/2026»: who and the Saudi day. */
function byLine(name: string | null, at: string | null) {
  return (
    <span>
      {name || '—'}
      {at && (
        <>
          {'، '}
          <bdi dir="ltr" className="tabular-nums">
            {formatDate(saudiDateKey(at))}
          </bdi>
        </>
      )}
    </span>
  )
}

/** The refusals after which the dialog closes and the page reads the
 *  invoice again (another user changed its payment meanwhile). */
const STALE_TOKENS = [
  'supplier_invoice_not_found',
  'supplier_invoice_already_paid',
  'supplier_invoice_on_hold',
  'supplier_invoice_not_paid',
  'supplier_invoice_not_held',
]

/** The payment dialogs. «تسجيل سداد» (`payPrint`) records the payment and
 *  then prints the sheet: since the owner's «برضه خيار مستخلص السداد خليه
 *  تسجيل سداد» (2026-12-16) it is the only way to pay, no pay-only path. */
export type PaymentDialog =
  | 'payPrint'
  | 'hold'
  | 'note'
  | 'undo'
  | 'release'

/**
 * The payment actions of one supplier invoice and their dialogs, shared by
 * the payment card of the invoice page and the «خيارات» of the invoice's
 * rows in «المفوتر» (owner 2026-12-16, «ممكن زر خيارات, سداد, ايقاف عن
 * السداد»). `open` shows a dialog for an invoice, `printAgain` prints the
 * sheet of a paid one (no write), `node` holds the dialogs and the sheet.
 *
 * «تسجيل سداد» (owner 2026-12-16, «مستخلص السداد بيصير قبل السداد ومن صف
 * الفاتورة, واذا ضغطت عليه يخليه ضمن المسدد», «يسال عن التاريخ ويكون بتاريخ
 * اليوم», then «برضه خيار مستخلص السداد خليه تسجيل سداد»): the «تسجيل السداد» dialog (today, editable, not after
 * today) whose confirm reads «سداد وطباعة المستخلص». The payment is recorded
 * first; when the sheet then cannot be prepared the payment stays and a
 * toast says so with the way to print it again (`reprintHint`). A refused
 * payment prints nothing.
 */
export function useSupplierPaymentFlow({
  canManage,
  onChanged,
  reprintHint,
}: {
  canManage: boolean
  /** After a write or a refusal: the page reads the invoice again. */
  onChanged: () => void
  /** Where a sheet that failed after the payment is printed again. */
  reprintHint: TranslationKey
}): {
  open: (dialog: PaymentDialog, invoice: SupplierInvoiceRow) => void
  printAgain: (invoice: SupplierInvoiceRow) => Promise<void>
  /** «مشاركة عبر الواتس» of a paid invoice's sheet (owner 2026-12-17). */
  shareVoucher: (invoice: SupplierInvoiceRow) => Promise<void>
  /** The invoice whose confirm or sheet is running, if any. */
  busyId: string | null
  node: ReactNode
} {
  const { t, lang } = useI18n()
  const toast = useToast()
  const voucher = useSupplierVoucher()
  const announceShare = useAnnounceShare()
  const [state, setState] = useState<{
    dialog: PaymentDialog
    invoice: SupplierInvoiceRow
  } | null>(null)
  const [saving, setSaving] = useState(false)
  const dialog = state?.dialog ?? null
  const invoice = state?.invoice ?? null

  useEffect(() => {
    if (state && !canManage) setState(null)
  }, [state, canManage])

  const close = () => setState(null)
  const setDialog = (next: PaymentDialog | null) =>
    setState((current) => (next && current ? { ...current, dialog: next } : null))

  /** A refusal: a field token stays in the dialog (returned), a stale one
   *  closes it and reloads, anything else stays in the dialog too. */
  const refused = (
    error: PostgresLikeError,
  ): { key: TranslationKey; field: 'paid_on' | 'note' | null } | null => {
    const token = supplierPaymentErrorToken(error)
    const key = supplierPaymentErrorMessage(error)
    if (token && STALE_TOKENS.includes(token)) {
      close()
      toast({ title: t(key), tone: 'danger' })
      onChanged()
      return null
    }
    return {
      key,
      field: token ? (SUPPLIER_PAYMENT_FIELD_TOKENS[token] ?? null) : null,
    }
  }

  const done = (key: TranslationKey) => {
    close()
    toast({ title: t(key), tone: 'success' })
    onChanged()
  }

  /** «سداد وطباعة المستخلص»: recorded, then the sheet. */
  const paidThenPrint = async (target: SupplierInvoiceRow) => {
    close()
    const outcome = await voucher.print(target)
    if (outcome.ok) toast({ title: t('supplierPayDoneRecorded'), tone: 'success' })
    else
      toast({
        title: t('supplierPayPrintFailed').replace(
          '{reason}',
          t(outcome.reason === 'file' ? 'supplierPayPrintFailedFile' : 'supplierPayPrintFailedOther'),
        ),
        description: t(reprintHint),
        tone: 'warning',
      })
    onChanged()
  }

  const printAgain = async (target: SupplierInvoiceRow) => {
    if (voucher.busy) return
    const outcome = await voucher.print(target)
    if (outcome.ok) return
    toast({ title: t(VOUCHER_FAILURE_KEYS[outcome.reason]), tone: 'danger' })
    if (outcome.reason === 'stale') onChanged()
  }

  const shareVoucher = async (target: SupplierInvoiceRow) => {
    if (voucher.busy) return
    const outcome = await voucher.share(target)
    if (outcome.ok) {
      announceShare(outcome.share)
      return
    }
    toast({ title: t(VOUCHER_FAILURE_KEYS[outcome.reason]), tone: 'danger' })
    if (outcome.reason === 'stale') onChanged()
  }

  const confirm = async (
    run: () => Promise<RpcResult<null>>,
    doneKey: TranslationKey,
  ) => {
    if (saving) return
    setSaving(true)
    const result = await run()
    setSaving(false)
    if (result.error) {
      // A confirm has no field: every refusal is a toast and a reload.
      close()
      toast({
        title: t(supplierPaymentErrorMessage(result.error)),
        tone: 'danger',
      })
      onChanged()
      return
    }
    done(doneKey)
  }

  const units = invoice ? unitsWords(invoice.units, lang) : ''
  const description = invoice
    ? t('supplierPayDialogDesc')
        .replace('{number}', `\u2066${invoice.invoice_number}\u2069`)
        .replace('{party}', partyNameOf(invoice, t))
    : ''
  const number = invoice ? `\u2066${invoice.invoice_number}\u2069` : ''

  const node = (
    <>
      {canManage && invoice && (
        <>
          <PayDialog
            open={dialog === 'payPrint'}
            onOpenChange={(next) => setDialog(next ? dialog : null)}
            invoice={invoice}
            description={description}
            units={units}
            refused={refused}
            onDone={() => void paidThenPrint(invoice)}
          />
          <HoldDialog
            open={dialog === 'hold' || dialog === 'note'}
            editing={dialog === 'note'}
            onOpenChange={(next) => setDialog(next ? dialog : null)}
            invoice={invoice}
            description={description}
            units={units}
            refused={refused}
            onDone={(editing) =>
              done(editing ? 'supplierPayDoneNote' : 'supplierPayDoneHeld')
            }
          />
          <ConfirmDialog
            open={dialog === 'undo'}
            onOpenChange={(next) => setDialog(next ? 'undo' : null)}
            title={t('supplierPayUndoTitle')}
            description={t('supplierPayUndoDesc')
              .replace('{number}', number)
              .replace('{units}', units)}
            confirmLabel={t('supplierPayUndoConfirm')}
            loading={saving}
            onConfirm={() =>
              void confirm(
                () => undoSupplierInvoicePaid(invoice.id),
                'supplierPayDoneUndone',
              )
            }
          />
          <ConfirmDialog
            open={dialog === 'release'}
            onOpenChange={(next) => setDialog(next ? 'release' : null)}
            title={t('supplierPayReleaseTitle')}
            description={t('supplierPayReleaseDesc').replace('{number}', number)}
            confirmLabel={t('supplierPayRelease')}
            loading={saving}
            onConfirm={() =>
              void confirm(
                () => releaseSupplierInvoiceHold(invoice.id),
                'supplierPayDoneReleased',
              )
            }
          />
        </>
      )}
      {voucher.sheet}
    </>
  )

  return {
    open: (next, target) => {
      if (canManage) setState({ dialog: next, invoice: target })
    },
    printAgain,
    shareVoucher,
    busyId: voucher.busyId ?? (saving && invoice ? invoice.id : null),
    node,
  }
}

export function SupplierInvoicePaymentCard({
  invoice,
  canManage,
  onChanged,
  voucherAction,
}: {
  invoice: SupplierInvoiceRow
  canManage: boolean
  /** After a write or a refusal: the page reads the invoice again. */
  onChanged: () => void
  /** «طباعة مستخلص السداد» on a paid invoice (0250), for every reader. */
  voucherAction?: ReactNode
}) {
  const { t } = useI18n()
  const status = paymentStatusOf(invoice.payment_status)
  const actions = supplierPaymentActions(status)
  const flow = useSupplierPaymentFlow({
    canManage,
    onChanged,
    reprintHint: 'supplierPayPrintAgainPage',
  })
  const busy = flow.busyId === invoice.id

  const facts =
    status === 'paid'
      ? [
          {
            key: 'paid_on',
            icon: <Calendar size={16} aria-hidden="true" />,
            label: t('supplierPayDate'),
            value: (
              <bdi dir="ltr" className="tabular-nums">
                {invoice.paid_on ? formatDate(invoice.paid_on) : '—'}
              </bdi>
            ),
          },
          {
            key: 'amount',
            icon: <Wallet size={16} aria-hidden="true" />,
            label: t('supplierPayAmount'),
            value: (
              <span className="inline-flex flex-wrap items-baseline gap-1">
                <Price value={invoice.total} />
                <span>{`، ${t('supplierPayFull')}`}</span>
              </span>
            ),
          },
          {
            key: 'by',
            icon: <UserRound size={16} aria-hidden="true" />,
            label: t('supplierPayRecordedBy'),
            value: byLine(invoice.paid_by_name, invoice.paid_at),
          },
        ]
      : status === 'held'
        ? [
            {
              key: 'by',
              icon: <UserRound size={16} aria-hidden="true" />,
              label: t('supplierPayHeldBy'),
              value: byLine(invoice.held_by_name, invoice.held_at),
            },
          ]
        : [
            {
              key: 'state',
              icon: <Clock size={16} aria-hidden="true" />,
              label: t('supplierPayState'),
              value: t('supplierPayUnpaid'),
            },
            {
              key: 'amount',
              icon: <Wallet size={16} aria-hidden="true" />,
              label: t('supplierPayAmountDue'),
              value: (
                <span className="inline-flex flex-wrap items-baseline gap-1">
                  <Price value={invoice.total} />
                  <span>{t('supplierPayWithVat')}</span>
                </span>
              ),
            },
          ]

  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader title={t('supplierPayCard')} />
      {status === 'held' && invoice.hold_note && (
        <Notice
          tone="warning"
          size="compact"
          icon={<AlertTriangle size={16} aria-hidden="true" />}
        >
          <span className="whitespace-pre-line break-words">
            {invoice.hold_note}
          </span>
        </Notice>
      )}
      <DescriptionList items={facts} />

      {(canManage || voucherAction) && (
        <div className="flex flex-wrap items-center gap-2">
          {status === 'paid' && voucherAction}
          {canManage && actions.pay && (
            <Button
              variant="primary"
              size="sm"
              loading={busy}
              icon={<Check size={14} aria-hidden="true" />}
              onClick={() => flow.open('payPrint', invoice)}
            >
              {t('supplierPayRegister')}
            </Button>
          )}
          {canManage && actions.hold && (
            <Button
              variant="outline"
              size="sm"
              icon={<Ban size={14} aria-hidden="true" />}
              disabled={busy}
              onClick={() => flow.open('hold', invoice)}
            >
              {t('supplierPayHold')}
            </Button>
          )}
          {canManage && actions.undo && (
            <Button
              variant="outline"
              size="sm"
              icon={<Undo2 size={14} aria-hidden="true" />}
              onClick={() => flow.open('undo', invoice)}
            >
              {t('supplierPayUndo')}
            </Button>
          )}
          {canManage && actions.release && (
            <Button
              variant="outline"
              size="sm"
              icon={<Undo2 size={14} aria-hidden="true" />}
              onClick={() => flow.open('release', invoice)}
            >
              {t('supplierPayRelease')}
            </Button>
          )}
          {canManage && actions.editNote && (
            <Button
              variant="ghost"
              size="sm"
              icon={<Pencil size={14} aria-hidden="true" />}
              onClick={() => flow.open('note', invoice)}
            >
              {t('supplierPayEditNote')}
            </Button>
          )}
        </div>
      )}

      {flow.node}
    </Card>
  )
}

type Refused = (
  error: PostgresLikeError,
) => { key: TranslationKey; field: 'paid_on' | 'note' | null } | null

/** «تسجيل السداد»: the date (today by default, not after today) and the
 *  amount it pays, the invoice total with VAT; its confirm «سداد وطباعة
 *  المستخلص» records the payment, then the caller prints the sheet. */
function PayDialog({
  open,
  onOpenChange,
  invoice,
  description,
  units,
  refused,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  invoice: SupplierInvoiceRow
  description: string
  units: string
  refused: Refused
  /** The payment is recorded: the caller prints the sheet. */
  onDone: () => void
}) {
  const { t } = useI18n()
  const today = saudiDateKey()
  const [paidOn, setPaidOn] = useState(today)
  const [fieldError, setFieldError] = useState<TranslationKey | null>(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setPaidOn(saudiDateKey())
    setFieldError(null)
    setMessage(null)
    setSaving(false)
  }, [open])

  const save = async () => {
    if (saving) return
    setMessage(null)
    if (!paidOn || paidOn > saudiDateKey()) {
      setFieldError('supplierPayErrDate')
      return
    }
    setFieldError(null)
    setSaving(true)
    const result = await setSupplierInvoicePaid(invoice.id, paidOn)
    setSaving(false)
    if (result.error) {
      const shown = refused(result.error)
      if (!shown) return
      if (shown.field === 'paid_on') setFieldError(shown.key)
      else setMessage(shown.key)
      return
    }
    onDone()
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('supplierPayRecord')}
      description={description}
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
            {t('supplierPayRecordPrint')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        <Field
          label={t('supplierPayDate')}
          required
          name="pay-paid_on"
          error={fieldError ? t(fieldError) : undefined}
        >
          {(control) => (
            <DatePicker
              id={control.id}
              invalid={control.invalid}
              value={paidOn}
              max={today}
              disabled={saving}
              onChange={(value) => {
                setPaidOn(value)
                setFieldError(null)
              }}
            />
          )}
        </Field>
        <DescriptionList
          dense
          items={[
            {
              key: 'amount',
              icon: <Wallet size={16} aria-hidden="true" />,
              label: t('supplierPayAmount'),
              value: (
                <span className="inline-flex flex-wrap items-baseline gap-1">
                  <Price value={invoice.total} />
                  <span>{t('supplierPayWithVat')}</span>
                </span>
              ),
            },
          ]}
        />
        <Notice tone="info" size="compact">
          {t('supplierPayWholeNotice').replace('{units}', units)}
        </Notice>
      </div>
    </Dialog>
  )
}

/** «ايقاف السداد» (and «تعديل الملاحظة» while held): one required note,
 *  at most 500 characters; no list of reasons. */
function HoldDialog({
  open,
  editing,
  onOpenChange,
  invoice,
  description,
  units,
  refused,
  onDone,
}: {
  open: boolean
  editing: boolean
  onOpenChange: (open: boolean) => void
  invoice: SupplierInvoiceRow
  description: string
  units: string
  refused: Refused
  onDone: (editing: boolean) => void
}) {
  const { t } = useI18n()
  const [note, setNote] = useState('')
  const [fieldError, setFieldError] = useState<TranslationKey | null>(null)
  const [message, setMessage] = useState<TranslationKey | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setNote(editing ? (invoice.hold_note ?? '') : '')
    setFieldError(null)
    setMessage(null)
    setSaving(false)
    // The stored note is read once per opening.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, editing])

  const save = async () => {
    if (saving) return
    setMessage(null)
    const trimmed = note.trim()
    if (!trimmed) {
      setFieldError('supplierPayErrNoteRequired')
      return
    }
    if (trimmed.length > SUPPLIER_HOLD_NOTE_MAX) {
      setFieldError('supplierPayErrNoteLong')
      return
    }
    setFieldError(null)
    setSaving(true)
    const result = await setSupplierInvoiceHold(invoice.id, trimmed)
    setSaving(false)
    if (result.error) {
      const shown = refused(result.error)
      if (!shown) return
      if (shown.field === 'note') setFieldError(shown.key)
      else setMessage(shown.key)
      return
    }
    onDone(editing)
  }

  const title = t(editing ? 'supplierPayEditNote' : 'supplierPayHold')
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={title}
      description={description}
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
            {editing ? t('save') : t('supplierPayHold')}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        {message && (
          <Notice tone="danger" size="compact">
            {t(message)}
          </Notice>
        )}
        <Field
          label={t('supplierPayNote')}
          required
          name="hold-note"
          hint={t('supplierPayNoteHint')}
          error={fieldError ? t(fieldError) : undefined}
        >
          {(control) => (
            <Textarea
              {...control}
              dir="auto"
              rows={3}
              value={note}
              maxLength={SUPPLIER_HOLD_NOTE_MAX}
              disabled={saving}
              onChange={(event) => {
                setNote(event.target.value)
                setFieldError(null)
              }}
            />
          )}
        </Field>
        {!editing && (
          <Notice tone="warning" size="compact">
            {t('supplierPayHoldNotice').replace('{units}', units)}
          </Notice>
        )}
      </div>
    </Dialog>
  )
}

/**
 * «سجل الفاتورة»: the latest payment events of `supplier_invoice_events`
 * (0246), newest first; the hold note stays here after the release. Read
 * again whenever the page reads the invoice again.
 */
export function SupplierInvoiceLogCard({
  invoiceId,
  reloadKey,
}: {
  invoiceId: string
  reloadKey: number
}) {
  const { t } = useI18n()
  const [items, setItems] = useState<TimelineItem[] | null>(null)
  const [error, setError] = useState(false)
  const [retry, setRetry] = useState(0)

  const load = useCallback(
    (signal: AbortSignal) => {
      setError(false)
      fetchSupplierInvoiceEvents(invoiceId, signal)
        .then((events) => {
          if (signal.aborted) return
          setItems(
            events.map((event) => ({
              id: event.id,
              label: t(
                SUPPLIER_INVOICE_EVENT_LABEL_KEYS[event.event_type] ??
                  'supplierPayLog',
              ),
              detail: supplierInvoiceEventDetail(event, formatDate),
              actor: event.actor_name,
              created_at: event.created_at,
            })),
          )
        })
        .catch(() => {
          if (!signal.aborted) setError(true)
        })
    },
    [invoiceId, t],
  )

  useEffect(() => {
    const controller = new AbortController()
    load(controller.signal)
    return () => controller.abort()
  }, [load, reloadKey, retry])

  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader title={t('supplierPayLog')} />
      {error ? (
        <Notice
          tone="danger"
          size="compact"
          action={
            <Button
              variant="outline"
              size="sm"
              onClick={() => setRetry((value) => value + 1)}
            >
              {t('retry')}
            </Button>
          }
        >
          {t('supplierPayLogError')}
        </Notice>
      ) : items === null ? (
        <p className="text-sm text-muted" role="status">
          {t('loading')}
        </p>
      ) : (
        <EventTimeline items={items} emptyLabel={t('supplierPayLogEmpty')} />
      )}
    </Card>
  )
}
