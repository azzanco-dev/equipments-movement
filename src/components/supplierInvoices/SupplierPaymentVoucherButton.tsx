import { Printer } from 'lucide-react'
import { Button, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { SupplierInvoiceRow } from '@/lib/supplierInvoices'
import { useSupplierVoucher, VOUCHER_FAILURE_KEYS } from './useSupplierVoucher'

/**
 * «طباعة مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني»; the
 * button of the paid invoice page `527:74805`): prints the sheet again, no
 * write. The preparation is `useSupplierVoucher`, shared with «مستخلص
 * السداد» of an unpaid invoice. A paid invoice still without a voucher
 * number while the number shows (SHOW_VOUCHER_NUMBER, hidden for now), a
 * file that cannot be read or rendered, or an invoice no longer paid is a
 * toast and nothing prints; the last one reads the page again.
 */
export function SupplierPaymentVoucherButton({
  invoice,
  onStale,
}: {
  invoice: SupplierInvoiceRow
  /** The invoice is no longer paid: the page reads it again. */
  onStale: () => void
}) {
  const { t } = useI18n()
  const toast = useToast()
  const voucher = useSupplierVoucher()

  const start = async () => {
    if (voucher.busy) return
    const outcome = await voucher.print(invoice)
    if (outcome.ok) return
    toast({ title: t(VOUCHER_FAILURE_KEYS[outcome.reason]), tone: 'danger' })
    if (outcome.reason === 'stale') onStale()
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={voucher.busy}
        icon={<Printer size={14} aria-hidden="true" />}
        onClick={() => void start()}
      >
        {t('supplierVoucherPrint')}
      </Button>
      {voucher.sheet}
    </>
  )
}
