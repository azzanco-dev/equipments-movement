import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  markLines,
  quantityWords,
  rowFigures,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import { QuantityPhrase } from './SupplierQuantity'

/**
 * The adjusted-hours mark of «بانتظار الفوترة» (owner 2026-12-14: «مو شرط
 * كلمة معدلة تظهر … بحيث ماتاخذ مساحة», «خليها ايقونة تعجب», «برتقالي
 * فاتح», then «علامة التعجب مو موجودة» / «ابنيها محليا»), drawn as the
 * library part «علامة ساعات معدلة» (`501:58954`) beside the supplier's
 * figure in the row U118 (`498:52595`): a 14 px circle on the soft warning
 * colour with a thin warning outline and the «!» in warning.
 *
 * It replaces the «معدلة» badge and the client's lines under it, and holds
 * the same content: the client's figure and the client's additional when they
 * differ from the supplier's, then the mark lines (fine / gave / received).
 * A hover or keyboard focus shows it as a tooltip; a press — a tap on a phone,
 * where a tooltip never opens, or Enter — opens it as a popover (the pattern
 * of the hours page's note, `HoursUnitRow`). The label reads «معدلة» and the
 * same lines.
 */
export function AdjustedHoursMark({ row }: { row: SupplierWaitingRow }) {
  const { t, lang } = useI18n()
  const figures = rowFigures(row)
  const lines = markLines(row, t, lang)
  const supplierAdditional = figures.supplierAdditional ?? 0
  const clientAdditional = figures.clientAdditional ?? 0
  const showClient = figures.supplier !== figures.client
  const showClientAdditional = supplierAdditional !== clientAdditional

  const spoken = [
    t('supplierFigChanged'),
    showClient
      ? t('supplierFigClientShort').replace(
          '{value}',
          figures.client === null
            ? '—'
            : quantityWords(figures.client, figures.days, lang),
        )
      : null,
    showClientAdditional
      ? t('supplierWaitAdditional').replace(
          '{value}',
          quantityWords(clientAdditional, figures.days, lang),
        )
      : null,
    ...lines,
  ]
    .filter(Boolean)
    .join('. ')

  const content = (
    <span className="flex flex-col gap-0.5 text-start">
      {(showClient || showClientAdditional) && (
        <span className="inline-flex flex-wrap items-baseline gap-x-1.5">
          {showClient && (
            <span className="whitespace-nowrap">
              <QuantityPhrase
                template={t('supplierFigClientShort')}
                value={figures.client}
                days={figures.days}
              />
            </span>
          )}
          {showClientAdditional && (
            <span className="whitespace-nowrap">
              <QuantityPhrase
                template={t('supplierWaitAdditional')}
                value={clientAdditional}
                days={figures.days}
              />
            </span>
          )}
        </span>
      )}
      {lines.map((line) => (
        <span key={line}>{line}</span>
      ))}
    </span>
  )

  return (
    <Popover>
      <Tooltip content={content}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={spoken}
            data-adjusted-hours-mark=""
            className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <svg
              width="14"
              height="14"
              viewBox="0 0 14 14"
              aria-hidden="true"
              className="text-warning"
            >
              <circle
                cx="7"
                cy="7"
                r="6.5"
                className="fill-warning-soft"
                stroke="currentColor"
                strokeWidth="1"
              />
              <line
                x1="7"
                y1="3.75"
                x2="7"
                y2="7.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="7" cy="10.175" r="0.875" fill="currentColor" />
            </svg>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent className="max-w-64 px-2.5 py-1.5 text-xs leading-relaxed">
        {content}
      </PopoverContent>
    </Popover>
  )
}
