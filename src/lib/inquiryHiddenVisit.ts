// «الوضع الحالي» of the inquiry for a reader whose access hides the open visit
// (owner 2026-12-12: «نبغى يظهر لهم تفاصيل مثل المشروع والفورمين فقط لاخر
// حركة»; first need: a foreman looking up a unit recorded by another foreman
// saw «داخل مشروع» alone).
//
// `get_equipment_presence` (0195) already answers the entry time of each open
// visit to everyone it serves, and the project and foreman names to a holder
// of a movement create key. These helpers pick ONLY those facts from the
// presence row: never the company, the driver, «ترقيم الشركة» or a movement
// id, even when the row carries them (a reader who may read the visit gets
// them from the visit itself). The database decides what is in the row; this
// only decides what the card may show from it.
//
// A unit that is OUTSIDE (owner 2026-12-12, «خل الايجنت الثاني يشتغل على الـ
// Migration حق اخر حركة»): when its latest movement is an exit the reader
// cannot read, the card names that exit instead of «لا توجد حركات بعد» or the
// reader's own older exit. The presence row gives its context and time; the
// project and the foreman come from `get_equipment_last_exit` (0240), and a
// database without that function leaves the place and the date alone.

import type { EquipmentPresence } from '@/lib/equipmentPresence'

type SitePresence = Pick<
  EquipmentPresence,
  'siteOpen' | 'siteEntryAt' | 'siteSupervisorName' | 'siteProjectNameAr' | 'siteProjectNameEn'
>

type WorkshopPresence = Pick<
  EquipmentPresence,
  'workshopOpen' | 'workshopEntryAt' | 'workshopSupervisorName'
>

type ExitPresence = Pick<
  EquipmentPresence,
  | 'siteOpen'
  | 'workshopOpen'
  | 'lastMovementId'
  | 'lastMovementType'
  | 'lastMovementContext'
  | 'lastMovementAt'
>

export interface InquiryHiddenSiteVisit {
  projectNameAr: string | null
  projectNameEn: string | null
  /** The foreman of the open project visit's entry. */
  foremanName: string | null
  /** The entry's `recorded_at`. */
  since: string | null
}

export interface InquiryHiddenWorkshopVisit {
  /** Who is responsible for the open workshop visit's entry. */
  ownerName: string | null
  /** The entry's `recorded_at`. */
  since: string | null
}

/** The open project visit of the presence row, or `null` when none is open. */
export function inquiryHiddenSiteVisit(
  presence: SitePresence | null | undefined,
): InquiryHiddenSiteVisit | null {
  if (!presence?.siteOpen) return null
  return {
    projectNameAr: presence.siteProjectNameAr,
    projectNameEn: presence.siteProjectNameEn,
    foremanName: presence.siteSupervisorName,
    since: presence.siteEntryAt,
  }
}

/** The open workshop visit of the presence row, or `null` when none is open. */
export function inquiryHiddenWorkshopVisit(
  presence: WorkshopPresence | null | undefined,
): InquiryHiddenWorkshopVisit | null {
  if (!presence?.workshopOpen) return null
  return {
    ownerName: presence.workshopSupervisorName,
    since: presence.workshopEntryAt,
  }
}

export interface InquiryHiddenLastExit {
  context: 'site' | 'workshop'
  /** The exit's `recorded_at`. */
  at: string
  /** The project of a project exit (never set for a workshop exit). */
  projectNameAr: string | null
  projectNameEn: string | null
  /** The foreman of the visit the exit closed. */
  personName: string | null
}

function exitContext(value: string | null): 'site' | 'workshop' | null {
  return value === 'site' || value === 'workshop' ? value : null
}

function nameOf(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/**
 * True when the unit is outside and its latest movement is an exit this
 * reader cannot read: `get_equipment_presence` answers the type, context and
 * time of the latest movement to everyone and masks its id for a reader
 * `can_access_movement()` refuses. A reader who may read it gets it from the
 * visits, so nothing is asked for him.
 */
export function inquiryLastExitIsHidden(
  presence: ExitPresence | null | undefined,
): boolean {
  return Boolean(
    presence &&
      !presence.siteOpen &&
      !presence.workshopOpen &&
      presence.lastMovementType === 'exit' &&
      !presence.lastMovementId &&
      presence.lastMovementAt &&
      exitContext(presence.lastMovementContext),
  )
}

/**
 * The hidden last exit for the card, or `null` when there is none. `data` is
 * the answer of `get_equipment_last_exit` (one row, an array holding it, or
 * nothing when the read failed or the database has no such function): its
 * names are taken only when it describes the SAME movement as the presence
 * row (same context and instant), so a movement recorded between the two
 * reads never lends its names to another exit.
 */
export function inquiryHiddenLastExit(
  presence: ExitPresence | null | undefined,
  data: unknown,
): InquiryHiddenLastExit | null {
  if (!presence || !inquiryLastExitIsHidden(presence)) return null
  const context = exitContext(presence.lastMovementContext)
  const at = presence.lastMovementAt
  if (!context || !at) return null
  const row: unknown = Array.isArray(data) ? data[0] : data
  const r =
    typeof row === 'object' && row !== null ? (row as Record<string, unknown>) : null
  const same =
    r !== null &&
    r.exit_context === context &&
    typeof r.exit_at === 'string' &&
    Date.parse(r.exit_at) === Date.parse(at)
  return {
    context,
    at,
    projectNameAr: same && context === 'site' ? nameOf(r.project_name_ar) : null,
    projectNameEn: same && context === 'site' ? nameOf(r.project_name_en) : null,
    personName: same ? nameOf(r.foreman_name) : null,
  }
}
