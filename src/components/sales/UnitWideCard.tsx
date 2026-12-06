import type { MouseEvent, ReactNode } from 'react'
import { PlateOrChassis } from '@/components/sales/UnitIdentityCell'
import { PoPill } from '@/components/sales/PoPill'
import {
  AppLink,
  Badge,
  Skeleton,
  cn,
  isPlainLeftClick,
  openInNewTab,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'

/** A PO number on the card: a real link when the shell opens its page. */
export interface UnitWideCardPo {
  number: string
  href?: string
  onNavigate?: () => void
}

export interface UnitWideCardProps {
  /** The card page: the card's ONE real link (the identity block). */
  href: string
  /** A plain click on the identity or on the card's free area. */
  onOpen: () => void
  unit: {
    code: string | null
    type: string | null
    plate: string | null
    chassis: string | null
  }
  /** «الشركة · المشروع», already in the interface language. */
  place: string | null
  /** Where the visit stands; `null` = not known to the reader (no badge). */
  visit: 'inside' | 'exited' | null
  entryAt: string | null
  exitAt: string | null
  /** The supplier's name, «مملوكة» or the owner class. */
  supplierName: string
  /** The supplier PO; `null` with `owned` false reads «بدون». */
  supplierPo: UnitWideCardPo | null
  /** An Al-Azani unit: a missing supplier PO is not a gap. */
  owned?: boolean
  /** The rental contract (the client PO); `null` = «بدون عقد تاجير».
   *  `closed` = its latest contract is closed (the muted pill). */
  contract: (UnitWideCardPo & { closed?: boolean }) | null
  /** Slot beside the contract line (the next stage: «ربط بعقد تاجير»). */
  contractAction?: ReactNode
  /** Slot at the start of the card (the next stage: the selection box). */
  selection?: ReactNode
  /** The card as chosen by that selection. */
  selected?: boolean
  /** Slot at the end of the card: a quiet fact here, the money and approval
   *  block on the rental contracts page. */
  end?: ReactNode
}

/** The widths the card and its header row share. */
const IDENTITY_COLUMN = 'lg:w-[9.5rem] lg:shrink-0'
const CARD_PADDING = 'px-4'

/** Elements that handle their own click inside the clickable card. */
const INTERACTIVE =
  'a,button,input,select,textarea,label,[role="button"],[role="checkbox"],[role="menuitem"]'

const hitsControl = (target: EventTarget | null) =>
  Boolean((target as HTMLElement | null)?.closest(INTERACTIVE))

/**
 * The WIDE CARD of a unit in the rental cycle (owner 2026-12-06, the Figma
 * frame «كروت المعدات / القائمة»): the link between the visit, the supplier
 * PO and the rental contract. The identity at the start (the bold code, the
 * type, the plate or chassis), then three lines — the place with the visit
 * badge and its days, the supplier with its PO, the rental contract — and
 * whatever the page puts in its slots: `selection` at the start,
 * `contractAction` beside the contract, `end` at the end. The card itself
 * shows NO money. Below `lg` it stacks: identity, place, the lines, `end`.
 *
 * The identity is the card's one real link (right click › new tab); a plain
 * click on the card's free area opens the same page, a Ctrl / Cmd / middle
 * click a new tab, and the pills and any control keep their own click.
 */
export function UnitWideCard({
  href,
  onOpen,
  unit,
  place,
  visit,
  entryAt,
  exitAt,
  supplierName,
  supplierPo,
  owned = false,
  contract,
  contractAction,
  selection,
  selected = false,
  end,
}: UnitWideCardProps) {
  const { t } = useI18n()

  const onCardClick = (event: MouseEvent<HTMLDivElement>) => {
    if (hitsControl(event.target)) return
    // Dragging over a name to copy it is not a click on the card.
    if (window.getSelection()?.toString()) return
    if (!isPlainLeftClick(event)) {
      openInNewTab(href)
      return
    }
    onOpen()
  }
  const onCardAuxClick = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 1 || hitsControl(event.target)) return
    event.preventDefault()
    openInNewTab(href)
  }

  return (
    <div
      onClick={onCardClick}
      onAuxClick={onCardAuxClick}
      data-selected={selected || undefined}
      className={cn(
        'flex cursor-pointer flex-col gap-2.5 rounded-xl border py-3.5 transition-colors lg:flex-row lg:items-center lg:gap-4',
        CARD_PADDING,
        selected ? 'border-fg bg-surface' : 'bg-bg hover:bg-surface',
      )}
    >
      <div className="flex min-w-0 items-start gap-3 lg:contents">
        {selection}
        {/* The identity: the code, then the type and the plate under it; on
            a phone the plate sits beside the code and the type under them. */}
        <AppLink
          href={href}
          onNavigate={onOpen}
          className={cn(
            'group/unit flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5 rounded-sm text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex-none lg:flex-col lg:items-start lg:gap-x-0',
            IDENTITY_COLUMN,
          )}
        >
          <bdi
            dir="ltr"
            className="text-base font-bold leading-5 underline-offset-2 group-hover/unit:underline"
          >
            {unit.code ?? '—'}
          </bdi>
          <span
            className="order-3 min-w-0 max-w-full basis-full truncate-safe text-xs lg:order-none lg:basis-auto"
            title={unit.type ?? ''}
          >
            {unit.type ?? '—'}
          </span>
          <PlateOrChassis plate={unit.plate} chassis={unit.chassis} />
        </AppLink>
      </div>

      {/* The three lines: the place and the visit, the supplier and its PO,
          the rental contract. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        {/* On a phone the place closes the identity, above a thin line. */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b pb-2.5 text-xs text-muted lg:border-b-0 lg:pb-0">
          {/* From lg a long place is cut (its full name in the title) so the
              badge and the days stay on the same line on every card. */}
          <span
            className="min-w-0 max-w-full truncate-safe lg:max-w-[55%]"
            title={place ?? ''}
          >
            {place ?? '—'}
          </span>
          <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
            {visit && (
              <Badge tone={visit === 'inside' ? 'success' : 'neutral'} size="sm">
                {t(visit === 'inside' ? 'siteUnitsInside' : 'siteUnitsExited')}
              </Badge>
            )}
            {entryAt && (
              <span className="whitespace-nowrap">
                {t('opsCardsEntered')}{' '}
                <bdi dir="ltr" className="tabular-nums">
                  {formatDate(entryAt)}
                </bdi>
              </span>
            )}
            {entryAt && exitAt && <span aria-hidden="true">·</span>}
            {exitAt && (
              <span className="whitespace-nowrap">
                {t('siteUnitsExited')}{' '}
                <bdi dir="ltr" className="tabular-nums">
                  {formatDate(exitAt)}
                </bdi>
              </span>
            )}
          </span>
        </div>

        {/* The supplier and contract lines keep a pill's height with or
            without a pill, so every card of the list has the same rows. */}
        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <span
            className="min-w-0 max-w-full truncate-safe text-xs text-muted"
            title={supplierName}
          >
            {supplierName}
          </span>
          {supplierPo ? (
            <PoPill
              number={supplierPo.number}
              href={supplierPo.href}
              onNavigate={supplierPo.onNavigate}
            />
          ) : (
            !owned && (
              <Badge tone="warning" size="sm">
                {t('siteUnitsNoPo')}
              </Badge>
            )
          )}
        </div>

        <div className="flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          {contract ? (
            <>
              <span className="text-xs text-muted">
                {t('opsCardsContract')}
              </span>
              <PoPill
                number={contract.number}
                href={contract.href}
                onNavigate={contract.onNavigate}
                muted={contract.closed}
              />
              {contract.closed && (
                <span className="text-xs text-muted">
                  {t('supplierPoStatusClosed')}
                </span>
              )}
            </>
          ) : (
            <span className="text-xs text-warning">
              {t('opsCardsNoContract')}
            </span>
          )}
          {contractAction}
        </div>
      </div>

      {end}
    </div>
  )
}

/**
 * The small muted row above the cards that names their columns (from `lg`;
 * below it every card names its own lines). `end` is the heading of the
 * cards' `end` slot and must carry the same width; `selection` leaves the
 * room of a selection box at the start.
 */
export function UnitWideCardsHead({
  end,
  selection = false,
}: {
  end?: ReactNode
  selection?: boolean
}) {
  const { t } = useI18n()
  return (
    <div
      aria-hidden="true"
      // One pixel more than the card's padding: the card's border.
      className="hidden items-center gap-4 px-[17px] text-xs text-muted lg:flex"
    >
      {selection && <span className="size-5 shrink-0" />}
      <span className={IDENTITY_COLUMN}>{t('supplierPoEquipmentField')}</span>
      <span className="min-w-0 flex-1">{t('opsCardsHeadDetails')}</span>
      {end}
    </div>
  )
}

/** One fact in a card's `end` slot: its label (named by the header row from
 *  `lg`, so shown on smaller screens only) and its value. */
export function UnitWideCardFact({
  label,
  className,
  children,
}: {
  label: string
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        'flex shrink-0 items-baseline gap-2 text-xs lg:block',
        className,
      )}
    >
      <span className="text-muted lg:sr-only">{label}</span>
      <span className="text-fg lg:text-[13px]">{children}</span>
    </div>
  )
}

/** The loading shape of a wide card. */
export function UnitWideCardSkeleton({ end }: { end?: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2.5 rounded-xl border bg-bg py-3.5 lg:flex-row lg:items-center lg:gap-4',
        CARD_PADDING,
      )}
    >
      <div className={cn('flex flex-col gap-1.5', IDENTITY_COLUMN)}>
        <Skeleton className="h-5 w-16" />
        <Skeleton variant="text" className="w-24" />
        <Skeleton variant="text" className="w-16" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-2.5">
        <Skeleton variant="text" className="w-3/5 max-w-72" />
        <Skeleton className="h-6 w-2/5 max-w-56" />
        <Skeleton className="h-6 w-1/3 max-w-44" />
      </div>
      {end}
    </div>
  )
}
