import { useState } from 'react'
import { FileText } from 'lucide-react'
import { Button, IconButton, useToast } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { SalesInvoiceRow } from '@/lib/salesInvoices'
import { openSalesInvoiceFile } from '@/lib/salesInvoicesData'

/**
 * The file of a sales invoice: an icon (the list's column) or a «عرض الملف»
 * button (a phone card, the invoice page) that opens the private file in a
 * new tab through a five-minute link; «بدون ملف» in muted text when the
 * invoice has none. A failed link says so in a Toast (the screens mount a
 * ToastProvider).
 */
export function SalesInvoiceFileButton({
  invoice,
  variant,
  size = 'sm',
}: {
  invoice: Pick<SalesInvoiceRow, 'invoice_number' | 'file_path'>
  variant: 'icon' | 'button'
  size?: 'sm' | 'md'
}) {
  const { t } = useI18n()
  const toast = useToast()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  if (!invoice.file_path)
    return <span className="text-xs text-muted">{t('salesInvoiceNoFile')}</span>

  const path = invoice.file_path
  const label = t('salesInvoiceOpenFileOf').replace(
    '{number}',
    invoice.invoice_number,
  )
  const open = async () => {
    if (busy) return
    setBusy(true)
    const opened = await openSalesInvoiceFile(path)
    setBusy(false)
    setFailed(!opened)
    if (!opened) toast({ title: t('salesInvoiceFileOpenFailed'), tone: 'danger' })
  }

  if (variant === 'icon')
    return (
      <IconButton
        label={failed ? t('salesInvoiceFileOpenFailed') : label}
        icon={<FileText size={16} aria-hidden="true" />}
        variant="outline"
        size="sm"
        disabled={busy}
        onClick={() => void open()}
      />
    )
  return (
    <Button
      variant="outline"
      size={size}
      icon={<FileText size={14} aria-hidden="true" />}
      loading={busy}
      aria-label={label}
      title={failed ? t('salesInvoiceFileOpenFailed') : undefined}
      onClick={() => void open()}
    >
      {t('salesInvoiceOpenFile')}
    </Button>
  )
}
