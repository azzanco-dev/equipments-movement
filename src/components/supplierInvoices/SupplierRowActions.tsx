import { Check, ChevronDown, Pencil, Undo2 } from 'lucide-react'
import {
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  Tooltip,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import type { SupplierDuesRecordedRow } from '@/lib/supplierDues'
import { rowActions } from '@/lib/supplierInvoices'

/**
 * «الاجراءات», the last column of «بانتظار الفوترة» (owner 2026-12-15: «الفكرة
 * منه يكون جامع تسليم الكرت وتعديل الساعات … اقصد قائمة منسدلة», «خليه زر
 * خيارات», then «لون اخضر اذا تم التسليم ورمادي اذا ماتم»; the frames
 * `515:69388` / `515:69876`, approved with «ابني في اللوكل»): one button
 * «خيارات» opening the row's menu, green once the card is delivered, grey
 * otherwise. The menu holds «تعديل ساعات المورد», «تسليم الكرت» and, once
 * delivered, «سُلم في {date}», «بواسطة: …» and «تراجع عن التسليم» — each only
 * when the row allows it (`rowActions`); nothing allowed, no button. Without
 * `purchasing.manage` a delivered row shows the light green «سُلم في {date}»
 * (its tooltip «بواسطة: …» when the name is known) and any other row nothing.
 */
export function SupplierRowActions({
  row,
  canManage,
  busy,
  onEdit,
  onDeliver,
  onUndo,
}: {
  row: SupplierDuesRecordedRow
  canManage: boolean
  /** A delivery write of this row is running. */
  busy: boolean
  /** The month is counted in days (the item reads «تعديل» either way since
   *  2026-12-20; kept for the callers). */
  days: boolean
  onEdit: (row: SupplierDuesRecordedRow) => void
  onDeliver: (row: SupplierDuesRecordedRow) => void
  onUndo: (row: SupplierDuesRecordedRow) => void
}) {
  const { t } = useI18n()
  const actions = rowActions(row, canManage)
  const code = row.equipment_code ?? ''
  // «سُلم في {date}»: the Saudi date of the press, its digits kept together.
  const deliveredOn = row.delivered_at
    ? formatDate(saudiDateKey(row.delivered_at))
    : null
  const [before, after = ''] = t('supplierWaitDeliveredOn').split('{date}')
  const deliveredText = deliveredOn ? (
    <>
      {before}
      <bdi dir="ltr" className="whitespace-nowrap tabular-nums">
        {deliveredOn}
      </bdi>
      {after}
    </>
  ) : null

  const by = row.delivered_by_name || null
  if (!actions.menu) {
    if (!deliveredText) return null
    const badge = (
      <Badge size="sm" tone="success">
        {deliveredText}
      </Badge>
    )
    // A reader still learns who delivered it: «بواسطة: …» on hover or
    // keyboard focus (the lead's go of 2026-12-15).
    return by ? (
      <Tooltip content={t('supplierDelivBy').replace('{name}', by)}>
        <span
          tabIndex={0}
          className="inline-flex rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          {badge}
        </span>
      </Tooltip>
    ) : (
      badge
    )
  }

  return (
    <DropdownMenu>
      <Tooltip content={deliveredText} disabled={!deliveredText}>
        <DropdownMenuTrigger asChild>
          <Button
            variant={deliveredOn ? 'success' : 'outline'}
            size="sm"
            loading={busy}
            aria-label={
              deliveredOn
                ? t('supplierWaitOptionsDelivered')
                    .replace('{code}', code)
                    .replace('{date}', deliveredOn)
                : t('supplierDelivOptionsFor').replace('{code}', code)
            }
          >
            {t('supplierWaitOptions')}
            {/* While a write runs the spinner takes the chevron's room, so
                the column keeps its width. */}
            {!busy && (
              <ChevronDown
                size={14}
                aria-hidden="true"
                className={deliveredOn ? undefined : 'text-muted'}
              />
            )}
          </Button>
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent>
        {actions.edit && (
          <DropdownMenuItem
            icon={<Pencil size={15} />}
            onSelect={() => onEdit(row)}
          >
            {/* «تعديل» alone (owner 2026-12-20): the window edits the
                supplier's figures and the month's rent. */}
            {t('edit')}
          </DropdownMenuItem>
        )}
        {actions.deliver && (
          <DropdownMenuItem
            icon={<Check size={15} />}
            onSelect={() => onDeliver(row)}
          >
            {t('supplierWaitDeliver')}
          </DropdownMenuItem>
        )}
        {deliveredText && (
          <>
            {actions.edit && <DropdownMenuSeparator />}
            <DropdownMenuLabel>{deliveredText}</DropdownMenuLabel>
            {by && (
              <DropdownMenuLabel className="pt-0">
                {t('supplierDelivBy').replace('{name}', by)}
              </DropdownMenuLabel>
            )}
          </>
        )}
        {actions.undo && (
          <DropdownMenuItem
            icon={<Undo2 size={15} />}
            onSelect={() => onUndo(row)}
          >
            {t('supplierDelivUndo')}
          </DropdownMenuItem>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
