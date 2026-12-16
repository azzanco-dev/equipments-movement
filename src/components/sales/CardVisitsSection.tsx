import { useEffect, useState } from 'react'
import { Clock, FileText, History } from 'lucide-react'
import {
  Badge,
  Button,
  Card,
  DataTable,
  Dialog,
  EmptyState,
  ErrorState,
  Notice,
  SectionHeader,
  Skeleton,
  Tooltip,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  CARD_SPLIT_TOAST_KEY,
  canSplitCard,
  cardSplitErrorKey,
  cardSplitInvoicedMonths,
  invoicedAmong,
  recordedAmong,
  splitMovingMonths,
  visitDurationDays,
  visitRecordedMonths,
  type CardVisitLine,
  type CardVisitMonthMark,
} from '@/lib/cardVisits'
import { displayCompanyNumber } from '@/lib/companyNumber'
import { formatDate } from '@/lib/dateFormat'
import { currentSaudiMonthKey, monthLabel } from '@/lib/sales'
import { splitEquipmentCard } from '@/lib/salesData'

/** One row of the table: the visit and its place in the chain. */
interface VisitRow {
  visit: CardVisitLine
  index: number
}

export interface CardVisitsSectionProps {
  /** The card: its id, unit, place and owner. */
  card: {
    card_id: string
    equipment_code: string | null
    equipment_ownership_status: string | null
  }
  /** «الشركة · المشروع» already in the interface language. */
  companyName: string
  projectName: string
  /** The visits in the chain's order and the card's recorded months. */
  visits: readonly CardVisitLine[]
  months: readonly CardVisitMonthMark[]
  loading: boolean
  failed: boolean
  onRetry: () => void
  /** `sales.manage`: «فصل في كرت جديد». */
  canManage: boolean
  /** After a split: the new card's id (the page opens it). */
  onSplit: (newCardId: string) => void
}

/**
 * «الزيارات» of the card page (migration 0252, the Figma design the owner
 * approved on 2026-12-16): every entry of the unit into the same company and
 * project that the card holds — the number, the entry and exit dates
 * («داخل الان» while inside), the Saudi days, «ترقيم الشركة» of that entry,
 * the recorded months inside the visit — and, on an Al-Azani card of more
 * than one visit for `sales.manage`, «فصل في كرت جديد» on every visit but the
 * first. A supplier card shows its one visit and no button. The button is
 * disabled (with the reason) while a month that would move is invoiced; the
 * database refuses it too (`card_split_month_invoiced`).
 */
export function CardVisitsSection({
  card,
  companyName,
  projectName,
  visits,
  months,
  loading,
  failed,
  onRetry,
  canManage,
  onSplit,
}: CardVisitsSectionProps) {
  const { t, lang } = useI18n()
  const [splitting, setSplitting] = useState<VisitRow | null>(null)
  const currentMonth = currentSaudiMonthKey()
  const recorded = months.map((mark) => mark.month)
  const splittable = canSplitCard({
    ownershipStatus: card.equipment_ownership_status,
    visitsCount: visits.length,
    canManage,
  })
  const monthNames = (keys: readonly string[]) =>
    keys.map((key) => monthLabel(key, lang)).join('، ')
  const dash = <span className="text-muted">—</span>
  const rows: VisitRow[] = visits.map((visit, index) => ({ visit, index }))

  const columns: DataTableColumn<VisitRow>[] = [
    {
      key: 'index',
      header: t('cardVisitsColIndex'),
      className: 'tabular-nums text-muted',
      cell: (row) => <bdi dir="ltr">{row.index + 1}</bdi>,
    },
    {
      key: 'entry',
      header: t('visitEntryAt'),
      className: 'whitespace-nowrap',
      cell: (row) =>
        row.visit.entry_at ? (
          <bdi dir="ltr">{formatDate(row.visit.entry_at)}</bdi>
        ) : (
          dash
        ),
    },
    {
      key: 'exit',
      header: t('visitExitAt'),
      className: 'whitespace-nowrap',
      cell: (row) =>
        row.visit.exit_at ? (
          <bdi dir="ltr">{formatDate(row.visit.exit_at)}</bdi>
        ) : row.visit.entry_at && row.visit.is_open ? (
          <Badge tone="success" size="sm">
            {t('cardVisitsInsideNow')}
          </Badge>
        ) : (
          dash
        ),
    },
    {
      key: 'days',
      header: t('elapsedDuration'),
      className: 'whitespace-nowrap',
      cell: (row) => {
        const days = visitDurationDays(row.visit)
        return days === null
          ? dash
          : t('cardVisitsDays').replace('{count}', String(days))
      },
    },
    {
      key: 'companyNumber',
      header: t('contractorEquipmentCode'),
      hideBelow: 'sm',
      cell: (row) => {
        const number = displayCompanyNumber(row.visit.contractor_equipment_code)
        return number ? <bdi dir="ltr">{number}</bdi> : dash
      },
    },
    {
      key: 'months',
      header: t('cardVisitsColMonths'),
      hideBelow: 'md',
      cell: (row) => {
        const inside = visitRecordedMonths(row.visit, recorded)
        return inside.length > 0 ? monthNames(inside) : dash
      },
    },
    {
      key: 'actions',
      header: <span className="sr-only">{t('cardMonthActions')}</span>,
      align: 'end',
      cell: (row) => {
        if (row.index === 0)
          return (
            <span className="whitespace-nowrap text-xs text-muted">
              {t('cardVisitsFirst')}
            </span>
          )
        if (!splittable) return null
        const invoiced = invoicedAmong(
          splitMovingMonths(visits, row.index, currentMonth),
          months,
        )
        const blocked = invoiced.length > 0
        return (
          <Tooltip
            content={
              blocked
                ? t('cardSplitInvoicedHint').replace(
                    '{month}',
                    monthNames(invoiced),
                  )
                : ''
            }
            disabled={!blocked}
          >
            <span className="inline-flex">
              <Button
                size="sm"
                variant="outline"
                disabled={blocked}
                onClick={() => setSplitting(row)}
              >
                {t('cardVisitsSplit')}
              </Button>
            </span>
          </Tooltip>
        )
      },
    },
  ]

  return (
    <Card className="min-w-0 space-y-3 p-4">
      <SectionHeader
        title={t('cardVisitsTitle')}
        description={t('cardVisitsDesc')}
      />
      {failed ? (
        <ErrorState description={t('cardVisitsLoadError')} onRetry={onRetry} />
      ) : loading && visits.length === 0 ? (
        <div className="space-y-2" aria-busy="true">
          <span className="sr-only" role="status">
            {t('loading')}
          </span>
          {[0, 1].map((index) => (
            <Skeleton key={index} className="h-9 w-full rounded-lg" />
          ))}
        </div>
      ) : visits.length === 0 ? (
        <EmptyState
          icon={<History size={24} aria-hidden="true" />}
          title={t('cardVisitsEmpty')}
          className="p-6"
        />
      ) : (
        <DataTable
          size="md"
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.visit.entry_id}
          caption={t('cardVisitsTitle')}
        />
      )}
      <p className="text-xs text-muted">{t('cardVisitsRuleNote')}</p>

      {splittable && (
        <SplitVisitDialog
          card={card}
          place={[companyName, projectName].filter(Boolean).join(' · ')}
          target={splitting}
          movingMonths={
            splitting
              ? recordedAmong(
                  splitMovingMonths(visits, splitting.index, currentMonth),
                  months,
                )
              : []
          }
          monthNames={monthNames}
          onOpenChange={(open) => {
            if (!open) setSplitting(null)
          }}
          onSplit={(newCardId) => {
            setSplitting(null)
            onSplit(newCardId)
          }}
        />
      )}
    </Card>
  )
}

/**
 * «فصل الزيارة في كرت جديد»: what moves — the visit (and the later ones) to
 * a new card of the same unit, company and project, the hours of the months
 * only they cover, a new card without a rental contract — then
 * `split_equipment_card`. An Al-Azani card has no supplier PO, so the PO
 * line of the drawing is left out. A refusal shows its mapped message.
 */
function SplitVisitDialog({
  card,
  place,
  target,
  movingMonths,
  monthNames,
  onOpenChange,
  onSplit,
}: {
  card: CardVisitsSectionProps['card']
  place: string
  target: VisitRow | null
  movingMonths: readonly string[]
  monthNames: (keys: readonly string[]) => string
  onOpenChange: (open: boolean) => void
  onSplit: (newCardId: string) => void
}) {
  const { t } = useI18n()
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const targetId = target?.visit.entry_id ?? null

  useEffect(() => {
    if (!targetId) return
    setSaving(false)
    setMessage(null)
  }, [targetId])

  const submit = async () => {
    if (!target || saving) return
    setSaving(true)
    setMessage(null)
    const result = await splitEquipmentCard({
      cardId: card.card_id,
      entryLogId: target.visit.entry_id,
    })
    setSaving(false)
    if (result.error || !result.data) {
      const key: TranslationKey = cardSplitErrorKey(result.error)
      const invoiced = cardSplitInvoicedMonths(result.error)
      setMessage(
        invoiced.length > 0
          ? t('cardSplitInvoicedHint').replace('{month}', monthNames(invoiced))
          : t(key),
      )
      return
    }
    try {
      window.sessionStorage.setItem(CARD_SPLIT_TOAST_KEY, result.data)
    } catch {
      // No storage: the new card opens without its toast.
    }
    onSplit(result.data)
  }

  const [bodyBefore, bodyAfter = ''] = t('cardSplitBody').split('{date}')
  const facts: { key: string; icon: typeof Clock; text: string }[] = [
    {
      key: 'hours',
      icon: Clock,
      text:
        movingMonths.length > 0
          ? t('cardSplitMonthsMove').replace(
              '{months}',
              monthNames(movingMonths),
            )
          : t('cardSplitNoMonthsMove'),
    },
    { key: 'contract', icon: FileText, text: t('cardSplitNoContract') },
  ]

  return (
    <Dialog
      open={target !== null}
      onOpenChange={(next) => {
        if (!next && saving) return
        onOpenChange(next)
      }}
      title={t('cardSplitTitle')}
      description={
        <>
          <bdi dir="ltr">{card.equipment_code ?? '—'}</bdi>
          {place ? ` · ${place}` : ''}
        </>
      }
      size="md"
      footer={
        <>
          <Button
            variant="outline"
            disabled={saving}
            onClick={() => onOpenChange(false)}
          >
            {t('cancel')}
          </Button>
          <Button variant="primary" loading={saving} onClick={submit}>
            {t('cardVisitsSplit')}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {message && (
          <Notice tone="danger" size="compact">
            {message}
          </Notice>
        )}
        {target?.visit.entry_at && (
          <p className="text-sm">
            {bodyBefore}
            <bdi dir="ltr">{formatDate(target.visit.entry_at)}</bdi>
            {bodyAfter}
          </p>
        )}
        <ul className="space-y-2">
          {facts.map(({ key, icon: Icon, text }) => (
            <li key={key} className="flex items-start gap-2 text-sm">
              <Icon
                size={16}
                aria-hidden="true"
                className="mt-0.5 shrink-0 text-muted"
              />
              <span>{text}</span>
            </li>
          ))}
        </ul>
      </div>
    </Dialog>
  )
}
