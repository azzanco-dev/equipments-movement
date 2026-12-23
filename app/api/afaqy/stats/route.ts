import { NextResponse } from 'next/server'
import { AFAQY_UNIT_ID_PATTERN } from '@/lib/afaqy'
import {
  buildAfaqyStats,
  type AfaqyStats,
  type FleetEquipment,
} from '@/lib/afaqyStats'
import { isAfaqyConfigured, listUnitLinks } from '@/lib/server/afaqy'
import { requirePermission } from '@/lib/server/adminRequest'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const NO_STORE = { 'Cache-Control': 'no-store' }
/** Rows per read of the fleet (PostgREST answers at most 1000). */
const FLEET_PAGE = 1000
/** Pages of the fleet at most: far above any real fleet. */
const FLEET_MAX_PAGES = 20
/** The owners the figures cover (owner 2026-10-26: «خلنا على معدات العزاني
 *  ومعدات F»). */
const AFAQY_STATS_OWNERS = ['alazani', 'third_party_f']
/** How long one caller's figures are answered again from memory (owner
 *  2026-12-23, «ابدأ بالرئيسية»): the Afaqy unit list behind them is cached
 *  for the same five minutes (`listUnitLinks`). */
const STATS_CACHE_MS = 5 * 60 * 1000

/**
 * The last good figures of each caller, in this server instance's memory
 * only (a serverless instance may start empty). Keyed by the caller: the
 * fleet is read with the caller's token, so another user's RLS never
 * answers. Only a successful answer is kept, never past five minutes; its
 * `generatedAt`, which the card prints as «اخر تحديث», stays the time it was
 * made. When Afaqy is down the kept figures answer until they are five
 * minutes old, then the route asks again and the card shows its error.
 */
const statsCache = new Map<string, { stats: AfaqyStats; at: number }>()

function cachedStats(userId: string, now: number): AfaqyStats | null {
  for (const [key, entry] of statsCache)
    if (now - entry.at >= STATS_CACHE_MS) statsCache.delete(key)
  return statsCache.get(userId)?.stats ?? null
}

function reply(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, { status, headers: NO_STORE })
}

type FleetRow = {
  id: string
  code: string | null
  type: string | null
  tracker_unit_id: string | null
}

/**
 * «افاقي» on the admin home (owner 2026-10-26): Afaqy figures for the
 * program's fleet — the active equipment (`is_active AND status = 'active'`)
 * of Al-Azani and third-party F only.
 *
 * Request:  GET /api/afaqy/stats with `Authorization: Bearer <token>`.
 * Response: 200 { stats: AfaqyStats } (src/lib/afaqyStats.ts)
 *           401 { error: 'unauthorized' }      403 { error: 'forbidden' }
 *           503 { error: 'not_configured' }
 *           502 { error: 'provider_unavailable' }
 *           500 { error: 'failed' }
 *
 * Needs `equipment.location.view`, the key of the «الموقع الحالي» card,
 * checked first. The fleet is read with the caller's token (RLS decides):
 * the unit and its tracker only. No figure reads the program's state, so the
 * computed field `equipment_state` (once per unit, about 0.9 ms each) is not
 * read any more (2026-12-23). The Afaqy link states (last message, GPS fix)
 * come with the five-minute server cache of the unit list (`listUnitLinks`),
 * and the figures themselves are kept five minutes per caller (`statsCache`).
 * Only counts and equipment codes leave the server.
 */
export async function GET(request: Request) {
  try {
    const access = await requirePermission(request, 'equipment.location.view')
    if (!access.ok) {
      return reply(
        { error: access.error },
        access.error === 'unauthorized' ? 401 : 403,
      )
    }

    const cached = cachedStats(access.userId, Date.now())
    if (cached) return reply({ stats: cached }, 200)

    const units: FleetRow[] = []
    for (let page = 0; page < FLEET_MAX_PAGES; page += 1) {
      const { data, error } = await access.supabase
        .from('equipment')
        .select('id,code,type,tracker_unit_id')
        .eq('is_active', true)
        .eq('status', 'active')
        .in('ownership_status', AFAQY_STATS_OWNERS)
        .order('id', { ascending: true })
        .range(page * FLEET_PAGE, (page + 1) * FLEET_PAGE - 1)
      if (error) {
        console.error('Afaqy stats request failed', {
          code: 'fleet_read_failed',
        })
        return reply({ error: 'failed' }, 500)
      }
      const rows = (data ?? []) as unknown as FleetRow[]
      units.push(...rows)
      if (rows.length < FLEET_PAGE) break
    }
    const fleet: FleetEquipment[] = units.map((row) => ({
      id: row.id,
      code: row.code ?? '—',
      type: row.type,
      trackerUnitId:
        row.tracker_unit_id && AFAQY_UNIT_ID_PATTERN.test(row.tracker_unit_id)
          ? row.tracker_unit_id
          : null,
    }))

    if (!isAfaqyConfigured()) return reply({ error: 'not_configured' }, 503)
    const links = await listUnitLinks()
    if (!links.ok) {
      console.error('Afaqy stats request failed', { code: links.error })
      return links.error === 'not_configured'
        ? reply({ error: 'not_configured' }, 503)
        : reply({ error: 'provider_unavailable' }, 502)
    }
    const stats = buildAfaqyStats(fleet, links.value)
    statsCache.set(access.userId, { stats, at: Date.now() })
    return reply({ stats }, 200)
  } catch {
    console.error('Afaqy stats request failed', { code: 'route_threw' })
    return reply({ error: 'failed' }, 500)
  }
}
