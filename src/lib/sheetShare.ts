/**
 * «مشاركة عبر الواتس» of the supplier sheets (owner 2026-12-17, «طيب زر
 * مشاركة المستخلص عبر الواتس», «ومفروض يرفق الملف من نفسه», «ايوه هو بيختار
 * جهة الاتصال»): the pure parts. The sheet is laid out exactly as for print,
 * each A4 page is drawn to a JPEG in the browser (`sheetPdf.ts`) and the
 * pages are wrapped here in a small PDF; the phone's share sheet then carries
 * the file to WhatsApp, where the employee picks the chat. A browser that
 * cannot share files downloads it instead.
 */

/** A4 in PDF points (1/72 inch). */
export const A4_POINTS = { width: 595.28, height: 841.89 } as const

/** A4 in millimetres, and the print footer's band under each page box
 *  (`QUOTATION_PAGE_FOOTER_MM`'s @page margin: 297 − 284). */
export const A4_MM = { width: 210, height: 297 } as const

/** How sharp a page is drawn: 2 device pixels per CSS pixel (about 190 dpi
 *  over the A4 width), readable on a phone; JPEG quality 0.85. */
export const SHEET_PDF_SCALE = 2
export const SHEET_PDF_JPEG_QUALITY = 0.85

export interface PdfJpegPage {
  /** The JPEG file's bytes. */
  jpeg: Uint8Array
  /** Its size in pixels. */
  width: number
  height: number
}

const latin1 = (text: string): Uint8Array => {
  const out = new Uint8Array(text.length)
  for (let i = 0; i < text.length; i += 1) out[i] = text.charCodeAt(i) & 0xff
  return out
}

/**
 * A PDF of one JPEG per A4 page, each image filling its page (the pictures
 * are drawn at the A4 proportion). The smallest valid file: a catalog, the
 * page tree, then per page its page object, its image (DCTDecode, RGB) and
 * the content stream that paints it; the cross-reference table counts the
 * byte offsets. Plain ASCII apart from the binary image streams.
 */
export function jpegPagesToPdf(
  pages: readonly PdfJpegPage[],
  size: { width: number; height: number } = A4_POINTS,
): Uint8Array {
  if (!pages.length) throw new Error('pdf_no_pages')
  const w = size.width.toFixed(2)
  const h = size.height.toFixed(2)
  const chunks: Uint8Array[] = []
  const offsets: number[] = []
  let length = 0
  const push = (part: Uint8Array | string) => {
    const bytes = typeof part === 'string' ? latin1(part) : part
    chunks.push(bytes)
    length += bytes.length
  }
  const object = (id: number, body: string, stream?: Uint8Array) => {
    offsets[id] = length
    push(`${id} 0 obj\n${body}\n`)
    if (stream) {
      push('stream\n')
      push(stream)
      push('\nendstream\n')
    }
    push('endobj\n')
  }

  push('%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n')
  // 1: catalog, 2: pages, then 3 objects per page.
  const pageId = (index: number) => 3 + index * 3
  object(1, '<< /Type /Catalog /Pages 2 0 R >>')
  object(
    2,
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages
      .map((_, index) => `${pageId(index)} 0 R`)
      .join(' ')}] >>`,
  )
  pages.forEach((page, index) => {
    const id = pageId(index)
    const content = latin1(`q ${w} 0 0 ${h} 0 0 cm /Im0 Do Q`)
    object(
      id,
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] ` +
        `/Resources << /XObject << /Im0 ${id + 1} 0 R >> >> /Contents ${id + 2} 0 R >>`,
    )
    object(
      id + 1,
      `<< /Type /XObject /Subtype /Image /Width ${page.width} /Height ${page.height} ` +
        `/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${page.jpeg.length} >>`,
      page.jpeg,
    )
    object(id + 2, `<< /Length ${content.length} >>`, content)
  })

  const count = 3 + pages.length * 3
  const xref = length
  push(`xref\n0 ${count}\n0000000000 65535 f \n`)
  for (let id = 1; id < count; id += 1)
    push(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`)
  push(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`)

  const out = new Uint8Array(length)
  let at = 0
  for (const chunk of chunks) {
    out.set(chunk, at)
    at += chunk.length
  }
  return out
}

/** The file name of a sheet: the print's suggested title, without the
 *  characters a file name cannot hold, with «.pdf». */
export function sheetPdfFileName(title: string): string {
  const clean = Array.from(title, (char) => (char.charCodeAt(0) < 32 ? ' ' : char))
    .join('')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return `${clean || 'document'}.pdf`
}

/** The footer of each page, as the print's @page boxes write it
 *  (`quotationPageCss(issuedAt, 'both')`): «صفحة 1 من 2 / Page 1 of 2» at
 *  the start side and «اصدار الملف / File issued: …» at the end side. */
export interface SheetFooterWords {
  ar: { quotationPrintPage: string; quotationPrintPageOf: string; quotationPrintFileIssued: string }
  en: { quotationPrintPage: string; quotationPrintPageOf: string; quotationPrintFileIssued: string }
}

export function sheetFooterTexts(
  words: SheetFooterWords,
  page: number,
  pages: number,
  issuedAt: string,
): { page: string; issued: string } {
  const pageOf = (w: SheetFooterWords['ar']) =>
    `${w.quotationPrintPage} ${page} ${w.quotationPrintPageOf} ${pages}`
  return {
    page: `${pageOf(words.ar)} / ${pageOf(words.en)}`,
    issued: `${words.ar.quotationPrintFileIssued} / ${words.en.quotationPrintFileIssued}: ${issuedAt}`,
  }
}

/** What the share button does with the file: the system share sheet when
 *  the browser can share files (phones), else a download. */
export type SheetShareRoute = 'share' | 'download'

export interface ShareCapableNavigator {
  canShare?: (data: { files: File[] }) => boolean
  share?: (data: { files: File[]; title?: string; text?: string }) => Promise<void>
}

export function sheetShareRoute(nav: ShareCapableNavigator | undefined, file: File): SheetShareRoute {
  if (!nav || typeof nav.share !== 'function' || typeof nav.canShare !== 'function') return 'download'
  try {
    return nav.canShare({ files: [file] }) ? 'share' : 'download'
  } catch {
    return 'download'
  }
}

/** The employee closed the share sheet: no message. */
export function isShareCancel(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'AbortError'
  )
}

/** The browser refused to open the share sheet because the press is too
 *  far behind (Safari asks the share to follow a tap closely, and drawing
 *  the pages takes a moment): the file is ready and a second tap shares it. */
export function isShareBlocked(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    (error as { name?: unknown }).name === 'NotAllowedError'
  )
}

/** What happened to the file. */
export type SheetShareResult = 'shared' | 'cancelled' | 'downloaded'

/** `needs_tap`: the share sheet needs a fresh tap; `again` (called from that
 *  tap) shares the same file, or downloads it if sharing still fails. */
export interface SheetShareOutcome {
  result: SheetShareResult | 'needs_tap'
  again: () => Promise<SheetShareResult>
}

/** A left-to-right isolate: an invoice number or an amount keeps its order
 *  inside Arabic text. */
export const ltr = (text: string): string => `\u2066${text}\u2069`

/** The short message sent with the file: the template's {supplier},
 *  {reference} (an invoice number, isolated by the caller, or a month) and
 *  {amount} (isolated here) filled in. */
export function sheetShareText(
  template: string,
  values: { supplier: string; reference: string; amount: string },
): string {
  return template
    .replace('{supplier}', values.supplier)
    .replace('{reference}', values.reference)
    .replace('{amount}', ltr(values.amount))
}
