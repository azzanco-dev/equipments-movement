import { Notice } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  compareSupplierAmount,
  formatAmount,
  type SupplierInvoiceRow,
} from '@/lib/supplierInvoices'

/**
 * The supplier's amount against the computed invoice total WITH VAT (both
 * include it since 2026-12-14): a warning naming the difference («مبلغ المورد يزيد 1,200.00 عن المستحق»)
 * that never blocks a save; nothing when they match or no amount is typed.
 */
export function SupplierAmountNotice({
  supplierAmount,
  total,
  draft = false,
}: {
  supplierAmount: SupplierInvoiceRow['supplier_amount']
  /** The computed total with VAT. */
  total: SupplierInvoiceRow['total']
  /** The new invoice page: «… قبل الحفظ». */
  draft?: boolean
}) {
  const { t } = useI18n()
  const comparison = compareSupplierAmount(supplierAmount, total)
  if (comparison.kind !== 'more' && comparison.kind !== 'less') return null
  return (
    <Notice tone="warning" size="compact">
      {t(
        comparison.kind === 'more'
          ? draft
            ? 'supplierInvAmountMoreDraft'
            : 'supplierInvAmountMore'
          : draft
            ? 'supplierInvAmountLessDraft'
            : 'supplierInvAmountLess',
      ).replace('{amount}', formatAmount(comparison.value))}
    </Notice>
  )
}

/** The short hint under the supplier's amount («يزيد 1,200.00 عن المستحق»). */
export function supplierAmountHintKey(
  supplierAmount: SupplierInvoiceRow['supplier_amount'],
  total: SupplierInvoiceRow['total'],
): {
  key:
    | 'supplierInvDiffMore'
    | 'supplierInvDiffLess'
    | 'supplierInvDiffEqual'
    | 'supplierInvDiffNone'
  amount: string
} {
  const comparison = compareSupplierAmount(supplierAmount, total)
  if (comparison.kind === 'more')
    return {
      key: 'supplierInvDiffMore',
      amount: formatAmount(comparison.value),
    }
  if (comparison.kind === 'less')
    return {
      key: 'supplierInvDiffLess',
      amount: formatAmount(comparison.value),
    }
  if (comparison.kind === 'equal')
    return { key: 'supplierInvDiffEqual', amount: '' }
  return { key: 'supplierInvDiffNone', amount: '' }
}
