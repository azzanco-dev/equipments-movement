import {
  Fragment,
  useCallback,
  useId,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'
import {
  AlertCircle,
  ArrowDown,
  ArrowUp,
  ChevronsUpDown,
  Minus,
  Plus,
} from 'lucide-react'
import { useI18n } from '@/i18n/I18nContext'
import { AppLink, isPlainLeftClick, openInNewTab } from './AppLink'
import { cn } from './cn'

export type DataTableSortDirection = 'asc' | 'desc'
export type DataTableSize = 'sm' | 'md' | 'lg'
export type DataTableAlign = 'start' | 'center' | 'end'

export interface DataTableSort {
  key: string
  direction: DataTableSortDirection
}

export interface DataTableColumn<Row> {
  /** Matches the server sort key used by the list config. */
  key: string
  header: ReactNode
  cell: (row: Row) => ReactNode
  /** Shows the sort control in the header; sorting itself stays server-side. */
  sortable?: boolean
  align?: DataTableAlign
  /** Any CSS width, for example '8rem' or '20%'. */
  width?: string
  /** Extra classes for the body cells of this column. */
  className?: string
  /** Extra classes for the header cell of this column. */
  headerClassName?: string
  /** Hides the column below this breakpoint to keep narrow screens readable. */
  hideBelow?: 'sm' | 'md' | 'lg'
  /** Accessible name for the sort button when `header` is not plain text. */
  sortLabel?: string
}

export interface DataTableProps<Row> {
  columns: DataTableColumn<Row>[]
  rows: Row[]
  /** Stable React key per row. */
  rowKey: (row: Row) => string | number
  /** Makes rows clickable with Enter/Space keyboard access. */
  onRowClick?: (row: Row) => void
  /**
   * The page a clickable row opens, as an app path (owner 2026-10-25, «click
   * يمين … new tab او ctrl»). With it, Ctrl / Cmd / Shift and middle clicks
   * on the row open that page in a new tab, and the `rowLinkColumn` cell is a
   * real link, so right click › open in new tab works there. A plain click
   * still calls `onRowClick`. Ignored without `onRowClick`.
   */
  rowHref?: (row: Row) => string | null | undefined
  /** The column whose cell holds the row's link; the first one by default.
   *  Its cell must hold no control of its own (a link cannot nest one). */
  rowLinkColumn?: string
  /** Current sort, owned by the caller (URL state in the list system). */
  sort?: DataTableSort | null
  /** Called with the requested key and direction; the caller refetches. */
  onSortChange?: (key: string, direction: DataTableSortDirection) => void
  /** Replaces the body with skeleton rows. */
  loading?: boolean
  loadingRows?: number
  /** Truthy renders the error state; `true` uses the default message. */
  error?: ReactNode
  /** Shown when there are no rows and no error. */
  empty?: ReactNode
  size?: DataTableSize
  /** Accessible table name, announced by screen readers. */
  caption?: string
  /** Keeps the header visible while the body scrolls. */
  stickyHeader?: boolean
  /** Enables vertical scrolling inside the table container. */
  maxHeight?: string
  className?: string
  rowClassName?: (row: Row) => string | undefined
  /**
   * Text size of the body cells in place of the size's own (14 px for md),
   * e.g. `text-[13px]` (the supplier PO list, owner 2026-10-24). It REPLACES
   * the size's text class: an arbitrary size sorts before `text-sm` in the
   * CSS, so set next to it, it would lose.
   */
  cellTextClassName?: string
  /** Extra classes for every body cell, e.g. vertical padding (the supplier
   *  PO list, owner 2026-10-24). The size's row height stays the minimum. */
  cellClassName?: string
  /**
   * Expandable rows (owner 2026-10-24, the supplier PO list): a click (or
   * Enter / Space) anywhere on a row opens a full-width panel under it with
   * `render(row)`, and again closes it; one row is open at a time, and a
   * plus / minus at the row's start shows the state. The row then no longer calls
   * `onRowClick`; a screen puts its own link or button in a cell (nested
   * controls never toggle the row). `render` runs only for the open row, so a
   * panel that loads its own data loads it on demand. `defaultOpenKey` opens
   * that row on mount (the home's «التوفر حسب التصنيف» opens the category
   * pressed in its card); remount the table to open another.
   */
  expandable?: {
    render: (row: Row) => ReactNode
    defaultOpenKey?: string | number | null
  }
}

const sizes: Record<
  DataTableSize,
  { header: string; row: string; cell: string }
> = {
  // Approved control height (2026-09-16): 40 px on mobile, 36 px from md.
  md: { header: 'h-10 md:h-9', row: 'h-11 md:h-10', cell: 'px-3 text-sm' },
  // Matches the 28 px toolbar/table controls.
  sm: { header: 'h-7', row: 'h-7', cell: 'px-2.5 text-[13px]' },
  // Owner feedback (2026-09-19): taller 44 px rows for home-page tables.
  lg: { header: 'h-11', row: 'h-11', cell: 'px-3 text-sm' },
}

const alignText: Record<DataTableAlign, string> = {
  start: 'text-start',
  center: 'text-center',
  end: 'text-end',
}

const alignFlex: Record<DataTableAlign, string> = {
  start: 'justify-start',
  center: 'justify-center',
  end: 'justify-end',
}

// Full class names so Tailwind keeps them in the build.
const hideBelowClass = {
  sm: 'hidden sm:table-cell',
  md: 'hidden md:table-cell',
  lg: 'hidden lg:table-cell',
} as const

// Fractions of the cell, not fixed rem widths: a fixed width (e.g. `w-28`,
// 7rem) forces that much intrinsic column width even for a narrow column
// (badge, duration), which on mobile can push the auto-layout table (and, if
// an ancestor lacks `min-w-0`, the page itself) wider than the real header or
// row content ever would (owner report, phone video, 2026-09-22). A fraction
// resolves against the column's own auto width instead of dictating one.
const skeletonWidths = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-1/2']

/** Elements that handle their own click inside a clickable row. */
const interactiveSelector = 'a,button,input,select,textarea,[role="button"]'

// A click inside a nested control (row action button, checkbox, link) must not
// also open the row. The row itself carries role="button", so the match has to
// stop at the row: without that guard every row click matched the row and was
// swallowed (owner report 2026-09-19: rows in equipment, drivers and workshop
// lists did not open).
function hitsNestedControl(target: EventTarget | null, row: HTMLElement) {
  const hit = (target as HTMLElement | null)?.closest(interactiveSelector)
  return Boolean(hit && hit !== row)
}

/**
 * Mouse drag-to-scroll (owner request 2026-09-30): a wide table scrolls
 * sideways by dragging it, so nobody has to hunt for the scrollbar at the
 * bottom of a long page. The native scrollbar stays; touch and pen keep their
 * native scrolling because only `pointerType === 'mouse'` is handled.
 */
export const DRAG_SCROLL_THRESHOLD = 6

/** Controls (and text inputs) a drag must never start on. Rows are excluded:
 *  a clickable row carries role="button" but is exactly where a drag starts. */
const dragScrollIgnoreSelector =
  'a,button,input,select,textarea,label,summary,[contenteditable="true"],[role="button"]:not(tr),[role="link"],[role="checkbox"],[role="switch"],[role="menuitem"],[role="option"],[data-no-drag-scroll]'

export interface DragScrollStart {
  pointerType: string
  button: number
  /** `detail` of the pointer event: 2+ is a double/triple click (selecting). */
  detail: number
  /** Alt, Shift, Ctrl or Meta held: the user is selecting, not dragging. */
  modifier: boolean
  /** The pointer went down on (or inside) an interactive element. */
  onControl: boolean
  /** The content is wider than the wrapper, so there is something to scroll. */
  overflowing: boolean
}

/** Whether a pointer-down may become a drag-to-scroll gesture. */
export function canStartDragScroll(start: DragScrollStart): boolean {
  return (
    start.pointerType === 'mouse' &&
    start.button === 0 &&
    start.detail < 2 &&
    !start.modifier &&
    !start.onControl &&
    start.overflowing
  )
}

/**
 * Classifies a pending gesture by how far the pointer has moved since
 * pointer-down: under the threshold nothing happens yet (a plain click stays a
 * click), a mostly-vertical move is left to the browser (text selection), and
 * a mostly-horizontal move past the threshold becomes a drag.
 */
export function dragScrollIntent(
  dx: number,
  dy: number,
  threshold = DRAG_SCROLL_THRESHOLD,
): 'pending' | 'drag' | 'cancel' {
  const ax = Math.abs(dx)
  const ay = Math.abs(dy)
  if (ax <= threshold && ay <= threshold) return 'pending'
  return ax >= ay ? 'drag' : 'cancel'
}

interface DragScrollGesture {
  pointerId: number
  x: number
  y: number
  scrollLeft: number
  dragging: boolean
}

function useDragScroll() {
  const gesture = useRef<DragScrollGesture | null>(null)
  // Set when a drag ends so the click that follows the pointer-up (on the row
  // under the cursor) is swallowed instead of opening that row.
  const suppressClick = useRef(false)
  const [dragging, setDragging] = useState(false)

  const end = useCallback((element: HTMLElement, pointerId: number) => {
    const current = gesture.current
    if (!current || current.pointerId !== pointerId) return
    gesture.current = null
    if (!current.dragging) return
    setDragging(false)
    if (element.hasPointerCapture(pointerId))
      element.releasePointerCapture(pointerId)
    suppressClick.current = true
    // A click, when one follows, is dispatched right after pointer-up; if none
    // comes (released outside the table) the flag must not eat a later click.
    window.setTimeout(() => {
      suppressClick.current = false
    }, 0)
  }, [])

  const onPointerDown = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const element = event.currentTarget
    const target = event.target as Element | null
    const allowed = canStartDragScroll({
      pointerType: event.pointerType,
      button: event.button,
      detail: event.detail,
      modifier:
        event.altKey || event.shiftKey || event.ctrlKey || event.metaKey,
      onControl: Boolean(target?.closest?.(dragScrollIgnoreSelector)),
      overflowing: element.scrollWidth > element.clientWidth + 1,
    })
    gesture.current = allowed
      ? {
          pointerId: event.pointerId,
          x: event.clientX,
          y: event.clientY,
          scrollLeft: element.scrollLeft,
          dragging: false,
        }
      : null
  }, [])

  const onPointerMove = useCallback((event: PointerEvent<HTMLDivElement>) => {
    const current = gesture.current
    if (!current || current.pointerId !== event.pointerId) return
    const element = event.currentTarget
    const dx = event.clientX - current.x
    if (!current.dragging) {
      const intent = dragScrollIntent(dx, event.clientY - current.y)
      if (intent === 'pending') return
      if (intent === 'cancel') {
        gesture.current = null
        return
      }
      current.dragging = true
      setDragging(true)
      element.setPointerCapture(event.pointerId)
      // Any selection the browser began before the threshold is dropped.
      window.getSelection()?.removeAllRanges()
    }
    event.preventDefault()
    // Moving the pointer towards the right always reveals what lies to the
    // left: scrollLeft decreases, in LTR (0..max) and RTL (-max..0) alike.
    element.scrollLeft = current.scrollLeft - dx
  }, [])

  const onPointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) =>
      end(event.currentTarget, event.pointerId),
    [end],
  )

  const onClickCapture = useCallback((event: MouseEvent<HTMLDivElement>) => {
    if (!suppressClick.current) return
    suppressClick.current = false
    event.preventDefault()
    event.stopPropagation()
  }, [])

  return {
    dragging,
    handlers: {
      onPointerDown,
      onPointerMove,
      onPointerUp,
      onPointerCancel: onPointerUp,
      onLostPointerCapture: onPointerUp,
      onClickCapture,
    },
  }
}

/**
 * Presentational table for the shared list system. It never sorts or paginates
 * data: `sort` and `onSortChange` are controlled by the caller so ordering
 * stays server-side. Clicking a sortable header sorts ascending, clicking the
 * active header toggles descending, and the next click returns to ascending.
 */
export function DataTable<Row>({
  columns,
  rows,
  rowKey,
  onRowClick,
  rowHref,
  rowLinkColumn,
  sort,
  onSortChange,
  loading = false,
  loadingRows = 5,
  error,
  empty,
  size = 'md',
  caption,
  stickyHeader = true,
  maxHeight,
  className,
  rowClassName,
  cellTextClassName,
  cellClassName,
  expandable,
}: DataTableProps<Row>) {
  const { t } = useI18n()
  const dragScroll = useDragScroll()
  const panelIdPrefix = useId()
  const [expandedKey, setExpandedKey] = useState<string | number | null>(
    expandable?.defaultOpenKey ?? null,
  )
  // The plus / minus column sits before the data columns.
  const spanAll = columns.length + (expandable ? 1 : 0)
  const chevronCell = 'w-8 pe-0 ps-3 text-fg'
  const density = sizes[size]
  const bodyCell = cellTextClassName
    ? cn(
        density.cell
          .split(' ')
          .filter((name) => !name.startsWith('text-'))
          .join(' '),
        cellTextClassName,
      )
    : density.cell
  const hasError = error !== undefined && error !== null && error !== false
  // While a refetch (sort, page, filter) is in flight the current rows stay on
  // screen, dimmed, so column widths do not jump between skeleton and data.
  // The skeleton only appears when there is nothing to show yet.
  const showSkeleton = loading && rows.length === 0
  const refreshing = loading && rows.length > 0
  const isEmpty = !loading && !hasError && rows.length === 0

  const handleSort = (column: DataTableColumn<Row>) => {
    if (!onSortChange) return
    const active = sort?.key === column.key
    onSortChange(
      column.key,
      active && sort?.direction === 'asc' ? 'desc' : 'asc',
    )
  }

  const hrefOf = (row: Row) =>
    !expandable && onRowClick ? (rowHref?.(row) ?? null) : null
  const linkColumn = rowLinkColumn ?? columns[0]?.key

  const rowInteraction = (row: Row, key: string | number, panelId: string) => {
    const href = hrefOf(row)
    const activate = expandable
      ? () => setExpandedKey((current) => (current === key ? null : key))
      : onRowClick
        ? () => onRowClick(row)
        : null
    if (!activate) return {}
    const open = expandable ? expandedKey === key : undefined
    return {
      tabIndex: 0,
      role: 'button' as const,
      'aria-expanded': open,
      'aria-controls': open ? panelId : undefined,
      onClick: (event: MouseEvent<HTMLTableRowElement>) => {
        if (hitsNestedControl(event.target, event.currentTarget)) return
        if (href && !isPlainLeftClick(event)) {
          openInNewTab(href)
          return
        }
        activate()
      },
      // The middle button: a new tab, as on a link (the link cell opens it
      // natively, so it is skipped here). No autoscroll on mouse down.
      ...(href && {
        onMouseDown: (event: MouseEvent<HTMLTableRowElement>) => {
          if (event.button === 1) event.preventDefault()
        },
        onAuxClick: (event: MouseEvent<HTMLTableRowElement>) => {
          if (event.button !== 1) return
          if (hitsNestedControl(event.target, event.currentTarget)) return
          event.preventDefault()
          openInNewTab(href)
        },
      }),
      onKeyDown: (event: KeyboardEvent<HTMLTableRowElement>) => {
        if (event.key !== 'Enter' && event.key !== ' ') return
        if (hitsNestedControl(event.target, event.currentTarget)) return
        event.preventDefault()
        activate()
      },
    }
  }

  return (
    <div
      className={cn(
        // `min-w-0` + `max-w-full`: this wrapper is where horizontal scroll
        // must stay contained. The table inside may render wider than the
        // wrapper (that scrolls, by design), but the wrapper itself must
        // never force an ancestor (e.g. a flex/grid item that defaults to
        // `min-width: auto`) to grow past the viewport.
        'w-full min-w-0 max-w-full overflow-x-auto rounded-xl border bg-bg',
        maxHeight && 'overflow-y-auto',
        // While dragging: no text selection, and a grabbing cursor over the
        // rows' pointer cursor.
        dragScroll.dragging &&
          'cursor-grabbing select-none [&_*]:cursor-grabbing',
        className,
      )}
      style={maxHeight ? { maxHeight } : undefined}
      {...dragScroll.handlers}
    >
      <table
        className="w-full border-collapse text-start"
        aria-busy={loading || undefined}
      >
        {caption && <caption className="sr-only">{caption}</caption>}
        <thead
          className={cn('bg-surface', stickyHeader && 'sticky top-0 z-10')}
        >
          <tr className="border-b">
            {expandable && (
              <th scope="col" className={cn(chevronCell, density.header)}>
                <span className="sr-only">{t('dataTableExpandColumn')}</span>
              </th>
            )}
            {columns.map((column) => {
              const align = column.align ?? 'start'
              const active = sort?.key === column.key
              const label =
                column.sortLabel ??
                (typeof column.header === 'string' ? column.header : column.key)
              const nextAscending = !active || sort?.direction === 'desc'
              const sortable = Boolean(column.sortable && onSortChange)
              return (
                <th
                  key={column.key}
                  scope="col"
                  style={column.width ? { width: column.width } : undefined}
                  aria-sort={
                    column.sortable
                      ? active
                        ? sort?.direction === 'desc'
                          ? 'descending'
                          : 'ascending'
                        : 'none'
                      : undefined
                  }
                  className={cn(
                    'whitespace-nowrap text-xs font-medium',
                    density.header,
                    alignText[align],
                    active ? 'text-fg' : 'text-muted',
                    sortable ? 'p-0' : density.cell,
                    sortable && 'text-xs',
                    column.hideBelow && hideBelowClass[column.hideBelow],
                    column.headerClassName,
                  )}
                >
                  {sortable ? (
                    <button
                      type="button"
                      onClick={() => handleSort(column)}
                      aria-label={`${label}: ${t(nextAscending ? 'sortAscending' : 'sortDescending')}`}
                      title={t(
                        nextAscending ? 'sortAscending' : 'sortDescending',
                      )}
                      className={cn(
                        'group/sort inline-flex w-full items-center gap-1.5 transition-colors hover:bg-surface-hover hover:text-fg',
                        density.header,
                        density.cell,
                        'text-xs',
                        alignFlex[align],
                      )}
                    >
                      <span className="truncate-safe">{column.header}</span>
                      <SortIndicator
                        active={active}
                        direction={sort?.direction ?? 'asc'}
                      />
                    </button>
                  ) : (
                    column.header
                  )}
                </th>
              )
            })}
          </tr>
        </thead>
        <tbody>
          {showSkeleton &&
            Array.from({ length: Math.max(1, loadingRows) }).map((_, index) => (
              <tr key={`skeleton-${index}`} className="border-b last:border-0">
                {expandable && <td className={cn(chevronCell, density.row)} />}
                {columns.map((column, columnIndex) => (
                  <td
                    key={column.key}
                    className={cn(
                      density.row,
                      bodyCell,
                      column.hideBelow && hideBelowClass[column.hideBelow],
                    )}
                  >
                    <span
                      className={cn(
                        'block h-3 max-w-full animate-pulse rounded bg-surface-hover',
                        skeletonWidths[columnIndex % skeletonWidths.length],
                      )}
                    />
                    <span className="sr-only">{t('loading')}</span>
                  </td>
                ))}
              </tr>
            ))}

          {hasError && (
            <tr>
              <td colSpan={spanAll} className="p-0">
                <div
                  role="alert"
                  className="flex items-start gap-2.5 border-s-4 border-danger bg-danger-soft px-4 py-5 text-sm font-medium text-danger"
                >
                  <AlertCircle
                    size={18}
                    aria-hidden="true"
                    className="mt-0.5 shrink-0"
                  />
                  <span>{error === true ? t('dataLoadError') : error}</span>
                </div>
              </td>
            </tr>
          )}

          {isEmpty && (
            <tr>
              <td
                colSpan={spanAll}
                className="px-4 py-10 text-center text-sm text-muted"
              >
                {empty ?? t('noResults')}
              </td>
            </tr>
          )}

          {!showSkeleton &&
            !hasError &&
            rows.map((row) => {
              const key = rowKey(row)
              const panelId = `${panelIdPrefix}-${key}`
              const open = Boolean(expandable) && expandedKey === key
              return (
                <Fragment key={key}>
                  <tr
                    {...rowInteraction(row, key, panelId)}
                    className={cn(
                      'border-b transition-colors last:border-0 hover:bg-surface-hover',
                      refreshing && 'pointer-events-none opacity-60',
                      (onRowClick || expandable) &&
                        'cursor-pointer focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring',
                      open && 'bg-surface',
                      rowClassName?.(row),
                    )}
                  >
                    {expandable && (
                      <td
                        className={cn(chevronCell, density.row, cellClassName)}
                      >
                        {/* Owner 2026-10-24: + closed, − open. */}
                        {open ? (
                          <Minus
                            size={12}
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        ) : (
                          <Plus
                            size={12}
                            strokeWidth={1.5}
                            aria-hidden="true"
                          />
                        )}
                      </td>
                    )}
                    {columns.map((column) => {
                      const href =
                        column.key === linkColumn ? hrefOf(row) : null
                      return (
                        <td
                          key={column.key}
                          className={cn(
                            'whitespace-nowrap tabular-nums',
                            density.row,
                            bodyCell,
                            cellClassName,
                            alignText[column.align ?? 'start'],
                            column.hideBelow &&
                              hideBelowClass[column.hideBelow],
                            column.className,
                          )}
                        >
                          {href ? (
                            // `contents`: the cell keeps its own layout; the
                            // row keeps the keyboard focus.
                            <AppLink
                              href={href}
                              tabIndex={-1}
                              className="contents"
                              onNavigate={() => onRowClick?.(row)}
                            >
                              {column.cell(row)}
                            </AppLink>
                          ) : (
                            column.cell(row)
                          )}
                        </td>
                      )
                    })}
                  </tr>
                  {open && expandable && (
                    <tr
                      id={panelId}
                      className="border-b bg-surface last:border-0"
                    >
                      <td colSpan={spanAll} className="p-0">
                        {expandable.render(row)}
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
        </tbody>
      </table>
    </div>
  )
}

/** Arrow for the active column; the other sortable columns always show a muted
 *  up/down hint (owner decision 2026-09-17) that brightens on hover/focus. */
function SortIndicator({
  active,
  direction,
}: {
  active: boolean
  direction: DataTableSortDirection
}) {
  if (!active)
    return (
      <ChevronsUpDown
        size={13}
        aria-hidden="true"
        className="shrink-0 text-muted opacity-70 transition-opacity group-hover/sort:opacity-100 group-focus-visible/sort:opacity-100"
      />
    )
  const Icon = direction === 'asc' ? ArrowUp : ArrowDown
  return <Icon size={13} aria-hidden="true" className="shrink-0 text-fg" />
}
