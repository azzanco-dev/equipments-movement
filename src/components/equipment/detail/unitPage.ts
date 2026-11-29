/**
 * The unit page /equipment/:id in the approved «نموذج 4: الملف + اللوحة»
 * (owner «اعتمد 4», 2026-11-22; the documents 2026-11-28): pure rules of the
 * page — which tabs a reader sees, the open tab from the URL, the red count
 * on «المستندات», and the words of a document tile. No imports at run time,
 * so the static test can load it as it is.
 */

/** The tabs in their order; the open one is the URL's `?tab=`. */
// Owner 2026-11-29: «نظرة عامة بعدين الحركات بعدين المستندات».
export const UNIT_PAGE_TABS = [
  'overview',
  'movements',
  'documents',
  // 0219 (owner 2026-11-29): the photos, on the unit page only
  'photos',
  'purchasing',
] as const
export type UnitPageTab = (typeof UNIT_PAGE_TABS)[number]

export const UNIT_PAGE_TAB_PARAM = 'tab'
export const UNIT_PAGE_DEFAULT_TAB: UnitPageTab = 'overview'

/**
 * The tabs a reader sees: «المستندات» for a holder of
 * equipment.documents.view on a unit that takes documents (never «مالك
 * اخر»), «المشتريات والمبيعات» for a reader of either side; the overview and
 * the movements always.
 */
export function visibleUnitPageTabs(access: {
  documents: boolean
  supplierUnit: boolean
  purchasing: boolean
  sales: boolean
}): UnitPageTab[] {
  return UNIT_PAGE_TABS.filter((tab) => {
    if (tab === 'documents') return access.documents && !access.supplierUnit
    if (tab === 'purchasing') return access.purchasing || access.sales
    return true
  })
}

/** The open tab: the URL's value when the reader sees it, else the overview. */
export function readUnitPageTab(
  value: string | null | undefined,
  visible: readonly UnitPageTab[],
): UnitPageTab {
  const tab = visible.find((item) => item === value)
  return tab ?? UNIT_PAGE_DEFAULT_TAB
}

/** The query of the page with `tab` set (the overview drops the key). */
export function unitPageTabQuery(current: string, tab: UnitPageTab): string {
  const params = new URLSearchParams(current)
  if (tab === UNIT_PAGE_DEFAULT_TAB) params.delete(UNIT_PAGE_TAB_PARAM)
  else params.set(UNIT_PAGE_TAB_PARAM, tab)
  return params.toString()
}

type TileState = 'valid' | 'expiring' | 'expired' | 'missing'

/** The red count beside «المستندات»: the expired and the missing ones. */
export function documentsAttentionCount(
  rows: readonly { state: TileState }[],
): number {
  return rows.filter((row) => row.state === 'expired' || row.state === 'missing')
    .length
}

/**
 * What a document tile says at its end: «باقي N يوم» while it has an
 * expiry ahead (valid or expiring), «منتهي من N يوم» once expired, «لا يوجد»
 * without a file, «ساري» for a file without an expiry.
 */
export function documentTileStatus(row: {
  state: TileState
  days_left: number | null
}):
  | { kind: 'days_left'; days: number }
  | { kind: 'expired'; days: number }
  | { kind: 'missing' }
  | { kind: 'valid' } {
  if (row.state === 'missing') return { kind: 'missing' }
  if (row.state === 'expired')
    return { kind: 'expired', days: Math.abs(row.days_left ?? 0) }
  if (row.days_left !== null && row.days_left !== undefined)
    return { kind: 'days_left', days: Math.max(row.days_left, 0) }
  return { kind: 'valid' }
}

/** The documents shown first: the worst state first, then their order. */
const STATE_RANK: Readonly<Record<TileState, number>> = {
  expired: 0,
  expiring: 1,
  missing: 2,
  valid: 3,
}
export function sortDocumentTiles<
  T extends { state: TileState; position: number },
>(rows: readonly T[]): T[] {
  return [...rows].sort(
    (a, b) => STATE_RANK[a.state] - STATE_RANK[b.state] || a.position - b.position,
  )
}

/** A row of the overview's «المستندات» card. */
export interface DocumentTile {
  key: string
  /** null: an «other» document without a title (the card names it). */
  name: string | null
  state: TileState
  days_left: number | null
  expires_on: string | null
  position: number
}

/** Whole days from `today` to `date` (both YYYY-MM-DD). */
function daysFrom(today: string, date: string): number {
  return Math.round(
    (Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000,
  )
}

/** The state of a stored file by its expiry (30 days = «قرب ينتهي»). */
function fileState(expiresOn: string | null, today: string): TileState {
  if (!expiresOn) return 'valid'
  const days = daysFrom(today, expiresOn)
  if (days < 0) return 'expired'
  if (days <= 30) return 'expiring'
  return 'valid'
}

/**
 * The overview's documents (owner 2026-11-29, «ليش ماتجي المستندات الاخرى»):
 * the documents the unit needs, then «مستندات اخرى» as the documents tab
 * lists them — the current file of a type the unit does not need, and every
 * named document. The red count on the tab stays the needed ones only.
 */
export function unitDocumentTiles(
  requirements: readonly {
    document_type_id: string
    document_type_name: string
    state: TileState
    days_left: number | null
    expires_on: string | null
    position: number
  }[],
  files: readonly {
    id: string
    document_type_id: string | null
    title: string | null
    expires_on: string | null
    created_at: string
  }[],
  types: readonly { id: string; name: string; position: number }[],
  today: string,
): DocumentTile[] {
  const needed = new Set(requirements.map((row) => row.document_type_id))
  const newestFirst = [...files].sort((a, b) =>
    a.created_at === b.created_at
      ? b.id.localeCompare(a.id)
      : b.created_at.localeCompare(a.created_at),
  )
  const current = new Map<string, (typeof files)[number]>()
  const named: (typeof files)[number][] = []
  for (const file of newestFirst) {
    if (!file.document_type_id) named.push(file)
    else if (!current.has(file.document_type_id)) current.set(file.document_type_id, file)
  }
  const tile = (
    key: string,
    name: string | null,
    expiresOn: string | null,
    position: number,
  ): DocumentTile => ({
    key,
    name,
    state: fileState(expiresOn, today),
    days_left: expiresOn ? daysFrom(today, expiresOn) : null,
    expires_on: expiresOn,
    position,
  })
  const last = Math.max(0, ...types.map((row) => row.position)) + 1
  return [
    ...requirements.map((row) => ({
      key: row.document_type_id,
      name: row.document_type_name,
      state: row.state,
      days_left: row.days_left,
      expires_on: row.expires_on,
      position: row.position,
    })),
    ...types
      .filter((row) => !needed.has(row.id) && current.has(row.id))
      .map((row) => tile(row.id, row.name, current.get(row.id)!.expires_on, row.position)),
    ...named.map((file, index) =>
      tile(file.id, file.title?.trim() || null, file.expires_on, last + index),
    ),
  ]
}

/** Whole days a stay has lasted, its first day counted (Saudi days). */
export function stayDays(fromDay: number, today: number): number {
  return Math.max(today - fromDay + 1, 1)
}
