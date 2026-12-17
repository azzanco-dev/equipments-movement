import type { CSSProperties } from 'react'
import { translations } from '@/i18n/translations'
import {
  A4_MM,
  isShareBlocked,
  isShareCancel,
  jpegPagesToPdf,
  SHEET_PDF_JPEG_QUALITY,
  SHEET_PDF_SCALE,
  sheetFooterTexts,
  sheetPdfFileName,
  sheetShareRoute,
  type PdfJpegPage,
  type SheetShareOutcome,
  type SheetShareResult,
} from '@/lib/sheetShare'

/** The light tokens of the print page (`index.css`, wave-15-export), set on
 *  a sheet laid out for a file so a dark theme never reaches the paper. */
export const SHEET_LIGHT_TOKENS: Readonly<Record<string, string>> = {
  '--bg': '#ffffff',
  '--fg': '#0a0a0a',
  '--muted': '#6b7280',
  '--border': '#e5e7eb',
  '--surface': '#f9fafb',
  '--surface-hover': '#f3f4f6',
}

/** Where a sheet laid out for a file sits: in the page's flow of fixed
 *  elements but off screen (never `visibility: hidden` or `display: none`,
 *  which the drawing would copy), A4 wide, in the light colours. */
export const SHEET_FILE_STYLE: CSSProperties = {
  position: 'fixed',
  top: 0,
  left: -100000,
  width: '210mm',
  pointerEvents: 'none',
  ...(SHEET_LIGHT_TOKENS as CSSProperties),
}

/** What a sheet laid out for a file hands over with its element: the
 *  issue time its footer prints and the print's suggested file name. */
export interface SheetFileInfo {
  issuedAt: string
  title: string
}

/** The page footer's text: 10 px in the muted colour, 10 mm in from the
 *  edges, centred in the 13 mm band under the page box. */
const FOOTER = { fontPx: 10, insetMm: 10, color: '#6b7280' } as const

async function jpegOf(canvas: HTMLCanvasElement): Promise<Uint8Array> {
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, 'image/jpeg', SHEET_PDF_JPEG_QUALITY),
  )
  if (!blob) throw new Error('sheet_jpeg')
  return new Uint8Array(await blob.arrayBuffer())
}

/**
 * The PDF of a sheet laid out as for print: every `section` child of `root`
 * is one page box (210 × 284 mm). The browser draws each box itself
 * (modern-screenshot, loaded only now, clones it into an SVG foreignObject,
 * so the Arabic is shaped and the fonts are the page's own); it is placed at
 * the top of an A4 page with the print's footer under it, then the pages are
 * wrapped as JPEGs in a PDF (`jpegPagesToPdf`).
 */
export async function renderSheetPdf(root: HTMLElement, issuedAt: string): Promise<Blob> {
  const sections = Array.from(root.children).filter(
    (node): node is HTMLElement => node instanceof HTMLElement && node.tagName === 'SECTION',
  )
  if (!sections.length) throw new Error('sheet_no_pages')
  const { domToCanvas } = await import('modern-screenshot')
  const fontFamily = getComputedStyle(root).fontFamily || 'sans-serif'
  const words = { ar: translations.ar, en: translations.en }
  const pages: PdfJpegPage[] = []

  for (const [index, section] of sections.entries()) {
    const box = await domToCanvas(section, {
      scale: SHEET_PDF_SCALE,
      backgroundColor: '#ffffff',
    })
    const width = box.width
    const height = Math.round((width * A4_MM.height) / A4_MM.width)
    const pxPerMm = width / A4_MM.width
    const page = document.createElement('canvas')
    page.width = width
    page.height = height
    const context = page.getContext('2d')
    if (!context) throw new Error('sheet_canvas')
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, width, height)
    context.drawImage(box, 0, 0, width, Math.min(box.height, height))

    const footer = sheetFooterTexts(words, index + 1, sections.length, issuedAt)
    const bandTop = Math.min(box.height, height)
    const y = bandTop + (height - bandTop) / 2
    const inset = FOOTER.insetMm * pxPerMm
    context.fillStyle = FOOTER.color
    context.font = `${FOOTER.fontPx * SHEET_PDF_SCALE}px ${fontFamily}`
    context.textBaseline = 'middle'
    context.direction = 'rtl'
    // Right to left: the page number at the start (right) side.
    context.textAlign = 'right'
    context.fillText(footer.page, width - inset, y)
    context.textAlign = 'left'
    context.fillText(footer.issued, inset, y)

    pages.push({ jpeg: await jpegOf(page), width, height })
  }
  const bytes = jpegPagesToPdf(pages)
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
}

function download(file: File): void {
  const url = URL.createObjectURL(file)
  const link = document.createElement('a')
  link.href = url
  link.download = file.name
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

/**
 * Hands the PDF on: the system share sheet where the browser can share files
 * (the employee picks WhatsApp and the chat; closing the sheet is
 * `cancelled`, no message), else a download (`downloaded`, the caller says
 * it can be attached in WhatsApp). A share refused because the tap is too
 * far behind (`needs_tap`) is offered again through `again`, from a new tap.
 * Never opens wa.me.
 */
export async function shareSheetPdf(
  pdf: Blob,
  reference: string,
): Promise<SheetShareOutcome> {
  const file = new File([pdf], sheetPdfFileName(reference), { type: 'application/pdf' })
  const attempt = async (retrying: boolean): Promise<SheetShareResult | 'needs_tap'> => {
    if (sheetShareRoute(navigator, file) === 'share') {
      try {
        // The file alone (owner 2026-12-17, «رسالة الواتس شيل منها النص,
        // خليه بس الملف»): no text, no title (some apps write it in the chat).
        await navigator.share({ files: [file] })
        return 'shared'
      } catch (error) {
        if (isShareCancel(error)) return 'cancelled'
        if (!retrying && isShareBlocked(error)) return 'needs_tap'
        // Any other refusal of the share itself: the file still comes.
      }
    }
    download(file)
    return 'downloaded'
  }
  const result = await attempt(false)
  return {
    result,
    again: async () => {
      const next = await attempt(true)
      return next === 'needs_tap' ? 'downloaded' : next
    },
  }
}
