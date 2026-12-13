import { Check, MoreHorizontal, Undo2 } from 'lucide-react'
import {
  Badge,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  IconButton,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import { canDeliver, type SupplierWaitingRow } from '@/lib/supplierInvoices'

/**
 * The column «تم التسليم» of «بانتظار الفوترة» (owner 2026-12-13, «اخر عمود
 * يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم»; migration 0242):
 * the state only — the green «تم التسليم» with the Saudi date of the press
 * under it, else «—» («؟» when the marks could not be read). The actions
 * moved to the row's three dots (`DeliveredMenu`): «بدال زر تم التسليم خليه
 * زر 3 نقاط من ضمنه تم التسليم».
 */
export function DeliveredMark({
  row,
  failed,
}: {
  row: SupplierWaitingRow
  /** The marks could not be read. */
  failed: boolean
}) {
  const { t } = useI18n()
  if (!row.delivered_at)
    return <span className="text-muted">{failed ? '؟' : '—'}</span>
  return (
    <span className="flex flex-col items-start gap-0.5">
      <Badge
        size="sm"
        tone="success"
        icon={<Check size={12} aria-hidden="true" />}
      >
        {t('supplierWaitDelivered')}
      </Badge>
      <bdi dir="ltr" className="text-xs tabular-nums text-muted">
        {formatDate(saudiDateKey(row.delivered_at))}
      </bdi>
    </span>
  )
}

/**
 * The row's three dots (owner 2026-12-13, «بدال زر تم التسليم خليه زر 3 نقاط
 * من ضمنه تم التسليم»): «تم التسليم» for a row the «مستخلص» prints and not
 * marked (`purchasing.manage`); on a marked row «بواسطة: …» and, for
 * `purchasing.manage`, «تراجع عن التسليم» (the screen asks to confirm). A row
 * with nothing to offer shows no button.
 */
export function DeliveredMenu({
  row,
  canManage,
  busy,
  onDeliver,
  onUndo,
}: {
  row: SupplierWaitingRow
  canManage: boolean
  busy: boolean
  onDeliver: (row: SupplierWaitingRow) => void
  onUndo: (row: SupplierWaitingRow) => void
}) {
  const { t } = useI18n()
  const marked = Boolean(row.delivered_at)
  const deliver = canManage && canDeliver(row)
  const undo = canManage && marked
  const by = marked && row.delivered_by_name ? row.delivered_by_name : null
  if (!deliver && !undo && !by) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <IconButton
          size="sm"
          label={t('supplierDelivOptionsFor').replace(
            '{code}',
            row.equipment_code ?? '',
          )}
          icon={<MoreHorizontal size={16} aria-hidden="true" />}
          className="text-muted"
          disabled={busy}
        />
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        {deliver && (
          <DropdownMenuItem
            icon={<Check size={15} />}
            onSelect={() => onDeliver(row)}
          >
            {t('supplierWaitDelivered')}
          </DropdownMenuItem>
        )}
        {by && (
          <DropdownMenuLabel>
            {t('supplierDelivBy').replace('{name}', by)}
          </DropdownMenuLabel>
        )}
        {undo && (
          <>
            {by && <DropdownMenuSeparator />}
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
