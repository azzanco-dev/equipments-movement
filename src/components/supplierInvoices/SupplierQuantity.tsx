import { useI18n } from '@/i18n/I18nContext'
import { formatFigure, quantityUnit } from '@/lib/supplierInvoices'

/**
 * A supplier figure with its unit after it (owner 2026-12-13, «عمود الساعات,
 * اكتب جنبه ساعة او يوم او حسب الوحدة»): the number in its own LTR,
 * tabular node so the figures line up, then «ساعة» / «يوم» (the quantity the
 * supplier price counts) — small and muted by default, or inheriting the
 * line's style inside a muted second line.
 */
export function SupplierQuantity({
  value,
  days,
  unitClassName = 'text-xs text-muted',
}: {
  value: number | null
  days: boolean
  unitClassName?: string
}) {
  const { lang } = useI18n()
  if (value === null) return <>—</>
  return (
    <span className="inline-flex items-baseline gap-1">
      <bdi dir="ltr" className="tabular-nums">
        {formatFigure(value)}
      </bdi>
      <span className={unitClassName}>{quantityUnit(value, days, lang)}</span>
    </span>
  )
}

/** A phrase such as «اضافي {value}» or «العميل {value}» with the figure and
 *  its unit in place of the placeholder. */
export function QuantityPhrase({
  template,
  value,
  days,
  placeholder = '{value}',
}: {
  template: string
  value: number | null
  days: boolean
  placeholder?: string
}) {
  const [before, after = ''] = template.split(placeholder)
  return (
    <>
      {before}
      <SupplierQuantity value={value} days={days} unitClassName="" />
      {after}
    </>
  )
}
