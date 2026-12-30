import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { runWorkshopLink } from '@/lib/server/workshopLink'

// The daily run of the workshop link (migration 0311), called by a Vercel
// schedule (`vercel.json`, 21:00 Saudi time): what is still waiting, and what
// failed. Vercel sends `Authorization: Bearer <CRON_SECRET>`; anything else
// gets 401. One bounded pass; the rest waits for the next movement or day.
// Only counts and a short code are returned.

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'
export const maxDuration = 60

function secretMatches(header: string | null, secret: string): boolean {
  if (!header) return false
  const expected = Buffer.from(`Bearer ${secret}`)
  const given = Buffer.from(header)
  return given.length === expected.length && timingSafeEqual(given, expected)
}

export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim()
  if (!secret || secret.length < 16) {
    return NextResponse.json({ ok: false, error: 'not_configured' }, { status: 503 })
  }
  if (!secretMatches(request.headers.get('authorization'), secret)) {
    return NextResponse.json({ ok: false, error: 'unauthorized' }, { status: 401 })
  }

  const summary = await runWorkshopLink({ mode: 'everything' })
  // A site without the link (the other company's own site) is not a failure.
  const status = summary.ok || summary.error === 'not_configured' ? 200 : 502
  return NextResponse.json(summary, {
    status,
    headers: { 'Cache-Control': 'no-store' },
  })
}
