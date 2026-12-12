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

import type { EquipmentPresence } from '@/lib/equipmentPresence'

type SitePresence = Pick<
  EquipmentPresence,
  'siteOpen' | 'siteEntryAt' | 'siteSupervisorName' | 'siteProjectNameAr' | 'siteProjectNameEn'
>

type WorkshopPresence = Pick<
  EquipmentPresence,
  'workshopOpen' | 'workshopEntryAt' | 'workshopSupervisorName'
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
