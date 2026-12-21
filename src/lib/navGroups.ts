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
    items: ['equipment', 'clients', 'lessors', 'drivers'],
  },
  // One plain item, no tree: the page «العمليات والتشغيل» with its tabs;
  // since 2026-12-21 «استخراج كروت الساعات» after it (its own page, 0266).
  {
    key: 'operations',
    labelKey: 'navGroupOperations',
    items: ['operations', 'timesheet-extract'],
  },
  {
    key: 'finance',
    labelKey: 'navGroupFinance',
    // 2026-12-13: «الفواتير» after «المبيعات» (owner «سوي تاب جديدة,
    // الفواتير, وتحتها فواتير المبيعات وفواتير الموردين»).
    items: ['purchasing', 'sales', 'invoices', 'installments'],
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
