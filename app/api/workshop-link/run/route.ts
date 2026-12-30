import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/server/adminRequest'
import { runWorkshopLink } from '@/lib/server/workshopLink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const NO_STORE = { 'Cache-Control': 'no-store' }

function reply(body: object, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

/**
 * «اعادة المحاولة» of the workshop link (migration 0311): one bounded pass
 * over everything waiting or failed. The page calls it again while `more` is
 * true, handing back `startedAt`, so a unit that failed is not tried twice in
 * one round.
 *
 * Request:  POST with `Authorization: Bearer <token>`, body { started_at? }.
 * Response: 200 { ok, startedAt, sent, failed, more }
 *           401 / 403 { error }   503 { error: 'not_configured' }
 *           502 { error: <short code> }   500 { error: 'failed' }
 */
export async function POST(request: Request) {
  try {
    const access = await requirePermission(request, 'settings.integrations')
    if (!access.ok) {
      return reply(
        { error: access.error },
        access.error === 'unauthorized' ? 401 : 403,
      )
    }
    const body = (await request.json().catch(() => null)) as {
      started_at?: unknown
    } | null
    const given = typeof body?.started_at === 'string' ? body.started_at : ''
    const startedAt = Number.isNaN(Date.parse(given)) ? undefined : given

    const summary = await runWorkshopLink({ mode: 'everything', startedAt })
    if (summary.ok) return reply(summary, 200)
    return reply(summary, summary.error === 'not_configured' ? 503 : 502)
  } catch {
    console.error('Workshop link request failed', { code: 'route_threw' })
    return reply({ error: 'failed' }, 500)
  }
}
