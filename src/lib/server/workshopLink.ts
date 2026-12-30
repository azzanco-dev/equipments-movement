// SERVER ONLY. The workshop link's delivery (migration 0311, owner
// 2026-12-29 and 2026-12-30): copies our workshop and project movements of
// Takween's units to Takween's own database.
// docs/features/integrations.md, «The workshop link».
//
// Two dedicated accounts, one in each database, signed in here with their
// passwords. Each database answers only the account it names itself, and its
// own rules decide everything; no service-role key is used on either side.
// All variables are server only, never NEXT_PUBLIC_:
//   WORKSHOP_LINK_SOURCE_EMAIL / _PASSWORD    the reader account, ours
//   WORKSHOP_LINK_TARGET_URL / _ANON_KEY      the other site's Supabase
//   WORKSHOP_LINK_TARGET_EMAIL / _PASSWORD    the writer account, theirs
// Without all six nothing is sent and nothing fails.
//
// Nothing here throws to a caller: a copy never delays or fails a movement.
// Logging rule: a fixed label and a short code only. Never an address, an
// email, a unit, a note, a path, a password or a raw error.

import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { after } from 'next/server'
import {
  parseWorkshopLinkApplied,
  parseWorkshopLinkClaim,
  workshopLinkConfirmError,
  type WorkshopLinkApplied,
  type WorkshopLinkClaim,
} from '@/lib/workshopLink'

const BUCKET = 'log-photos'
const MAX_PHOTO_BYTES = 10 * 1024 * 1024
const ALLOWED_PHOTO_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])
/** Each request, a photo's download or upload included. */
const REQUEST_TIMEOUT_MS = 12_000
/** No new unit or photo is started after this; the routes allow 60 s. */
const RUN_BUDGET_MS = 30_000
/** A unit that failed is tried again by a later movement after this. */
const RETRY_FAILED_AFTER_MS = 6 * 60 * 60 * 1000
/** Units one saved movement may deliver beside its own. */
const UNITS_AFTER_SAVE = 5
const UNITS_PER_RUN = 200

export interface WorkshopLinkRunSummary {
  ok: boolean
  /** Why the whole run stopped. */
  error?: string
  /** The database's clock at the start of the first pass. */
  startedAt?: string
  sent: number
  failed: number
  /** True when the run ended with units it did not reach. */
  more: boolean
}

interface LinkConfig {
  sourceUrl: string
  sourceKey: string
  sourceEmail: string
  sourcePassword: string
  targetUrl: string
  targetKey: string
  targetEmail: string
  targetPassword: string
}

function linkVariables() {
  return {
    sourceEmail: process.env.WORKSHOP_LINK_SOURCE_EMAIL?.trim(),
    sourcePassword: process.env.WORKSHOP_LINK_SOURCE_PASSWORD,
    targetUrl: process.env.WORKSHOP_LINK_TARGET_URL?.trim(),
    targetKey: process.env.WORKSHOP_LINK_TARGET_ANON_KEY?.trim(),
    targetEmail: process.env.WORKSHOP_LINK_TARGET_EMAIL?.trim(),
    targetPassword: process.env.WORKSHOP_LINK_TARGET_PASSWORD,
  }
}

/** True when all six variables are set. */
export function isWorkshopLinkConfigured(): boolean {
  return Object.values(linkVariables()).every(Boolean)
}

function originOf(value: string): string | null {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && !url.username && !url.password
      ? url.origin
      : null
  } catch {
    return null
  }
}

/** Null when a value is unusable, or when the target is our own database. */
function linkConfig(): LinkConfig | null {
  const vars = linkVariables()
  const sourceUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  const sourceKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  const targetOrigin = originOf(vars.targetUrl ?? '')
  if (
    !sourceUrl ||
    !sourceKey ||
    !targetOrigin ||
    targetOrigin === originOf(sourceUrl) ||
    !vars.sourceEmail ||
    !vars.sourcePassword ||
    !vars.targetKey ||
    !vars.targetEmail ||
    !vars.targetPassword
  )
    return null
  return {
    sourceUrl,
    sourceKey,
    sourceEmail: vars.sourceEmail,
    sourcePassword: vars.sourcePassword,
    targetUrl: targetOrigin,
    targetKey: vars.targetKey,
    targetEmail: vars.targetEmail,
    targetPassword: vars.targetPassword,
  }
}

// --- Sign-in ---------------------------------------------------------------

type Side = 'source' | 'target'
/** Signed-in clients of this server instance, kept until shortly before their
 *  token ends, so a busy hour does not sign in at every movement. */
const sessions = new Map<Side, { client: SupabaseClient; until: number }>()

async function signIn(
  side: Side,
  url: string,
  key: string,
  email: string,
  password: string,
): Promise<{ client: SupabaseClient } | { error: string }> {
  const kept = sessions.get(side)
  if (kept && kept.until > Date.now()) return { client: kept.client }
  sessions.delete(side)
  const client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: {
      fetch: (input: RequestInfo | URL, init?: RequestInit) =>
        fetch(input, {
          ...init,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        }),
    },
  })
  const { data, error } = await client.auth.signInWithPassword({
    email,
    password,
  })
  if (error || !data.session) {
    // A 4xx is a refusal (wrong password, blocked account); anything else
    // never reached a decision.
    const status = error?.status ?? 0
    const refused = status >= 400 && status < 500
    return {
      error:
        side === 'target' && !refused
          ? 'target_unreachable'
          : `${side}_sign_in_failed`,
    }
  }
  const lifetime = (data.session.expires_in ?? 0) * 1000
  sessions.set(side, { client, until: Date.now() + lifetime - 5 * 60 * 1000 })
  return { client }
}

/** A refused or unreachable call; the kept session goes with a refusal. */
function callError(side: Side, status: number): string {
  if (status >= 400 && status < 500) {
    sessions.delete(side)
    return `${side}_refused`
  }
  return side === 'target' ? 'target_unreachable' : 'source_refused'
}

// --- One photo, one unit ----------------------------------------------------

/** Moves one photo. Null = it is there, else a code. */
async function sendPhoto(
  source: SupabaseClient,
  target: SupabaseClient,
  sourcePath: string | undefined,
  photo: { sourceId: string; path: string },
): Promise<string | null> {
  if (!sourcePath) return 'photo_download_failed'
  const { data: file, error: downloadError } = await source.storage
    .from(BUCKET)
    .download(sourcePath)
  if (downloadError || !file) return 'photo_download_failed'
  if (
    file.size < 1 ||
    file.size > MAX_PHOTO_BYTES ||
    !ALLOWED_PHOTO_TYPES.has(file.type)
  )
    return 'photo_invalid'
  // A refusal here may be the file of an earlier pass that was cut before it
  // was confirmed: the confirmation below looks for the file and decides.
  const { error: uploadError } = await target.storage
    .from(BUCKET)
    .upload(photo.path, file, { contentType: file.type, upsert: false })
  const { data, error } = await target.rpc('workshop_copy_confirm_photo', {
    p_source_photo_id: photo.sourceId,
  })
  if (error) return uploadError ? 'photo_upload_failed' : 'photo_failed'
  const code = workshopLinkConfirmError(data)
  return code === 'photo_not_uploaded' ? 'photo_upload_failed' : code
}

interface UnitOutcome {
  error: string | null
  failedMovement: string | null
  /** The other site itself did not answer or refused: stop the run. */
  stop: boolean
}

/** Hands one chain of the unit to the other site: its answer about the data,
 *  or the outcome that stops the run. */
async function applyChain(
  target: SupabaseClient,
  name: 'workshop_copy_apply_unit' | 'project_copy_apply_unit',
  payload: Record<string, unknown>,
): Promise<WorkshopLinkApplied | UnitOutcome> {
  const { data, error, status } = await target.rpc(name, { p_payload: payload })
  if (error)
    return {
      error: callError('target', status),
      failedMovement: null,
      stop: true,
    }
  return (
    parseWorkshopLinkApplied(data) ?? {
      error: 'target_refused',
      failedMovement: null,
      stop: true,
    }
  )
}

/** The workshop chain, then the project chain, then the photos of both. */
async function sendUnit(
  source: SupabaseClient,
  target: SupabaseClient,
  claim: WorkshopLinkClaim,
  deadline: number,
): Promise<UnitOutcome> {
  const workshop = await applyChain(
    target,
    'workshop_copy_apply_unit',
    claim.payload,
  )
  if ('stop' in workshop) return workshop

  // The project chain only on a workshop chain that is all there: a project
  // entry there waits for the workshop exit before it.
  let project: WorkshopLinkApplied | null = null
  if (!workshop.code) {
    if (Date.now() >= deadline)
      return { error: 'time_limit', failedMovement: null, stop: false }
    const answer = await applyChain(
      target,
      'project_copy_apply_unit',
      claim.projectPayload,
    )
    if ('stop' in answer) return answer
    project = answer
  }

  let photoError: string | null = null
  for (const photo of [
    ...workshop.missingPhotos,
    ...(project?.missingPhotos ?? []),
  ]) {
    if (Date.now() >= deadline)
      return { error: 'time_limit', failedMovement: null, stop: false }
    const outcome = await sendPhoto(
      source,
      target,
      claim.photoFiles.get(photo.sourceId),
      photo,
    )
    photoError ??= outcome
  }
  const refused = workshop.code ? workshop : project
  return {
    error: refused?.code ?? photoError,
    failedMovement: refused?.failedMovement ?? null,
    stop: false,
  }
}

// --- A run -------------------------------------------------------------------

export interface WorkshopLinkRunOptions {
  /** `everything`: the units that failed before this run too (the daily run,
   *  «اعادة المحاولة»). `recent`: what is new, and old failures. */
  mode: 'everything' | 'recent'
  /** The unit of the movement just saved goes first. */
  equipmentId?: string
  /** The first pass's `startedAt`, when this is a later pass of it. */
  startedAt?: string
}

/**
 * Delivers waiting units, one at a time, until none is left or the time is
 * up. Never throws.
 */
export async function runWorkshopLink(
  options: WorkshopLinkRunOptions,
): Promise<WorkshopLinkRunSummary> {
  const summary: WorkshopLinkRunSummary = {
    ok: true,
    sent: 0,
    failed: 0,
    more: false,
  }
  const stopped = (error: string): WorkshopLinkRunSummary => {
    console.error('Workshop link run stopped', { code: error })
    return { ...summary, ok: false, error }
  }
  try {
    if (!isWorkshopLinkConfigured())
      return { ...summary, ok: false, error: 'not_configured' }
    const config = linkConfig()
    if (!config) return stopped('misconfigured')
    const deadline = Date.now() + RUN_BUDGET_MS

    const ours = await signIn(
      'source',
      config.sourceUrl,
      config.sourceKey,
      config.sourceEmail,
      config.sourcePassword,
    )
    if ('error' in ours) return stopped(ours.error)
    const source = ours.client

    const start = await source.rpc('workshop_link_start_run')
    if (start.error || typeof start.data !== 'string')
      return stopped(callError('source', start.status))
    const startedAt = options.startedAt ?? start.data
    summary.startedAt = startedAt

    /** Written for the admin's list: why the run stopped, or that it did not. */
    const finish = async (error: string | null) => {
      await source.rpc('workshop_link_finish_run', { p_error: error })
      return error ? stopped(error) : summary
    }

    const theirs = await signIn(
      'target',
      config.targetUrl,
      config.targetKey,
      config.targetEmail,
      config.targetPassword,
    )
    if ('error' in theirs) return await finish(theirs.error)
    const target = theirs.client

    const failedBefore =
      options.mode === 'everything'
        ? startedAt
        : new Date(Date.parse(startedAt) - RETRY_FAILED_AFTER_MS).toISOString()
    const limit = options.mode === 'everything' ? UNITS_PER_RUN : UNITS_AFTER_SAVE
    let own = options.equipmentId ?? null

    for (let taken = 0; ; ) {
      if (taken >= limit || Date.now() >= deadline) {
        summary.more = true
        break
      }
      // The saved movement's own unit is tried whatever its last outcome.
      const claimed = await source.rpc('workshop_link_claim', {
        p_equipment_id: own,
        p_failed_before: own ? startedAt : failedBefore,
      })
      if (claimed.error) return stopped(callError('source', claimed.status))
      if (claimed.data === null) {
        if (own === null) break
        own = null
        continue
      }
      own = null
      taken += 1
      const claim = parseWorkshopLinkClaim(claimed.data)
      if (!claim) return await finish('source_refused')

      const outcome = await sendUnit(source, target, claim, deadline)
      const closed = await source.rpc('workshop_link_complete', {
        p_equipment_id: claim.equipmentId,
        p_version: claim.version,
        // The other site did not answer: nothing is wrong with this unit, so
        // it goes back to waiting and the run itself carries the reason.
        p_error:
          outcome.error === 'target_unreachable' ? 'time_limit' : outcome.error,
        p_failed_movement_id: outcome.failedMovement,
      })
      if (closed.error) return stopped(callError('source', closed.status))
      if (outcome.stop) return await finish(outcome.error)
      if (outcome.error === 'time_limit') {
        summary.more = true
        break
      }
      if (outcome.error) summary.failed += 1
      else summary.sent += 1
    }
    return await finish(null)
  } catch {
    // A request that timed out or a network failure.
    return stopped('target_unreachable')
  }
}

/**
 * For the movement routes: delivers after the response has gone out, so it
 * can neither delay nor fail what was saved. Does nothing while the link is
 * not configured. Never throws.
 */
export function scheduleWorkshopLink(equipmentId?: string | null): void {
  try {
    if (!isWorkshopLinkConfigured()) return
    after(() =>
      runWorkshopLink({ mode: 'recent', equipmentId: equipmentId ?? undefined }),
    )
  } catch {
    console.error('Workshop link was not scheduled')
  }
}
