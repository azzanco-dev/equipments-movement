/**
 * Arrow-key movement between the figure fields of the foremen's «ساعات
 * التشغيل» (owner 2026-12-19, «خلي التنقل بين الحقول بالاسهم, يمين يسار فوق
 * تحت»). The fields form a grid: a row per unit, a column per figure, the
 * columns numbered in reading order (column 0 is the first in the page's
 * direction). This file holds the pure part: which cell comes next, and
 * whether the caret is at the edge where a horizontal arrow leaves the field.
 */

export type GridKey = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'

export interface GridCell {
  row: number
  col: number
}

export const GRID_KEYS: readonly GridKey[] = ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']

export function isGridKey(key: string): key is GridKey {
  return (GRID_KEYS as readonly string[]).includes(key)
}

/** The step of a key as `[rowStep, colStep]`. In a right-to-left page the
 *  field on the RIGHT is the earlier one in reading order, so ArrowRight
 *  steps back and ArrowLeft steps forward; in a left-to-right page it is the
 *  other way round. */
export function gridStep(key: GridKey, rtl: boolean): [number, number] {
  switch (key) {
    case 'ArrowUp':
      return [-1, 0]
    case 'ArrowDown':
      return [1, 0]
    case 'ArrowRight':
      return [0, rtl ? -1 : 1]
    case 'ArrowLeft':
      return [0, rtl ? 1 : -1]
  }
}

/**
 * The cell a key moves to from `from`, or null when there is none (an edge of
 * the grid, or only disabled cells ahead). Disabled cells are passed over in
 * the direction of the key: Down from a row followed by a locked one lands on
 * the next open one of the same column. Left / Right stay in their row and
 * never wrap to the next one.
 */
export function gridMove(args: {
  from: GridCell
  key: GridKey
  rowCount: number
  colCount: number
  rtl: boolean
  isEnabled: (cell: GridCell) => boolean
}): GridCell | null {
  const { from, key, rowCount, colCount, rtl, isEnabled } = args
  const [dRow, dCol] = gridStep(key, rtl)
  let row = from.row + dRow
  let col = from.col + dCol
  while (row >= 0 && row < rowCount && col >= 0 && col < colCount) {
    if (isEnabled({ row, col })) return { row, col }
    row += dRow
    col += dCol
  }
  return null
}

/** The edge of the TEXT a horizontal arrow leaves through: the field's left
 *  edge is the start of its text when the text runs left to right (the
 *  figures do: `dir="ltr"`), the end of it when it runs right to left. */
export function caretEdgeFor(key: 'ArrowLeft' | 'ArrowRight', textRtl: boolean): 'start' | 'end' {
  const leftIsStart = !textRtl
  return (key === 'ArrowLeft') === leftIsStart ? 'start' : 'end'
}

/**
 * True when a horizontal arrow may leave the field: the caret is collapsed at
 * that edge, or the whole text is selected (a field reached by an arrow comes
 * with its content selected, so the next arrow must not need a first press
 * only to collapse the selection). A part of the text selected, or a caret in
 * the middle, keeps the arrow for the caret.
 */
export function caretAtEdge(
  caret: { start: number | null; end: number | null; length: number },
  edge: 'start' | 'end',
): boolean {
  const start = caret.start ?? 0
  const end = caret.end ?? start
  if (start === 0 && end === caret.length) return true
  if (start !== end) return false
  return edge === 'start' ? start === 0 : start === caret.length
}
