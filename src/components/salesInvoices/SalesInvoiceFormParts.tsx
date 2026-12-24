import { useRef, type ReactNode } from 'react'
import { FileText, Upload, X } from 'lucide-react'
import { Price } from '@/components/purchasing/Price'
import {
  Button,
  Card,
  IconButton,
  RiyalSign,
  SectionHeader,
} from '@/components/ui'
import { cn } from '@/components/ui/cn'
import { useI18n } from '@/i18n/I18nContext'
import { formatSupplierPoPrice } from '@/lib/purchasing'
import {
  formatFileSize,
  SALES_INVOICE_FILE_ACCEPT,
  typedTotalDifference,
  unitsCountText,
  type SalesInvoicePreview,
} from '@/lib/salesInvoices'

/**
 * The file of «بيانات الفاتورة»: the picked (or stored) file's name and
 * size with a remove button, else «اختر الملف». PDF or an image of any
 * size (0241); the caller checks the rule when a file is picked.
 */
export function SalesInvoiceFileField({
  id,
  file,
  stored,
  onPick,
  onRemove,
  invalid = false,
  disabled = false,
}: {
  id?: string
  /** A file picked on this page. */
  file: File | null
  /** The invoice's stored file (the edit dialog), shown while none is
   *  picked. */
  stored?: { name: string; size: number | null } | null
  onPick: (file: File) => void
  onRemove: () => void
  invalid?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const input = useRef<HTMLInputElement>(null)
  const shown = file
    ? { name: file.name, size: file.size }
    : (stored ?? null)
  return (
    <div>
      <input
        ref={input}
        id={id}
        type="file"
        accept={SALES_INVOICE_FILE_ACCEPT}
        className="sr-only"
        tabIndex={-1}
        disabled={disabled}
        onChange={(event) => {
          const picked = event.target.files?.[0]
          event.target.value = ''
          if (picked) onPick(picked)
        }}
      />
      {shown ? (
        <div
          className={cn(
            'flex items-center gap-3 rounded-lg border p-3',
            invalid && 'border-danger',
          )}
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-surface-hover text-muted">
            <FileText size={18} aria-hidden="true" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col">
            <bdi dir="auto" className="truncate text-sm font-medium">
              {shown.name}
            </bdi>
            {shown.size ? (
              <bdi dir="ltr" className="self-start text-xs text-muted tabular-nums">
                {formatFileSize(shown.size)}
              </bdi>
            ) : null}
          </span>
          <IconButton
            label={t('salesInvoiceFileRemove')}
            icon={<X size={16} aria-hidden="true" />}
            variant="ghost"
            size="sm"
            disabled={disabled}
            onClick={onRemove}
          />
        </div>
      ) : (
        <Button
          variant="outline"
          className={cn('w-full', invalid && 'border-danger')}
          icon={<Upload size={16} aria-hidden="true" />}
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          {t('salesInvoiceFilePick')}
        </Button>
      )}
      {shown && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1"
          disabled={disabled}
          onClick={() => input.current?.click()}
        >
          {t('salesInvoiceFileReplace')}
        </Button>
      )}
    </div>
  )
}

/** One line of «خلاصة الفاتورة»: the label at the start, the figure at the
 *  end in a fixed-width block so the amounts line up. */
function SummaryLine({
  label,
  children,
  strong = false,
}: {
  label: string
  children: ReactNode
  strong?: boolean
}) {
  return (
    <div
      className={cn(
        'flex items-baseline justify-between gap-3',
        strong ? 'text-base font-bold' : 'text-sm',
      )}
    >
      <dt className={strong ? undefined : 'text-muted'}>{label}</dt>
      <dd className="min-w-32 text-end tabular-nums">{children}</dd>
    </div>
  )
}

/**
 * 0294: the amount calculated from the hours beside a typed total, and the
 * difference between the two (typed − calculated) in the warning colour, so
 * a typing mistake shows; «مطابق للمحسوب» when they agree. Nothing is
 * refused for a difference.
 */
export function TypedTotalCheck({
  typedTotal,
  calculatedTotal,
  className,
}: {
  typedTotal: number | string
  calculatedTotal: number | string
  className?: string
}) {
  const { t } = useI18n()
  const difference = typedTotalDifference(typedTotal, calculatedTotal)
  return (
    <dl className={cn('space-y-1 text-xs', className)}>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted">{t('salesInvoiceCalculatedTotal')}</dt>
        <dd className="text-end tabular-nums">
          <Price value={calculatedTotal} />
        </dd>
      </div>
      <div className="flex items-baseline justify-between gap-3">
        <dt className="text-muted">{t('salesInvoiceTypedDifference')}</dt>
        <dd
          className={cn(
            'text-end tabular-nums',
            difference !== 0 ? 'font-medium text-warning' : 'text-success',
          )}
        >
          {difference === 0 ? (
            t('salesInvoiceTypedMatches')
          ) : (
            // As Price, the sign inside the digits' left-to-right run.
            <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
              <bdi dir="ltr">
                {`${difference > 0 ? '+' : '−'}${formatSupplierPoPrice(Math.abs(difference))}`}
              </bdi>
              <RiyalSign className="text-muted" size="0.8em" />
              <span className="sr-only">{t('currencySar')}</span>
            </span>
          )}
        </dd>
      </div>
    </dl>
  )
}

/**
 * «خلاصة الفاتورة» of «فاتورة جديدة», live: the ticked units, the total
 * before VAT, the VAT (15%), the total, and how many shown units stay out.
 * With a typed total (0294) the figures are its split, marked «مدخل
 * يدويا», and the calculated total with the difference sit under them.
 */
export function SalesInvoicePreviewCard({
  preview,
}: {
  preview: SalesInvoicePreview
}) {
  const { t } = useI18n()
  return (
    <Card className="space-y-3 p-4" as="section">
      <SectionHeader title={t('salesInvoicePreviewCard')} />
      <dl className="space-y-2">
        <SummaryLine label={t('salesInvoiceUnitsCount')}>
          {preview.count}
        </SummaryLine>
        <SummaryLine label={t('salesInvoiceBeforeVat')}>
          <Price value={preview.subtotal} />
        </SummaryLine>
        <SummaryLine label={t('salesInvoiceVat')}>
          <Price value={preview.vat} />
        </SummaryLine>
        <div className="border-t pt-2">
          <SummaryLine label={t('salesInvoiceTotal')} strong>
            <Price value={preview.total} />
          </SummaryLine>
          {preview.typedTotal !== null && (
            <p className="text-end text-xs text-muted">
              {t('salesInvoiceTypedMark')}
            </p>
          )}
        </div>
      </dl>
      {preview.typedTotal !== null && (
        <TypedTotalCheck
          typedTotal={preview.typedTotal}
          calculatedTotal={preview.calculatedTotal}
          className="border-t pt-2"
        />
      )}
      {preview.outside > 0 && (
        <p className="text-xs text-muted">
          {t('salesInvoiceOutsideCount').replace(
            '{units}',
            unitsCountText(preview.outside, t),
          )}
        </p>
      )}
    </Card>
  )
}
