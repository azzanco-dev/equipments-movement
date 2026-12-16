/**
 * The FIRST page of a PDF as a picture, rendered in the browser with PDF.js
 * («مستخلص السداد», owner 2026-12-16: the supplier's invoice is pictured on
 * the sheet; the stored files are PDF in practice). `pdfjs-dist` and its
 * worker are loaded here only, through a dynamic import, so they stay out of
 * every bundle until the button is pressed. The legacy build runs on the
 * older phone browsers too.
 */

/** About 200 dpi over an A4 width: sharp on paper, bounded in memory. */
const TARGET_WIDTH_PX = 1654
const MAX_PIXELS = 16_000_000

export interface RenderedPage {
  blob: Blob
  width: number
  height: number
}

export async function renderPdfFirstPage(data: ArrayBuffer): Promise<RenderedPage> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  if (!pdfjs.GlobalWorkerOptions.workerSrc)
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/legacy/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString()
  const task = pdfjs.getDocument({ data: new Uint8Array(data) })
  const document = await task.promise
  try {
    const page = await document.getPage(1)
    const base = page.getViewport({ scale: 1 })
    let scale = TARGET_WIDTH_PX / base.width
    if (base.width * base.height * scale * scale > MAX_PIXELS)
      scale = Math.sqrt(MAX_PIXELS / (base.width * base.height))
    const viewport = page.getViewport({ scale })
    const canvas = window.document.createElement('canvas')
    canvas.width = Math.floor(viewport.width)
    canvas.height = Math.floor(viewport.height)
    const context = canvas.getContext('2d')
    if (!context) throw new Error('pdf_canvas')
    // A white sheet under the page: a PDF without a background prints white.
    context.fillStyle = '#ffffff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    await page.render({ canvas, canvasContext: context, viewport }).promise
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', 0.92),
    )
    if (!blob) throw new Error('pdf_blob')
    return { blob, width: canvas.width, height: canvas.height }
  } finally {
    void task.destroy()
  }
}
