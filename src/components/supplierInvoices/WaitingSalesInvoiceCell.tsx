import { useState } from 'react'
import { SalesInvoiceNumberBadge } from '@/components/salesInvoices/SalesInvoiceNumberBadge'
import { AppLink, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { salesInvoicePagePath } from '@/lib/supplierInvoices'
import { openSalesInvoiceFile } from '@/lib/salesInvoicesData'

/**
 * «فاتورة المبيعات» on «بانتظار الفوترة» (owner 2026-12-13: «خلي رقم فاتورة
 * المبيعات في مربع اخضر بالايقونة نفس الي في ساعاات التشغيل» / «واذا ضغط
 * عليها يعرض الملف»): the number in the hours page's green box. A press
 * opens the invoice's FILE in a new tab through a five-minute link, as the
 * invoice's own «عرض الملف» does (a failed link says so in a Toast). An
 * invoice without a file keeps the earlier press: its page, for a user the
 * shell lets open it; else the box alone.
 */
export function WaitingSalesInvoiceCell({
  id,
  number,
  filePath,
  canOpenPage,
  wrap = false,
}: {
  id: string
  number: string
  filePath: string | null
  canOpenPage: boolean
  /** The number may take a second line in a tight column. */
  wrap?: boolean
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const badge = <SalesInvoiceNumberBadge number={number} wrap={wrap} />

  if (filePath) {
    const open = async () => {
      if (busy) return
      setBusy(true)
      const opened = await openSalesInvoiceFile(filePath)
      setBusy(false)
      if (!opened) toast({ title: t('salesInvoiceFileOpenFailed'), tone: 'danger' })
    }
    return (
      <button
        type="button"
        disabled={busy}
        aria-label={t('salesInvoiceOpenFileOf').replace('{number}', number)}
        className="inline-flex rounded hover:underline disabled:opacity-60"
        onClick={() => void open()}
      >
        {badge}
      </button>
    )
  }
  if (canOpenPage)
    return (
      <AppLink
        href={salesInvoicePagePath(id)}
        aria-label={t('supplierWaitSalesInvoiceOpen').replace('{number}', number)}
        className="inline-flex rounded hover:underline"
      >
        {badge}
      </AppLink>
    )
  return badge
}
