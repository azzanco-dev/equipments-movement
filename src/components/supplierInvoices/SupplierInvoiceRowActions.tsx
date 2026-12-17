import type { ReactNode } from 'react'
import { Ban, Check, ChevronDown, Pencil, Printer, Undo2 } from 'lucide-react'
import {
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  WhatsAppIcon,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  paymentStatusOf,
  SUPPLIER_PAYMENT_LABEL_KEYS,
  type SupplierPaymentStatus,
} from '@/lib/supplierInvoices'
import type { PaymentDialog } from './SupplierInvoicePayment'

/** What an item of the menu does: a payment dialog, or the sheet printed
 *  (`print`, no write) or shared as a PDF file (`share`, «مشاركة عبر
 *  الواتس», no write), before or after the payment. */
export type InvoiceRowAction = PaymentDialog | 'print' | 'share'

/** The menu of each payment state, in its order (owner 2026-12-16, «ممكن
 *  زر خيارات, سداد, ايقاف عن السداد»; 2026-12-17, «ابغى اقدر اطبع مستخلص
 *  السداد بدون ماسوي سداد, السداد يكون بعدين»: the sheet before the
 *  payment, which records only). No sheet while held. */
export const INVOICE_ROW_MENU: Readonly<
  Record<
    SupplierPaymentStatus,
    readonly { action: InvoiceRowAction; label: TranslationKey }[]
  >
> = {
  unpaid: [
    { action: 'print', label: 'supplierVoucherPrint' },
    { action: 'share', label: 'sheetShareWhatsapp' },
    { action: 'pay', label: 'supplierPayRegister' },
    { action: 'hold', label: 'supplierPayHold' },
  ],
  held: [
    { action: 'release', label: 'supplierPayRelease' },
    { action: 'note', label: 'supplierPayEditNote' },
  ],
  paid: [
    { action: 'print', label: 'supplierVoucherPrint' },
    { action: 'share', label: 'sheetShareWhatsapp' },
    { action: 'undo', label: 'supplierPayUndo' },
  ],
}

const ICONS: Readonly<
  Record<InvoiceRowAction, (props: { size?: number }) => ReactNode>
> = {
  pay: Check,
  print: Printer,
  share: WhatsAppIcon,
  hold: Ban,
  release: Undo2,
  note: Pencil,
  undo: Undo2,
}

/**
 * «الاجراءات» of «المفوتر» (owner 2026-12-16, «مستخلص السداد بيصير قبل
 * السداد ومن صف الفاتورة»): the invoice's «خيارات», as the waiting tab's
 * (`SupplierRowActions`): a small button with the trailing chevron, light
 * green once the invoice is paid, the neutral outline otherwise, a spinner
 * in the chevron's place while its write runs. The action is the
 * INVOICE's: every row of the invoice shows the same menu. For
 * `purchasing.manage` only (the screen leaves the column out otherwise).
 */
export function SupplierInvoiceRowActions({
  code,
  status: rawStatus,
  busy,
  onAction,
}: {
  /** The unit of the row, for the button's accessible name. */
  code: string
  status: SupplierPaymentStatus | string
  /** A read, a write or the sheet of this row's invoice is running. */
  busy: boolean
  onAction: (action: InvoiceRowAction) => void
}) {
  const { t } = useI18n()
  const status = paymentStatusOf(rawStatus)
  const paid = status === 'paid'
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant={paid ? 'success' : 'outline'}
          size="sm"
          loading={busy}
          aria-label={t('supplierInvOptionsFor')
            .replace('{code}', code)
            .replace('{state}', t(SUPPLIER_PAYMENT_LABEL_KEYS[status]))}
        >
          {t('supplierWaitOptions')}
          {/* While a write runs the spinner takes the chevron's room, so
              the column keeps its width. */}
          {!busy && (
            <ChevronDown
              size={14}
              aria-hidden="true"
              className={paid ? undefined : 'text-muted'}
            />
          )}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {INVOICE_ROW_MENU[status].map(({ action, label }) => {
          const Icon = ICONS[action]
          return (
            <DropdownMenuItem
              key={action}
              icon={<Icon size={15} />}
              disabled={busy}
              onSelect={() => onAction(action)}
            >
              {t(label)}
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
