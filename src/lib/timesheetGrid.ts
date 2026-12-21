/**
 * «استخراج كروت الساعات» (owner 2026-12-21): finds the ruled table of a
 * client's timesheet in a grey picture of the page and plans the tiles the
 * OCR reads.
 *
 * Why tiles: Mistral OCR misreads the whole page of a timesheet (40 rows x
 * 40 columns) but reads a zoomed piece of it perfectly — the lead's accuracy
 * test of 2026-12-21. A piece must be cut ON the table's lines: a row cut by
 * the edge is read as its neighbour's, a column cut by the edge becomes a
 * bogus column. So the lines are found here, by projection: a pixel belongs
 * to a horizontal line when it is darker than the pixels a few pixels above
 * AND below it (a thin dark stroke, which keeps a shaded Friday column from
 * counting as a line) and it sits in a long horizontal run of such pixels; a
 * text stroke is never that long. The same for vertical lines.
 *
 * Pure: no DOM, no imports. The page is a `GrayImage` (one byte a pixel, 0 =
 * black), rendered by `timesheetExtractRun.ts` in the browser and by the
 * tests from fixtures.
 */

export interface GrayImage {
  width: number
  height: number
  /** Row-major, one byte a pixel, 0 = black, 255 = white. */
  data: Uint8Array | Uint8ClampedArray
}

/** The ruled table: the positions of its lines, ascending, in pixels. */
export interface TableGrid {
  /** Horizontal lines; grid row i lies between rows[i] and rows[i + 1]. */
  rows: number[]
  /** Vertical lines; grid column j lies between cols[j] and cols[j + 1]. */
  cols: number[]
}

/** How much darker than both neighbours a line pixel is (grey levels). */
const LINE_CONTRAST = 40
/** The neighbours are looked at this far away (a line up to ~9 px thick). */
const LINE_REACH = [3, 5] as const
/** A pixel this light is never part of a line, whatever its neighbours. */
const LINE_MAX_GREY = 215
/** Holes of up to this many pixels inside a run do not break it (scan noise). */
const RUN_GAP = 3
/** A grid needs at least this many rows and columns to be trusted. */
export const MIN_GRID_ROWS = 3
export const MIN_GRID_COLS = 3

function thinDark(
  image: GrayImage,
  x: number,
  y: number,
  dx: number,
  dy: number,
): boolean {
  const { width, height, data } = image
  const value = data[y * width + x]
  if (value > LINE_MAX_GREY) return false
  for (const reach of LINE_REACH) {
    const x0 = x - dx * reach
    const y0 = y - dy * reach
    const x1 = x + dx * reach
    const y1 = y + dy * reach
    if (x0 < 0 || y0 < 0 || x1 >= width || y1 >= height) continue
    const before = data[y0 * width + x0]
    const after = data[y1 * width + x1]
    if (Math.min(before, after) - value >= LINE_CONTRAST) return true
  }
  return false
}

/**
 * The thin-dark mask for one direction: `horizontal` marks pixels darker than
 * the pixels above and below (a horizontal stroke), otherwise darker than
 * the pixels on either side (a vertical stroke).
 */
function lineMask(image: GrayImage, horizontal: boolean): Uint8Array {
  const { width, height } = image
  const mask = new Uint8Array(width * height)
  const dx = horizontal ? 0 : 1
  const dy = horizontal ? 1 : 0
  for (let y = 0; y < height; y += 1)
    for (let x = 0; x < width; x += 1)
      if (thinDark(image, x, y, dx, dy)) mask[y * width + x] = 1
  return mask
}

interface Projection {
  /** The total length of the long runs at each position. */
  weight: Float64Array
  /** Where the long runs start and end along the line, per position. */
  start: Int32Array
  end: Int32Array
}

/**
 * Long runs of the mask along one direction, per position across it. A
 * pixel counts when the mask is set on it or on a neighbour across the line
 * (a slightly skewed scan drifts by a pixel every few hundred), and holes of
 * up to RUN_GAP pixels are bridged.
 */
function project(
  mask: Uint8Array,
  width: number,
  height: number,
  horizontal: boolean,
  minRun: number,
  along: [number, number],
  across: [number, number],
): Projection {
  const size = horizontal ? height : width
  const weight = new Float64Array(size)
  const start = new Int32Array(size).fill(-1)
  const end = new Int32Array(size).fill(-1)
  const on = (a: number, c: number) => {
    // a = along the line, c = across it.
    for (let d = -1; d <= 1; d += 1) {
      const cc = c + d
      if (cc < 0 || cc >= size) continue
      const index = horizontal ? cc * width + a : a * width + cc
      if (mask[index]) return true
    }
    return false
  }
  for (let c = Math.max(0, across[0]); c < Math.min(size, across[1]); c += 1) {
    let runStart = -1
    let lastOn = -1
    const close = () => {
      if (runStart < 0) return
      const length = lastOn - runStart + 1
      if (length >= minRun) {
        weight[c] += length
        if (start[c] < 0 || runStart < start[c]) start[c] = runStart
        if (lastOn > end[c]) end[c] = lastOn
      }
      runStart = -1
    }
    for (let a = along[0]; a < along[1]; a += 1) {
      if (on(a, c)) {
        if (runStart < 0 || a - lastOn - 1 > RUN_GAP) {
          close()
          runStart = a
        }
        lastOn = a
      }
    }
    close()
  }
  return { weight, start, end }
}

interface Line {
  position: number
  weight: number
  start: number
  end: number
}

/**
 * The lines of a projection: positions whose weight reaches `threshold`,
 * consecutive positions grouped into one line at its strongest position.
 */
function pickLines(projection: Projection, threshold: number): Line[] {
  const lines: Line[] = []
  const { weight, start, end } = projection
  let group: Line | null = null
  let lastIndex = -10
  for (let i = 0; i < weight.length; i += 1) {
    if (weight[i] < threshold) continue
    if (group && i - lastIndex <= 2) {
      if (weight[i] > group.weight) {
        group.position = i
        group.weight = weight[i]
      }
      group.start = Math.min(group.start, start[i])
      group.end = Math.max(group.end, end[i])
    } else {
      group = { position: i, weight: weight[i], start: start[i], end: end[i] }
      lines.push(group)
    }
    lastIndex = i
  }
  return lines
}

/** Drops the weaker of two lines closer than `minGap` (a double border). */
function mergeClose(lines: Line[], minGap: number): Line[] {
  const kept: Line[] = []
  for (const line of lines) {
    const previous = kept[kept.length - 1]
    if (previous && line.position - previous.position < minGap) {
      if (line.weight > previous.weight) kept[kept.length - 1] = line
      continue
    }
    kept.push(line)
  }
  return kept
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  return sorted[Math.floor(sorted.length / 2)]
}

/**
 * Drops a line that makes a band thinner than `fraction` of the median band
 * (a stray stroke next to a real line), keeping the stronger of the two.
 */
function dropThinBands(lines: Line[], fraction: number): Line[] {
  let current = lines
  for (let pass = 0; pass < 3; pass += 1) {
    if (current.length < 3) return current
    const gaps = current.slice(1).map((line, i) => line.position - current[i].position)
    const limit = median(gaps) * fraction
    const index = gaps.findIndex((gap) => gap < limit)
    if (index < 0) return current
    const weaker = current[index].weight < current[index + 1].weight ? index : index + 1
    current = current.filter((_, i) => i !== weaker)
  }
  return current
}

/**
 * The table's grid, or `null` when the picture has no ruled table (a photo
 * without borders): the caller then falls back to evenly overlapping tiles
 * and says the reading is less certain.
 */
export function findTableGrid(image: GrayImage): TableGrid | null {
  const { width, height } = image
  if (width < 50 || height < 50) return null
  const hMask = lineMask(image, true)
  const vMask = lineMask(image, false)

  // 1. The long vertical lines over the whole page give the table's box: a
  //    text stroke is never 4% of the page high, a column line is.
  const vRun = Math.max(30, Math.round(height * 0.04))
  const vAll = project(vMask, width, height, false, vRun, [0, height], [0, width])
  const vMax = Math.max(...vAll.weight)
  if (vMax <= 0) return null
  const vLines0 = mergeClose(pickLines(vAll, vMax * 0.3), 4)
  if (vLines0.length < 2) return null
  const top = Math.min(...vLines0.map((line) => line.start))
  const bottom = Math.max(...vLines0.map((line) => line.end))
  const left = vLines0[0].position
  const right = vLines0[vLines0.length - 1].position
  if (right - left < width * 0.2 || bottom - top < height * 0.1) return null

  // 2. The horizontal lines inside that box. A head line that spans only
  //    the day columns (a merged «November» over the days) is still a row
  //    line, so the bar is 30% of the table's width.
  const pad = 6
  const hRun = Math.max(30, Math.round((right - left) * 0.02))
  const hProjection = project(
    hMask,
    width,
    height,
    true,
    hRun,
    [Math.max(0, left - pad), Math.min(width, right + pad + 1)],
    [Math.max(0, top - pad), Math.min(height, bottom + pad + 1)],
  )
  let hLines = mergeClose(pickLines(hProjection, (right - left) * 0.3), 5)
  hLines = dropThinBands(hLines, 0.35)
  if (hLines.length < MIN_GRID_ROWS + 1) return null
  const pitch = median(hLines.slice(1).map((line, i) => line.position - hLines[i].position))

  // 3. The vertical lines again, inside the rows: a column line crosses at
  //    least 40% of the table's height (the «Release» block of a sheet
  //    interrupts some, a merged head row interrupts the day lines).
  const tableTop = hLines[0].position
  const tableBottom = hLines[hLines.length - 1].position
  const vProjection = project(
    vMask,
    width,
    height,
    false,
    Math.max(20, Math.round(pitch * 0.6)),
    [Math.max(0, tableTop - pad), Math.min(height, tableBottom + pad + 1)],
    [Math.max(0, left - pad), Math.min(width, right + pad + 1)],
  )
  const vLines = mergeClose(pickLines(vProjection, (tableBottom - tableTop) * 0.4), 5)
  if (vLines.length < MIN_GRID_COLS + 1) return null
  return {
    rows: hLines.map((line) => line.position),
    cols: vLines.map((line) => line.position),
  }
}

// --- Tiles --------------------------------------------------------------------

/** A tile's size in OUTPUT pixels: about 1050-1550 x 850-990 read perfectly. */
export const TILE_MAX_WIDTH = 1550
export const TILE_MAX_HEIGHT = 1000
/** The output height of a median table row (the lead's tiles: 51-68 px). */
export const TILE_ROW_PX = 62

/** A run of grid indexes, `from` inclusive, `to` exclusive. */
export interface IndexRange {
  from: number
  to: number
}

/** One tile: rows and columns of the grid, plus what is pasted on it. */
export interface TilePlan {
  /** The grid rows read by this tile (below the pasted head strip). */
  rows: IndexRange
  /** The grid columns read by this tile (after the pasted key column). */
  cols: IndexRange
  /** The head rows pasted on top, when the tile does not start at row 0. */
  headRows: IndexRange | null
  /** The key column pasted at the start, when the tile does not hold it. */
  keyCol: number | null
}

/** The output scale (output px per grid px) that makes a row TILE_ROW_PX. */
export function tileScale(grid: TableGrid): number {
  const gaps = grid.rows.slice(1).map((y, i) => y - grid.rows[i])
  const pitch = median(gaps)
  return pitch > 0 ? TILE_ROW_PX / pitch : 1
}

function span(lines: number[], range: IndexRange): number {
  return lines[range.to] - lines[range.from]
}

/**
 * Cuts index ranges in order, each as long as `fits` allows; a single item
 * that does not fit alone still gets a range of its own.
 */
function cutRanges(
  from: number,
  to: number,
  fits: (range: IndexRange) => boolean,
): IndexRange[] {
  const ranges: IndexRange[] = []
  let start = from
  while (start < to) {
    let stop = start + 1
    while (stop < to && fits({ from: start, to: stop + 1 })) stop += 1
    ranges.push({ from: start, to: stop })
    start = stop
  }
  return ranges
}

/**
 * The column slices of the table: each as wide as fits next to the pasted
 * key column (none when the slice holds the key column itself).
 */
export function planColumnSlices(
  grid: TableGrid,
  scale: number,
  keyCol: number | null,
): IndexRange[] {
  const count = grid.cols.length - 1
  const keyWidth = keyCol === null ? 0 : span(grid.cols, { from: keyCol, to: keyCol + 1 })
  return cutRanges(0, count, (range) => {
    const holdsKey = keyCol !== null && keyCol >= range.from && keyCol < range.to
    const width = span(grid.cols, range) + (holdsKey ? 0 : keyWidth)
    return width * scale <= TILE_MAX_WIDTH
  })
}

/**
 * The row bands below the head: each as tall as fits under the pasted head
 * strip. The first band starts at `firstRow` (row 0 for the first pass).
 */
export function planRowBands(
  grid: TableGrid,
  scale: number,
  firstRow: number,
  head: IndexRange | null,
): IndexRange[] {
  const count = grid.rows.length - 1
  const headHeight = head ? span(grid.rows, head) : 0
  return cutRanges(firstRow, count, (range) => {
    const pasted = head && range.from > head.from ? headHeight : 0
    return (span(grid.rows, range) + pasted) * scale <= TILE_MAX_HEIGHT
  })
}

/**
 * The first pass: the top band of the table across every column slice, with
 * nothing pasted. Its reading tells where the head ends and which column is
 * the key (`timesheetRead.ts`), before the other bands are planned.
 */
export function planFirstPass(grid: TableGrid, scale: number): TilePlan[] {
  const band = planRowBands(grid, scale, 0, null)[0]
  if (!band) return []
  return planColumnSlices(grid, scale, null).map((cols) => ({
    rows: band,
    cols,
    headRows: null,
    keyCol: null,
  }))
}

/**
 * The second pass: every band below the first, with the head strip pasted on
 * top and the key column at the start of every slice that does not hold it.
 */
export function planSecondPass(
  grid: TableGrid,
  scale: number,
  firstBandEnd: number,
  head: IndexRange,
  keyCol: number | null,
): TilePlan[] {
  const bands = planRowBands(grid, scale, firstBandEnd, head)
  const slices = planColumnSlices(grid, scale, keyCol)
  const tiles: TilePlan[] = []
  for (const rows of bands)
    for (const cols of slices) {
      const holdsKey = keyCol !== null && keyCol >= cols.from && keyCol < cols.to
      tiles.push({
        rows,
        cols,
        headRows: head.to > head.from ? head : null,
        keyCol: holdsKey ? null : keyCol,
      })
    }
  return tiles
}

/**
 * Bands for a picture without a ruled table: the whole width, each band
 * overlapping the next by a fifth so no row is lost at an edge. Positions
 * are in source pixels; the caller scales each band down to TILE_MAX_WIDTH.
 */
export function planFallbackBands(
  image: Pick<GrayImage, 'width' | 'height'>,
): { top: number; bottom: number }[] {
  const scale = Math.min(1, TILE_MAX_WIDTH / image.width)
  const bandHeight = Math.max(100, Math.floor(TILE_MAX_HEIGHT / scale))
  const step = Math.floor(bandHeight * 0.8)
  const bands: { top: number; bottom: number }[] = []
  for (let top = 0; top < image.height; top += step) {
    const bottom = Math.min(image.height, top + bandHeight)
    bands.push({ top, bottom })
    if (bottom >= image.height) break
  }
  return bands
}
