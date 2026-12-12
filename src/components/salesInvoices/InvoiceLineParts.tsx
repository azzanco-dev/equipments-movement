import type { ReactNode } from 'react'
import { Info } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import { PoPill } from '@/components/sales/PoPill'
import { CompanyNumberChip } from '@/components/sales/UnitIdentityCell'
import { CopyButton, Tooltip } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { displayCompanyNumber } from '@/lib/companyNumber'
import {
  additionalWayText,
  countForm,
  formatQuantity,
  invoiceQuantity,
  type CountForm,
  type SalesInvoiceRateUnit,
} from '@/lib/salesInvoices'

const DAY_KEYS: Record<CountForm, TranslationKey> = {
  one: 'salesInvoiceDaysOne',
  two: 'salesInvoiceDaysTwo',
  few: 'salesInvoiceDaysFew',
  many: 'salesInvoiceDaysMany',
}

/** The unit of a row: its code in bold, its type muted under it, and an
 *  optional mark («بدون عقد تاجير»). On «فاتورة جديدة» (owner 2026-12-12,
 *  «ابغى تضيف تفاصيل, اسم المورد, ترقيم الشركة, رقم الPO وزر النسخ») it
 *  also shows «ترقيم الشركة» beside the code, the supplier's name under the
 *  type and the rental contract's (client PO) number, the two numbers each
 *  with a copy button. The contract pill is no link there: it would leave
 *  the half-filled invoice. */
export function InvoiceUnitIdentity({
  code,
  type,
  noContract = false,
  companyNumber,
  supplierName,
  contractNumber,
}: {
  code: string | null
  type: string | null
  noContract?: boolean
  companyNumber?: string | null
  supplierName?: string | null
  contractNumber?: string | null
}) {
  const { t } = useI18n()
  const shownCompanyNumber = displayCompanyNumber(companyNumber)
  const contract = contractNumber?.trim()
  return (
    <span className="flex flex-col text-start">
      <span className="flex min-w-0 flex-wrap items-center gap-x-1.5 self-start">
        <bdi dir="ltr" className="font-semibold tabular-nums">
          {code || '—'}
        </bdi>
        {shownCompanyNumber && (
          <span className="inline-flex items-center gap-0.5">
            <CompanyNumberChip value={shownCompanyNumber} />
            <CopyButton
              value={shownCompanyNumber}
              what={t('copyWhatCompanyNumber')}
              className="-my-1"
            />
          </span>
        )}
      </span>
      {type && <span className="text-xs text-muted">{type}</span>}
      {supplierName?.trim() && (
        <span className="text-xs text-muted">{supplierName}</span>
      )}
      {contract && (
        <span className="mt-1 inline-flex items-center gap-0.5 self-start">
          <PoPill number={contract} />
          <CopyButton value={contract} what={t('copyWhatClientPo')} />
        </span>
      )}
      {noContract && (
        <Tooltip content={t('salesInvoiceNoContractHint')}>
          <span className="inline-flex items-center gap-1 self-start text-xs text-muted">
            <Info size={12} aria-hidden="true" className="shrink-0" />
            {t('salesInvoiceNoContract')}
          </span>
        </Tooltip>
      )}
    </span>
  )
}

/**
 * The figures of a month: the hours (or the days of a day / week price) and,
 * with additional work, a muted line «+ 40 اضافي» with how it is priced (the
 * contract's percentage, or the additional shift's fixed amount).
 */
export function InvoiceQuantity({
  hours,
  days,
  additionalHours,
  additionalDays,
  unit,
  mode,
  pct,
  amount,
}: {
  hours: number | string | null
  days: number | string | null
  additionalHours: number | string | null
  additionalDays: number | string | null
  unit: SalesInvoiceRateUnit | null
  mode: 'pct' | 'amount' | null
  pct: number | string | null
  amount: number | string | null
}) {
  const { t } = useI18n()
  const quantity = invoiceQuantity({
    hours,
    days,
    additional_hours: additionalHours,
    additional_days: additionalDays,
    unit,
  })
  const way = additionalWayText({ mode, pct, amount })
  const basic: ReactNode =
    quantity.basic === null ? (
      '—'
    ) : quantity.inDays ? (
      t(DAY_KEYS[countForm(quantity.basic)]).replace(
        '{count}',
        formatQuantity(quantity.basic),
      )
    ) : (
      <bdi dir="ltr" className="tabular-nums">
        {formatQuantity(quantity.basic)}
      </bdi>
    )
  return (
    <span className="flex flex-col items-start">
      <span>{basic}</span>
      {quantity.additional > 0 && (
        <span className="text-xs text-muted">
          {t('salesInvoiceAdditional').replace(
            '{count}',
            formatQuantity(quantity.additional),
          )}
          {way && (
            <>
              {' · '}
              {way.kind === 'pct' ? (
                <bdi dir="ltr" className="tabular-nums">
                  {`${formatQuantity(way.value)}%`}
                </bdi>
              ) : (
                <Price value={way.value} />
              )}
            </>
          )}
        </span>
      )}
    </span>
  )
}
