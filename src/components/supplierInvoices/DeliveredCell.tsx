import { Check, ChevronDown, Undo2 } from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import { canDeliver, type SupplierWaitingRow } from '@/lib/supplierInvoices'

/**
 * «تم التسليم», the last column of «بانتظار الفوترة» (owner 2026-12-13,
 * «اخر عمود يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم»; the
 * drawing 487:46209, «معتمد وطبق»; migration 0242):
 *   - a marked month: the green «تم التسليم» with the Saudi date of the press
 *     under it; a press opens a small menu with who pressed it and, for
 *     `purchasing.manage`, «تراجع عن التسليم» (the screen asks to confirm);
 *   - a month the «مستخلص» prints, not marked: the button «تم التسليم» for
 *     `purchasing.manage`;
 *   - anything else: «—» («؟» when the marks could not be read).
 */
export function DeliveredCell({
  row,
  canManage,
  failed,
  busy,
  onDeliver,
  onUndo,
}: {
  row: SupplierWaitingRow
  canManage: boolean
  /** The marks could not be read. */
  failed: boolean
  busy: boolean
  onDeliver: (row: SupplierWaitingRow) => void
  onUndo: (row: SupplierWaitingRow) => void
}) {
  const { t } = useI18n()
  const code = row.equipment_code ?? ''

  if (row.delivered_at) {
    const date = formatDate(saudiDateKey(row.delivered_at))
    const mark = (
      <Badge size="sm" tone="success" icon={<Check size={12} aria-hidden="true" />}>
        <span className="whitespace-nowrap">{t('supplierWaitDelivered')}</span>
      </Badge>
    )
    const dateLine = (
      <bdi dir="ltr" className="text-xs tabular-nums text-muted">
        {date}
      </bdi>
    )
    if (!canManage && !row.delivered_by_name)
      return (
        <span className="flex flex-col items-start gap-0.5">
          {mark}
          {dateLine}
        </span>
      )
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={busy}
            aria-label={t('supplierDelivMarkOf')
              .replace('{code}', code)
              .replace('{date}', date)}
            className="flex flex-col items-start gap-0.5 rounded text-start disabled:opacity-60"
          >
            <span className="inline-flex items-center gap-1">
              {mark}
              <ChevronDown size={14} aria-hidden="true" className="text-muted" />
            </span>
            {dateLine}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start">
          {row.delivered_by_name && (
            <DropdownMenuLabel>
              {t('supplierDelivBy').replace('{name}', row.delivered_by_name)}
            </DropdownMenuLabel>
          )}
          {canManage && (
            <>
              {row.delivered_by_name && <DropdownMenuSeparator />}
              <DropdownMenuItem
                icon={<Undo2 size={15} />}
                onSelect={() => onUndo(row)}
              >
                {t('supplierDelivUndo')}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    )
  }

  if (canManage && canDeliver(row))
    return (
      <Button
        variant="outline"
        size="sm"
        icon={<Check size={14} aria-hidden="true" />}
        loading={busy}
        aria-label={t('supplierDelivPressFor').replace('{code}', code)}
        onClick={() => onDeliver(row)}
      >
        {t('supplierWaitDelivered')}
      </Button>
    )

  return <span className="text-muted">{failed ? '؟' : '—'}</span>
}
