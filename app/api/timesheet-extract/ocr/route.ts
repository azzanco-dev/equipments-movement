import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/server/adminRequest'

/**
 * «استخراج كروت الساعات» (owner 2026-12-21, migration 0266): reads ONE tile
 * of a client's timesheet with Mistral OCR and answers its markdown.
 *
 * The page cuts the sheet into tiles in the browser (`timesheetExtractRun`)
 * and sends them one by one, so every call stays a few seconds long, far
 * below the function's time limit. The caller needs `timesheets.extract`,
 * decided by `has_permission()` with the caller's own token. Only a PNG or
 * JPEG of bounded size is accepted (its first bytes are checked, not only its
 * declared type); the Mistral key stays on the server; nothing of the
 * picture or its text is logged or stored.
 */

export const runtime = 'nodejs'
export const maxDuration = 60

const MISTRAL_OCR_URL = 'https://api.mistral.ai/v1/ocr'
const OCR_TIMEOUT_MS = 45_000
/** A tile is ~1550 x 1000 px: well under this as PNG. */
const TILE_MAX_BYTES = 4 * 1024 * 1024

function reply(body: object, status: number) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

/** The picture's real type from its first bytes, whatever it claims. */
function sniffImage(bytes: Uint8Array): 'image/png' | 'image/jpeg' | null {
  if (
    bytes.length > 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  )
    return 'image/png'
  if (bytes.length > 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff)
    return 'image/jpeg'
  return null
}

function errorForStatus(status: number): string {
  if (status === 401 || status === 403) return 'ocr_auth_failed'
  if (status === 402 || status === 429) return 'ocr_rate_limited'
  if (status === 400 || status === 413 || status === 415 || status === 422)
    return 'ocr_image_rejected'
  if (status === 408 || status === 504) return 'ocr_timeout'
  return 'ocr_provider_unavailable'
}

export async function POST(request: Request) {
  try {
    const access = await requirePermission(request, 'timesheets.extract')
    if (!access.ok) {
      return reply({ error: access.error }, access.error === 'unauthorized' ? 401 : 403)
    }
    return await readTile(request)
  } catch {
    return reply({ error: 'service_unavailable' }, 503)
  }
}

/** After the permission check: the picture to Mistral, its markdown back. */
async function readTile(request: Request): Promise<Response> {
  const mistralKey = process.env.MISTRAL_API_KEY
  if (!mistralKey) return reply({ error: 'ocr_not_configured' }, 503)

  const declared = Number(request.headers.get('content-length') ?? 0)
  if (declared > TILE_MAX_BYTES + 64 * 1024) return reply({ error: 'image_too_large' }, 413)
  let file: FormDataEntryValue | null = null
  try {
    file = (await request.formData()).get('image')
  } catch {
    return reply({ error: 'image_required' }, 400)
  }
  if (!(file instanceof File) || file.size === 0) return reply({ error: 'image_required' }, 400)
  if (file.size > TILE_MAX_BYTES) return reply({ error: 'image_too_large' }, 413)
  const bytes = new Uint8Array(await file.arrayBuffer())
  const type = sniffImage(bytes)
  if (!type) return reply({ error: 'unsupported_image_type' }, 415)

  let response: Response
  try {
    response = await fetch(MISTRAL_OCR_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${mistralKey}`,
        'Content-Type': 'application/json',
      },
      signal: AbortSignal.timeout(OCR_TIMEOUT_MS),
      body: JSON.stringify({
        model: process.env.MISTRAL_OCR_MODEL || 'mistral-ocr-latest',
        document: {
          type: 'image_url',
          image_url: `data:${type};base64,${Buffer.from(bytes).toString('base64')}`,
        },
      }),
    })
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'TimeoutError'
    return reply({ error: timedOut ? 'ocr_timeout' : 'ocr_connection_failed' }, 502)
  }

  if (!response.ok) {
    // The status only: the provider's body may echo the request.
    console.warn('[timesheet-extract/ocr] Mistral request failed', {
      status: response.status,
    })
    return reply({ error: errorForStatus(response.status) }, 502)
  }

  let payload: { pages?: { markdown?: unknown }[] }
  try {
    payload = (await response.json()) as typeof payload
  } catch {
    return reply({ error: 'ocr_invalid_response' }, 502)
  }
  const markdown = (payload.pages ?? [])
    .map((page) => (typeof page.markdown === 'string' ? page.markdown : ''))
    .join('\n\n')
  return reply({ markdown }, 200)
}
