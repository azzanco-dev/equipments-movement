'use client'

import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  DOCUMENT_STATE_KEYS,
  type DocumentRequirementRow,
  type DocumentState,
} from '@/lib/equipmentDocuments'
import { cn } from '@/components/ui/cn'

/**
 * «كم رفعت؟» as a dotted ring (approved 2026-11-26 «دائرة منقطة», on the nine
 * documents 2026-11-28): one piece per document the unit NEEDS — the uploaded
 * ones muted grey, the expired ones red (last among the filled; the expiring
 * ones amber before them where the caller passes them), the missing
 * ones the bare track —, «uploaded/required» inside. Pure presentation: the
 * counts come from equipment_document_summary.
 */
export function DocsRing({
  required,
  uploaded,
  expired,
  expiring = 0,
  size = 36,
  className,
}: {
  required: number
  uploaded: number
  expired: number
  /** The equipment list only (2026-12-23): amber pieces. */
  expiring?: number
  size?: number
  className?: string
}) {
  const { t } = useI18n()
  const n = Math.max(required, 1)
  const stroke = 3
  const r = size / 2 - stroke / 2 - 0.5
  const c = 2 * Math.PI * r
  const seg = c / n
  // a thin gap between pieces, never more than a third of a piece
  const gap = Math.min(c * 0.015 + stroke, seg * 0.38)
  const beforeExpired = Math.max(uploaded - expired, 0)
  const valid = Math.max(beforeExpired - expiring, 0)
  const label = t('eqDocRingLabel')
    .replace('{uploaded}', String(uploaded))
    .replace('{required}', String(required))
  return (
    <span
      role="img"
      aria-label={label}
      className={cn('relative inline-flex shrink-0', className)}
      style={{ width: size, height: size }}
    >
      <svg width={size} height={size} className="-rotate-90" aria-hidden="true">
        {Array.from({ length: required }, (_, i) => (
          <circle
            key={i}
            cx={size / 2}
            cy={size / 2}
            r={r}
            fill="none"
            strokeWidth={stroke}
            strokeLinecap="round"
            stroke={
              i < valid
                ? 'var(--muted)'
                : i < beforeExpired
                  ? 'var(--warning)'
                  : i < uploaded
                    ? 'var(--danger)'
                    : 'var(--border)'
            }
            strokeDasharray={`${seg - gap} ${c - seg + gap}`}
            strokeDashoffset={-(i * seg + gap / 2)}
          />
        ))}
      </svg>
      <bdi
        dir="ltr"
        className={cn(
          'absolute inset-0 flex items-center justify-center font-semibold',
          size >= 44 ? 'text-[11px]' : 'text-[10px]',
        )}
      >
        {uploaded}/{required}
      </bdi>
    </span>
  )
}

const DOT: Readonly<Record<DocumentState, string>> = {
  valid: 'var(--success)',
  expiring: 'var(--warning)',
  expired: 'var(--danger)',
  missing: 'var(--border)',
}
const TEXT: Readonly<Record<DocumentState, string>> = {
  valid: 'text-success',
  expiring: 'text-warning',
  expired: 'text-danger',
  missing: 'text-muted',
}

/** One line of a document's state («ساري حتى …», «منتهي من 7 يوم» …). */
export function documentStateText(
  t: (key: TranslationKey) => string,
  row: Pick<DocumentRequirementRow, 'state' | 'expires_on' | 'days_left'>,
): string {
  switch (row.state) {
    case 'missing':
      return t('eqDocTipMissing')
    case 'expired':
      return t('eqDocTipExpired').replace('{days}', String(Math.abs(row.days_left ?? 0)))
    case 'expiring':
      return t('eqDocTipExpiring').replace('{days}', String(row.days_left ?? 0))
    default:
      return row.expires_on
        ? t('eqDocTipValidUntil').replace('{date}', formatDate(row.expires_on))
        : t('eqDocTipNoExpiry')
  }
}

/**
 * The documents of one unit one by one, for the tooltip of the list's
 * documents cell (approved 2026-11-26): a title with «N من M مرفوعة», then a
 * line per required document with its dot and its state. 22rem wide (owner
 * 2026-12-22, «توسع الtooltip حق المستندات, عشان يستوعب النصوص الي داخله»; it
 * was 15rem and cut «الاستمارة او البطاقة الجمركية» beside its state): the
 * longest name and the longest state («ساري · بدون تاريخ انتهاء», «Expiring ·
 * 30 days left») sit on one line; on a phone the box keeps to the screen and a
 * long name wraps instead of being cut.
 */
export function DocsTip({ rows }: { rows: readonly DocumentRequirementRow[] }) {
  const { t } = useI18n()
  const uploaded = rows.filter((row) => row.state !== 'missing').length
  return (
    <div className="w-[22rem] max-w-full space-y-1">
      <div className="flex items-center justify-between gap-3 border-b pb-1.5">
        <span className="font-semibold">{t('eqDocTipTitle')}</span>
        <span className="text-muted">
          {t('eqDocTipUploadedOf')
            .replace('{uploaded}', String(uploaded))
            .replace('{required}', String(rows.length))}
        </span>
      </div>
      {rows.map((row) => (
        <div
          key={row.document_type_id}
          className="flex items-start justify-between gap-3"
        >
          <span className="flex min-w-0 items-start gap-1.5">
            <span
              className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full"
              style={{ backgroundColor: DOT[row.state] }}
              aria-hidden="true"
            />
            <span className="min-w-0 break-words">{row.document_type_name}</span>
          </span>
          <span
            className={cn(
              'shrink-0',
              row.state !== 'valid' && 'font-medium',
              TEXT[row.state],
            )}
          >
            <span className="sr-only">{t(DOCUMENT_STATE_KEYS[row.state])}: </span>
            {documentStateText(t, row)}
          </span>
        </div>
      ))}
    </div>
  )
}
