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
 * The column «التسليم» of «بانتظار الفوترة» (owner 2026-12-13, «اخر عمود
 * يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم»; migration 0242), in
 * the second model he approved on 2026-12-14 (the frames `492:49316` /
 * `493:51613`, «خلي فيقما يسوي نموذج ثاني … ويكون فيه زر تم التسليم مايكون في
 * المزيد»), with his wording of 2026-12-14 («تم التسليم = تسليم الكرت»,
 * «تم التسليم (بعد) = سُلمت في ززز», then «سلمت = سلم»):
 *   - a row the «مستخلص» prints and not marked: the outline button «تسليم
 *     الكرت» in the row (`purchasing.manage`);
 *   - a marked row: the green mark «سُلم في {date}» on one line, the Saudi
 *     date of the press (a narrow column moves the date to a second line inside
 *     the mark); it opens «بواسطة: …» and, for `purchasing.manage`, «تراجع عن
 *     التسليم» (the screen asks to confirm);
 *   - else «—» («؟» when the marks could not be read).
 */
export function DeliveredCell({
  row,
  failed,
  canManage,
  busy,
  onDeliver,
  onUndo,
}: {
  row: SupplierWaitingRow
  /** The marks could not be read. */
  failed: boolean
  canManage: boolean
  busy: boolean
  onDeliver: (row: SupplierWaitingRow) => void
  onUndo: (row: SupplierWaitingRow) => void
}) {
  const { t } = useI18n()
  if (!row.delivered_at) {
    if (failed) return <span className="text-muted">؟</span>
    if (canManage && canDeliver(row))
      return (
        <Button
          variant="outline"
          size="sm"
          icon={<Check size={14} aria-hidden="true" />}
          loading={busy}
          aria-label={`${t('supplierWaitDeliver')} ${row.equipment_code ?? ''}`.trim()}
          onClick={() => onDeliver(row)}
        >
          {t('supplierWaitDeliver')}
        </Button>
      )
    return <span className="text-muted">—</span>
  }

  const undo = canManage
  const by = row.delivered_by_name || null
  // «سُلم في {date}»: the date keeps its digits together and may only move
  // to a second line as a whole.
  const [before, after = ''] = t('supplierWaitDeliveredOn').split('{date}')
  const deliveredOn = formatDate(saudiDateKey(row.delivered_at))
  const mark = (menu: boolean) => (
    <Badge
      size="sm"
      tone="success"
      className="min-w-0 !shrink !whitespace-normal text-start"
    >
      <span className="inline-flex items-center gap-1">
        <span>
          {before}
          <bdi dir="ltr" className="whitespace-nowrap tabular-nums">
            {deliveredOn}
          </bdi>
          {after}
        </span>
        {menu && <ChevronDown size={12} aria-hidden="true" />}
      </span>
    </Badge>
  )
  if (!undo && !by) return mark(false)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={busy}
          aria-label={t('supplierDelivOptionsFor').replace(
            '{code}',
            row.equipment_code ?? '',
          )}
          className="inline-flex max-w-full rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring disabled:opacity-60"
        >
          {mark(true)}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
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
