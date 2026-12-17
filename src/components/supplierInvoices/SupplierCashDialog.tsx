import { useEffect, useState } from 'react'
import { Building2, Wallet } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import {
  Button,
  DatePicker,
  DescriptionList,
  Dialog,
  Field,
  Notice,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { saudiDateKey } from '@/lib/saudiTime'
import {
  refusedMonthId,
  supplierInvoiceErrorText,
  supplierInvoiceErrorToken,
  suppliersWords,
  unitsWords,
} from '@/lib/supplierInvoices'
import { createSupplierCashEntries } from '@/lib/supplierInvoicesData'

/**
 * «تسجيل نقدي» (owner 2026-12-17, «ليش مانخليهم في تاب لحالهم, نقدي؟» then
 * «اعتمد في اللوكل»; migration 0256): the ticked units of «بانتظار الفوترة»
 * become «نقدي» entries, one per unit, on one date. Nothing else is typed:
 * the program gives each one its number, the VAT is zero, no file. The
 * units may be of several suppliers (each entry has its own). A refusal
 * names the unit it is about (`refusedMonthId`) and changes nothing.
 */
export function SupplierCashDialog({
  open,
  onOpenChange,
  monthIds,
  total,
  suppliers,
  codeOf,
  onDone,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The ticked units' month record ids. */
  monthIds: readonly string[]
  /** Their dues, before VAT (no VAT on cash). */
  total: number
  /** How many suppliers they belong to. */
  suppliers: number
  /** The unit code of a record id, for a refusal's message. */
  codeOf: (id: string | null) => string | null
  /** The entries are made (their count): the caller reads the page again. */
  onDone: (count: number) => void
}) {
  const { t, lang } = useI18n()
  const today = saudiDateKey()
  const [date, setDate] = useState(today)
  const [dateError, setDateError] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (!open) return
    setDate(saudiDateKey())
    setDateError(false)
    setMessage(null)
    setSaving(false)
  }, [open])

  const save = async () => {
    if (saving) return
    setMessage(null)
    if (!date || date > saudiDateKey()) {
      setDateError(true)
      return
    }
    setDateError(false)
    setSaving(true)
    const result = await createSupplierCashEntries(monthIds, date)
    setSaving(false)
    if (result.error) {
      if (supplierInvoiceErrorToken(result.error) === 'invalid_invoice_date') {
        setDateError(true)
        return
      }
      const code = codeOf(refusedMonthId(result.error))
      const text = supplierInvoiceErrorText(
        result.error,
        t,
        'supplierCashFailed',
      )
      setMessage(code ? `${code}: ${text}` : text)
      return
    }
    onDone(result.data ?? monthIds.length)
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('supplierCashRegister')}
      description={t('supplierCashDialogDesc').replace(
        '{units}',
        unitsWords(monthIds.length, lang),
      )}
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
            {t('supplierCashRegister')}
          </Button>
        </>
      }
    >
      <div className="space-y-4" data-cash-dialog="">
        {message && (
          <Notice tone="danger" size="compact">
            {message}
          </Notice>
        )}
        <Field
          label={t('supplierCashDate')}
          required
          name="cash-date"
          error={dateError ? t('supplierCashErrDate') : undefined}
        >
          {(control) => (
            <DatePicker
              id={control.id}
              invalid={control.invalid}
              value={date}
              max={today}
              disabled={saving}
              onChange={(value) => {
                setDate(value)
                setDateError(false)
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
              label: t('supplierCashAmount'),
              value: (
                <span className="inline-flex flex-wrap items-baseline gap-1">
                  <Price value={total} />
                  <span className="text-muted">{t('supplierCashNoVat')}</span>
                </span>
              ),
            },
            {
              key: 'suppliers',
              icon: <Building2 size={16} aria-hidden="true" />,
              label: t('supplierCashSuppliers'),
              value: suppliersWords(suppliers, lang),
            },
          ]}
        />
      </div>
    </Dialog>
  )
}
