'use client'

import type { ReactNode } from 'react'
import {
  Eye,
  FileText,
  History,
  ImageIcon,
  Pencil,
  Plus,
  ShoppingCart,
  Truck,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { splitPlateForDisplay } from '@/lib/plate'
import { elapsedInWords } from '@/lib/elapsedWords'
import type { InquiryStateKey } from '@/lib/inquiryYear'
import { INQUIRY_STATE_COLORS } from '@/components/inquiry/inquiryStyle'
import { Button, Card, Skeleton, cn } from '@/components/ui'
import type { UnitPageTab } from './unitPage'
import type { AfaqyLastSignal } from './useAfaqyLastSignal'

const TAB_LABELS: Readonly<Record<UnitPageTab, TranslationKey>> = {
  overview: 'eqUnitTabOverview',
  documents: 'eqUnitTabDocuments',
  movements: 'eqUnitTabMovements',
  photos: 'eqUnitTabPhotos',
  purchasing: 'eqUnitTabOrders',
}
const TAB_ICONS: Readonly<Record<UnitPageTab, typeof Eye>> = {
  overview: Eye,
  documents: FileText,
  movements: History,
  photos: ImageIcon,
  purchasing: ShoppingCart,
}

/** The plate as «4821 | K R A», else the chassis, else «بدون لوحة». */
function PlateBox({
  plate,
  chassis,
}: {
  plate: string | null
  chassis: string | null
}) {
  const { t } = useI18n()
  const split = plate ? splitPlateForDisplay(plate) : null
  if (split)
    return (
      <div
        dir="ltr"
        className="flex h-9 items-center justify-center gap-3 rounded-md border bg-bg text-sm font-bold"
      >
        <span className="tabular-nums">{split.digits}</span>
        <span aria-hidden="true" className="h-3.5 w-px bg-border" />
        <span>{split.letters.split('').join(' ')}</span>
      </div>
    )
  const value = plate || chassis
  return (
    <div className="flex h-9 items-center justify-center gap-1.5 rounded-md border bg-bg px-2 text-xs">
      {value ? (
        // The chassis alone, spaced (owner 2026-11-30: no «رقم الشاصي» label,
        // «وسوي لها letter spacing»; Latin text only, so the spacing is safe).
        <bdi dir="ltr" title={value} className="min-w-0 truncate font-bold tracking-[0.12em]">
          {value}
        </bdi>
      ) : (
        <span className="text-placeholder">{t('eqUnitNoPlate')}</span>
      )}
    </div>
  )
}

/** The unit's card at the top of the profile column. */
export function UnitProfileCard({
  code,
  type,
  colorKey,
  badges,
  plate,
  chassis,
  onEdit,
  onUpload,
  coverUrl,
  onOpenCover,
}: {
  code: string
  type: string | null
  colorKey: InquiryStateKey
  badges: ReactNode
  plate: string | null
  chassis: string | null
  /** «تعديل», for equipment.edit only. */
  onEdit?: () => void
  /** «رفع مستند», for equipment.documents.manage on a unit that takes them. */
  onUpload?: () => void
  /** The cover photo (0219); without one the state's tile stays. */
  coverUrl?: string | null
  /** Opens the «الصور» tab. */
  onOpenCover?: () => void
}) {
  const { t } = useI18n()
  const colors = INQUIRY_STATE_COLORS[colorKey]
  return (
    <Card className="space-y-2.5 p-3">
      {coverUrl ? (
        // The cover photo (owner 2026-11-29, approved in Figma) in place of
        // the state's tile; a click opens the «الصور» tab.
        <button
          type="button"
          onClick={onOpenCover}
          aria-label={t('eqPhotoCover')}
          className="block aspect-[16/10] w-full overflow-hidden rounded-lg bg-surface-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <img src={coverUrl} alt="" className="h-full w-full object-cover" />
        </button>
      ) : (
        <div
          aria-hidden="true"
          className="hidden h-14 items-center justify-center rounded-lg lg:flex"
          style={{ backgroundColor: colors.fill, color: colors.stroke }}
        >
          <Truck size={26} />
        </div>
      )}
      <div className="space-y-1 text-center">
        {/* The code is an identifier: the body face, not the title's serif. */}
        <h1
          className="text-xl font-bold leading-tight"
          style={{ fontFamily: 'var(--font-primary)' }}
        >
          <bdi dir="ltr">{code}</bdi>
        </h1>
        <p className="text-xs text-muted">
          <bdi>{type || '—'}</bdi>
        </p>
        <div className="flex flex-wrap justify-center gap-1.5">{badges}</div>
      </div>
      <PlateBox plate={plate} chassis={chassis} />
      {(onEdit || onUpload) && (
        <div className="flex flex-wrap justify-center gap-2">
          {onEdit && (
            <Button
              size="sm"
              variant="outline"
              icon={<Pencil size={13} aria-hidden="true" />}
              onClick={onEdit}
            >
              {t('eqUnitEdit')}
            </Button>
          )}
          {onUpload && (
            <Button
              size="sm"
              variant="primary"
              icon={<Plus size={14} aria-hidden="true" />}
              onClick={onUpload}
            >
              {t('eqUnitUpload')}
            </Button>
          )}
        </div>
      )}
    </Card>
  )
}

/** The tabs: a column beside the content from lg, a row above it on a phone. */
export function UnitTabsNav({
  label,
  tabs,
  active,
  onSelect,
  documentsAttention,
}: {
  label: string
  tabs: readonly UnitPageTab[]
  active: UnitPageTab
  onSelect: (tab: UnitPageTab) => void
  /** The red count on «المستندات» (expired + missing); hidden at 0. */
  documentsAttention: number
}) {
  const { t } = useI18n()
  return (
    <nav
      aria-label={label}
      className="flex gap-1 overflow-x-auto rounded-xl border bg-bg p-1 lg:flex-col lg:gap-0.5 lg:overflow-visible"
    >
      {tabs.map((tab) => {
        const Icon = TAB_ICONS[tab]
        const selected = tab === active
        return (
          <button
            key={tab}
            type="button"
            aria-current={selected ? 'page' : undefined}
            onClick={() => onSelect(tab)}
            className={cn(
              'flex h-10 shrink-0 items-center gap-2 whitespace-nowrap rounded-lg px-2.5 text-[13px] md:h-9 lg:w-full',
              selected
                ? 'bg-primary font-medium text-primary-contrast'
                : 'text-fg hover:bg-surface-hover',
            )}
          >
            <Icon
              size={14}
              aria-hidden="true"
              className={selected ? undefined : 'text-muted'}
            />
            <span className="flex-1 text-start">{t(TAB_LABELS[tab])}</span>
            {tab === 'documents' && documentsAttention > 0 && (
              <span
                className="inline-flex h-5 min-w-5 items-center justify-center rounded-md bg-danger-soft px-1.5 text-[11px] font-semibold tabular-nums text-danger"
                aria-label={t('eqUnitDocsAttention').replace(
                  '{count}',
                  String(documentsAttention),
                )}
              >
                {documentsAttention}
              </span>
            )}
          </button>
        )
      })}
    </nav>
  )
}

export interface UnitFact {
  key: string
  label: string
  value: ReactNode
  ltr?: boolean
}

/** «البيانات»: the unit's facts, a dash for an empty one. */
export function UnitFactsCard({
  facts,
  footer,
}: {
  facts: readonly UnitFact[]
  footer?: ReactNode
}) {
  const { t } = useI18n()
  return (
    <Card className="min-w-0 self-start p-3">
      <h2 className="mb-1 text-[13px] font-semibold">{t('eqUnitFacts')}</h2>
      <dl>
        {facts.map((fact) => (
          <div
            key={fact.key}
            className="flex items-center justify-between gap-3 py-1"
          >
            <dt className="shrink-0 text-[11px] text-muted">{fact.label}</dt>
            <dd className="min-w-0 break-all text-end text-xs font-medium">
              {fact.value === null ||
              fact.value === undefined ||
              fact.value === '' ? (
                <span className="text-placeholder">—</span>
              ) : fact.ltr ? (
                <bdi dir="ltr">{fact.value}</bdi>
              ) : (
                fact.value
              )}
            </dd>
          </div>
        ))}
      </dl>
      {footer}
    </Card>
  )
}

/** The value of «اخر اشارة من افاقي» («قبل 12 دقيقة»). */
export function AfaqySignalValue({ signal }: { signal: AfaqyLastSignal }) {
  const { t, lang } = useI18n()
  if (signal.kind === 'loading')
    return <Skeleton variant="text" className="ms-auto w-16" />
  if (signal.kind === 'error')
    return <span className="text-danger">{t('eqUnitLastSignalFailed')}</span>
  if (signal.kind !== 'ok' || !signal.at)
    return <span className="text-placeholder">—</span>
  const words = elapsedInWords(signal.at, lang)
  return words ? (
    <>{t('eqUnitLastSignalAgo').replace('{time}', words)}</>
  ) : (
    <span className="text-placeholder">—</span>
  )
}
