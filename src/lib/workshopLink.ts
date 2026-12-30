// The workshop link (migration 0311, owner 2026-12-29 and 2026-12-30): our
// workshop and project movements of Takween's units are copied to Takween's
// own site.
//
// Shared by the server (src/lib/server/workshopLink.ts, which delivers) and
// the browser (the admin's list on the integrations page, and the small
// request sent after a classification). No runtime imports, so the node tests
// can load it directly. Nothing here knows an address or a credential.

/** The number of both payload contracts the sites agree on
 *  (tests/fixtures/workshopLinkPayload.json, projectCopyPayload.json). */
export const WORKSHOP_LINK_CONTRACT = 1

export const WORKSHOP_LINK_RUN_ENDPOINT = '/api/workshop-link/run'
export const WORKSHOP_LINK_KICK_ENDPOINT = '/api/workshop-link/kick'

/** The codes the admin's list has a text for; any other reads «unknown». */
export const WORKSHOP_LINK_ERRORS = [
  // The other site's answers about the unit.
  'unit_not_found',
  'unit_ambiguous',
  'unit_other_owner',
  'unit_not_confirmed',
  'unit_mismatch',
  'unit_already_linked',
  // About a movement.
  'recorder_not_found',
  'sequence_conflict',
  'movement_in_other_unit',
  'future_time',
  // About a project movement.
  'company_not_set',
  'project_not_found',
  'project_ambiguous',
  'unit_in_workshop',
  'movement_in_use',
  // About a photo: the movement itself is there.
  'photo_download_failed',
  'photo_upload_failed',
  'photo_invalid',
  'photo_limit',
  'photo_failed',
  // About the link itself.
  'target_unreachable',
  'target_sign_in_failed',
  'target_refused',
  'source_sign_in_failed',
  'source_refused',
  'misconfigured',
] as const

export type WorkshopLinkError = (typeof WORKSHOP_LINK_ERRORS)[number]

export function workshopLinkError(value: unknown): WorkshopLinkError | 'unknown' {
  return WORKSHOP_LINK_ERRORS.find((code) => code === value) ?? 'unknown'
}

const CODE_PATTERN = /^[a-z0-9_]{1,40}$/
const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null
}

const asUuid = (value: unknown): string | null =>
  typeof value === 'string' && UUID_PATTERN.test(value) ? value : null

const asText = (value: unknown): string | null =>
  typeof value === 'string' && value ? value : null

const asCount = (value: unknown): number =>
  typeof value === 'number' && Number.isFinite(value) ? value : 0

// --- What our database hands the server ------------------------------------

export interface WorkshopLinkClaim {
  equipmentId: string
  version: number
  /** The workshop chain. Both payloads are passed on as they are: only the
   *  two databases read their content. */
  payload: Record<string, unknown>
  /** The project chain, for the other site's other function. */
  projectPayload: Record<string, unknown>
  /** Our photo id -> its path in our bucket. Never sent to the other site. */
  photoFiles: ReadonlyMap<string, string>
}

/** `workshop_link_claim`: a unit to send, or null when it is not one. */
export function parseWorkshopLinkClaim(value: unknown): WorkshopLinkClaim | null {
  const root = asRecord(value)
  const equipmentId = asUuid(root?.equipment_id)
  const payload = asRecord(root?.payload)
  const projectPayload = asRecord(root?.project_payload)
  const version = root?.version
  if (
    !equipmentId ||
    !payload ||
    payload.contract !== WORKSHOP_LINK_CONTRACT ||
    // The workshop function there does not look at «kind», and removes every
    // copy its payload does not name: a mix-up stops here.
    payload.kind !== undefined ||
    !projectPayload ||
    projectPayload.contract !== WORKSHOP_LINK_CONTRACT ||
    projectPayload.kind !== 'project' ||
    typeof version !== 'number' ||
    !Number.isSafeInteger(version)
  )
    return null
  const photoFiles = new Map<string, string>()
  for (const [id, path] of Object.entries(asRecord(root?.photo_files) ?? {}))
    if (typeof path === 'string' && path) photoFiles.set(id, path)
  return { equipmentId, version, payload, projectPayload, photoFiles }
}

// --- What the other site answers -------------------------------------------

export interface WorkshopLinkMissingPhoto {
  sourceId: string
  path: string
}

export interface WorkshopLinkApplied {
  /** Why the unit stopped, null when all of it is there. */
  code: string | null
  failedMovement: string | null
  missingPhotos: WorkshopLinkMissingPhoto[]
}

/** `workshop_copy_apply_unit` and `project_copy_apply_unit`; null for an answer of another shape. */
export function parseWorkshopLinkApplied(
  value: unknown,
): WorkshopLinkApplied | null {
  const root = asRecord(value)
  if (!root || typeof root.ok !== 'boolean' || !Array.isArray(root.missing_photos))
    return null
  const missingPhotos: WorkshopLinkMissingPhoto[] = []
  for (const item of root.missing_photos) {
    const photo = asRecord(item)
    const sourceId = asUuid(photo?.source_id)
    const path = asText(photo?.path)
    if (!sourceId || !path) return null
    missingPhotos.push({ sourceId, path })
  }
  const code =
    typeof root.code === 'string' && CODE_PATTERN.test(root.code)
      ? root.code
      : null
  return {
    code: root.ok ? null : (code ?? 'apply_failed'),
    failedMovement: asUuid(root.failed_movement),
    missingPhotos,
  }
}

/** `workshop_copy_confirm_photo`: null = linked, else a code. */
export function workshopLinkConfirmError(value: unknown): string | null {
  const root = asRecord(value)
  if (root?.ok === true) return null
  return typeof root?.code === 'string' && CODE_PATTERN.test(root.code)
    ? root.code
    : 'photo_failed'
}

// --- The admin's list -------------------------------------------------------

export interface WorkshopLinkFailure {
  equipmentId: string
  code: string
  error: WorkshopLinkError | 'unknown'
  attempts: number
  lastAttemptAt: string | null
  movementId: string | null
  movementAt: string | null
}

export type WorkshopLinkStatus =
  | { configured: false }
  | {
      configured: true
      lastRunAt: string | null
      lastRunError: WorkshopLinkError | 'unknown' | null
      lastSentAt: string | null
      waitingUnits: number
      failedUnits: number
      failures: WorkshopLinkFailure[]
    }

/** `workshop_link_status`; null for an answer of another shape. */
export function parseWorkshopLinkStatus(value: unknown): WorkshopLinkStatus | null {
  const root = asRecord(value)
  if (root?.configured === false) return { configured: false }
  if (root?.configured !== true || !Array.isArray(root.failures)) return null
  const failures: WorkshopLinkFailure[] = []
  for (const item of root.failures) {
    const row = asRecord(item)
    const equipmentId = asUuid(row?.equipment_id)
    if (!row || !equipmentId) continue
    failures.push({
      equipmentId,
      code: asText(row.code) ?? '—',
      error: workshopLinkError(row.error),
      attempts: asCount(row.attempts),
      lastAttemptAt: asText(row.last_attempt_at),
      movementId: asUuid(row.movement_id),
      movementAt: asText(row.movement_at),
    })
  }
  return {
    configured: true,
    lastRunAt: asText(root.last_run_at),
    lastRunError:
      root.last_run_error === null || root.last_run_error === undefined
        ? null
        : workshopLinkError(root.last_run_error),
    lastSentAt: asText(root.last_sent_at),
    waitingUnits: asCount(root.waiting_units),
    failedUnits: asCount(root.failed_units),
    failures,
  }
}

// --- The browser's requests -------------------------------------------------

type SessionClient = {
  auth: {
    getSession: () => Promise<{
      data: { session: { access_token?: string } | null }
    }>
  }
}

type FetchLike = (
  input: string,
  init: {
    method: string
    headers: Record<string, string>
    body?: string
    keepalive?: boolean
  },
) => Promise<{ status: number; json: () => Promise<unknown> }>

/**
 * One pass of «اعادة المحاولة» (about half a minute at most).
 * `startedAt` belongs to the first pass and is handed to the next ones, so a
 * unit that failed in this round is not tried again in it.
 */
export type WorkshopLinkPass =
  | { kind: 'ok'; startedAt: string; sent: number; failed: number; more: boolean }
  | { kind: 'not_configured' }
  | { kind: 'error'; error: WorkshopLinkError | 'unknown' }

export async function runWorkshopLinkPass(
  client: SessionClient,
  startedAt: string | null,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<WorkshopLinkPass> {
  try {
    const { data } = await client.auth.getSession()
    const accessToken = data.session?.access_token
    if (!accessToken) return { kind: 'error', error: 'unknown' }
    const response = await fetchImpl(WORKSHOP_LINK_RUN_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(startedAt ? { started_at: startedAt } : {}),
    })
    const body = asRecord(await response.json().catch(() => null))
    if (body?.error === 'not_configured') return { kind: 'not_configured' }
    const started = asText(body?.startedAt)
    if (response.status !== 200 || !started)
      return { kind: 'error', error: workshopLinkError(body?.error) }
    return {
      kind: 'ok',
      startedAt: started,
      sent: asCount(body?.sent),
      failed: asCount(body?.failed),
      more: body?.more === true,
    }
  } catch {
    return { kind: 'error', error: 'unknown' }
  }
}

/**
 * After a classification, which goes straight from the browser to the
 * database: asks the server to deliver what is waiting. Fire and forget; its
 * outcome changes nothing on the screen, and a missed one is caught by the
 * next movement or the daily run.
 */
export async function kickWorkshopLink(
  client: SessionClient,
  fetchImpl: FetchLike = (input, init) => fetch(input, init),
): Promise<void> {
  try {
    const { data } = await client.auth.getSession()
    const accessToken = data.session?.access_token
    if (!accessToken) return
    await fetchImpl(WORKSHOP_LINK_KICK_ENDPOINT, {
      method: 'POST',
      headers: { Authorization: `Bearer ${accessToken}` },
      keepalive: true,
    })
  } catch {
    // Nothing to tell the user: the classification itself is saved.
  }
}
