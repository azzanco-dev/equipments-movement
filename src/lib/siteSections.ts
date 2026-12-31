import type { PermissionScope } from '@/lib/types'

/**
 * Sections a site can hide (owner 2026-12-28, «المفتاح»): the Takween site is
 * built from the same `main` as ours, with its own database, and does not use
 * every section. Its Vercel project sets ONE build-time list,
 * `NEXT_PUBLIC_HIDDEN_SECTIONS` (comma separated section names, for example
 * `purchasing,sales,hours`); our project does not set it, so nothing is hidden
 * here.
 *
 * A hidden section behaves as if NOBODY held its permission keys, the admin
 * included: `PermissionsProvider` drops those keys from the loaded map, so
 * the sidebar, the Settings hub, the page guards (an unopened page falls back
 * like any unknown URL), the in-page pieces (the unit page's tabs, the home's
 * attention items, links and pills), the general search and the exports all
 * follow through the checks they already make. It is a SCREEN measure: the
 * database's permissions stay the real guard.
 *
 * Fail safe: a name that is not listed below is ignored, and the list can
 * only take keys AWAY, never grant one. Bringing a section back is removing
 * its name from the setting and redeploying.
 *
 * This file has no runtime imports so the node tests can load it directly;
 * the setting itself is read in `src/auth/PermissionsContext.tsx` (Next
 * inlines `process.env.NEXT_PUBLIC_…` only where it is written out).
 */
export const SITE_SECTIONS = {
  // «المشتريات»: supplier POs, «المعدات في المشاريع», «فواتير الموردين».
  purchasing: ['purchasing.view', 'purchasing.manage', 'purchasing.approve'],
  // «المبيعات»: the cards, «عقود التاجير», «عروض الاسعار» and its terms
  // template, «فواتير المبيعات», «العمليات والتشغيل» (read on sales.view).
  sales: [
    'sales.view',
    'sales.manage',
    'sales.approve',
    'sales.quotations.approve',
  ],
  // «ساعات التشغيل» (the foremen's and sales') and «استخراج كروت الساعات».
  hours: [
    'hours.manage',
    'hours.approve',
    'hours.foreman_entry',
    'timesheets.extract',
  ],
  // «مديونيات العملاء», its tabs' own keys (0312) included.
  receivables: [
    'receivables.view',
    'receivables.manage',
    'receivables.payments',
    'receivables.tab.overview',
    'receivables.tab.clients',
    'receivables.tab.invoices',
    'receivables.tab.payments',
  ],
  installments: ['installments.view', 'installments.manage'],
  // «قائمة المستندات», the unit page's «المستندات» tab, «انواع المستندات».
  'equipment-documents': [
    'equipment.documents.view',
    'equipment.documents.manage',
  ],
  // The identity-extraction page (a Settings card).
  extracting: ['extracting.view'],
  // «سجل النشاط».
  activity: ['movements.activity'],
  // «الاستعلام».
  inquiry: ['inquiry.view'],
  // «الربط والتنبيهات» and Afaqy: the settings page, the tracker link and the
  // unit's current location.
  integrations: [
    'settings.integrations',
    'equipment.tracker_link',
    'equipment.location.view',
  ],
} as const satisfies Record<string, readonly string[]>

export type SiteSection = keyof typeof SITE_SECTIONS

export function isSiteSection(value: string): value is SiteSection {
  return Object.prototype.hasOwnProperty.call(SITE_SECTIONS, value)
}

/** The section names a setting value lists, known names only, in order. */
export function hiddenSectionsOf(raw: string | null | undefined): SiteSection[] {
  const out: SiteSection[] = []
  for (const part of (raw ?? '').split(',')) {
    const name = part.trim().toLowerCase()
    if (name && isSiteSection(name) && !out.includes(name)) out.push(name)
  }
  return out
}

/** The permission keys of the hidden sections. */
export function hiddenPermissionKeys(
  raw: string | null | undefined,
): ReadonlySet<string> {
  const keys = new Set<string>()
  for (const section of hiddenSectionsOf(raw))
    for (const key of SITE_SECTIONS[section]) keys.add(key)
  return keys
}

/** The map without the hidden keys; the same map when nothing is hidden. */
export function withoutHiddenKeys(
  map: ReadonlyMap<string, PermissionScope>,
  hidden: ReadonlySet<string>,
): ReadonlyMap<string, PermissionScope> {
  if (hidden.size === 0) return map
  const out = new Map<string, PermissionScope>()
  for (const [key, scope] of map) if (!hidden.has(key)) out.set(key, scope)
  return out
}
