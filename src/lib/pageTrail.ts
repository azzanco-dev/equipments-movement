import type { TranslationKey } from '@/i18n/translations'
import type { RoutePage } from '@/lib/navPermissions'

/**
 * The trail above the title of every detail and settings page (owner
 * 2026-11-07, «ونضيف breadcrumbs», approved on /ui-kit «المسار وازرار
 * الرجوع», variant «ب»: the trail with a small back button before it, one
 * back line on a phone). «المشتريات › اوامر الشراء › PO-2026110001»: every
 * crumb but the last is a real link to its page; the last one is the page
 * itself (the record once loaded, null while it loads).
 */

export interface TrailCrumb {
  label: string
  /** The page's path; omitted for the current page, or when the shell does
   *  not open that page (then the crumb is plain text). */
  href?: string
}

export interface PageTrail {
  /** The parents, oldest first, then the current page. */
  crumbs: TrailCrumb[]
  /** The parent the back button falls back to (its path). */
  parentPath: string
  parentLabel: string
}

type Parent = readonly [label: TranslationKey, path: string]

const LOGS: Parent = ['navLogs', '/logs']
const HOME: Parent = ['dashboard', '/dashboard']
const SETTINGS: Parent = ['settings', '/settings']
const PURCHASING: Parent = ['purchasing', '/purchasing']
const SALES: Parent = ['sales', '/sales']
const INSTALLMENTS: Parent = ['installments', '/installments']
const RECEIVABLES: Parent = ['receivables', '/receivables']
const OPERATIONS: Parent = ['navOperations', '/operations']
// 2026-12-13: the parent of the two invoice lists (/invoices opens the first).
const INVOICES: Parent = ['navInvoices', '/invoices']
// Equals RENTAL_CONTRACTS_LIST_HREF (src/lib/rentalContracts.ts, asserted by
// tests/rentalContractsShell.test.cjs); written out here so this pure module
// keeps no runtime import.
const RENTAL_CONTRACTS_LIST: Parent = [
  'clientPos',
  '/operations/contracts?view=contracts',
]

type TrailSpec = {
  parents: readonly Parent[]
  /** The current page's own name (a settings page); a record page names
   *  its record instead. */
  name?: TranslationKey
  /** The page hangs under its record (the edit page): a crumb of its
   *  own before the page's name. */
  underRecord?: boolean
}

const SPECS: Partial<Record<RoutePage, TrailSpec>> = {
  'movements/:id': { parents: [LOGS] },
  'equipment/:id': { parents: [['equipment', '/equipment']] },
  // 2026-11-28: «المعدات › اضافة معدة», «المعدات › A312 › تعديل».
  'equipment/new': {
    parents: [['equipment', '/equipment']],
    name: 'equipmentNewTitle',
  },
  'equipment/:id/edit': {
    parents: [['equipment', '/equipment']],
    name: 'equipmentEditTitle',
    underRecord: true,
  },
  'drivers/:id': { parents: [['drivers', '/drivers']] },
  // 2026-12-05: «المستخدمون» is a card of the Settings hub — «الاعدادات ›
  // المستخدمون», «الاعدادات › المستخدمون › خالد».
  users: { parents: [SETTINGS], name: 'users' },
  'users/:id': { parents: [SETTINGS, ['users', '/users']] },
  'purchasing/:id': {
    parents: [PURCHASING, ['supplierPos', '/purchasing/orders']],
  },
  // «العمليات والتشغيل › عقود التاجير › <رقم العقد>» (2026-12-07; under
  // «المبيعات» on 2026-12-06); the parent opens the contracts view.
  'sales/:id': { parents: [OPERATIONS, RENTAL_CONTRACTS_LIST] },
  // «العمليات والتشغيل › كروت المعدات › A291» (2026-12-06: the cards are a
  // page of that section; a tab of it on 2026-12-05, «المبيعات › اسعار
  // المعدات» since 0174).
  'sales/cards/:id': {
    parents: [OPERATIONS, ['operationsTabCards', '/operations/cards']],
  },
  // 0199: «المبيعات › عروض الاسعار › QT-…».
  'sales/quotations/:id': {
    parents: [SALES, ['quotations', '/sales/quotations']],
  },
  // 0239: «الفواتير › فواتير الموردين › 1198», «… › فاتورة مورد جديدة»
  // (under «المشتريات» until 2026-12-13).
  'purchasing/invoices/:id': {
    parents: [INVOICES, ['supplierInvoices', '/purchasing/invoices']],
  },
  'purchasing/invoices/new': {
    parents: [INVOICES, ['supplierInvoices', '/purchasing/invoices']],
    name: 'supplierInvNew',
  },
  // 0236: «الفواتير › فواتير المبيعات › INV-1042», «… › فاتورة جديدة»
  // (under «المبيعات» until 2026-12-13).
  'sales/invoices/:id': {
    parents: [INVOICES, ['salesInvoices', '/sales/invoices']],
  },
  'sales/invoices/new': {
    parents: [INVOICES, ['salesInvoices', '/sales/invoices']],
    name: 'salesInvoiceNew',
  },
  // 0203: «الاقساط › INS-0003».
  'installments/:id': { parents: [INSTALLMENTS] },
  // 0276: «مديونيات العملاء › شركة الراية · طريق الدمام».
  'receivables/:id': { parents: [RECEIVABLES] },
  // 2026-12-31: «مديونيات العملاء › مطابقة الارصدة».
  'receivables/match': { parents: [RECEIVABLES], name: 'rcvMatchTitle' },
  // 0209: «الاقساط › عقد جديد», «الاقساط › INS-0003 › تعديل العقد».
  'installments/new': { parents: [INSTALLMENTS], name: 'instContractNew' },
  'installments/:id/edit': {
    parents: [INSTALLMENTS],
    name: 'instContractEdit',
    underRecord: true,
  },
  'settings/equipment-types': { parents: [SETTINGS], name: 'equipmentTypes' },
  'settings/workshop-opening-balance': {
    parents: [SETTINGS],
    name: 'workshopOpeningBalance',
  },
  'settings/afaqy': { parents: [SETTINGS], name: 'afaqySettingsTitle' },
  'settings/banks': { parents: [SETTINGS], name: 'banks' },
  'settings/document-types': { parents: [SETTINGS], name: 'documentTypesTitle' },
  'settings/quotation-terms': {
    parents: [SETTINGS],
    name: 'quotationTermsSettings',
  },
  'settings/assignments': { parents: [SETTINGS], name: 'userAssignments' },
  'settings/roles': { parents: [SETTINGS], name: 'rolesSettingsTitle' },
  // Owner 2026-12-10: «الاعدادات › استخراج بيانات الاقامة».
  'settings/extracting': { parents: [SETTINGS], name: 'extractingTitle' },
}

export interface PageTrailOptions {
  /** A field home (foreman / workshop): a movement's parent is the home. */
  fieldHome?: boolean
  movementType?: 'entry' | 'exit'
  /** The page of the record, for a page that hangs under it. */
  recordPath?: string
  /** Whether the current shell opens a path; a parent it does not open is
   *  shown as plain text. */
  opens?: (path: string) => boolean
}

/**
 * The trail of a page, or null for a page without one (the home, a list).
 * `record` is the record a detail page names (the tab title's record).
 */
export function pageTrail(
  page: RoutePage,
  t: (key: TranslationKey) => string,
  record: string | null,
  options: PageTrailOptions = {},
): PageTrail | null {
  const { fieldHome = false, movementType = 'entry', recordPath, opens } =
    options
  let spec: TrailSpec | undefined
  let current: string | null
  if (page === 'movements/new') {
    spec = { parents: [LOGS] }
    current = t(movementType === 'exit' ? 'registerExit' : 'registerEntry')
  } else {
    spec = SPECS[page]
    current = spec?.name ? t(spec.name) : record
  }
  if (!spec) return null
  const parents =
    fieldHome && (page === 'movements/:id' || page === 'movements/new')
      ? [HOME]
      : spec.parents
  const crumbs: TrailCrumb[] = parents.map(([label, path]) => ({
    label: t(label),
    href: !opens || opens(path) ? path : undefined,
  }))
  if (spec.underRecord && recordPath) {
    crumbs.push({
      label: record ?? '…',
      href: !opens || opens(recordPath) ? recordPath : undefined,
    })
    crumbs.push({ label: current ?? '' })
    // Back falls to the record, not to the list.
    return {
      crumbs,
      parentPath: recordPath,
      parentLabel: record ?? t(parents[parents.length - 1][0]),
    }
  }
  // While a record loads its crumb is an empty placeholder.
  crumbs.push({ label: current ?? '' })
  const [parentLabel, parentPath] = parents[parents.length - 1]
  return { crumbs, parentPath, parentLabel: t(parentLabel) }
}

/** The pages that carry a trail. */
export function hasPageTrail(page: RoutePage): boolean {
  return page === 'movements/new' || page in SPECS
}
