import { supabase } from '@/lib/supabase'
import {
  findTableGrid,
  planFallbackBands,
  planFirstPass,
  planSecondPass,
  tileScale,
  TILE_MAX_HEIGHT,
  TILE_MAX_WIDTH,
  type GrayImage,
  type TableGrid,
  type TilePlan,
} from '@/lib/timesheetGrid'
import {
  analyseHead,
  assembleRows,
  mapTileRows,
  markdownText,
  parseTableRows,
  stitchFallbackBands,
  tileShape,
  checkRow,
  dayOfLabel,
  type ExtractedColumn,
  type ExtractedRow,
  type HeadAnalysis,
  type TableRows,
} from '@/lib/timesheetRead'

/**
 * «استخراج كروت الساعات» (owner 2026-12-21): the browser half of the
 * reading. Every page of the uploaded PDF (or every picture) is rendered on
 * a canvas, its grid found (`timesheetGrid`), cut into tiles that are sent
 * one by one to `/api/timesheet-extract/ocr` (three at a time), and the
 * answers stitched and checked (`timesheetRead`).
 *
 * Two passes per page: the first reads the top band across every column
 * slice and tells where the head ends and which column is the key; the
 * second reads the other bands with the head strip pasted on top and the key
 * column pasted at the start of every slice (the lead's recipe, perfect on
 * both samples). The job keeps every tile it rendered, so a retry sends only
 * the tiles that failed. A page whose tiles did not all come back is never
 * reported as complete.
 */

/** The detection picture's width: lines of a few pixels, rows of ~30 px. */
const DETECT_WIDTH = 2400
/** Tiles read at the same time. */
const CONCURRENCY = 3
/** Automatic retries of a tile whose call failed for a passing reason. */
const TILE_RETRIES = 2
/**
 * A grid tile read with fewer than this share of its rows in the right cell
 * count is read again at these sizes (the OCR's slips change with the size:
 * on a sample sheet a tile that lost its total column at full size read
 * whole at 0.76).
 */
const RESHAPE_BELOW = 0.8
const RESHAPE_FACTORS = [0.76, 0.64]
const RETRY_DELAYS_MS = [2000, 5000]
/** Margin around a cut, in detection pixels: the border line stays in. */
const CUT_MARGIN = 2
/** The PDF pages read at most (a timesheet has one or a few). */
export const MAX_PAGES = 20
export const MAX_FILE_BYTES = 40 * 1024 * 1024
const PNG_LIMIT_BYTES = 3.5 * 1024 * 1024

export type ExtractErrorCode =
  | 'file_unsupported'
  | 'file_too_large'
  | 'pdf_unreadable'
  | 'too_many_pages'
  | 'render_failed'
  | 'unauthorized'
  | 'forbidden'
  | 'ocr_not_configured'
  | 'ocr_rate_limited'
  | 'ocr_timeout'
  | 'ocr_connection_failed'
  | 'ocr_provider_unavailable'
  | 'ocr_image_rejected'
  | 'ocr_invalid_response'
  | 'ocr_auth_failed'
  | 'image_too_large'
  | 'no_table'
  | 'network'
  | 'failed'

const TRANSIENT: ReadonlySet<ExtractErrorCode> = new Set([
  'ocr_rate_limited',
  'ocr_timeout',
  'ocr_connection_failed',
  'ocr_provider_unavailable',
  'ocr_invalid_response',
  'no_table',
  'network',
  'failed',
])

export class ExtractError extends Error {
  constructor(readonly code: ExtractErrorCode) {
    super(code)
  }
}

interface Tile {
  plan: TilePlan | null
  blob: Blob | null
  markdown: string | null
  error: ExtractErrorCode | null
  /** Draws the tile again at another size (grid tiles only). */
  redraw?: (factor: number) => Promise<Blob>
}

interface PageSource {
  fileName: string
  pageNumber: number
  detect: GrayImage
  /** Renders a region of the detection picture, `scale` output px each. */
  render(x0: number, y0: number, x1: number, y1: number, scale: number): Promise<HTMLCanvasElement>
}

interface PageJob {
  source: PageSource
  grid: TableGrid | null
  scale: number
  first: Tile[]
  firstBandEnd: number
  analysis: HeadAnalysis | null
  second: Tile[] | null
  title: Tile | null
  /** No ruled table: overlapping bands of the whole page. */
  fallback: Tile[] | null
}

export interface ExtractJob {
  pages: PageJob[]
  /** Releases the PDF documents. */
  close(): void
}

export interface ExtractProgress {
  done: number
  total: number
}

export interface PageResult {
  fileName: string
  pageNumber: number
  title: string | null
  columns: ExtractedColumn[]
  rows: ExtractedRow[]
  /** The grid was found; `false` = overlapping bands, less certain. */
  ruled: boolean
  /** Tiles that did not come back (the page is incomplete when > 0). */
  failedTiles: number
  /** The first error of a failed tile, for the message. */
  error: ExtractErrorCode | null
}

export interface ExtractResult {
  pages: PageResult[]
  complete: boolean
}

// --- Rendering ------------------------------------------------------------------

function grayOf(canvas: HTMLCanvasElement): GrayImage {
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new ExtractError('render_failed')
  const { data } = context.getImageData(0, 0, canvas.width, canvas.height)
  const gray = new Uint8Array(canvas.width * canvas.height)
  for (let i = 0, j = 0; j < gray.length; i += 4, j += 1)
    gray[j] = (data[i] * 299 + data[i + 1] * 587 + data[i + 2] * 114) / 1000
  return { width: canvas.width, height: canvas.height, data: gray }
}

function blankCanvas(width: number, height: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width))
  canvas.height = Math.max(1, Math.round(height))
  const context = canvas.getContext('2d')
  if (!context) throw new ExtractError('render_failed')
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  return canvas
}

type PdfModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs')

async function loadPdfjs(): Promise<PdfModule> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!pdfjs.GlobalWorkerOptions.workerSrc)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
  return pdfjs
}

async function pdfSources(
  file: File,
  closers: (() => void)[],
): Promise<PageSource[]> {
  const pdfjs = await loadPdfjs()
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) })
  closers.push(() => void task.destroy())
  let document
  try {
    document = await task.promise
  } catch {
    throw new ExtractError('pdf_unreadable')
  }
  if (document.numPages > MAX_PAGES) throw new ExtractError('too_many_pages')
  const sources: PageSource[] = []
  for (let number = 1; number <= document.numPages; number += 1) {
    const page = await document.getPage(number)
    const base = page.getViewport({ scale: 1 })
    const detectScale = DETECT_WIDTH / base.width
    const renderRegion = async (
      x0: number,
      y0: number,
      x1: number,
      y1: number,
      scale: number,
    ) => {
      const canvas = blankCanvas((x1 - x0) * scale, (y1 - y0) * scale)
      const context = canvas.getContext('2d')
      if (!context) throw new ExtractError('render_failed')
      const viewport = page.getViewport({
        scale: detectScale * scale,
        offsetX: -x0 * scale,
        offsetY: -y0 * scale,
      })
      await page.render({ canvas, canvasContext: context, viewport }).promise
      return canvas
    }
    const height = base.height * detectScale
    const detectCanvas = await renderRegion(0, 0, DETECT_WIDTH, height, 1)
    sources.push({
      fileName: file.name,
      pageNumber: number,
      detect: grayOf(detectCanvas),
      render: renderRegion,
    })
  }
  return sources
}

async function imageSource(file: File): Promise<PageSource> {
  let bitmap: ImageBitmap
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' })
  } catch {
    throw new ExtractError('file_unsupported')
  }
  const detectScale = DETECT_WIDTH / bitmap.width
  const renderRegion = async (
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    scale: number,
  ) => {
    const canvas = blankCanvas((x1 - x0) * scale, (y1 - y0) * scale)
    const context = canvas.getContext('2d')
    if (!context) throw new ExtractError('render_failed')
    context.imageSmoothingEnabled = true
    context.imageSmoothingQuality = 'high'
    context.drawImage(
      bitmap,
      x0 / detectScale,
      y0 / detectScale,
      (x1 - x0) / detectScale,
      (y1 - y0) / detectScale,
      0,
      0,
      canvas.width,
      canvas.height,
    )
    return canvas
  }
  const detectCanvas = await renderRegion(0, 0, DETECT_WIDTH, bitmap.height * detectScale, 1)
  return { fileName: file.name, pageNumber: 1, detect: grayOf(detectCanvas), render: renderRegion }
}

async function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'))
  if (png && png.size <= PNG_LIMIT_BYTES) return png
  const jpeg = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', 0.92),
  )
  if (!jpeg) throw new ExtractError('render_failed')
  return jpeg
}

/**
 * Renders strips of the table's full width, once each: a page is rendered
 * per band, not per tile (a scanned page decodes its picture on every
 * render).
 */
type StripCache = Map<string, Promise<HTMLCanvasElement>>

function tableStrip(
  job: PageJob,
  cache: StripCache,
  y0: number,
  y1: number,
  scale: number,
): { canvas: Promise<HTMLCanvasElement>; left: number } {
  const grid = job.grid as TableGrid
  const left = grid.cols[0] - CUT_MARGIN
  const right = grid.cols[grid.cols.length - 1] + CUT_MARGIN
  const key = `${y0}:${y1}:${scale}`
  let canvas = cache.get(key)
  if (canvas) cache.delete(key)
  else canvas = job.source.render(left, y0, right, y1, scale)
  // The most recent strips stay (the head and the band being cut).
  cache.set(key, canvas)
  while (cache.size > 3) cache.delete(cache.keys().next().value as string)
  return { canvas, left }
}

/**
 * One tile's picture: the pasted key column at the start (left), the head
 * strip on top, the tile's own cells below — each region cut on the grid's
 * lines with a hair of margin so the border lines stay in.
 */
async function composeTile(
  job: PageJob,
  plan: TilePlan,
  cache: StripCache,
  factor = 1,
): Promise<Blob> {
  const grid = job.grid as TableGrid
  const scale = job.scale * factor
  const xs = (from: number, to: number): [number, number] => [
    grid.cols[from] - CUT_MARGIN,
    grid.cols[to] + CUT_MARGIN,
  ]
  const ys = (from: number, to: number): [number, number] => [
    grid.rows[from] - CUT_MARGIN,
    grid.rows[to] + CUT_MARGIN,
  ]
  const columnParts: [number, number][] = []
  if (plan.keyCol !== null) columnParts.push(xs(plan.keyCol, plan.keyCol + 1))
  columnParts.push(xs(plan.cols.from, plan.cols.to))
  const rowParts: [number, number][] = []
  if (plan.headRows) rowParts.push(ys(plan.headRows.from, plan.headRows.to))
  rowParts.push(ys(plan.rows.from, plan.rows.to))
  const width = columnParts.reduce((sum, [a, b]) => sum + (b - a), 0) * scale
  const height = rowParts.reduce((sum, [a, b]) => sum + (b - a), 0) * scale
  const tile = blankCanvas(width, height)
  const context = tile.getContext('2d')
  if (!context) throw new ExtractError('render_failed')
  let top = 0
  for (const [y0, y1] of rowParts) {
    const strip = tableStrip(job, cache, y0, y1, scale)
    const source = await strip.canvas
    let left = 0
    for (const [x0, x1] of columnParts) {
      const sx = Math.round((x0 - strip.left) * scale)
      const sw = Math.round((x1 - x0) * scale)
      context.drawImage(source, sx, 0, sw, source.height, Math.round(left), Math.round(top), sw, source.height)
      left += (x1 - x0) * scale
    }
    top += (y1 - y0) * scale
  }
  return canvasBlob(tile)
}

/** A region of the page scaled down to fit a tile (title, fallback bands). */
async function composeRegion(
  source: PageSource,
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  scale: number,
): Promise<Blob> {
  return canvasBlob(await source.render(x0, y0, x1, y1, scale))
}

// --- Reading --------------------------------------------------------------------

async function accessToken(refresh: boolean): Promise<string> {
  const { data } = refresh
    ? await supabase.auth.refreshSession()
    : await supabase.auth.getSession()
  const token = data.session?.access_token
  if (!token) throw new ExtractError('unauthorized')
  return token
}

const ROUTE_ERRORS: ReadonlySet<string> = new Set<ExtractErrorCode>([
  'unauthorized',
  'forbidden',
  'ocr_not_configured',
  'ocr_rate_limited',
  'ocr_timeout',
  'ocr_connection_failed',
  'ocr_provider_unavailable',
  'ocr_image_rejected',
  'ocr_invalid_response',
  'ocr_auth_failed',
  'image_too_large',
])

/** Sends one tile; answers its markdown or throws an `ExtractError`. */
export async function readTile(blob: Blob, signal: AbortSignal): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const token = await accessToken(attempt === 1)
    const body = new FormData()
    body.append('image', blob, blob.type === 'image/png' ? 'tile.png' : 'tile.jpg')
    let response: Response
    try {
      response = await fetch('/api/timesheet-extract/ocr', {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body,
        signal,
      })
    } catch (error) {
      if (signal.aborted) throw error
      throw new ExtractError('network')
    }
    if (response.status === 401 && attempt === 0) continue
    let payload: { markdown?: unknown; error?: unknown } = {}
    try {
      payload = (await response.json()) as typeof payload
    } catch {
      throw new ExtractError(response.ok ? 'ocr_invalid_response' : 'failed')
    }
    if (!response.ok) {
      const code = typeof payload.error === 'string' ? payload.error : ''
      throw new ExtractError(ROUTE_ERRORS.has(code) ? (code as ExtractErrorCode) : 'failed')
    }
    if (typeof payload.markdown !== 'string') throw new ExtractError('ocr_invalid_response')
    return payload.markdown
  }
  throw new ExtractError('unauthorized')
}

function wait(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const id = window.setTimeout(resolve, ms)
    signal.addEventListener(
      'abort',
      () => {
        window.clearTimeout(id)
        reject(new DOMException('aborted', 'AbortError'))
      },
      { once: true },
    )
  })
}

/** Reads one tile's picture: the route by default, a stub in a check. */
export type TileReader = (
  blob: Blob,
  signal: AbortSignal,
  plan: TilePlan | null,
  factor: number,
) => Promise<string>

/**
 * A grid tile whose answer lost its shape is read again at smaller sizes;
 * the best-shaped answer stays. A failed extra read keeps what was read.
 */
async function reshapeTile(
  tile: Tile,
  markdown: string,
  signal: AbortSignal,
  reader: TileReader,
): Promise<string> {
  const plan = tile.plan
  if (!plan || !tile.redraw) return markdown
  let best = markdown
  let bestShape = tileShape(plan, parseTableRows(markdown))
  for (const factor of RESHAPE_FACTORS) {
    if (bestShape >= RESHAPE_BELOW) break
    try {
      const again = await reader(await tile.redraw(factor), signal, plan, factor)
      const shape = tileShape(plan, parseTableRows(again))
      if (shape > bestShape) {
        best = again
        bestShape = shape
      }
    } catch (error) {
      if (signal.aborted) throw error
    }
  }
  return best
}

/** Reads a tile with the automatic retries; records the outcome on it. */
async function settleTile(
  tile: Tile,
  signal: AbortSignal,
  needsTable: boolean,
  reader: TileReader,
): Promise<void> {
  if (!tile.blob || tile.markdown !== null) return
  tile.error = null
  for (let attempt = 0; attempt <= TILE_RETRIES; attempt += 1) {
    try {
      const markdown = await reader(tile.blob, signal, tile.plan, 1)
      if (needsTable && parseTableRows(markdown).length === 0)
        throw new ExtractError('no_table')
      tile.markdown = await reshapeTile(tile, markdown, signal, reader)
      tile.error = null
      return
    } catch (error) {
      if (signal.aborted) throw error
      const code = error instanceof ExtractError ? error.code : 'failed'
      tile.error = code
      if (!TRANSIENT.has(code) || attempt === TILE_RETRIES) return
      await wait(RETRY_DELAYS_MS[attempt] ?? 5000, signal)
    }
  }
}

async function runPool<T>(
  items: T[],
  worker: (item: T) => Promise<void>,
  signal: AbortSignal,
) {
  let next = 0
  const lanes = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (next < items.length) {
      if (signal.aborted) return
      const item = items[next]
      next += 1
      await worker(item)
    }
  })
  await Promise.all(lanes)
}

// --- The job --------------------------------------------------------------------

export function isPdf(file: File): boolean {
  return file.type === 'application/pdf' || /\.pdf$/i.test(file.name)
}

export function isImage(file: File): boolean {
  return /^image\/(png|jpeg|webp)$/.test(file.type) || /\.(png|jpe?g|webp)$/i.test(file.name)
}

/** Opens the files and finds each page's table; reads nothing yet. */
export async function prepareJob(files: File[]): Promise<ExtractJob> {
  const closers: (() => void)[] = []
  const pages: PageJob[] = []
  try {
    for (const file of files) {
      if (file.size > MAX_FILE_BYTES) throw new ExtractError('file_too_large')
      let sources: PageSource[]
      if (isPdf(file)) sources = await pdfSources(file, closers)
      else if (isImage(file)) sources = [await imageSource(file)]
      else throw new ExtractError('file_unsupported')
      for (const source of sources) {
        if (pages.length >= MAX_PAGES) throw new ExtractError('too_many_pages')
        const grid = findTableGrid(source.detect)
        pages.push({
          source,
          grid,
          scale: grid ? tileScale(grid) : 1,
          first: [],
          firstBandEnd: 0,
          analysis: null,
          second: null,
          title: null,
          fallback: null,
        })
      }
    }
  } catch (error) {
    for (const close of closers) close()
    if (error instanceof ExtractError) throw error
    throw new ExtractError('render_failed')
  }
  return { pages, close: () => closers.forEach((close) => close()) }
}

/** Plans and renders a page's first tiles (once). */
async function planPage(page: PageJob): Promise<void> {
  if (page.first.length > 0 || page.fallback) return
  const { detect } = page.source
  if (page.grid) {
    const plans = planFirstPass(page.grid, page.scale)
    page.firstBandEnd = plans[0]?.rows.to ?? 0
    page.first = plans.map((plan) => ({
      plan,
      blob: null,
      markdown: null,
      error: null,
      redraw: (factor: number) => composeTile(page, plan, new Map(), factor),
    }))
    const cache: StripCache = new Map()
    for (const tile of page.first) tile.blob = await composeTile(page, tile.plan as TilePlan, cache)
    // The page's own heading, above the table: one picture of that strip.
    const top = Math.max(0, page.grid.rows[0] - CUT_MARGIN)
    if (top > 20) {
      const scale = Math.min(TILE_MAX_WIDTH / detect.width, TILE_MAX_HEIGHT / top, 1.5)
      page.title = {
        plan: null,
        blob: await composeRegion(page.source, 0, 0, detect.width, top, scale),
        markdown: null,
        error: null,
      }
    }
    return
  }
  const scale = Math.min(1.5, TILE_MAX_WIDTH / detect.width)
  page.fallback = []
  for (const band of planFallbackBands(detect)) {
    const height = Math.min(band.bottom - band.top, TILE_MAX_HEIGHT / scale)
    page.fallback.push({
      plan: null,
      blob: await composeRegion(page.source, 0, band.top, detect.width, band.top + height, scale),
      markdown: null,
      error: null,
    })
  }
}

/**
 * The first band's rows across the whole table: the rows read in the right
 * cell count, and the loose rows (any count) for the head's words.
 */
function firstBandRows(page: PageJob): { rows: TableRows; loose: TableRows } | null {
  const grid = page.grid as TableGrid
  const columns = grid.cols.length - 1
  const rows: TableRows = new Map()
  const loose: TableRows = new Map()
  const place = (map: TableRows, gridRow: number, from: number, cells: (string | null)[]) => {
    const row = map.get(gridRow) ?? Array<string | null>(columns).fill(null)
    cells.forEach((cell, index) => {
      if (from + index < columns) row[from + index] = cell
    })
    map.set(gridRow, row)
  }
  for (const tile of page.first) {
    if (tile.markdown === null || !tile.plan) return null
    const from = tile.plan.cols.from
    const mapped = mapTileRows(tile.plan, parseTableRows(tile.markdown))
    for (const [gridRow, cells] of mapped.rows) {
      place(rows, gridRow, from, cells)
      place(loose, gridRow, from, mapped.loose.get(gridRow) ?? cells)
    }
  }
  return { rows, loose }
}

/** After the first pass: the head, the key, then the second pass's tiles. */
async function planSecond(page: PageJob): Promise<void> {
  if (!page.grid || page.second || page.first.some((tile) => tile.markdown === null)) return
  const band = firstBandRows(page)
  if (!band) return
  page.analysis = analyseHead(band.rows, band.loose, page.grid.cols.length - 1)
  const plans = planSecondPass(
    page.grid,
    page.scale,
    page.firstBandEnd,
    page.analysis.head,
    page.analysis.keyCol,
  )
  const second: Tile[] = plans.map((plan) => ({
    plan,
    blob: null,
    markdown: null,
    error: null,
    redraw: (factor: number) => composeTile(page, plan, new Map(), factor),
  }))
  const cache: StripCache = new Map()
  for (const tile of second) tile.blob = await composeTile(page, tile.plan as TilePlan, cache)
  page.second = second
}

function pendingTiles(job: ExtractJob): { tile: Tile; table: boolean }[] {
  const list: { tile: Tile; table: boolean }[] = []
  for (const page of job.pages) {
    for (const tile of page.first) if (tile.markdown === null) list.push({ tile, table: true })
    for (const tile of page.second ?? []) if (tile.markdown === null) list.push({ tile, table: true })
    for (const tile of page.fallback ?? []) if (tile.markdown === null) list.push({ tile, table: false })
    if (page.title && page.title.markdown === null) list.push({ tile: page.title, table: false })
  }
  return list
}

/** Tiles in the job (an estimate for the second pass while it is unplanned). */
function countTiles(job: ExtractJob): ExtractProgress {
  let total = 0
  let done = 0
  for (const page of job.pages) {
    const tiles = [
      ...page.first,
      ...(page.second ?? []),
      ...(page.fallback ?? []),
      ...(page.title ? [page.title] : []),
    ]
    total += tiles.length
    done += tiles.filter((tile) => tile.markdown !== null || tile.error !== null).length
    if (page.grid && !page.second) {
      // Bands below the first, as many slices as the first pass had.
      const rowsLeft = page.grid.rows.length - 1 - page.firstBandEnd
      const bandRows = Math.max(1, page.firstBandEnd - 2)
      total += Math.ceil(rowsLeft / bandRows) * Math.max(1, page.first.length)
    }
  }
  return { done, total }
}

/**
 * Reads everything the job still lacks: the first pass of every page, then
 * the second. Calling it again after a failure retries only what failed.
 */
export async function runJob(
  job: ExtractJob,
  onProgress: (progress: ExtractProgress) => void,
  signal: AbortSignal,
  reader: TileReader = readTile,
): Promise<ExtractResult> {
  for (const page of job.pages) await planPage(page)
  // A retry starts the failed tiles afresh.
  for (const { tile } of pendingTiles(job)) tile.error = null
  onProgress(countTiles(job))
  const read = async ({ tile, table }: { tile: Tile; table: boolean }) => {
    await settleTile(tile, signal, table, reader)
    onProgress(countTiles(job))
  }
  await runPool(pendingTiles(job), read, signal)
  for (const page of job.pages) await planSecond(page)
  onProgress(countTiles(job))
  await runPool(pendingTiles(job), read, signal)
  return buildResult(job)
}

// --- The result -----------------------------------------------------------------

function titleOf(page: PageJob): string | null {
  if (!page.title?.markdown) return null
  const lines = markdownText(page.title.markdown).filter((line) => /[\p{L}]{2,}/u.test(line))
  return lines.slice(0, 3).join(' — ') || null
}

function pageResult(page: PageJob): PageResult {
  const base = {
    fileName: page.source.fileName,
    pageNumber: page.source.pageNumber,
    title: titleOf(page),
  }
  if (page.fallback) {
    const failed = page.fallback.filter((tile) => tile.markdown === null)
    const stitched = stitchFallbackBands(
      page.fallback.map((tile) => (tile.markdown ? parseTableRows(tile.markdown) : [])),
    )
    const dayCells = stitched.head.map((cell) => dayOfLabel(cell))
    const columns: ExtractedColumn[] = stitched.head.map((label, index) =>
      dayCells[index] !== null
        ? { label, kind: 'day', day: dayCells[index] as number }
        : { label, kind: 'text' },
    )
    const lastDay = dayCells.reduce<number>((last, day, index) => (day !== null ? index : last), -1)
    if (lastDay >= 0) {
      const total = columns.findIndex((column, index) => index > lastDay && /total|مجموع|اجمالي/i.test(column.label))
      const at = total >= 0 ? total : lastDay + 1 < columns.length ? lastDay + 1 : -1
      if (at >= 0) columns[at] = { ...columns[at], kind: 'total' }
    }
    const rows: ExtractedRow[] = stitched.rows.map((cells, index) => ({
      gridRow: index,
      cells,
      key: cells.find((cell) => /\d/.test(cell) && /[a-z]/i.test(cell)) ?? `#${index + 1}`,
      ...checkRow(cells, columns),
      keyConflict: false,
    }))
    return {
      ...base,
      columns,
      rows,
      ruled: false,
      failedTiles: failed.length,
      error: failed[0]?.error ?? null,
    }
  }
  const grid = page.grid as TableGrid
  const tiles = [...page.first, ...(page.second ?? [])]
  const failed = tiles.filter((tile) => tile.markdown === null)
  const unplanned = !page.second
  const columnCount = grid.cols.length - 1
  if (!page.analysis)
    return {
      ...base,
      columns: [],
      rows: [],
      ruled: true,
      failedTiles: Math.max(1, failed.length),
      error: failed[0]?.error ?? 'failed',
    }
  const table: TableRows = new Map()
  const pastedKeys = new Map<number, string[]>()
  for (const tile of tiles) {
    if (tile.markdown === null || !tile.plan) continue
    const plan = tile.plan
    const mapped = mapTileRows(plan, parseTableRows(tile.markdown))
    for (const [gridRow, cells] of mapped.rows) {
      const row = table.get(gridRow) ?? Array<string | null>(columnCount).fill(null)
      cells.forEach((cell, index) => (row[plan.cols.from + index] = cell))
      table.set(gridRow, row)
    }
    for (const [gridRow, key] of mapped.keys)
      pastedKeys.set(gridRow, [...(pastedKeys.get(gridRow) ?? []), key])
  }
  return {
    ...base,
    columns: page.analysis.columns,
    rows: assembleRows(table, pastedKeys, page.analysis, grid.rows.length - 1),
    ruled: true,
    failedTiles: failed.length + (unplanned ? 1 : 0),
    error: failed[0]?.error ?? null,
    title: base.title ?? page.analysis.daysCaption,
  }
}

export function buildResult(job: ExtractJob): ExtractResult {
  const pages = job.pages.map(pageResult)
  return { pages, complete: pages.every((page) => page.failedTiles === 0) }
}
