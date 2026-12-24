import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

/**
 * Arrow keys between the fields of a grid-like form, as in a sheet (owner
 * 2026-12-23, «خلي التنقل بين الحقول في اضافة الارصدة والمبالغ بالاسهم يمين
 * يسار فوق تحت»). First the receivables dialogs.
 *
 * Markup: the form's container takes `onKeyDownCapture={gridKeyDownCapture}`;
 * each row of fields carries `data-grid-row`, each field box inside it
 * `data-grid-col="<column>"` (the box around the control, e.g. around its
 * `Field`). Rows go in page order, a row's fields in page order (in RTL the
 * first is the rightmost). Up / Down go to the field of the same column in
 * the row above / below (the nearest by place when that row lacks the
 * column); Right / Left to the neighbouring field on screen; nothing past the
 * first or last row or the ends of a row. Disabled and hidden fields are
 * skipped. The landed field is focused with its text selected.
 *
 * Left alone: a key with Shift, Ctrl, Alt or Meta; a phone (below 768 px);
 * a control whose list or calendar is open (its keys come from the portal,
 * not from a field box, or it says `aria-expanded="true"`); and in a text
 * field an arrow that still moves the caret (`caretLeaves`). Closed, a
 * control's own arrows (a Select opening on Down) give way to the move.
 *
 * The typed date field (`DatePicker allowTyping`, 2026-12-24) opens its
 * calendar by itself on focus, so its `aria-expanded` says nothing about a
 * list the user opened: it is a cell like a text field (`isTypedDateField`).
 * Right / Left move the caret in the date, then leave at its edge; Up / Down
 * go to the row above / below; leaving saves a valid date as Tab does (the
 * field's own blur). Its own ArrowDown into the calendar is Alt+ArrowDown
 * here (a key with Alt is left alone); inside the calendar the arrows move
 * the days (its keys come from the portal).
 */

export type GridArrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

const ARROWS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
])

export function isGridArrow(key: string): key is GridArrow {
  return ARROWS.has(key)
}

/** A place in the grid: the row and the field's place in it. */
export interface GridPlace {
  row: number
  index: number
}

/**
 * Where an arrow goes. `rows` holds the column names of each row's usable
 * fields in page order (empty rows are skipped); `rtl` is the form's
 * direction. Null = stay (an edge).
 */
export function gridTarget(
  rows: readonly (readonly string[])[],
  from: GridPlace,
  key: GridArrow,
  rtl: boolean,
): GridPlace | null {
  const current = rows[from.row]
  if (!current) return null
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    // In RTL the next field is on the left.
    const step = (key === 'ArrowLeft') === rtl ? 1 : -1
    const index = from.index + step
    return index >= 0 && index < current.length ? { row: from.row, index } : null
  }
  const step = key === 'ArrowDown' ? 1 : -1
  const column = current[from.index]
  for (let row = from.row + step; row >= 0 && row < rows.length; row += step) {
    const fields = rows[row]
    if (!fields.length) continue
    const same = fields.indexOf(column)
    return { row, index: same >= 0 ? same : Math.min(from.index, fields.length - 1) }
  }
  return null
}

/** A text field's state for `caretLeaves`. */
export interface CaretState {
  value: string
  start: number
  end: number
  /** A textarea: Up / Down walk its lines first. */
  multiline: boolean
  /** The text's own direction (an amount is LTR inside an RTL form). */
  rtl: boolean
}

/**
 * In a text field, does the arrow leave it? Yes when it is empty or all of
 * it is selected; no while part of it is selected; Left / Right only from
 * the edge the arrow points to on screen (LTR: Left at the start; RTL: Left
 * at the end); Up / Down at once in one line, from the first / last line of
 * a textarea.
 */
export function caretLeaves(key: GridArrow, caret: CaretState): boolean {
  const { value, start, end } = caret
  if (!value.length || (start === 0 && end === value.length)) return true
  if (start !== end) return false
  if (key === 'ArrowUp') return !caret.multiline || !value.slice(0, start).includes('\n')
  if (key === 'ArrowDown') return !caret.multiline || !value.slice(end).includes('\n')
  // The arrow that moves the caret forward in this text's direction.
  const forward = caret.rtl ? 'ArrowLeft' : 'ArrowRight'
  return key === forward ? start === value.length : start === 0
}

const FOCUSABLE =
  'input:not([type="hidden"]), textarea, select, button, [tabindex]:not([tabindex="-1"])'

/** The field's control to land on: enabled and shown. */
function controlOf(cell: Element): HTMLElement | null {
  for (const element of Array.from(cell.querySelectorAll<HTMLElement>(FOCUSABLE))) {
    if (element.matches(':disabled') || element.closest('button:disabled, fieldset:disabled'))
      continue
    if (element.getAttribute('aria-disabled') === 'true') continue
    if (!element.getClientRects().length) continue
    return element
  }
  return null
}

function isRtl(element: Element): boolean {
  try {
    return element.matches(':dir(rtl)')
  } catch {
    return getComputedStyle(element).direction === 'rtl'
  }
}

function caretOf(element: HTMLElement): CaretState | null {
  if (!(element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement))
    return null
  // A date or number input has no caret to keep.
  if (element.selectionStart === null || element.selectionEnd === null) return null
  return {
    value: element.value,
    start: element.selectionStart,
    end: element.selectionEnd,
    multiline: element instanceof HTMLTextAreaElement,
    rtl: isRtl(element),
  }
}

/** The text box of `DatePicker allowTyping`: its calendar opens on focus. */
export function isTypedDateField(element: Element): boolean {
  return (
    element instanceof HTMLInputElement &&
    element.type === 'text' &&
    element.getAttribute('aria-haspopup') === 'dialog'
  )
}

/** The container's key handler (capture, so it runs before the control). */
export function gridKeyDownCapture(event: ReactKeyboardEvent<HTMLElement>): void {
  const key = event.key
  if (!isGridArrow(key)) return
  if (event.shiftKey || event.ctrlKey || event.altKey || event.metaKey) return
  if (event.defaultPrevented || event.nativeEvent.isComposing) return
  if (typeof window !== 'undefined' && window.matchMedia?.('(max-width: 767px)').matches)
    return
  const container = event.currentTarget
  const target = event.target as HTMLElement
  // A portal (an open list or calendar) sends its keys here through React.
  if (!container.contains(target)) return
  const cell = target.closest('[data-grid-col]')
  const rowBox = cell?.closest('[data-grid-row]')
  if (!cell || !rowBox || !container.contains(rowBox)) return
  if (target.getAttribute('aria-expanded') === 'true' && !isTypedDateField(target)) return
  const caret = caretOf(target)
  if (caret && !caretLeaves(key, caret)) return

  // The grid as it stands: rows of usable fields, in page order.
  const grid = Array.from(container.querySelectorAll('[data-grid-row]'))
    .map((row) =>
      Array.from(row.querySelectorAll('[data-grid-col]'))
        .filter((box) => box.closest('[data-grid-row]') === row)
        .flatMap((box) => {
          const control = controlOf(box)
          return control
            ? [{ box, control, column: box.getAttribute('data-grid-col') ?? '' }]
            : []
        }),
    )
    .filter((row) => row.length > 0)
  const rowIndex = grid.findIndex((row) => row.some((field) => field.box === cell))
  if (rowIndex < 0) return
  const index = grid[rowIndex].findIndex((field) => field.box === cell)

  // From here the arrow belongs to the grid: a closed control never gets it.
  event.preventDefault()
  event.stopPropagation()
  const to = gridTarget(
    grid.map((row) => row.map((field) => field.column)),
    { row: rowIndex, index },
    key,
    isRtl(container),
  )
  if (!to) return
  const control = grid[to.row][to.index].control
  control.focus()
  if (control instanceof HTMLInputElement || control instanceof HTMLTextAreaElement) {
    try {
      control.select()
    } catch {
      // An input without a text selection.
    }
  }
}
