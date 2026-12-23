'use client'

import type { ReactNode } from 'react'
import {
  Ban,
  CircleAlert,
  CircleCheck,
  CircleDashed,
  FileText,
  HandCoins,
  MapPin,
  ParkingCircle,
  TriangleAlert,
  Wrench,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import { formatDate } from '@/lib/dateFormat'
import { saudiDateKey } from '@/lib/saudiTime'
import { saudiDay, type InquiryStateKey } from '@/lib/inquiryYear'
import { displayCompanyNumber } from '@/lib/companyNumber'
import { equipmentStateText, workshopPurposeLabelKey } from '@/lib/equipmentState'
import type { DocumentRequirementRow } from '@/lib/equipmentDocuments'
import {
  INQUIRY_STATE_COLORS,
  INQUIRY_STATE_LABEL,
} from '@/components/inquiry/inquiryStyle'
import { InquiryYearStrip } from '@/components/inquiry/InquiryYear'
import { MovementTypeBadge } from '@/components/movement/ExitPurposeBadge'
import { PoPill } from '@/components/sales/PoPill'
import {
  AppLink,
  Badge,
  Button,
  Card,
  ErrorState,
  Select,
  Skeleton,
  cn,
} from '@/components/ui'
import {
  documentTileStatus,
  type DocumentTile,
  sortDocumentTiles,
  stayDays,
} from './unitPage'
import type { UnitActivity } from './useUnitActivity'

const day = (iso: string) => formatDate(saudiDateKey(iso))
const fill = (text: string, values: Record<string, string | number>) =>
  text.replace(/\{(\w+)\}/g, (all, name: string) =>
    name in values ? String(values[name]) : all,
  )

// ---------- where it is now ----------

function Hero({
  data,
  status,
}: {
  data: UnitActivity
  /** The unit's asset status (sold, ended rental). */
  status: string | null | undefined
}) {
  const { t, lang } = useI18n()
  if (data.presence.status === 'loading')
    return <Skeleton className="h-[164px] w-full rounded-xl" />
  if (data.presence.status === 'error')
    return (
      <ErrorState
        className="rounded-xl border p-4"
        description={t('eqUnitActivityFailed')}
        onRetry={() => void data.reload()}
      />
    )
  const { presence, state, now } = data.presence
  const { visits, movements, sold } = data
  const openSite = visits.find(
    (visit) => visit.entry?.id === presence.siteEntryId,
  )
  const project = localizedName(
    lang,
    presence.siteProjectNameAr,
    presence.siteProjectNameEn,
  )
  const company = localizedName(
    lang,
    presence.siteCompanyNameAr,
    presence.siteCompanyNameEn,
  )
  const today = saudiDay(now)

  let key: InquiryStateKey
  let label: string
  let title: string
  let subtitle: string | null = null
  let since: string | null = null
  let days: number | null = null
  let daysLabel = t('eqUnitDaysSite')
  let facts: [string, string | null | undefined][] = []

  if (sold || status === 'rental_ended') {
    key = sold ? 'sold' : 'unrecorded'
    label = t('eqUnitNotInside')
    title = t(sold ? 'equipmentStatusSold' : 'equipmentStatusRentalEnded')
    since = presence.lastMovementAt
    daysLabel = t('eqUnitDaysSinceLast')
    days = since ? today - saudiDay(Date.parse(since)) : null
  } else if (presence.workshopOpen) {
    key =
      state === 'parking' || state === 'out_of_service' ? state : 'maintenance'
    label = t('eqUnitNowWorkshop')
    title = equipmentStateText(t, state)
    subtitle =
      presence.siteOpen && project
        ? fill(t('eqUnitBelongsTo'), { project })
        : null
    since = presence.workshopEntryAt
    daysLabel = t('eqUnitDaysWorkshop')
    days = since ? stayDays(saudiDay(Date.parse(since)), today) : null
    facts = [
      [t('eqUnitWorkshopOfficer'), presence.workshopSupervisorName],
      ...(presence.siteOpen
        ? ([
            [t('eqUnitForeman'), presence.siteSupervisorName],
            [
              t('eqUnitCompanyCode'),
              displayCompanyNumber(presence.siteContractorEquipmentCode),
            ],
          ] as [string, string | null][])
        : []),
    ]
  } else if (presence.siteOpen) {
    key = 'site'
    label = t('eqUnitNowIn')
    title = project || t('inquiryStateSite')
    subtitle = company || null
    since = presence.siteEntryAt
    days = since ? stayDays(saudiDay(Date.parse(since)), today) : null
    facts = [
      [t('eqUnitForeman'), presence.siteSupervisorName],
      [
        t('eqUnitDriver'),
        presence.siteDriverName ?? openSite?.entry?.driver_name,
      ],
      [
        t('eqUnitCompanyCode'),
        displayCompanyNumber(presence.siteContractorEquipmentCode),
      ],
    ]
  } else {
    key = 'unrecorded'
    label = t('eqUnitNotInside')
    title = equipmentStateText(t, state)
    since = presence.lastMovementAt
    daysLabel = t('eqUnitDaysSinceLast')
    days = since ? today - saudiDay(Date.parse(since)) : null
    // The latest movement, not the latest stay: a project may end after a
    // workshop stop inside it.
    const last = movements[0]
    const place =
      last?.movement_context === 'workshop'
        ? t('workshopLocation')
        : last?.project_name
    subtitle = !since
      ? t('eqUnitNeverMoved')
      : place
        ? fill(t('eqUnitLastPlace'), { place })
        : null
  }

  const colors = INQUIRY_STATE_COLORS[key]
  const Icon =
    key === 'site'
      ? MapPin
      : key === 'maintenance'
        ? Wrench
        : key === 'parking'
          ? ParkingCircle
          : key === 'out_of_service'
            ? Ban
            : key === 'sold'
              ? HandCoins
              : CircleDashed

  // A light fill of the state's colour (owner 2026-11-26, «الالوان الفاتحة
  // مطلب»): the strong colour for the icon, the label and the number only.
  return (
    <section
      className="flex min-w-0 flex-col justify-between gap-2 rounded-xl p-3.5 md:min-h-[164px]"
      style={{ backgroundColor: colors.fill }}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span
          className="flex items-center gap-1.5 font-semibold"
          style={{ color: colors.stroke }}
        >
          <Icon size={15} aria-hidden="true" />
          {label}
        </span>
        {since && (
          <span className="text-muted">
            {t('eqUnitSince')} <bdi dir="ltr">{day(since)}</bdi>
          </span>
        )}
      </div>
      <div className="flex flex-1 items-center justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <p className="break-words text-lg font-bold leading-tight 2xl:text-2xl">
            {title}
          </p>
          {subtitle && (
            <p className="break-words text-xs text-muted">{subtitle}</p>
          )}
        </div>
        {days !== null && (
          <div className="shrink-0 text-end">
            <p
              className="text-2xl font-bold leading-none tabular-nums 2xl:text-3xl"
              style={{ color: colors.stroke }}
            >
              {days}
            </p>
            <p className="mt-0.5 text-[11px] text-muted">{daysLabel}</p>
          </div>
        )}
      </div>
      {facts.length > 0 && (
        <dl className="grid grid-cols-2 gap-x-3 gap-y-1.5 rounded-lg bg-bg px-2.5 py-1.5 sm:grid-cols-3">
          {facts.map(([name, value]) => (
            <div key={name} className="min-w-0">
              <dt className="text-[11px] text-muted">{name}</dt>
              <dd className="break-words text-xs font-medium">
                <bdi>{value || '—'}</bdi>
              </dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  )
}

// ---------- the ring of the year ----------

const RING_STATES: readonly InquiryStateKey[] = [
  'site',
  'maintenance',
  'parking',
  'out_of_service',
  'unrecorded',
  'sold',
]
const RADIUS = 42
const ROUND = 2 * Math.PI * RADIUS

function Usage({ data }: { data: UnitActivity }) {
  const { t } = useI18n()
  const { activity, year, yearStatus, retryYear } = data
  const color = (key: InquiryStateKey) =>
    key === 'unrecorded'
      ? INQUIRY_STATE_COLORS[key].tint
      : INQUIRY_STATE_COLORS[key].stroke

  let body: ReactNode
  if (yearStatus === 'error')
    body = <ErrorState className="p-2" onRetry={() => void retryYear()} />
  else if (yearStatus === 'loading' || !activity)
    body = <Skeleton className="h-32 w-full rounded-xl" />
  else {
    const { counts, counted, siteShare } = activity.summary
    // The three main lines always show; the other two only when they count.
    const shown = RING_STATES.filter(
      (key) =>
        (key !== 'out_of_service' && key !== 'sold') || counts[key] > 0,
    )
    let used = 0
    body = (
      <div className="flex flex-wrap items-center justify-center gap-x-4 gap-y-3">
        <div className="relative h-[88px] w-[88px] shrink-0 2xl:h-24 2xl:w-24">
          {/* Mirrored: the parts run from the top toward the right-to-left start. */}
          <svg
            viewBox="0 0 100 100"
            aria-hidden="true"
            className="h-full w-full -rotate-90 -scale-y-100"
          >
            <circle
              cx="50"
              cy="50"
              r={RADIUS}
              fill="none"
              strokeWidth="11"
              stroke="var(--surface-hover)"
            />
            {counted > 0 &&
              shown.map((key) => {
                const length = (counts[key] / counted) * ROUND
                const start = used
                used += length
                return length > 0 ? (
                  <circle
                    key={key}
                    cx="50"
                    cy="50"
                    r={RADIUS}
                    fill="none"
                    strokeWidth="11"
                    stroke={color(key)}
                    strokeDasharray={`${length} ${ROUND - length}`}
                    strokeDashoffset={-start}
                  />
                ) : null
              })}
          </svg>
          <div className="absolute inset-0 flex flex-col items-center justify-center">
            <span className="text-base font-bold tabular-nums" dir="ltr">
              {counted > 0 ? `${siteShare}%` : '—'}
            </span>
            <span className="text-[10px] text-muted">
              {t('eqUnitUsageShare')}
            </span>
          </div>
        </div>
        <ul className="min-w-[112px] flex-1 space-y-1 text-[11px]">
          {shown.map((key) => (
            <li key={key} className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-muted">
                <span
                  aria-hidden="true"
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: color(key) }}
                />
                {key === 'site'
                  ? t('eqUnitInProjects')
                  : t(INQUIRY_STATE_LABEL[key])}
              </span>
              {/* Owner 2026-12-23, «خل الارقام بالنسبة المئوية»: the share of the
                  counted days, the same rounding as the ring's figure; the
                  days themselves stay as the hint. */}
              <span
                className="font-semibold tabular-nums"
                dir="ltr"
                title={fill(t('eqUnitUsageDays'), { days: counts[key] })}
              >
                {counted > 0
                  ? `${Math.round((counts[key] / counted) * 100)}%`
                  : '—'}
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  }

  return (
    <section className="flex min-w-0 flex-col justify-between gap-2 rounded-xl border bg-bg p-3.5 md:min-h-[164px]">
      <div>
        <h2 className="text-[13px] font-semibold">
          {fill(t('eqUnitUsage'), { year })}
        </h2>
        <p className="text-[11px] text-muted">{t('eqUnitUsageUnit')}</p>
      </div>
      {body}
    </section>
  )
}

// ---------- the documents the unit needs ----------

/** The light tile and the strong text of each state (owner 2026-11-26:
 *  light fills, the strong colour for text and icons only). */
const TILE_TONES: Readonly<
  Record<DocumentRequirementRow['state'], { box: string; text: string }>
> = {
  valid: { box: 'bg-success-soft', text: 'text-success' },
  expiring: { box: 'bg-warning-soft', text: 'text-warning' },
  expired: { box: 'bg-danger-soft', text: 'text-danger' },
  missing: { box: 'bg-surface-hover', text: 'text-muted' },
}

const STATE_ICONS = {
  valid: CircleCheck,
  expiring: TriangleAlert,
  expired: CircleAlert,
  missing: FileText,
} as const

/** The summary beside the title: the states that need attention. */
const SUMMARY_STATES = [
  ['expired', 'eqDocStateExpired', 'danger'],
  ['expiring', 'eqDocStateExpiring', 'warning'],
  ['missing', 'eqUnitDocMissing', 'neutral'],
] as const

export type UnitDocumentsRead =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; rows: DocumentRequirementRow[]; tiles: DocumentTile[] }

/**
 * «المستندات» of the overview in the look of the other sections (owner
 * 2026-11-29, «قسم المستندات تصميمه مختلف عن باقي الاقسام», model 1 chosen
 * in Figma): a white card, the title with the states that need attention,
 * «عرض الكل», then the documents worst first in two columns of rows — a
 * small tile in the state's light colour, the name with its date under it,
 * the state at the end. A row opens the documents tab.
 */
function DocumentTiles({
  read,
  onRetry,
  onOpen,
}: {
  read: UnitDocumentsRead
  onRetry: () => void
  onOpen: () => void
}) {
  const { t } = useI18n()
  let body: ReactNode
  let summary: ReactNode = null
  if (read.status === 'loading')
    body = (
      <div className="grid grid-cols-1 gap-x-6 gap-y-2 py-1 md:grid-cols-2">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-11 w-full" />
        ))}
      </div>
    )
  else if (read.status === 'error')
    body = (
      <ErrorState
        className="p-2"
        description={t('eqDocErrLoadFailed')}
        onRetry={onRetry}
      />
    )
  else if (read.tiles.length === 0)
    body = (
      <p className="py-6 text-center text-xs text-muted">
        {t('eqUnitDocsNone')}
      </p>
    )
  else {
    const rows = sortDocumentTiles(read.tiles)
    summary = (
      <span className="flex flex-wrap items-center gap-1.5">
        {SUMMARY_STATES.map(([state, key, tone]) => {
          const count = rows.filter((row) => row.state === state).length
          return count > 0 ? (
            <Badge key={state} tone={tone} size="sm">
              {t(key)} <bdi dir="ltr">{count}</bdi>
            </Badge>
          ) : null
        })}
      </span>
    )
    const half = Math.ceil(rows.length / 2)
    const column = (part: DocumentTile[]) => (
      <ul className="divide-y">
        {part.map((row) => {
          const tone = TILE_TONES[row.state]
          const Icon = STATE_ICONS[row.state]
          const status = documentTileStatus(row)
          const statusText =
            status.kind === 'missing'
              ? t('eqUnitDocMissing')
              : status.kind === 'expired'
                ? fill(t('eqUnitDocExpiredAgo'), { days: status.days })
                : status.kind === 'days_left'
                  ? fill(t('eqUnitDocDaysLeft'), { days: status.days })
                  : t('eqDocStateValid')
          return (
            <li key={row.key}>
              <button
                type="button"
                onClick={onOpen}
                className="-mx-1 flex w-[calc(100%+0.5rem)] items-center gap-2.5 rounded-md px-1 py-2 text-start hover:bg-surface-hover"
              >
                <span
                  className={cn(
                    'flex h-7 w-7 shrink-0 items-center justify-center rounded-md',
                    tone.box,
                  )}
                >
                  <Icon size={16} aria-hidden="true" className={tone.text} />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] font-medium">
                    {row.name ?? t('eqDocUpOtherName')}
                  </span>
                  <span className="block text-[11px] text-muted">
                    {row.expires_on ? (
                      <bdi dir="ltr">{formatDate(row.expires_on)}</bdi>
                    ) : row.state === 'missing' ? (
                      t('eqUnitDocNoFile')
                    ) : (
                      t('eqUnitDocNoDate')
                    )}
                  </span>
                </span>
                <span
                  className={cn('shrink-0 text-xs font-semibold', tone.text)}
                >
                  {statusText}
                </span>
              </button>
            </li>
          )
        })}
      </ul>
    )
    body = (
      <div className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
        {column(rows.slice(0, half))}
        {column(rows.slice(half))}
      </div>
    )
  }
  return (
    <Card className="min-w-0 p-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h2 className="text-[13px] font-semibold">
            {t('eqUnitTabDocuments')}
          </h2>
          {summary}
        </div>
        <Button size="sm" variant="ghost" onClick={onOpen}>
          {t('eqUnitViewAll')}
        </Button>
      </div>
      {body}
    </Card>
  )
}

// ---------- the year ----------

function Activity({
  data,
  onSelectVisit,
}: {
  data: UnitActivity
  onSelectVisit: (key: string) => void
}) {
  const { t } = useI18n()
  const { activity, year, setYear, yearStatus, retryYear } = data
  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold">
          {fill(t('eqUnitActivity'), { year })}
        </h2>
        {activity && activity.years.length > 1 && (
          <div className="w-24">
            <Select
              size="sm"
              aria-label={t('eqUnitYearPick')}
              value={String(year)}
              onValueChange={(value) => setYear(Number(value))}
              options={activity.years.map((value) => ({
                value: String(value),
                label: String(value),
              }))}
            />
          </div>
        )}
      </div>
      {yearStatus === 'error' ? (
        <ErrorState className="p-4" onRetry={() => void retryYear()} />
      ) : yearStatus === 'loading' || !activity ? (
        <Skeleton className="h-40 w-full rounded-xl" />
      ) : (
        <div className="min-w-0 rounded-xl border [&>section]:space-y-2 [&>section]:p-3 [&_.h-14]:h-11 [&_h3>span]:hidden [&_h3]:text-[13px] [&_li]:py-0.5 [&_li]:text-[11px]">
          <InquiryYearStrip
            days={activity.days}
            months={activity.months}
            markers={activity.markers}
            openVisitLine={activity.openVisitLine}
            index={0}
            onSelectVisit={onSelectVisit}
          />
        </div>
      )}
    </section>
  )
}

// ---------- the latest movements, the visit's POs ----------

/** How many movements «اخر الحركات» lists (owner 2026-11-29: more facts). */
const RECENT_MOVES = 5

function RecentMoves({
  data,
  onViewAll,
  onSelectMovement,
}: {
  data: UnitActivity
  onViewAll: () => void
  onSelectMovement?: (id: string) => void
}) {
  const { t } = useI18n()
  const latest = data.movements.slice(0, RECENT_MOVES)
  return (
    <Card className="min-w-0 p-3">
      <div className="mb-1 flex items-center justify-between gap-2">
        <h2 className="text-[13px] font-semibold">{t('eqUnitRecentMoves')}</h2>
        <Button size="sm" variant="ghost" onClick={onViewAll}>
          {t('eqUnitViewAll')}
        </Button>
      </div>
      {data.presence.status === 'loading' ? (
        <div className="space-y-2 py-1">
          {[0, 1, 2].map((index) => (
            <Skeleton key={index} className="h-12 w-full" />
          ))}
        </div>
      ) : data.presence.status === 'error' ? (
        <ErrorState
          className="p-2"
          description={t('eqUnitActivityFailed')}
          onRetry={() => void data.reload()}
        />
      ) : latest.length === 0 ? (
        <p className="py-6 text-center text-xs text-muted">
          {t('eqUnitNeverMoved')}
        </p>
      ) : (
        <ul className="divide-y">
          {latest.map((move) => {
            const workshop = move.movement_context === 'workshop'
            const purposeKey = workshop
              ? workshopPurposeLabelKey(move.workshop_purpose)
              : null
            // A project movement: the foreman, the driver and the company
            // number; a workshop one: who recorded it.
            const facts: [string, string | null | undefined][] = workshop
              ? [[t('eqUnitWorkshopOfficer'), move.supervisor_name]]
              : [
                  [t('eqUnitForeman'), move.supervisor_name],
                  [t('eqUnitDriver'), move.driver_name],
                  [
                    t('eqUnitCompanyCode'),
                    displayCompanyNumber(move.contractor_equipment_code),
                  ],
                ]
            const shown = facts.filter(([, value]) => value)
            return (
              <li key={move.id}>
                <AppLink
                  href={`/movements/${move.id}`}
                  onNavigate={
                    onSelectMovement ? () => onSelectMovement(move.id) : undefined
                  }
                  className="-mx-1 flex items-start gap-3 rounded-md px-1 py-2 hover:bg-surface-hover"
                >
                  <span className="min-w-0 flex-1 space-y-0.5">
                    <span className="block break-words text-[13px] font-medium">
                      {workshop
                        ? purposeKey
                          ? `${t('workshopLocation')} · ${t(purposeKey)}`
                          : t('workshopLocation')
                        : move.project_name || '—'}
                    </span>
                    {!workshop && move.company_name && (
                      <span className="block break-words text-[11px] text-muted">
                        {move.company_name}
                      </span>
                    )}
                    {shown.length > 0 && (
                      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-muted">
                        {shown.map(([name, value]) => (
                          <span key={name}>
                            {name}:{' '}
                            <bdi className="font-medium text-fg">{value}</bdi>
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                  {/* The movement type in a column of its own after the
                      details (owner 2026-11-29). */}
                  <span className="w-32 shrink-0 pt-0.5">
                    <MovementTypeBadge
                      type={move.movement_type}
                      exitPurpose={move.exit_purpose}
                    />
                  </span>
                  <bdi
                    dir="ltr"
                    className="shrink-0 pt-0.5 text-[11px] font-medium text-fg"
                  >
                    {day(move.recorded_at)}
                  </bdi>
                </AppLink>
              </li>
            )
          })}
        </ul>
      )}
    </Card>
  )
}

function Orders({
  data,
  onOpenPo,
  onOpenClientPo,
}: {
  data: UnitActivity
  onOpenPo?: (id: string) => void
  onOpenClientPo?: (id: string) => void
}) {
  const { t } = useI18n()
  const { orders } = data
  if (!orders) return null
  const line = (
    name: string,
    po: { id: string; number: string } | null | undefined,
    base: string,
    open: ((id: string) => void) | undefined,
    muted: boolean,
  ) =>
    po === undefined ? null : (
      <div className="flex items-center justify-between gap-2 py-1">
        <span className="shrink-0 text-xs text-muted">{name}</span>
        {po ? (
          <PoPill
            number={po.number}
            muted={muted}
            href={open ? `${base}/${po.id}` : undefined}
            onNavigate={open ? () => open(po.id) : undefined}
          />
        ) : (
          <span className="text-xs font-medium text-warning">
            {t('eqUnitNoPo')}
          </span>
        )}
      </div>
    )
  return (
    <Card className="min-w-0 p-3">
      <h2 className="text-[13px] font-semibold">{t('eqUnitVisitOrders')}</h2>
      <p className="mb-1 text-[11px] text-muted">
        {t('eqUnitVisitOrdersHint')}
      </p>
      {orders.failed ? (
        <ErrorState
          className="p-2"
          description={t('eqUnitOrdersFailed')}
          onRetry={data.retryOrders}
        />
      ) : (
        <>
          {line(t('eqUnitSupplierPo'), orders.supplier, '/purchasing', onOpenPo, false)}
          {line(t('eqUnitClientPo'), orders.client, '/sales', onOpenClientPo, true)}
        </>
      )}
    </Card>
  )
}

/** «نظرة عامة»: where the unit is, its year, its latest moves, its documents. */
export function UnitOverview({
  data,
  status,
  documents,
  onRetryDocuments,
  onOpenDocuments,
  onOpenMovements,
  onSelectMovement,
  onOpenPo,
  onOpenClientPo,
}: {
  data: UnitActivity
  status: string | null | undefined
  /** null: no documents tiles (no permission, or a unit of «مالك اخر»). */
  documents: UnitDocumentsRead | null
  onRetryDocuments: () => void
  onOpenDocuments: () => void
  onOpenMovements: (visitKey?: string) => void
  onSelectMovement?: (id: string) => void
  onOpenPo?: (id: string) => void
  onOpenClientPo?: (id: string) => void
}) {
  return (
    <div className="min-w-0 space-y-3">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Hero data={data} status={status} />
        <Usage data={data} />
      </div>

      {/* Owner 2026-11-29: «خلي النشاط وتحته اخر الحركات وتحتهم المستندات». */}
      <Activity data={data} onSelectVisit={(key) => onOpenMovements(key)} />

      <div
        className={cn(
          'grid grid-cols-1 gap-3',
          data.orders && 'md:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]',
        )}
      >
        <RecentMoves
          data={data}
          onViewAll={() => onOpenMovements()}
          onSelectMovement={onSelectMovement}
        />
        <Orders
          data={data}
          onOpenPo={onOpenPo}
          onOpenClientPo={onOpenClientPo}
        />
      </div>

      {documents && (
        <DocumentTiles
          read={documents}
          onRetry={onRetryDocuments}
          onOpen={onOpenDocuments}
        />
      )}
    </div>
  )
}
