import { Printer, Share2 } from 'lucide-react'
import { Button, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { SupplierInvoiceRow } from '@/lib/supplierInvoices'
import { useAnnounceShare } from './useSheetFile'
import { useSupplierVoucher, VOUCHER_FAILURE_KEYS } from './useSupplierVoucher'

/**
 * «طباعة مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني»; the
 * button of the paid invoice page `527:74805`): prints the sheet again, no
 * write; beside it «مشاركة عبر الواتس» (owner 2026-12-17, «طيب زر مشاركة
 * المستخلص عبر الواتس»), the same sheet as a PDF file handed to the phone's
 * share sheet (downloaded on a browser that cannot share files). The
 * preparation is `useSupplierVoucher`, shared with «مستخلص السداد» of an
 * unpaid invoice. A paid invoice still without a voucher number while the
 * number shows (SHOW_VOUCHER_NUMBER, hidden for now), a file that cannot be
 * read or rendered, or an invoice no longer paid is a toast and nothing
 * prints or is shared; the last one reads the page again.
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
  const announceShare = useAnnounceShare()

  const failed = (reason: keyof typeof VOUCHER_FAILURE_KEYS) => {
    toast({ title: t(VOUCHER_FAILURE_KEYS[reason]), tone: 'danger' })
    if (reason === 'stale') onStale()
  }

  const start = async () => {
    if (voucher.busy) return
    const outcome = await voucher.print(invoice)
    if (!outcome.ok) failed(outcome.reason)
  }

  const share = async () => {
    if (voucher.busy) return
    const outcome = await voucher.share(invoice)
    if (outcome.ok) announceShare(outcome.share)
    else failed(outcome.reason)
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        loading={voucher.busyMode === 'print'}
        disabled={voucher.busyMode === 'share'}
        icon={<Printer size={14} aria-hidden="true" />}
        onClick={() => void start()}
      >
        {t('supplierVoucherPrint')}
      </Button>
      <Button
        variant="outline"
        size="sm"
        loading={voucher.busyMode === 'share'}
        disabled={voucher.busyMode === 'print'}
        icon={<Share2 size={14} aria-hidden="true" />}
        onClick={() => void share()}
      >
        {t('sheetShareWhatsapp')}
      </Button>
      {voucher.sheet}
    </>
  )
}
