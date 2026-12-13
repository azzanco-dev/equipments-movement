import { Receipt } from 'lucide-react'
import { Badge } from '@/components/ui'

/**
 * The number of a sales invoice in a green box with the receipt icon: the
 * mark of an invoiced month on «ساعات التشغيل» (owner 2026-12-09) and, since
 * 2026-12-13, the «فاتورة المبيعات» column of the supplier invoices'
 * «بانتظار الفوترة» («خلي رقم فاتورة المبيعات في مربع اخضر بالايقونة نفس
 * الي في ساعاات التشغيل»). The look only: each page wraps it in its own
 * link or button.
 */
export function SalesInvoiceNumberBadge({ number }: { number: string }) {
  return (
    <Badge size="sm" tone="success" icon={<Receipt size={12} aria-hidden="true" />}>
      <bdi dir="ltr">{number}</bdi>
    </Badge>
  )
}
