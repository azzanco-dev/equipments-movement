/**
 * «العمليات والتشغيل» (owner 2026-12-05): the sidebar section «التشغيل».
 * Since 2026-12-06 (owner «خليها صفحتين, الكروت والساعات, كلها تحت العمليات
 * والتشغيل») a parent with two pages; /operations opens the first.
 *
 * This file has no runtime imports so the node tests can load it directly.
 */

export const OPERATIONS_PATH = '/operations'

export type OperationsPage = 'cards' | 'hours'

/** The two pages in their sidebar order; the first is the landing. */
export const OPERATIONS_PAGES: readonly OperationsPage[] = ['cards', 'hours']

/** The path of one page of the section. */
export function operationsHref(page: OperationsPage = 'cards'): string {
  return `${OPERATIONS_PATH}/${page}`
}
