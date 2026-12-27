import { Check } from 'lucide-react'
import { Badge, Tabs, TabsList, TabsTrigger, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { Language, TranslationKey } from '@/i18n/translations'
import { localizedName } from '@/lib/localizedName'
import {
  RECEIVABLE_STATUS_LABEL,
  RECEIVABLE_STATUS_TONE,
  type ReceivableKind,
  type ReceivableStatus,
  type ReceivableTone,
  type ReceivableAgeBand,
} from '@/lib/receivables'

/**
 * The small shared parts of «مديونيات العملاء» (the Figma page
 * `569:20328`): the status and kind badges, the chips with their counts,
 * the client and project names.
 */

export function clientName(
  lang: Language,
  row: { company_name_ar: string | null; company_name_en: string | null },
): string {
  return localizedName(lang, row.company_name_ar, row.company_name_en) || '—'
}

/** The project of a line; «بدون مشروع» for the client's line without one. */
export function projectName(
  lang: Language,
  t: (key: TranslationKey) => string,
  row: {
    project_id: string | null
    project_name_ar: string | null
    project_name_en: string | null
  },
): string {
  if (row.project_id === null) return t('rcvNoProject')
  return localizedName(lang, row.project_name_ar, row.project_name_en) || '—'
}

/** 0302: the lines a payment covers, oldest first, joined; its stored
 *  line while the lines are not read (before 0302). */
export function paymentLinesName(
  lang: Language,
  t: (key: TranslationKey) => string,
  row: {
    project_id: string | null
    project_name_ar: string | null
    project_name_en: string | null
    lines?: readonly {
      project_id: string | null
      project_name_ar: string | null
      project_name_en: string | null
    }[] | null
  },
): string {
  const lines = row.lines ?? []
  if (lines.length === 0) return projectName(lang, t, row)
  return lines.map((line) => projectName(lang, t, line)).join('، ')
}

export function ReceivableStatusBadge({
  status,
  size = 'sm',
}: {
  status: ReceivableStatus
  size?: 'sm' | 'md'
}) {
  const { t } = useI18n()
  return (
    <Badge size={size} tone={RECEIVABLE_STATUS_TONE[status]}>
      {t(RECEIVABLE_STATUS_LABEL[status])}
    </Badge>
  )
}

/** «سابقة» on an invoice of the accounting program, «من فواتير المبيعات» on
 *  a sales invoice (the client + project page only), nothing on a balance. */
export function ReceivableKindBadge({
  kind,
  showSales = false,
  size = 'sm',
}: {
  kind: ReceivableKind
  showSales?: boolean
  size?: 'sm' | 'md'
}) {
  const { t } = useI18n()
  if (kind === 'old')
    return (
      <Badge size={size} tone="warning">
        {t('rcvKindOld')}
      </Badge>
    )
  if (kind === 'sales' && showSales)
    return (
      <Badge size={size} tone="info">
        {t('rcvKindSales')}
      </Badge>
    )
  return null
}

const CHIP_DOT: Record<ReceivableTone, string> = {
  neutral: 'bg-muted',
  info: 'bg-info',
  danger: 'bg-danger',
  success: 'bg-success',
}
const CHIP_ACTIVE: Record<ReceivableTone, string> = {
  danger:
    'data-[state=active]:border-danger data-[state=active]:bg-danger-soft data-[state=active]:text-danger',
  info: 'data-[state=active]:border-info data-[state=active]:bg-info-soft data-[state=active]:text-info',
  success:
    'data-[state=active]:border-success data-[state=active]:bg-success-soft data-[state=active]:text-success',
  neutral:
    'data-[state=active]:border-fg data-[state=active]:bg-surface-hover data-[state=active]:text-fg',
}

export interface ReceivableChip<Value extends string> {
  value: Value
  label: TranslationKey
  tone: ReceivableTone
  count?: number
}

/** The chips of the installments page («نموذج 5»): a tone dot, the label
 *  and its count; the chosen one tinted with a check. */
export function ReceivableChips<Value extends string>({
  chips,
  value,
  onChange,
  label,
}: {
  chips: readonly ReceivableChip<Value>[]
  value: Value
  onChange: (value: Value) => void
  label: string
}) {
  const { t } = useI18n()
  return (
    <Tabs
      value={value}
      onValueChange={(next) => onChange(next as Value)}
      className="max-w-full"
    >
      <TabsList variant="chips" aria-label={label}>
        {chips.map((chip) => (
          <TabsTrigger
            key={chip.value}
            value={chip.value}
            className={cn(
              'bg-bg text-fg hover:bg-surface-hover data-[state=active]:font-semibold',
              CHIP_ACTIVE[chip.tone],
            )}
          >
            {chip.value === value ? (
              <Check size={14} aria-hidden="true" />
            ) : (
              <span
                aria-hidden="true"
                className={cn('size-2 rounded-full', CHIP_DOT[chip.tone])}
              />
            )}
            {t(chip.label)}
            {chip.count !== undefined && (
              <span className="text-xs tabular-nums opacity-70">
                {chip.count}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  )
}

/** The thin bars of the age bands (strong colours on thin lines only; the
 *  tokens take no opacity): not late yet in blue as the clients' bars, then
 *  amber, then red. */
export const RECEIVABLE_BAND_FILL: Record<ReceivableAgeBand, string> = {
  '0_30': 'bg-info',
  '31_60': 'bg-warning',
  '61_90': 'bg-danger',
  '90_plus': 'bg-danger',
}

/** The ink of each band's label. */
export const RECEIVABLE_BAND_INK: Record<ReceivableAgeBand, string> = {
  '0_30': 'text-fg',
  '31_60': 'text-warning',
  '61_90': 'text-danger',
  '90_plus': 'text-danger',
}

/** An amount in a sentence (no riyal sign: the sentence says it). */
export function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(value)
}
