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
 * invoiced value reads 0 until the invoices stage). One strip with
 * dividers on wide screens, a 2 × 2 grid of cards on a phone.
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
  const value = (item: Figure, phone: boolean) =>
    figures === null ? (
      <Skeleton className="h-5 w-20" />
    ) : item.money ? (
      <SalePrice
        value={item.value}
        className={
          phone
            ? 'text-lg font-bold text-fg'
            : 'text-base font-semibold text-fg'
        }
      />
    ) : phone ? (
      <span className="flex flex-col">
        <bdi
          dir="ltr"
          className="self-start text-lg font-bold tabular-nums text-fg"
        >
          {item.value}
        </bdi>
        <span className="text-xs text-muted">
          {unitsNoun(item.value, lang)}
        </span>
      </span>
    ) : (
      <span className="inline-flex items-baseline gap-1">
        <bdi dir="ltr" className="text-base font-semibold tabular-nums text-fg">
          {item.value}
        </bdi>
        <span className="text-xs text-muted">
          {unitsNoun(item.value, lang)}
        </span>
      </span>
    )

  return (
    <>
      <div className="hidden items-stretch gap-4 rounded-xl border bg-bg px-4 py-3 md:flex">
        {items.map((item, index) => (
          <Fragment key={item.label}>
            {index > 0 && (
              <span className="w-px shrink-0 bg-border" aria-hidden="true" />
            )}
            <div className="flex min-w-0 flex-1 flex-col items-start gap-0.5">
              <span className="text-xs text-muted">{t(item.label)}</span>
              {value(item, false)}
            </div>
          </Fragment>
        ))}
      </div>
      <div className="grid grid-cols-2 gap-2 md:hidden">
        {items.map((item) => (
          <div
            key={item.label}
            className="flex min-w-0 flex-col items-start gap-1 rounded-xl border bg-bg p-3"
          >
            <span className="text-xs text-muted">{t(item.label)}</span>
            {value(item, true)}
          </div>
        ))}
      </div>
    </>
  )
}
