/**
 * «العمليات والتشغيل» (owner 2026-12-05, «نبغى نضيف قسم جديد "التشغيل" وتحته
 * العمليات والتشغيل»; his choices «صفحة وحدة», «ساعات التشغيل + كروت
 * المعدات»): ONE page at /operations with two tabs. The open tab lives in the
 * URL as `?tab=hours`; no `tab` (or an unknown value) is «كروت المعدات», so a
 * pasted URL never breaks the page.
 *
 * This file has no runtime imports so the node tests can load it directly.
 */

export const OPERATIONS_PATH = '/operations'

export type OperationsTab = 'cards' | 'hours'

/** The tabs in their order; the first is the default. */
export const OPERATIONS_TABS: readonly OperationsTab[] = ['cards', 'hours']

export const DEFAULT_OPERATIONS_TAB: OperationsTab = 'cards'

/** The URL key of the open tab. The cards list keeps its own unprefixed
 *  keys (`q`, `filters`, `sort`, `dir`, `page`, `size`) beside it. */
export const OPERATIONS_TAB_KEY = 'tab'

/** The open tab from the query string. */
export function readOperationsTab(
  get: (name: string) => string | null,
): OperationsTab {
  const value = get(OPERATIONS_TAB_KEY) as OperationsTab | null
  return value && OPERATIONS_TABS.includes(value)
    ? value
    : DEFAULT_OPERATIONS_TAB
}

/** What the tab writes to the URL: nothing for the default tab. */
export function operationsTabParam(tab: OperationsTab): string | null {
  return tab === DEFAULT_OPERATIONS_TAB ? null : tab
}

/** The page opened on one tab. */
export function operationsHref(
  tab: OperationsTab = DEFAULT_OPERATIONS_TAB,
): string {
  const value = operationsTabParam(tab)
  return value
    ? `${OPERATIONS_PATH}?${OPERATIONS_TAB_KEY}=${value}`
    : OPERATIONS_PATH
}
