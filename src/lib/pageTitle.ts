import type { TranslationKey } from '@/i18n/translations'
import type { RoutePage } from '@/lib/navPermissions'

// The browser tab's title (owner 2026-10-25, «اسماء التابات تتغير بناء على
// الصفحة»): the most specific part first, since a narrow tab shows only its
// start, joined by « · ». The home and the top-level lists end with the
// app's name; a sub-page ends with its section; a detail page shows its
// record (code, PO number, name) then its section, and only the section with
// the app's name while the record loads.

export const TAB_TITLE_SEPARATOR = ' · '

type TitleSpec =
  /** The home or a top-level list: «name · app». */
  | { kind: 'top'; name: TranslationKey }
  /** A sub-page: «name · section». */
  | { kind: 'sub'; name: TranslationKey; section: TranslationKey }
  /** A record's page: «record · section» («section · app» while loading). */
  | { kind: 'detail'; section: TranslationKey }

const PAGE_TITLES: Readonly<
  Record<Exclude<RoutePage, 'print/export' | 'movements/new'>, TitleSpec>
> = {
  dashboard: { kind: 'top', name: 'dashboard' },
  logs: { kind: 'top', name: 'navLogs' },
  inquiry: { kind: 'top', name: 'inquiryPageTitle' },
  // 0251: the foremen's hours page.
  hours: { kind: 'top', name: 'operationsTabHours' },
  equipment: { kind: 'top', name: 'equipment' },
  // 2026-12-23: the parent, and «قائمة المستندات · المعدات».
  fleet: { kind: 'top', name: 'equipment' },
  'equipment/documents': {
    kind: 'sub',
    name: 'navEquipmentDocuments',
    section: 'equipment',
  },
  // 2026-12-05: «العملاء» and its two pages, «الشركات · العملاء».
  clients: { kind: 'top', name: 'navClients' },
  projects: { kind: 'sub', name: 'projects', section: 'navClients' },
  companies: { kind: 'sub', name: 'companies', section: 'navClients' },
  lessors: { kind: 'top', name: 'lessors' },
  purchasing: { kind: 'top', name: 'purchasing' },
  sales: { kind: 'top', name: 'sales' },
  // 2026-12-05: «العمليات والتشغيل · حركة المعدات».
  operations: { kind: 'top', name: 'navOperations' },
  // 2026-12-13: «الفواتير», the parent of the two invoice lists.
  invoices: { kind: 'top', name: 'navInvoices' },
  // 2026-12-06: its pages, «كروت المعدات · العمليات والتشغيل»; 2026-12-07:
  // «عقود التاجير · العمليات والتشغيل» (it was «· المبيعات» for a day).
  'operations/cards': {
    kind: 'sub',
    name: 'operationsTabCards',
    section: 'navOperations',
  },
  'operations/contracts': {
    kind: 'sub',
    name: 'clientPos',
    section: 'navOperations',
  },
  'operations/hours': {
    kind: 'sub',
    name: 'operationsTabHours',
    section: 'navOperations',
  },
  // 0266: «استخراج كروت الساعات · العمليات والتشغيل» (a page of that
  // parent since 2026-12-21; «… · حركة المعدات» for a day before).
  'timesheet-extract': {
    kind: 'sub',
    name: 'timesheetExtractTitle',
    section: 'navOperations',
  },
  drivers: { kind: 'top', name: 'drivers' },
  // 2026-12-05: a page of the Settings hub, «المستخدمون · الاعدادات».
  users: { kind: 'sub', name: 'users', section: 'settings' },
  activity: { kind: 'top', name: 'activityLog' },
  'movement-import': { kind: 'top', name: 'movementImport' },
  // 0203: «الاقساط · حركة المعدات» (a hidden entry, opened by URL).
  installments: { kind: 'top', name: 'installments' },
  // 0276: «مديونيات العملاء · حركة المعدات».
  receivables: { kind: 'top', name: 'receivables' },
  settings: { kind: 'top', name: 'settings' },
  'purchasing/orders': {
    kind: 'sub',
    name: 'supplierPos',
    section: 'purchasing',
  },
  'purchasing/units': { kind: 'sub', name: 'siteUnits', section: 'purchasing' },
  // 0239: «فواتير الموردين · الفواتير» (2026-12-13; «… · المشتريات» before).
  'purchasing/invoices': {
    kind: 'sub',
    name: 'supplierInvoices',
    section: 'navInvoices',
  },
  // Sales phase 2 (migration 0172): «كروت التشغيل» and «الشهور».
  'sales/timesheets': { kind: 'sub', name: 'cardTimesheets', section: 'sales' },
  'sales/months': { kind: 'sub', name: 'cardMonths', section: 'sales' },
  // 0199: «عروض الاسعار · المبيعات».
  'sales/quotations': { kind: 'sub', name: 'quotations', section: 'sales' },
  // 0236: «فواتير المبيعات · المبيعات», «فاتورة جديدة · فواتير المبيعات».
  'sales/invoices': {
    kind: 'sub',
    name: 'salesInvoices',
    section: 'navInvoices',
  },
  // 0239: «فاتورة مورد جديدة · فواتير الموردين».
  'purchasing/invoices/new': {
    kind: 'sub',
    name: 'supplierInvNew',
    section: 'supplierInvoices',
  },
  'sales/invoices/new': {
    kind: 'sub',
    name: 'salesInvoiceNew',
    section: 'salesInvoices',
  },
  'settings/equipment-types': {
    kind: 'sub',
    name: 'equipmentTypes',
    section: 'settings',
  },
  'settings/workshop-opening-balance': {
    kind: 'sub',
    name: 'workshopOpeningBalance',
    section: 'settings',
  },
  'settings/afaqy': {
    kind: 'sub',
    name: 'afaqySettingsTitle',
    section: 'settings',
  },
  'settings/banks': { kind: 'sub', name: 'banks', section: 'settings' },
  'settings/document-types': {
    kind: 'sub',
    name: 'documentTypesTitle',
    section: 'settings',
  },
  // 0199: «شروط عروض الاسعار · الاعدادات».
  'settings/quotation-terms': {
    kind: 'sub',
    name: 'quotationTermsSettings',
    section: 'settings',
  },
  // 0212: «اسناد الشركات والمشاريع · الاعدادات».
  'settings/assignments': {
    kind: 'sub',
    name: 'userAssignments',
    section: 'settings',
  },
  'settings/roles': {
    kind: 'sub',
    name: 'rolesSettingsTitle',
    section: 'settings',
  },
  // Owner 2026-12-10: «استخراج بيانات الاقامة · الاعدادات».
  'settings/extracting': {
    kind: 'sub',
    name: 'extractingTitle',
    section: 'settings',
  },
  'movements/:id': { kind: 'detail', section: 'tabMovements' },
  'equipment/:id': { kind: 'detail', section: 'equipment' },
  // 2026-11-28: «اضافة معدة · المعدات», the unit's code while editing.
  'equipment/new': { kind: 'sub', name: 'equipmentNewTitle', section: 'equipment' },
  'equipment/:id/edit': { kind: 'detail', section: 'equipment' },
  'drivers/:id': { kind: 'detail', section: 'drivers' },
  'users/:id': { kind: 'detail', section: 'users' },
  'purchasing/:id': { kind: 'detail', section: 'supplierPos' },
  'sales/:id': { kind: 'detail', section: 'clientPos' },
  // 2026-12-05: «A291 · العمليات والتشغيل».
  'sales/cards/:id': { kind: 'detail', section: 'navOperations' },
  // 0199: «QT-202611001 · عروض الاسعار».
  'sales/quotations/:id': { kind: 'detail', section: 'quotations' },
  // 0236: «INV-1042 · فواتير المبيعات».
  'sales/invoices/:id': { kind: 'detail', section: 'salesInvoices' },
  // 0239: «1198 · فواتير الموردين».
  'purchasing/invoices/:id': { kind: 'detail', section: 'supplierInvoices' },
  // 0203: «INS-0003 · الاقساط».
  'installments/:id': { kind: 'detail', section: 'installments' },
  // 0276: «شركة الراية · طريق الدمام · مديونيات العملاء».
  'receivables/:id': { kind: 'detail', section: 'receivables' },
  // 2026-12-31: «مطابقة الارصدة · مديونيات العملاء».
  'receivables/match': {
    kind: 'sub',
    name: 'rcvMatchTitle',
    section: 'receivables',
  },
  // 0209: «عقد جديد · الاقساط», «INS-0003 · الاقساط» while editing.
  'installments/new': {
    kind: 'sub',
    name: 'instContractNew',
    section: 'installments',
  },
  'installments/:id/edit': {
    kind: 'sub',
    name: 'instContractEdit',
    section: 'installments',
  },
}

const join = (...parts: string[]) => parts.join(TAB_TITLE_SEPARATOR)

/**
 * The tab title of a page. `record` is what a detail page (or a list's open
 * record dialog, the driver) names once loaded. Null for the print page,
 * which names its own tab.
 */
export function tabTitle(
  page: RoutePage,
  t: (key: TranslationKey) => string,
  record: string | null,
  movementType: 'entry' | 'exit' = 'entry',
): string | null {
  if (page === 'print/export') return null
  if (page === 'movements/new')
    return join(
      t(movementType === 'exit' ? 'registerExit' : 'registerEntry'),
      t('tabMovements'),
    )
  const spec = PAGE_TITLES[page]
  if (spec.kind === 'detail')
    return record
      ? join(record, t(spec.section))
      : join(t(spec.section), t('tabAppName'))
  if (spec.kind === 'sub') return join(record ?? t(spec.name), t(spec.section))
  return record
    ? join(record, t(spec.name))
    : join(t(spec.name), t('tabAppName'))
}
