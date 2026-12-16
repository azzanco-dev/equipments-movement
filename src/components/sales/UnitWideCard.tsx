import type { MouseEvent, ReactNode } from 'react'
import {
  CompanyNumberChip,
  PlateOrChassis,
} from '@/components/sales/UnitIdentityCell'
import { PoPill } from '@/components/sales/PoPill'
import {
  AppLink,
  Badge,
  CopyButton,
  Skeleton,
  cn,
  isPlainLeftClick,
  openInNewTab,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import { MovementNoteMark } from '@/components/movement/MovementNoteMark'
import {
  hasMovementNotes,
  type MovementVisitNotes,
} from '@/lib/movementNotes'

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
    /** «ترقيم الشركة» of the card's entry (0227); a chip after the code. */
    companyNumber?: string | null
  }
  /** 0252: a small badge right after the code (the visits of a card that
   *  holds more than one, «زيارتين»). */
  codeBadge?: ReactNode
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
  /** A copy button after the rental contract's (client PO) number (owner
   *  2026-12-12 on «عقود التاجير»: «اضف زر النسخ لpo المورد و po العميل»,
   *  then «وشيل زر النسخ من po المورد في العقود» — the client PO only). */
  copyContractNumber?: boolean
  /** Slot at the start of the card (the next stage: the selection box). */
  selection?: ReactNode
  /** The card as chosen by that selection. */
  selected?: boolean
  /** Slot at the end of the card: the page's own block (the read-only
   *  money and pricing status on «كروت المعدات»). */
  end?: ReactNode
  /** A badge at the top end of the card on a phone, beside the identity
   *  (below `lg` only: from `lg` the page shows it in its `end` block). */
  badge?: ReactNode
  /** The notes of the visit's entry and exit (owner 2026-12-16): from `lg`
   *  a grey «!» after the date of the movement that has one; below `lg`,
   *  where the dates are hidden, one mark after the unit with both. */
  notes?: MovementVisitNotes | null
}

/** The widths the card and its header row share. */
/** 144 px (the frame's 150 less 6): a 17-character chassis still fits on
 *  one line, a long type is cut with its title; the rest goes to the
 *  details column. */
const IDENTITY_COLUMN = 'lg:w-[9rem] lg:shrink-0'
const CARD_PADDING = 'lg:px-4'

/** The gap between two cards of a list (the frame's 10 px). */
export const UNIT_WIDE_CARDS_GAP = 'space-y-2.5'

/** A line label on a phone («عقد التاجير», «المورد», «الايجار», «الهامش»):
 *  one width for all, so the values after them start on one edge. */
export const UNIT_WIDE_CARD_LABEL =
  'min-w-[4.5rem] shrink-0 whitespace-nowrap lg:min-w-0'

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
 * `contractAction` beside the contract, `end` at the end, `badge` beside the
 * identity on a phone. The card itself prints no money: that is the page's
 * `end`. Below `lg` it stacks: identity, place, the lines, `end`.
 *
 * The identity is the card's one real link (right click › new tab); a plain
 * click on the card's free area opens the same page, a Ctrl / Cmd / middle
 * click a new tab, and the pills and any control keep their own click.
 */
export function UnitWideCard({
  href,
  onOpen,
  unit,
  codeBadge,
  place,
  visit,
  entryAt,
  exitAt,
  supplierName,
  supplierPo,
  owned = false,
  contract,
  contractAction,
  copyContractNumber = false,
  selection,
  selected = false,
  end,
  badge,
  notes,
}: UnitWideCardProps) {
  const { t } = useI18n()
  const noted = hasMovementNotes(notes)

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
        'group/card flex cursor-pointer flex-col gap-2 rounded-xl border p-3 transition-colors lg:flex-row lg:items-center lg:gap-4 lg:py-3.5',
        CARD_PADDING,
        selected ? 'border-fg bg-surface' : 'bg-bg hover:bg-surface',
      )}
    >
      <div className="flex min-w-0 items-start gap-3 lg:contents">
        {selection}
        {/* The identity: the code, then the type and the plate under it; on
            a phone the plate sits beside the code and the type under them.
            With a movement note, below lg (no dates there) the grey mark
            follows the identity's first line; from lg the box is `contents`
            and the marks sit after the dates. */}
        <span
          className={
            noted ? 'flex min-w-0 flex-1 items-start lg:contents' : 'contents'
          }
        >
        <AppLink
          href={href}
          onNavigate={onOpen}
          className={cn(
            'group/unit flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded-sm text-start focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring lg:flex-none lg:flex-col lg:items-start lg:gap-x-0',
            noted ? 'flex-initial' : 'flex-1',
            IDENTITY_COLUMN,
          )}
        >
          {/* Every line of the identity starts on the card's start edge:
              each is a box in the page's direction, the code and the plate
              keep their LTR order inside a `bdi`. */}
          <span className="inline-flex max-w-full items-center gap-1.5 whitespace-nowrap text-start">
            <bdi
              dir="ltr"
              className="text-[15px] font-bold leading-5 underline-offset-2 group-hover/unit:underline lg:text-base"
            >
              {unit.code ?? '—'}
            </bdi>
            <CompanyNumberChip value={unit.companyNumber} />
            {codeBadge}
          </span>
          <span
            className="order-3 min-w-0 max-w-full basis-full truncate-safe text-start text-xs text-muted lg:order-none lg:basis-auto lg:text-fg"
            title={unit.type ?? ''}
          >
            {unit.type ?? '—'}
          </span>
          <PlateOrChassis plate={unit.plate} chassis={unit.chassis} />
        </AppLink>
        {noted && (
          <span className="flex h-5 shrink-0 items-center lg:hidden">
            <MovementNoteMark notes={notes} />
          </span>
        )}
        </span>
        {badge && <span className="shrink-0 lg:hidden">{badge}</span>}
      </div>

      {/* The three lines. From lg (the desktop frame): the place with the
          visit badge and its days, the supplier's name with its PO, the
          rental contract. On a phone (the phone frame): the place alone
          above a thin line, then the rental contract and the supplier PO,
          each after its label. */}
      <div className="flex min-w-0 flex-1 flex-col gap-2 lg:gap-1.5">
        <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 border-b pb-2 text-[13px] lg:border-b-0 lg:pb-0 lg:text-xs lg:text-muted">
          {/* «الشركة · المشروع» is NEVER cut (lead 2026-12-06: the project
              name matters more than one line): it shows in full and wraps
              inside its column. The visit group (badge + days) is kept
              together and moves, whole, to the next line on the start edge
              when the first line has no room for it. */}
          <span className="min-w-0 break-words text-start">
            {place ?? '—'}
          </span>
          <span className="hidden shrink-0 items-center gap-x-1.5 whitespace-nowrap lg:inline-flex">
            {visit && (
              <Badge tone={visit === 'inside' ? 'success' : 'neutral'} size="sm">
                {t(visit === 'inside' ? 'siteUnitsInside' : 'siteUnitsExited')}
              </Badge>
            )}
            {entryAt && (
              <span className="inline-flex items-center">
                <span>
                  {t('opsCardsEntered')}{' '}
                  <bdi dir="ltr" className="tabular-nums">
                    {formatDate(entryAt)}
                  </bdi>
                </span>
                <MovementNoteMark notes={notes} show="entry" />
              </span>
            )}
            {entryAt && exitAt && <span aria-hidden="true">·</span>}
            {exitAt && (
              <span className="inline-flex items-center">
                <span>
                  {t('siteUnitsExited')}{' '}
                  <bdi dir="ltr" className="tabular-nums">
                    {formatDate(exitAt)}
                  </bdi>
                </span>
                <MovementNoteMark notes={notes} show="exit" />
              </span>
            )}
          </span>
        </div>

        {/* The supplier and contract lines keep a pill's height with or
            without a pill, so every card of the list has the same rows. */}
        <div className="order-2 flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 lg:order-none">
          {/* The supplier's name from lg; on a phone the label «المورد», or
              «مملوكة» alone for an owned unit without a PO. */}
          {/* The name is NEVER cut: it wraps inside the column, and the PO
              pill drops to the next line on the start edge without room. */}
          <span className="hidden min-w-0 break-words text-start text-xs text-muted lg:inline">
            {supplierName}
          </span>
          <span
            className={cn(
              'text-xs text-muted lg:hidden',
              !(owned && !supplierPo) && UNIT_WIDE_CARD_LABEL,
            )}
          >
            {owned && !supplierPo ? supplierName : t('supplierPoSupplier')}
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

        <div className="order-1 flex min-h-7 min-w-0 flex-wrap items-center gap-x-2 gap-y-1 lg:order-none">
          {contract ? (
            <>
              <span className={cn('text-xs text-muted', UNIT_WIDE_CARD_LABEL)}>
                {t('opsCardsContract')}
              </span>
              <span className="inline-flex shrink-0 items-center gap-0.5">
                <PoPill
                  number={contract.number}
                  href={contract.href}
                  onNavigate={contract.onNavigate}
                  muted={contract.closed}
                />
                {copyContractNumber && (
                  <CopyButton
                    value={contract.number}
                    what={t('copyWhatClientPo')}
                  />
                )}
              </span>
              {contract.closed && (
                <span className="text-xs text-muted">
                  {t('supplierPoStatusClosed')}
                </span>
              )}
            </>
          ) : (
            <span className="text-xs text-muted lg:text-warning">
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
      <span className="text-[13px] text-fg">{children}</span>
    </div>
  )
}

/** The loading shape of a wide card. */
export function UnitWideCardSkeleton({ end }: { end?: ReactNode }) {
  return (
    <div
      className={cn(
        'flex flex-col gap-2 rounded-xl border bg-bg p-3 lg:flex-row lg:items-center lg:gap-4 lg:py-3.5',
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
