import { Fragment, type ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  Clock,
  History,
  Wallet,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  changePercent,
  toNumber,
  type HoursAttentionRow,
} from '@/lib/operationsHours'
import { rentalUnitsWords } from '@/lib/rentalContracts'
import { monthNameOf } from '@/lib/sales'
import { withLtr } from './HoursUnitRow'

function Item({ icon, children }: { icon: ReactNode; children: ReactNode }) {
  return (
    <span className="inline-flex min-w-0 items-start gap-1.5 text-xs text-fg">
      <span className="mt-px shrink-0" aria-hidden="true">
        {icon}
      </span>
      <span>{children}</span>
    </span>
  )
}

/**
 * «يحتاج انتباهك» (the frame's bottom card), one item per fact with
 * something to show: the held units by reason, the late months, the units
 * with hours and no price, the odd hours and the comparison with the
 * previous month. Nothing at all when there is nothing to show.
 */
export function HoursAttention({ data }: { data: HoursAttentionRow | null }) {
  const { t, lang } = useI18n()
  if (!data) return null
  const first: ReactNode[] = []
  const second: ReactNode[] = []

  if (data.held_units > 0) {
    const reasons = (data.held_by_reason ?? [])
      .map((reason) => (
        <span key={reason.reason_id ?? reason.code ?? ''}>
          {localizedName(lang, reason.name_ar, reason.name_en)}{' '}
          <bdi dir="ltr">{reason.units}</bdi>
        </span>
      ))
      .flatMap((node, index) => (index ? [' · ', node] : [node]))
    first.push(
      <Item key="held" icon={<AlertCircle size={14} className="text-danger" />}>
        {withLtr(t('opsHubAttHeld'), '{count}', String(data.held_units))}{' '}
        {reasons}
      </Item>,
    )
  }
  const late = (data.late_months ?? []).filter(
    (item) => item.pending > 0 || item.not_invoiced > 0,
  )
  if (late.length) {
    first.push(
      <Item key="late" icon={<Clock size={14} className="text-warning" />}>
        {t('opsHubAttLate')}{' '}
        {late
          .map((item) => {
            const parts: ReactNode[] = []
            if (item.pending > 0)
              parts.push(
                withLtr(
                  t('opsHubAttLatePending'),
                  '{count}',
                  String(item.pending),
                ),
              )
            if (item.not_invoiced > 0)
              parts.push(
                withLtr(
                  t('opsHubAttLateNotInvoiced'),
                  '{count}',
                  String(item.not_invoiced),
                ),
              )
            return (
              <span key={item.month}>
                {monthNameOf(item.month, lang)}{' '}
                {parts.map((part, index) => (
                  <Fragment key={index}>
                    {index > 0 && (lang === 'ar' ? ' و ' : ' and ')}
                    {part}
                  </Fragment>
                ))}
              </span>
            )
          })
          .flatMap((node, index) => (index ? [' · ', node] : [node]))}
      </Item>,
    )
  }
  if (data.unpriced_units > 0)
    second.push(
      <Item key="unpriced" icon={<Wallet size={14} className="text-muted" />}>
        {t('opsHubAttUnpriced').replace(
          '{units}',
          rentalUnitsWords(data.unpriced_units, lang),
        )}
      </Item>,
    )
  if (data.unusual_units > 0)
    second.push(
      <Item
        key="unusual"
        icon={<AlertTriangle size={14} className="text-warning" />}
      >
        {t('opsHubAttUnusual').replace(
          '{units}',
          rentalUnitsWords(data.unusual_units, lang),
        )}
      </Item>,
    )
  const hours = changePercent(data.hours_total, data.prev_hours_total)
  const value = changePercent(data.client_due_total, data.prev_client_due_total)
  if (
    data.prev_month &&
    (hours || value) &&
    toNumber(data.prev_hours_total) >= 0
  )
    second.push(
      <Item key="compare" icon={<History size={14} className="text-muted" />}>
        {withLtr(
          withLtrString(
            t('opsHubAttCompare').replace(
              '{month}',
              monthNameOf(data.prev_month, lang),
            ),
            '{value}',
            value ?? '—',
          ),
          '{hours}',
          hours ?? '—',
        )}
      </Item>,
    )

  if (!first.length && !second.length) return null
  const line = (items: ReactNode[]) =>
    items.length ? (
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        {items.flatMap((item, index) =>
          index
            ? [
                <span
                  key={`sep-${index}`}
                  aria-hidden="true"
                  className="hidden h-4 w-px bg-border md:block"
                />,
                item,
              ]
            : [item],
        )}
      </div>
    ) : null
  return (
    <section className="flex flex-col gap-2 rounded-xl border bg-bg px-4 py-3">
      <h2 className="text-[13px] font-bold text-fg">{t('opsHubAttention')}</h2>
      {line(first)}
      {line(second)}
    </section>
  )
}

/** A percentage inside the sentence, isolated so «+6%» keeps its order. */
function withLtrString(template: string, token: string, value: string) {
  return template.replace(token, `⁦${value}⁩`)
}
