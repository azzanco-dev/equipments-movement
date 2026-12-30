import { NextResponse } from 'next/server'
import { requirePermission } from '@/lib/server/adminRequest'
import { scheduleWorkshopLink } from '@/lib/server/workshopLink'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

const NO_STORE = { 'Cache-Control': 'no-store' }

/**
 * Sent by the screens after a workshop entry is classified: the
 * classification goes straight from the browser to the database, so no route
 * of ours sees it. Delivers what is waiting after the answer; the answer says
 * nothing about it. Needs the key the classification itself needs. Does
 * nothing while the link is not configured.
 */
export async function POST(request: Request) {
  try {
    const access = await requirePermission(
      request,
      'movements.workshop.classify',
    )
    if (!access.ok) {
      return NextResponse.json(
        { error: access.error },
        {
          status: access.error === 'unauthorized' ? 401 : 403,
          headers: NO_STORE,
        },
      )
    }
    scheduleWorkshopLink()
    return NextResponse.json({ ok: true }, { status: 202, headers: NO_STORE })
  } catch {
    console.error('Workshop link kick failed', { code: 'route_threw' })
    return NextResponse.json(
      { error: 'failed' },
      { status: 500, headers: NO_STORE },
    )
  }
}
