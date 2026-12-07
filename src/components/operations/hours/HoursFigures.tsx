import { Fragment } from 'react'
import { SalePrice } from '@/components/sales/SalePrice'
import { Skeleton } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { unitsNoun } from '@/lib/operationsHours'

interface Figure {
  label: TranslationKey
  value: number
  money: boolean
}

/**
 * The four figures of the month (sums over the hub): «ما انكتبت ساعاتها»,
 * «ما تفوترت» (units), «قيمة ما تفوتر», «قيمة اللي تفوتر» (riyals; the
 * invoiced value reads 0 until the invoices stage). One compact strip with
 * dividers on wide screens, the label and its value on one line in each
 * cell (owner 2026-12-07, «فضي مساحة فوق»); a compact 2 × 2 grid on a phone (one row of four cells from `md`).
 */
export function HoursFigures({
  figures,
}: {
  /** Null while loading. */
  figures: {
    pending: number
    notInvoiced: number
    dueNotInvoiced: number
    dueInvoiced: number
  } | null
}) {
  const { t, lang } = useI18n()
  const items: Figure[] = [
    { label: 'opsHubFigPending', value: figures?.pending ?? 0, money: false },
    {
      label: 'opsHubFigNotInvoiced',
      value: figures?.notInvoiced ?? 0,
      money: false,
    },
    {
      label: 'opsHubFigDueNotInvoiced',
      value: figures?.dueNotInvoiced ?? 0,
      money: true,
    },
    {
      label: 'opsHubFigDueInvoiced',
      value: figures?.dueInvoiced ?? 0,
      money: true,
    },
  ]
  const value = (item: Figure) =>
    figures === null ? (
      <Skeleton variant="text" className="h-4 w-20" />
    ) : item.money ? (
      <SalePrice
        value={item.value}
        className="whitespace-nowrap text-[15px] font-semibold text-fg"
      />
    ) : (
      <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
        <bdi
          dir="ltr"
          className="text-[15px] font-semibold tabular-nums text-fg"
        >
          {item.value}
        </bdi>
        <span className="text-xs text-muted">
          {unitsNoun(item.value, lang)}
        </span>
      </span>
    )

  return (
    <>
      <div className="hidden h-12 items-center gap-4 rounded-xl border bg-bg px-4 xl:flex">
        {items.map((item, index) => (
          <Fragment key={item.label}>
            {index > 0 && (
              <span
                className="h-6 w-px shrink-0 bg-border"
                aria-hidden="true"
              />
            )}
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2">
              <span className="whitespace-nowrap text-xs text-muted">
                {t(item.label)}
              </span>
              {value(item)}
            </div>
          </Fragment>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4 xl:hidden">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex min-w-0 flex-col items-start gap-0.5 rounded-lg border bg-bg px-3 py-2"
          >
            <span className="text-xs text-muted">{t(item.label)}</span>
            {value(item)}
          </div>
        ))}
      </div>
    </>
  )
}
