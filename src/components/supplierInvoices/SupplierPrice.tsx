import { Price } from '@/components/purchasing/Price'
import { Badge } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatSupplierPoPrice } from '@/lib/purchasing'
import type { SupplierRateUnit } from '@/lib/supplierInvoices'

/**
 * The supplier price a unit-month is due at (0244 «سعر الشهر»; the row U097
 * of `498:53359`): the price with its unit and, when a month price applies,
 * a line under it with the light blue «سعر الشهر» badge and the PO price
 * struck through (named for screen readers). Used by the supplier page and
 * the supplier invoice's lines (the frozen price).
 */
export function SupplierPrice({
  price,
  unit,
  poPrice = null,
}: {
  price: number | string | null
  unit: SupplierRateUnit | null
  /** The PO price, only while a lower month price applies. */
  poPrice?: number | null
}) {
  return (
    <span className="inline-flex flex-col items-start gap-0.5">
      <span className="whitespace-nowrap">
        <Price value={price} unit={unit ?? undefined} />
      </span>
      {poPrice !== null && <SupplierMonthPriceWas poPrice={poPrice} />}
    </span>
  )
}

/** The light blue «سعر الشهر» badge and the PO figure struck through (named
 *  for screen readers): under the price of `SupplierPrice` and, since 0261,
 *  under «الاضافي» when a lower month additional price applies. */
export function SupplierMonthPriceWas({ poPrice }: { poPrice: number }) {
  const { t } = useI18n()
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
      <Badge tone="info" size="sm">
        {t('supplierMonthPriceBadge')}
      </Badge>
      <s aria-hidden="true" className="text-xs tabular-nums text-muted">
        <bdi dir="ltr">{formatSupplierPoPrice(poPrice)}</bdi>
      </s>
      <span className="sr-only">
        {t('supplierMonthPricePoWas').replace('{price}', formatSupplierPoPrice(poPrice))}
      </span>
    </span>
  )
}
