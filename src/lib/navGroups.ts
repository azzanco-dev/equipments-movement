import type { TranslationKey } from '@/i18n/translations'

/**
 * The sections of the sidebar (owner 2026-11-23, model 1 approved in Figma
 * «اعتمد»: «الرئيسية», «البيانات» — «المعدات في البيانات» —, «المالية»,
 * «الادارة»), and since 2026-12-05 «التشغيل» between «البيانات» and
 * «المالية» (owner «نبغى نضيف قسم جديد "التشغيل" وتحته العمليات والتشغيل»).
 * The same day «الشركات» and «المشاريع» became the pages of ONE parent
 * «العملاء» under «البيانات» and «المستخدمون» left the sidebar for a card of
 * the Settings hub (owner «خلي الشركات والمشاريع submenu للعملاء، والمستخدمون
 * داخل صفحة الاعدادات»). Display only: which items a user sees, and the
 * landing page, still come from `NAV_ENTRIES` in its own order.
 */
export type NavGroupKey = 'home' | 'data' | 'operations' | 'finance' | 'admin'

export interface NavGroup {
  key: NavGroupKey
  labelKey: TranslationKey
  /** The top-level nav keys of the section, in the order they show. */
  items: readonly string[]
}

export const NAV_GROUPS: readonly NavGroup[] = [
  { key: 'home', labelKey: 'navGroupHome', items: ['dashboard', 'logs', 'inquiry', 'hours'] },
  {
    key: 'data',
    labelKey: 'navGroupData',
    items: ['fleet', 'clients', 'lessors', 'drivers'],
  },
  // One item: the parent «العمليات والتشغيل» and its pages (NAV_ENTRIES);
  // «استخراج كروت الساعات» (0266) is one of them since 2026-12-21.
  { key: 'operations', labelKey: 'navGroupOperations', items: ['operations'] },
  {
    key: 'finance',
    labelKey: 'navGroupFinance',
    // 2026-12-13: «الفواتير» after «المبيعات» (owner «سوي تاب جديدة,
    // الفواتير, وتحتها فواتير المبيعات وفواتير الموردين»).
    // 0276: «مديونيات العملاء» after «الاقساط».
    items: ['purchasing', 'sales', 'invoices', 'installments', 'receivables'],
  },
  {
    key: 'admin',
    labelKey: 'navGroupAdmin',
    // `users`, `activity` and `movement-import` are hidden entries (never
    // listed): the section shows «الاعدادات».
    items: ['settings', 'users', 'activity', 'movement-import'],
  },
]

/**
 * The page of a parent that is open: the child whose path the URL is under,
 * the longest one when a child's path lies under another's (/equipment and
 * /equipment/documents, 2026-12-23), so one page is marked at a time.
 */
export function activeNavChild(
  children: readonly { key: string }[] | undefined,
  pathname: string,
): string | null {
  let active: string | null = null
  for (const { key } of children ?? [])
    if (
      (pathname === `/${key}` || pathname.startsWith(`/${key}/`)) &&
      key.length > (active?.length ?? 0)
    )
      active = key
  return active
}

/**
 * The visible items in their sections: a section without a visible item is
 * left out, and an item no section names joins the last one, so nothing the
 * permissions show is ever dropped.
 */
export function groupNavItems<T extends { key: string }>(
  items: readonly T[],
): { key: NavGroupKey; labelKey: TranslationKey; items: T[] }[] {
  const byKey = new Map(items.map((item) => [item.key, item]))
  const named = new Set(NAV_GROUPS.flatMap((group) => group.items))
  const groups = NAV_GROUPS.map((group) => ({
    key: group.key,
    labelKey: group.labelKey,
    items: group.items.flatMap((key) => {
      const item = byKey.get(key)
      return item ? [item] : []
    }),
  }))
  const rest = items.filter((item) => !named.has(item.key))
  groups[groups.length - 1].items.push(...rest)
  return groups.filter((group) => group.items.length > 0)
}
