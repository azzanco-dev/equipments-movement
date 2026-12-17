import { Printer } from 'lucide-react'
import { Button, useToast, WhatsAppIcon } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { SupplierInvoiceRow } from '@/lib/supplierInvoices'
import { useAnnounceShare } from './useSheetFile'
import { useSupplierVoucher, VOUCHER_FAILURE_KEYS } from './useSupplierVoucher'

/**
 * «طباعة مستخلص السداد» (owner 2026-12-16, «اعتمد النموذج الثاني»; the
 * button of the invoice page `527:74805`): prints the sheet, no write; since
 * 2026-12-17 («ابغى اقدر اطبع مستخلص السداد بدون ماسوي سداد, السداد يكون
 * بعدين») for an unpaid invoice too, not while held. Beside it «مشاركة عبر
 * الواتس» (owner 2026-12-17), the same sheet as a PDF file handed to the
 * phone's share sheet (downloaded on a browser that cannot share files).
 * The preparation is `useSupplierVoucher`, shared with the row «خيارات» of
 * «المفوتر». A file that cannot be read or rendered, or an invoice held
 * meanwhile, is a toast and nothing prints or is shared; the last one reads
 * the page again.
 */
export function SupplierPaymentVoucherButton({
  invoice,
  onStale,
}: {
  invoice: SupplierInvoiceRow
  /** The invoice was held meanwhile: the page reads it again. */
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
        icon={<WhatsAppIcon size={14} />}
        onClick={() => void share()}
      >
        {t('sheetShareWhatsapp')}
      </Button>
      {voucher.sheet}
    </>
  )
}
