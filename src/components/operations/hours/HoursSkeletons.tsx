import { Skeleton, cn } from '@/components/ui'
import {
  HOURS_COLS,
  HOURS_ROW_CONTAINER,
  HoursUnitsHead,
} from './HoursUnitRow'

/**
 * The loading pictures of the hours hub (owner 2026-12-07, «skeleton
 * loading»): each one in the shape of what replaces it, never a spinner, an
 * empty box or an empty-state text while the data loads.
 */

/** A bar straight on the page background. The shared `Skeleton` is drawn on
 *  `--surface`, the colour of `<main>`, so outside a card it would not show;
 *  this one uses the hover surface like `RouteFallback`'s bars. */
export function PageBar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn('animate-pulse rounded bg-surface-hover', className)}
    />
  )
}

/** One project of the side list: name, company, the line and the bar. */
function ProjectItemSkeleton() {
  return (
    <div className="flex flex-col gap-2 p-2.5">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1.5">
          <Skeleton variant="text" className="w-40" />
          <Skeleton variant="text" className="h-3 w-24" />
        </div>
        <Skeleton variant="text" className="h-3 w-20" />
      </div>
      <Skeleton className="h-1.5 w-full rounded-full" />
    </div>
  )
}

/** The groups of the side list while the month loads; `rows` alone draws
 *  that many projects without a group (a search still asking). */
export function HoursProjectsListSkeleton({ rows }: { rows?: number } = {}) {
  if (rows !== undefined)
    return (
      <div aria-hidden="true" className="flex flex-col gap-1">
        {Array.from({ length: rows }, (_, index) => (
          <ProjectItemSkeleton key={index} />
        ))}
      </div>
    )
  return (
    <div aria-hidden="true" className="flex flex-col gap-3">
      {[3, 2].map((count, group) => (
        <div
          key={group}
          className={cn('flex flex-col gap-1', group > 0 && 'border-t pt-3')}
        >
          <Skeleton variant="text" className="h-3 w-24" />
          {Array.from({ length: count }, (_, index) => (
            <ProjectItemSkeleton key={index} />
          ))}
        </div>
      ))}
    </div>
  )
}

/** The phone's project select: its label, the field and the counts line. */
export function HoursProjectPickerSkeleton() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-1.5">
      <PageBar className="h-4 w-16" />
      <PageBar className="h-10 w-full rounded-lg" />
      <PageBar className="h-3 w-52" />
    </div>
  )
}

/** One unit row: the wide row from `xl`, the phone card below it (also the
 *  panel's list while a sort re-reads it). */
export function UnitRowSkeleton() {
  return (
    <div
      className={cn(
        'rounded-xl border bg-bg px-[14px] py-3',
        HOURS_ROW_CONTAINER,
      )}
    >
      <div className="hidden items-start gap-3 xl:flex">
        <div className="flex min-w-[140px] flex-1 flex-col gap-1.5">
          <Skeleton variant="text" className="h-4 w-20" />
          <Skeleton variant="text" className="h-3 w-32" />
          <Skeleton className="h-7 w-24 rounded-full" />
        </div>
        <div className={cn('flex flex-col gap-[3px]', HOURS_COLS.figure)}>
          <Skeleton className="h-7 w-full rounded-md" />
          <Skeleton variant="text" className="h-2.5 w-8" />
        </div>
        <div className={cn('flex flex-col gap-[3px]', HOURS_COLS.figure)}>
          <Skeleton className="h-7 w-full rounded-md" />
          <Skeleton variant="text" className="h-2.5 w-12" />
        </div>
        <span className="w-2 shrink-0" aria-hidden="true" />
        <div className={cn('flex flex-col gap-1', HOURS_COLS.due)}>
          <Skeleton variant="text" className="w-20" />
          <Skeleton variant="text" className="h-2.5 w-24" />
        </div>
        <div className={cn('flex flex-col', HOURS_COLS.state)}>
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
        <div className={HOURS_COLS.menu}>
          <Skeleton className="h-7 w-7 rounded-md" />
        </div>
      </div>
      <div className="flex flex-col gap-3 xl:hidden">
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-1.5">
            <Skeleton variant="text" className="h-4 w-20" />
            <Skeleton variant="text" className="h-3 w-36" />
          </div>
          <Skeleton className="h-7 w-20 rounded-full" />
        </div>
        <div className="grid grid-cols-2 gap-3">
          {[0, 1].map((index) => (
            <div key={index} className="flex flex-col gap-[3px]">
              <Skeleton variant="text" className="h-3 w-12" />
              <Skeleton className="h-10 w-full rounded-md" />
            </div>
          ))}
        </div>
        <div className="flex items-start justify-between gap-3 border-t pt-3">
          <Skeleton variant="text" className="w-24" />
          <Skeleton className="h-5 w-24 rounded-full" />
        </div>
      </div>
    </div>
  )
}

/** The project panel while its units load (also on a change of project or
 *  month): the head, the standard hours, the bar and the unit rows. */
export function HoursProjectPanelSkeleton() {
  return (
    <div
      aria-busy="true"
      className="flex flex-col gap-4 rounded-xl border bg-bg p-4 lg:max-h-full lg:overflow-hidden"
    >
      <div aria-hidden="true" className="flex flex-col gap-1.5">
        <Skeleton variant="text" className="h-3 w-32" />
        <Skeleton variant="text" className="h-5 w-56" />
        <Skeleton variant="text" className="h-3 w-28" />
      </div>
      <div aria-hidden="true" className="flex items-center gap-2">
        <Skeleton variant="text" className="h-3 w-28" />
        <Skeleton className="h-10 w-[60px] rounded-md md:h-7" />
        <Skeleton variant="text" className="h-3 w-32" />
      </div>
      <div aria-hidden="true" className="hidden flex-col gap-2 md:flex">
        <Skeleton className="h-2 w-full rounded-full" />
        <Skeleton variant="text" className="h-3 w-72" />
      </div>
      <div aria-hidden="true" className="flex flex-col gap-2">
        <HoursUnitsHead />
        {Array.from({ length: 5 }, (_, index) => (
          <UnitRowSkeleton key={index} />
        ))}
      </div>
    </div>
  )
}

/** «يحتاج انتباهك» while the month loads: the title and two lines. */
export function HoursAttentionSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex flex-col gap-2 rounded-xl border bg-bg px-4 py-3"
    >
      <Skeleton variant="text" className="w-24" />
      <Skeleton variant="text" className="h-3 w-full max-w-xl" />
      <Skeleton variant="text" className="h-3 w-2/3 max-w-md" />
    </div>
  )
}
