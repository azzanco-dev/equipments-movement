import { useMemo } from 'react'
import { Badge } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { ReceivableCourtMark } from '@/lib/receivables'
import { fetchReceivableCourtMarks } from '@/lib/receivablesData'
import { useCachedLoad } from './useCachedLoad'

/**
 * «في المحكمة» (owner 2026-12-31, «نبغى نميزها في المديونيات عشان المحصلين
 * مايتشتتون»): the clients marked by 0314, by company id. A failed read (0314
 * not applied) gives no mark and `ready` false: no badge and no action,
 * never an error.
 */
export function useCourtMarks(version = 0): {
  marks: ReadonlyMap<string, ReceivableCourtMark>
  ready: boolean
} {
  const { data } = useCachedLoad(
    'receivable-court',
    fetchReceivableCourtMarks,
    version,
  )
  return useMemo(
    () => ({
      marks: new Map((data ?? []).map((mark) => [mark.company_id, mark])),
      ready: data !== null,
    }),
    [data],
  )
}

/** Since when, who marked it and the note, in one line. */
export function courtDetail(
  mark: ReceivableCourtMark,
  t: (key: TranslationKey) => string,
): string {
  return [
    t('rcvCourtSince').replace('{date}', formatDate(mark.marked_at)),
    mark.marked_by_name,
    mark.note,
  ]
    .filter(Boolean)
    .join(' · ')
}

/** The badge beside a client's name; nothing for a client not in court.
 *  `inCourt` is the row's own column where the list carries it. */
export function CourtBadge({
  mark,
  inCourt = false,
}: {
  mark: ReceivableCourtMark | undefined
  inCourt?: boolean | null
}) {
  const { t } = useI18n()
  if (!mark && !inCourt) return null
  return (
    <span title={mark ? courtDetail(mark, t) : undefined} className="shrink-0">
      <Badge size="sm" tone="warning">
        {t('rcvInCourt')}
      </Badge>
    </span>
  )
}
