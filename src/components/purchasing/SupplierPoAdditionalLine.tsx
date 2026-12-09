import { Price } from '@/components/purchasing/Price'
import { useI18n } from '@/i18n/I18nContext'
import {
  isValidSupplierPoPrice,
  type SupplierPoRateUnit,
} from '@/lib/purchasing'

/**
 * «الاضافي» + the unit's additional-shift amount with the riyal symbol and
 * «/ <unit>» (owner 2026-12-09, «ايجار الاضافي حق الموردين على مستوى
 * المعدة»; approved in Figma). The label and the amount read in the page's
 * direction, so it can sit inside an LTR line beside a price preview and
 * still read «الاضافي» first. Renders nothing for no amount (or the muted
 * «بدون دوام اضافي» when `showEmpty`) and for a value that is not an amount
 * yet (the form's validation covers that).
 */
export function SupplierPoAdditionalLine({
  value,
  unit,
  showEmpty = false,
  amountClassName = 'font-semibold text-fg',
  className,
}: {
  /** As typed, or the stored amount; blank / null = none. */
  value: string | number | null | undefined
  unit: SupplierPoRateUnit
  showEmpty?: boolean
  amountClassName?: string
  className?: string
}) {
  const { t, dir } = useI18n()
  const text = value === null || value === undefined ? '' : String(value).trim()
  if (!text)
    return showEmpty ? (
      <span dir={dir} className={`text-muted ${className ?? ''}`}>
        {t('supplierPoNoAdditional')}
      </span>
    ) : null
  if (!isValidSupplierPoPrice(text)) return null
  return (
    <span
      dir={dir}
      className={`inline-flex flex-wrap items-baseline gap-x-1 ${className ?? ''}`}
    >
      <span className="text-muted">{t('supplierPoLineAdditional')}</span>
      <Price value={Number(text)} unit={unit} className={amountClassName} />
    </span>
  )
}
