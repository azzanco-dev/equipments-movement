import type { PermissionsStatus } from '@/lib/permissions'
import type { PermissionScope } from '@/lib/types'

/**
 * wave 23 (routing by permissions, step 1) — which sidebar entries a user sees.
 *
 * The sidebar / mobile drawer of `src/components/Layout.tsx` is built from the
 * user's PERMISSIONS (`current_permissions()`, migration 0126, loaded by
 * `usePermissions()`), not from `profiles.role`. Roles stage 4a (2026-10-27):
 * there is no role fallback any more; until the permissions are 'ready' the
 * menu is empty and the shell waits ('pending') or shows the load error
 * ('unavailable').
 *
 * Step 2 (below `visibleNavItems`) moved the shell selection and the page
 * guards of src/App.tsx onto the same gates (`planShell`, `pageGate`).
 * Callers pass the pages their current shell can render (`routable`) so the
 * menu never offers a link the router would not open.
 *
 * Every shell has the sidebar (owner 2026-10-28: «نبغى نضيف السايد بار
 * للجميع، بس التابات الي فيه بحسب صلاحيات كل مستخدم»): the admin shell and
 * the foreman and workshop homes alike list exactly the sections the user's
 * permissions pass. The home entry «الرئيسية» needs a home key (home.admin,
 * home.foreman or home.workshop; it opens that user's own home); a user
 * without any home gets the admin shell with just its sections (owner
 * decision 2026-10-13).
 *
 * With the frozen `legacy_role_permissions` mapping of the six roles, the menu
 * built here is exactly the role-based menu of before (tests/wave23Nav.test.cjs
 * proves it for the six roles).
 *
 * This file has no runtime imports so the node tests can load it directly.
 */

export type NavItemKey =
  | 'dashboard'
  | 'logs'
  | 'inquiry'
  // «المعدات»: a parent since 2026-12-23; its list keeps /equipment.
  | 'fleet'
  | 'clients'
  | 'lessors'
  | 'purchasing'
  | 'sales'
  | 'operations'
  | 'invoices'
  // 0251: «ساعات التشغيل» of the foremen (/hours).
  | 'hours'
  | 'drivers'
  | 'users'
  | 'activity'
  | 'movement-import'
  | 'installments'
  // 0276: «مديونيات العملاء» (/receivables), under «المالية».
  | 'receivables'
  | 'settings'

export type NavChildKey =
  // «المعدات»: «قائمة المعدات» and «قائمة المستندات» (0283).
  | 'equipment'
  | 'equipment/documents'
  // «العملاء»: its two pages keep their own top-level URLs.
  | 'companies'
  | 'projects'
  | 'purchasing/orders'
  | 'purchasing/units'
  // 0239: «فواتير الموردين» (under «الفواتير» since 2026-12-13).
  | 'purchasing/invoices'
  | 'sales/timesheets'
  | 'sales/months'
  // 0236: «فواتير المبيعات» (under «الفواتير» since 2026-12-13).
  | 'sales/invoices'
  | 'sales/quotations'
  // «العمليات والتشغيل» (2026-12-06): its pages; «عقود التاجير» joined them
  // on 2026-12-07.
  | 'operations/cards'
  | 'operations/contracts'
  | 'operations/hours'
  // 0266: «استخراج كروت الساعات», a page of «العمليات والتشغيل» since
  // 2026-12-21; like «الشركات» it keeps its own top-level URL
  // /timesheet-extract (a child key is its path).
  | 'timesheet-extract'

/** One permission key, optionally limited to some of its scopes. */
export interface NavGate {
  key: string
  /** Accepted scopes; omitted = any granted scope. */
  scopes?: readonly PermissionScope[]
  /**
   * Further gates that must ALL pass too (an AND inside this one gate), for
   * a page whose database function checks more than one key.
   */
  with?: readonly NavGate[]
}

export interface NavEntry<K extends string = NavItemKey> {
  key: K
  /** ANY of these gates shows the entry; an empty list = always shown. */
  requires: readonly NavGate[]
  /** Sub-entries; the parent is hidden when none of them is visible. */
  children?: readonly NavEntry<NavChildKey>[]
  /**
   * Reachable by URL only: never listed in the sidebar and never a landing
   * section, while its pages still open for whoever passes its gates
   * (owner 2026-10-20: purchasing goes to production by link only for now).
   */
  hidden?: boolean
}

/**
 * Item -> permission keys, in menu order. The order also decides where a user
 * without `home.admin` lands (`planShell`: the first passing entry).
 */
export const NAV_ENTRIES: readonly NavEntry[] = [
  // The home: the admin home with home.admin, the field home with
  // home.foreman / home.workshop (planShell decides which one renders;
  // 2026-10-28, the sidebar for every user). Without any home the admin
  // shell has no dashboard and lands on the first section below.
  {
    key: 'dashboard',
    requires: [
      { key: 'home.admin' },
      { key: 'home.foreman' },
      { key: 'home.workshop' },
    ],
  },
  {
    key: 'logs',
    // 2026-10-28: the `companies` scope reads the rows of the user's
    // companies (RLS), so it opens the log too.
    requires: [
      {
        key: 'movements.read',
        scopes: ['all', 'site', 'workshop', 'companies'],
      },
    ],
  },
  { key: 'inquiry', requires: [{ key: 'inquiry.view' }] },
  // 0251 (owner 2026-12-16, the approved Figma «2ب · ساعات التشغيل
  // للفورمان»): the foremen type the month's hours of the units of their
  // assigned projects; sales has its own page under «العمليات والتشغيل».
  { key: 'hours', requires: [{ key: 'hours.foreman_entry' }] },
  // «المعدات» (owner 2026-12-23, «بيصير تاب المعدات تحته اثنين, قائمة
  // المعدات, قائمة المستندات»): a parent like «العملاء» whose list keeps its
  // URL /equipment (a child key is its path), so the parent's own key is
  // `fleet`; /fleet opens the list. The documents need the key that shows
  // them on the unit page, and the unit page's own key.
  {
    key: 'fleet',
    requires: [{ key: 'equipment.read' }],
    children: [
      { key: 'equipment', requires: [{ key: 'equipment.read' }] },
      {
        key: 'equipment/documents',
        requires: [
          {
            key: 'equipment.documents.view',
            with: [{ key: 'equipment.read' }],
          },
        ],
      },
    ],
  },
  // «العملاء» (owner 2026-12-05, «خلي الشركات والمشاريع submenu للعملاء»): a
  // parent like «المشتريات», «الشركات» first, then «المشاريع». Unlike the
  // other parents its pages keep their OWN top-level URLs, /companies and
  // /projects (a child key is its path), so every link, the general search's
  // `?q=` deep links and the back rule work as before; /clients opens the
  // first page. The two were top-level entries, «المشاريع» first: a role
  // whose first open section was «المشاريع» now lands on «الشركات».
  {
    key: 'clients',
    requires: [{ key: 'companies_projects.read' }],
    children: [
      { key: 'companies', requires: [{ key: 'companies_projects.read' }] },
      { key: 'projects', requires: [{ key: 'companies_projects.read' }] },
    ],
  },
  { key: 'lessors', requires: [{ key: 'lessors.read' }] },
  // Purchasing (migration 0136, screens 2026-10-19): a parent with its
  // sections (owner 2026-10-19: «رئيسية وتحتها فرعيات»), the supplier POs
  // first; the key is held by the admin and the custom «المشتريات» role.
  // Listed in the sidebar since 2026-10-20 (owner: «اظهر التبويب»); `hidden`
  // stays available for an entry that should open by link only.
  {
    key: 'purchasing',
    requires: [{ key: 'purchasing.view' }],
    children: [
      { key: 'purchasing/orders', requires: [{ key: 'purchasing.view' }] },
      // «المعدات في المشاريع» (owner 2026-10-24, migration 0147).
      { key: 'purchasing/units', requires: [{ key: 'purchasing.view' }] },
      // «فواتير الموردين» (0239) moved to the `invoices` entry below the
      // same day it was built (2026-12-13).
    ],
  },
  // «الفواتير» (owner 2026-12-13, «طيب سوي تاب جديدة, الفواتير, وتحتها
  // فواتير المبيعات وفواتير الموردين»): a parent like «العملاء» whose two
  // pages keep their own URLs and keys (a child key is its path), each on its
  // own gate; the parent shows when either passes. Shown under «المالية»
  // after «المبيعات» (NAV_GROUPS decides the sidebar order). It sits here,
  // between `purchasing` and `sales`, on purpose, so no landing page changes:
  // purchasing.view still lands on «اوامر الشراء» (`purchasing` comes
  // first), and sales.view alone still lands on «فواتير المبيعات», listed
  // first in «المبيعات» since 0236, now through this entry. /invoices opens
  // the first page, «فواتير المبيعات» (as /clients opens «الشركات»).
  {
    key: 'invoices',
    requires: [{ key: 'sales.view' }, { key: 'purchasing.view' }],
    children: [
      { key: 'sales/invoices', requires: [{ key: 'sales.view' }] },
      { key: 'purchasing/invoices', requires: [{ key: 'purchasing.view' }] },
    ],
  },
  // Sales phase 1 (migration 0169, screens 2026-11-02): a parent like
  // «المشتريات» with «PO العملاء» first and «كروت المعدات»; the key is held
  // by the admin, the custom «المبيعات» role and (view only) «المشتريات».
  // Phase 2 (migration 0172, screens 2026-11-04) adds «كروت التشغيل» (the
  // batch entry of a project's month) and «الشهور» (every month of every
  // card); the writes need sales.manage inside the screens.
  // Card pricing (owner 2026-11-04, migration 0174, «ممكن تسوي صفحة جديدة
  // بدال كروت المعدات, وتخفي الكروت لو احتجناها بعدين»): the section is
  // reduced to ONE listed page, «اسعار المعدات»; the four earlier pages stay
  // hidden (URL only, still gated) and /sales lands on the prices.
  // Migration 0185 (owner 2026-11-08): «PO العملاء» and «كروت المعدات» are
  // listed again, before «اسعار المعدات», and /sales lands on «PO العملاء»;
  // «كروت التشغيل» and «الشهور» stay hidden.
  // 2026-12-05: «كروت المعدات» left this tree for the page «العمليات
  // والتشغيل» (the `operations` entry below); /sales/cards opens that page.
  {
    key: 'sales',
    requires: [{ key: 'sales.view' }],
    children: [
      // 2026-12-06: «عقود التاجير» replaced «PO العملاء» and «اسعار المعدات».
      // 2026-12-07 (owner «خل عقود التاجير تحت العمليات والتشغيل»): it left
      // this tree for the `operations` entry below; «عروض الاسعار» (0199) is
      // the one listed page here, so /sales and the landing of a role that
      // holds sales.view alone open it.
      // 0236 (owner 2026-12-09): «فواتير المبيعات» stood here, before «عروض
      // الاسعار», until 2026-12-13 (the `invoices` entry below).
      { key: 'sales/quotations', requires: [{ key: 'sales.view' }] },
      {
        key: 'sales/timesheets',
        requires: [{ key: 'sales.view' }],
        hidden: true,
      },
      { key: 'sales/months', requires: [{ key: 'sales.view' }], hidden: true },
    ],
  },
  // «العمليات والتشغيل» (owner 2026-12-05, «نبغى نضيف قسم جديد "التشغيل"
  // وتحته العمليات والتشغيل»), under its own sidebar heading «التشغيل»
  // (NAV_GROUPS). Since 2026-12-06 (owner «خليها صفحتين, الكروت والساعات,
  // كلها تحت العمليات والتشغيل») a parent with two pages, «كروت المعدات» and
  // «ساعات التشغيل» (they were two tabs of one page); /operations opens the
  // cards. The readers of the cards, so sales.view and no new key. It sits
  // right AFTER `sales` on purpose: whoever passes it passes `sales` first,
  // so it is never the first open section and no landing page changes.
  // 0266 (owner 2026-12-21, «خليه صفحة لحاله, تحت العمليات والتشغيل, ويكون
  // له صلاحية انا اسندها»): «استخراج كروت الساعات», on its own key; the page
  // reads and writes nothing in the database and its route checks the key
  // again with the caller's token. It was an item of its own after this
  // entry for a day; since 2026-12-21 (owner «واستخراج كروت الساعات خليه تحت
  // بند العمليات والتشغيل») it is the LAST page of this parent, which passes
  // on either key: a holder of timesheets.extract alone sees the parent with
  // that one page and lands on it, a sales.view reader without it does not
  // see it. No landing changed: the entry keeps its place, so whoever
  // passes it on sales.view passes `sales` first, and a holder of the new
  // key alone lands on the page as before.
  {
    key: 'operations',
    requires: [{ key: 'sales.view' }, { key: 'timesheets.extract' }],
    children: [
      { key: 'operations/cards', requires: [{ key: 'sales.view' }] },
      // 2026-12-07: «عقود التاجير», between the cards and the hours (the
      // order of the rental cycle).
      { key: 'operations/contracts', requires: [{ key: 'sales.view' }] },
      { key: 'operations/hours', requires: [{ key: 'sales.view' }] },
      { key: 'timesheet-extract', requires: [{ key: 'timesheets.extract' }] },
    ],
  },
  { key: 'drivers', requires: [{ key: 'drivers.read' }] },
  // Owner 2026-12-05 («والمستخدمون داخل صفحة الاعدادات»): «المستخدمون» left
  // the sidebar for a card of the Settings hub, like «سجل النشاط»; /users and
  // /users/:id still open for users.manage. The `settings` entry passes on
  // users.manage too, so a role that landed here lands on the hub (or on a
  // listed section between the two that it passes: «الاقساط»).
  { key: 'users', requires: [{ key: 'users.manage' }], hidden: true },
  // Owner 2026-10-22: «سجل النشاط» left the sidebar for a Settings card
  // (/activity still opens by link for movements.activity).
  { key: 'activity', requires: [{ key: 'movements.activity' }], hidden: true },
  // Owner 2026-10-22: the Excel import of movements is no longer needed in
  // the menu (the page stays reachable by URL for movements.import).
  {
    key: 'movement-import',
    requires: [{ key: 'movements.import' }],
    hidden: true,
  },
  // «الاقساط» (migration 0203): opened by URL only from 2026-11-18 («مبدئيا
  // لاتضيف للسايد بار»), listed since 2026-11-24 (owner «اضف ادارة الاقساط
  // للسايدبار»), under «المالية»; gated on installments.view.
  {
    key: 'installments',
    requires: [{ key: 'installments.view' }],
  },
  // «مديونيات العملاء» (0276, the Figma page the owner approved; built on his
  // word of 2026-12-22), under «المالية» after «الاقساط».
  {
    key: 'receivables',
    requires: [{ key: 'receivables.view' }],
  },
  {
    key: 'settings',
    requires: [
      { key: 'settings.equipment_types' },
      { key: 'settings.integrations' },
      { key: 'settings.roles' },
      // 0197 (owner 2026-11-15, «خلي الزر في الاعدادات»): «اضافة زيارة كاملة»
      // is a card of the Settings hub, so its holders reach the hub too; every
      // other card there keeps its own gate.
      { key: 'movements.site.add_past_visit' },
      // 0212 (owner 2026-11-24): «اسناد الشركات والمشاريع» is a card of the
      // hub, open to users.manage and to the new users.assignments.
      { key: 'users.manage' },
      { key: 'users.assignments' },
      // Owner 2026-12-10 («ابغاها تكون في الاعدادات»): the identity-extraction
      // page is a card of the hub (/settings/extracting), so its holders
      // reach the hub too.
      { key: 'extracting.view' },
    ],
  },
]

export interface VisibleNavItem {
  key: NavItemKey
  children?: NavChildKey[]
}

export interface NavPermissionState {
  status: PermissionsStatus
  permissions: ReadonlyMap<string, PermissionScope>
}

function passes(
  permissions: ReadonlyMap<string, PermissionScope>,
  gate: NavGate,
): boolean {
  const scope = permissions.get(gate.key)
  if (!scope) return false
  if (gate.scopes && !gate.scopes.includes(scope)) return false
  return (gate.with ?? []).every((other) => passes(permissions, other))
}

function allowed(
  permissions: ReadonlyMap<string, PermissionScope>,
  entry: NavEntry<string>,
): boolean {
  return (
    entry.requires.length === 0 ||
    entry.requires.some((gate) => passes(permissions, gate))
  )
}

function fromPermissions(
  permissions: ReadonlyMap<string, PermissionScope>,
): VisibleNavItem[] {
  const items: VisibleNavItem[] = []
  for (const entry of NAV_ENTRIES) {
    if (entry.hidden || !allowed(permissions, entry)) continue
    if (!entry.children) {
      items.push({ key: entry.key })
      continue
    }
    // A hidden child (0174: the earlier sales pages) is never listed either.
    const children = entry.children
      .filter((child) => !child.hidden && allowed(permissions, child))
      .map((child) => child.key)
    if (children.length) items.push({ key: entry.key, children })
  }
  return items
}

/**
 * The sidebar entries for this user, in menu order.
 *
 * - permissions `ready`: decided by the permission keys (NAV_ENTRIES);
 * - `loading` / `error`: nothing (roles stage 4a: no role fallback);
 * - `routable`, when given, drops entries the current shell cannot open.
 *
 * Every shell calls this with its open pages (2026-10-28: the sidebar for
 * every user). A menu holding nothing but home is still a menu: the sidebar
 * is always there for a user with a home.
 */
export function visibleNavItems(
  state: NavPermissionState,
  routable?: ReadonlySet<string>,
): VisibleNavItem[] {
  const base =
    state.status === 'ready' ? fromPermissions(state.permissions) : []

  return routable
    ? base.flatMap((item): VisibleNavItem[] => {
        if (!routable.has(item.key)) return []
        if (!item.children) return [item]
        const children = item.children.filter((child) => routable.has(child))
        return children.length ? [{ key: item.key, children }] : []
      })
    : base
}

// ===========================================================================
// wave 23 (routing by permissions, step 2) — the shell and the page guards
// ===========================================================================
//
// Which SHELL a signed-in user gets and which pages render inside it are
// decided here from the same permission keys as the sidebar (NAV_ENTRIES plus
// PAGE_GATES below), not from `profiles.role`:
//
//   home.admin    -> 'admin'    the admin home
//   home.foreman  -> 'foreman'  the field home, own-site list
//   home.workshop -> 'workshop' the field home; scope 'all' = the managers'
//                                variant with the embedded admin log
// Every shell has the sidebar and opens every admin-shell page its
// permissions pass (2026-10-28); the shell only decides which home renders
// at / and a few home-specific details (the workshop form, the way back).
//   none of them, but some sidebar section of NAV_ENTRIES passes
//                 -> 'admin'    the sidebar shell WITHOUT the dashboard: the
//                                sidebar lists the passing sections and the
//                                user lands on the first of them (owner
//                                decision 2026-10-13, e.g. equipment.read
//                                alone -> «المعدات» only, landing /equipment)
//   nothing       -> 'none'     the no-permissions page (fail closed)
//
// Precedence admin > foreman > workshop > sections. While the permissions
// load the shell waits ('pending', the bootstrap spinner); after their load
// failed it is 'unavailable' (the load-error page with a retry). Roles stage
// 4a (2026-10-27) removed the role-based fallback routing of before.

/** Every page src/App.tsx can route to. `:id` stands for any detail id. */
export type RoutePage =
  | NavItemKey
  | NavChildKey
  | 'settings/equipment-types'
  | 'settings/workshop-opening-balance'
  | 'settings/afaqy'
  | 'settings/banks'
  | 'settings/quotation-terms'
  | 'settings/assignments'
  | 'settings/document-types'
  | 'settings/roles'
  | 'settings/extracting'
  | 'movements/new'
  | 'movements/:id'
  | 'equipment/:id'
  | 'equipment/new'
  | 'equipment/:id/edit'
  | 'drivers/:id'
  | 'users/:id'
  | 'purchasing/:id'
  | 'purchasing/invoices/new'
  | 'purchasing/invoices/:id'
  | 'sales/:id'
  | 'sales/cards/:id'
  | 'sales/quotations/:id'
  | 'sales/invoices/new'
  | 'sales/invoices/:id'
  | 'installments/new'
  | 'installments/:id'
  | 'installments/:id/edit'
  | 'receivables/match'
  | 'receivables/:id'
  | 'print/export'

type ExtraPage = Exclude<RoutePage, NavItemKey | NavChildKey>

/** The gates of the routable pages that are not sidebar entries. */
const PAGE_GATES: Readonly<Record<ExtraPage, readonly NavGate[]>> = {
  'settings/equipment-types': [{ key: 'settings.equipment_types' }],
  // add_workshop_opening_balance is gated on movements.import (0127).
  'settings/workshop-opening-balance': [{ key: 'movements.import' }],
  'settings/afaqy': [{ key: 'settings.integrations' }],
  // 0177: the banks list is edited by whoever edits the suppliers.
  'settings/banks': [{ key: 'lessors.edit' }],
  // 0199: the quotation terms template, written by the approvers only.
  'settings/quotation-terms': [{ key: 'sales.quotations.approve' }],
  // 0212: the users' companies and projects, apart from the user page.
  'settings/assignments': [
    { key: 'users.manage' },
    { key: 'users.assignments' },
  ],
  // 0216: the equipment document types, opened by link only (owner
  // 2026-11-28 «لاتسوي لها زر في الاعدادات, بس خليه كرابط»).
  'settings/document-types': [{ key: 'equipment.documents.manage' }],
  'settings/roles': [{ key: 'settings.roles' }],
  // Owner 2026-12-10: the identity-extraction page (0128's extracting.view),
  // a Settings page since; /extracting redirects here.
  'settings/extracting': [{ key: 'extracting.view' }],
  'movements/new': [
    { key: 'movements.site.create' },
    { key: 'movements.workshop.create' },
  ],
  // Any read scope: RLS decides which movement rows the user may open.
  'movements/:id': [{ key: 'movements.read' }],
  'equipment/:id': [{ key: 'equipment.read' }],
  // 2026-11-28: the add and edit PAGES (they replaced the form dialog).
  'equipment/new': [{ key: 'equipment.create' }],
  'equipment/:id/edit': [{ key: 'equipment.edit' }],
  'drivers/:id': [{ key: 'drivers.read' }],
  'users/:id': [{ key: 'users.manage' }],
  'purchasing/:id': [{ key: 'purchasing.view' }],
  // 0239: the supplier invoice page; «فاتورة مورد جديدة» for readers who may
  // also write (create_supplier_invoice checks purchasing.manage again).
  'purchasing/invoices/:id': [{ key: 'purchasing.view' }],
  'purchasing/invoices/new': [
    { key: 'purchasing.manage', with: [{ key: 'purchasing.view' }] },
  ],
  // Sales phase 1 (0169): the client PO page and the equipment card page.
  'sales/:id': [{ key: 'sales.view' }],
  'sales/cards/:id': [{ key: 'sales.view' }],
  // 0199: the quotation page.
  'sales/quotations/:id': [{ key: 'sales.view' }],
  // 0236: the invoice page; «فاتورة جديدة» for readers who may also write
  // (create_sales_invoice checks sales.manage again).
  'sales/invoices/:id': [{ key: 'sales.view' }],
  'sales/invoices/new': [{ key: 'sales.manage', with: [{ key: 'sales.view' }] }],
  // 0203: the installment contract page.
  'installments/:id': [{ key: 'installments.view' }],
  // 0209: the contract's form, its own page: readers who may also write.
  'installments/new': [
    { key: 'installments.manage', with: [{ key: 'installments.view' }] },
  ],
  'installments/:id/edit': [
    { key: 'installments.manage', with: [{ key: 'installments.view' }] },
  ],
  // 0276: the client + project page of «مديونيات العملاء».
  'receivables/:id': [{ key: 'receivables.view' }],
  // 2026-12-31: «مطابقة الارصدة»: readers who may also manage.
  'receivables/match': [
    { key: 'receivables.manage', with: [{ key: 'receivables.view' }] },
  ],
  'print/export': [{ key: 'movements.export' }],
}

/** A gate no permission passes (fail closed for an unknown page). */
const CLOSED: readonly NavGate[] = [{ key: '' }]

/**
 * The gates of one routable page: ANY passing gate opens it; an empty list
 * opens it in every shell that has it. Sidebar entries and their children
 * reuse NAV_ENTRIES, so the menu and the guards cannot drift apart.
 */
export function pageGate(page: RoutePage): readonly NavGate[] {
  if (Object.prototype.hasOwnProperty.call(PAGE_GATES, page))
    return PAGE_GATES[page as ExtraPage]
  for (const entry of NAV_ENTRIES) {
    if (entry.key === page) return entry.requires
    for (const child of entry.children ?? [])
      if (child.key === page) return child.requires
  }
  return CLOSED
}

const TOP_LEVEL_PAGES: ReadonlySet<string> = new Set(
  NAV_ENTRIES.map((entry) => entry.key),
)
const SETTINGS_SUBPAGES: ReadonlySet<string> = new Set([
  'equipment-types',
  'workshop-opening-balance',
  'afaqy',
  'banks',
  'quotation-terms',
  'assignments',
  'document-types',
])

/**
 * The page a URL asks for (path segments, no query). Mirrors how src/App.tsx
 * read the URL before wave 23: an unknown path asks for the dashboard.
 */
export function routePageOf(segments: readonly string[]): RoutePage {
  const [first = '', second, third] = segments
  if (first === 'print')
    return second === 'export' ? 'print/export' : 'dashboard'
  if (first === 'movements') {
    if (second === 'new') return 'movements/new'
    return second ? 'movements/:id' : 'dashboard'
  }
  // 2026-11-28: /equipment/new and /equipment/:id/edit are the form pages.
  if (first === 'equipment' && second) {
    if (second === 'new') return 'equipment/new'
    // 2026-12-23: «قائمة المستندات», before the unit id fallback.
    if (second === 'documents') return 'equipment/documents'
    return third === 'edit' ? 'equipment/:id/edit' : 'equipment/:id'
  }
  if (first === 'drivers' && second) return 'drivers/:id'
  if (first === 'users' && second) return 'users/:id'
  // 0203: /installments is the list (a hidden top-level entry); 0209: its
  // form at /installments/new and /installments/:id/edit; any other second
  // segment is a contract id.
  if (first === 'installments' && second) {
    if (second === 'new') return 'installments/new'
    return third === 'edit' ? 'installments/:id/edit' : 'installments/:id'
  }
  // 0276: /receivables/<company>[/<project | none>] is the client + project
  // page of «مديونيات العملاء».
  // 2026-12-31: /receivables/match is «مطابقة الارصدة».
  if (first === 'receivables' && second === 'match') return 'receivables/match'
  if (first === 'receivables' && second) return 'receivables/:id'
  if (first === 'purchasing') {
    // /purchasing opens its first section; any other second
    // segment is a PO id.
    if (!second || second === 'orders') return 'purchasing/orders'
    if (second === 'units') return 'purchasing/units'
    if (second === 'invoices') {
      if (!third) return 'purchasing/invoices'
      return third === 'new' ? 'purchasing/invoices/new' : 'purchasing/invoices/:id'
    }
    return 'purchasing/:id'
  }
  if (first === 'sales') {
    // /sales opens its first section, like /purchasing — since 0185 «PO
    // العملاء» again (0174 had the prices); /sales/cards/:id is an equipment
    // card, any other second segment a client PO id.
    // 2026-12-06: «عقود التاجير» replaced «PO العملاء» and «اسعار المعدات».
    // 2026-12-07: the page lives under «العمليات والتشغيل»; its three old
    // URLs stay aliases of it (the URL is not rewritten), and /sales opens
    // the section's listed page, «عروض الاسعار».
    if (!second) return 'sales/quotations'
    if (second === 'orders' || second === 'prices' || second === 'contracts')
      return 'operations/contracts'
    // 2026-12-05: the cards list lives under «العمليات والتشغيل»; its old URL
    // /sales/cards stays an alias of that page (old links, with their query).
    if (second === 'cards') return third ? 'sales/cards/:id' : 'operations/cards'
    // Phase 2 (0172): the batch entry and the months list.
    if (second === 'timesheets') return 'sales/timesheets'
    if (second === 'months') return 'sales/months'
    // 0236: the sales invoices (/new is the form page), before the client
    // PO id fallback.
    if (second === 'invoices') {
      if (!third) return 'sales/invoices'
      return third === 'new' ? 'sales/invoices/new' : 'sales/invoices/:id'
    }
    // 0199: the quotations, before the client PO id fallback.
    if (second === 'quotations')
      return third ? 'sales/quotations/:id' : 'sales/quotations'
    return 'sales/:id'
  }
  // «العمليات والتشغيل» (2026-12-06): /operations opens its first page.
  if (first === 'operations') {
    if (second === 'hours') return 'operations/hours'
    if (second === 'contracts') return 'operations/contracts'
    return 'operations/cards'
  }
  if (first === 'settings') {
    if (second === 'roles') return 'settings/roles'
    if (second === 'extracting' && segments.length === 2)
      return 'settings/extracting'
    // AdminSettings matches these sub-pages on the exact pathname.
    if (segments.length === 2 && second && SETTINGS_SUBPAGES.has(second))
      return `settings/${second}` as RoutePage
    return 'settings'
  }
  // «الفواتير» (2026-12-13): /invoices opens its first page; the two pages
  // keep their URLs under /sales and /purchasing.
  if (first === 'invoices') return 'sales/invoices'
  // «المعدات»: /fleet opens its first page, the list at /equipment.
  if (first === 'fleet' || first === 'equipment') return 'equipment'
  // «العملاء»: /clients opens its first page; the two pages keep their own
  // top-level URLs.
  if (first === 'clients' || first === 'companies') return 'companies'
  if (first === 'projects') return 'projects'
  // 0266: a page of «العمليات والتشغيل» at its own top-level URL.
  if (first === 'timesheet-extract') return 'timesheet-extract'
  return TOP_LEVEL_PAGES.has(first) ? (first as NavItemKey) : 'dashboard'
}

/** The sidebar entry a page belongs to (the Layout's `activePage`). */
export function navKeyOfPage(page: RoutePage): NavItemKey {
  if (page === 'print/export' || page.startsWith('movements/'))
    return 'dashboard'
  // 2026-12-05: a card hangs under «العمليات والتشغيل», whatever its URL.
  // 2026-12-07: so does a rental contract (/sales/:id).
  if (page === 'sales/cards/:id' || page === 'sales/:id') return 'operations'
  // «الشركات» and «المشاريع» are the pages of «العملاء»; the users pages hang
  // under «الاعدادات» (their hub card).
  if (page === 'companies' || page === 'projects') return 'clients'
  // The equipment pages (list, documents, unit, form) hang under «المعدات».
  if (page.split('/')[0] === 'equipment') return 'fleet'
  // 2026-12-21: «استخراج كروت الساعات» is a page of «العمليات والتشغيل».
  if (page === 'timesheet-extract') return 'operations'
  // 2026-12-13: the two invoice lists, their new-invoice and invoice pages
  // hang under «الفواتير».
  if (page.startsWith('sales/invoices') || page.startsWith('purchasing/invoices'))
    return 'invoices'
  if (page === 'users' || page === 'users/:id') return 'settings'
  return page.split('/')[0] as NavItemKey
}

export type ShellKind =
  | 'admin'
  | 'foreman'
  | 'workshop'
  /** Permissions loaded and they open nothing: the no-permissions page. */
  | 'none'
  /** The permissions failed to load: the load-error page with a retry. */
  | 'unavailable'
  /** The permissions are loading: the bootstrap spinner. */
  | 'pending'

/** Same values as HomeMovementsScope (src/lib/homeScope.ts). */
export type ShellHomeScope =
  | 'all_contexts'
  | 'site_all'
  | 'workshop_all'
  | 'workshop'
  | 'own_site'

export interface ShellPlan {
  kind: ShellKind
  /** 'permissions' once loaded; 'status' while loading or after a failure. */
  source: 'permissions' | 'status'
  /** The field home's movement list, from the home.* scope (field homes). */
  homeScope?: ShellHomeScope
  /**
   * The page a URL the shell does not open lands on: the shell's home
   * ('dashboard'), except in the admin shell without home.admin, where it is
   * the first open section in menu order (src/App.tsx then replaces the URL).
   */
  landing: RoutePage
  /** The pages that render; any other URL renders `landing`. */
  pages: ReadonlySet<RoutePage>
}

type HomeShell = 'admin' | 'foreman' | 'workshop'

/** Every page a shell renders; the gates narrow them further. */
const ADMIN_SHELL_PAGES: readonly RoutePage[] = [
  'dashboard',
  'logs',
  'inquiry',
  'hours',
  'fleet',
  'equipment',
  'equipment/documents',
  'clients',
  'projects',
  'companies',
  'lessors',
  'drivers',
  'users',
  'activity',
  'movement-import',
  'settings',
  'settings/equipment-types',
  'settings/workshop-opening-balance',
  'settings/afaqy',
  'settings/banks',
  'settings/quotation-terms',
  'settings/assignments',
  'settings/document-types',
  'settings/roles',
  'settings/extracting',
  'movements/new',
  'movements/:id',
  'equipment/:id',
  'equipment/new',
  'equipment/:id/edit',
  'drivers/:id',
  'users/:id',
  'purchasing',
  'purchasing/orders',
  'purchasing/units',
  'purchasing/invoices',
  'purchasing/invoices/new',
  'purchasing/invoices/:id',
  'purchasing/:id',
  'sales',
  'sales/timesheets',
  'sales/months',
  'sales/:id',
  'sales/cards/:id',
  'sales/quotations',
  'sales/quotations/:id',
  'sales/invoices',
  'sales/invoices/new',
  'sales/invoices/:id',
  'operations',
  'operations/cards',
  'operations/contracts',
  'operations/hours',
  'timesheet-extract',
  'invoices',
  'installments',
  'installments/new',
  'installments/:id',
  'installments/:id/edit',
  'receivables/match',
  'receivables',
  'receivables/:id',
]
/**
 * The field home's own pages (its home, the inquiry, the movement form and
 * page). Since 2026-10-28 a field shell opens every page of
 * ADMIN_SHELL_PAGES its permissions pass, these included (`fieldPages`), so
 * SHELL_PAGES.foreman / .workshop name only the field home's own pages.
 */
const FIELD_SHELL_PAGES: readonly RoutePage[] = [
  'dashboard',
  'inquiry',
  'movements/new',
  'movements/:id',
]
export const SHELL_PAGES: Readonly<Record<HomeShell, readonly RoutePage[]>> = {
  admin: ADMIN_SHELL_PAGES,
  foreman: FIELD_SHELL_PAGES,
  workshop: FIELD_SHELL_PAGES,
}

/** True when ANY gate of `page` passes (an empty list always passes). */
export function canOpenPage(
  permissions: ReadonlyMap<string, PermissionScope>,
  page: RoutePage,
): boolean {
  const gates = pageGate(page)
  return gates.length === 0 || gates.some((gate) => passes(permissions, gate))
}

function openPages(
  permissions: ReadonlyMap<string, PermissionScope>,
  shellPages: readonly RoutePage[],
): Set<RoutePage> {
  const pages = new Set(
    shellPages.filter((page) => canOpenPage(permissions, page)),
  )
  // The print page renders outside the shell, for anyone who may export.
  if (canOpenPage(permissions, 'print/export')) pages.add('print/export')
  return pages
}

/**
 * The pages of a field home (2026-10-28, the sidebar for every user): every
 * page the admin shell would open with these permissions, its home included
 * (the dashboard gate passes on home.foreman / home.workshop), so the sidebar
 * never offers a link the router refuses.
 */
function fieldPages(
  permissions: ReadonlyMap<string, PermissionScope>,
): Set<RoutePage> {
  return openPages(permissions, ADMIN_SHELL_PAGES).add('dashboard')
}

/**
 * The first sidebar SECTION (every entry but the dashboard) the permissions
 * pass, in menu order; for a parent with children, its first passing child.
 * The entries listed in the sidebar come first; only when none of them
 * passes, the first passing HIDDEN entry (2026-10-28: a role holding only
 * `movements.activity` or `movements.import` lands on that page instead of
 * the no-permissions page). Undefined when no section passes.
 */
function firstOpenSection(
  permissions: ReadonlyMap<string, PermissionScope>,
): RoutePage | undefined {
  for (const hidden of [false, true])
    for (const entry of NAV_ENTRIES) {
      if (
        entry.key === 'dashboard' ||
        Boolean(entry.hidden) !== hidden ||
        !allowed(permissions, entry)
      )
        continue
      if (!entry.children) return entry.key
      // A listed child first; a hidden one (0174) only when no listed child
      // of the section passes.
      const child =
        entry.children.find(
          (item) => !item.hidden && allowed(permissions, item),
        ) ?? entry.children.find((item) => allowed(permissions, item))
      if (child) return child.key
    }
  return undefined
}

/**
 * The shell for this user and the pages that render in it.
 *
 * - permissions `ready`: home.admin > home.foreman > home.workshop, else the
 *   admin shell without its dashboard when any sidebar section passes
 *   (landing on the first one), else 'none';
 * - `loading`: 'pending' (src/App.tsx keeps the bootstrap spinner);
 * - `error`: 'unavailable' (the load-error page with a retry).
 * Neither opens any page (roles stage 4a: no role fallback).
 */
export function planShell(state: NavPermissionState): ShellPlan {
  if (state.status !== 'ready')
    return {
      kind: state.status === 'loading' ? 'pending' : 'unavailable',
      source: 'status',
      landing: 'dashboard',
      pages: new Set(),
    }

  const permissions = state.permissions
  if (permissions.has('home.admin'))
    return {
      kind: 'admin',
      source: 'permissions',
      landing: 'dashboard',
      pages: openPages(permissions, ADMIN_SHELL_PAGES),
    }
  // The foreman home lists the user's own site movements, unless his
  // movements.read scope is wider (all / site / companies / workshop): then
  // the log embedded (owner 2026-10-28, «رئيس الفورمين … مايشوف غير حقه»).
  // The same rule as homeMovementsScopeFromPermissions in src/lib/homeScope.ts.
  if (permissions.has('home.foreman')) {
    const read = permissions.get('movements.read')
    return {
      kind: 'foreman',
      source: 'permissions',
      homeScope:
        read === 'all' || read === 'site' || read === 'companies'
          ? 'site_all'
          : read === 'workshop'
            ? 'workshop_all'
            : 'own_site',
      landing: 'dashboard',
      pages: fieldPages(permissions),
    }
  }
  const workshopScope = permissions.get('home.workshop')
  if (workshopScope)
    return {
      kind: 'workshop',
      source: 'permissions',
      homeScope: workshopScope === 'all' ? 'all_contexts' : 'workshop',
      landing: 'dashboard',
      pages: fieldPages(permissions),
    }
  // No home at all: the admin shell for the sections the permissions open.
  // The dashboard is gated on home.admin, so openPages leaves it out and the
  // user lands on the first open section instead.
  const landing = firstOpenSection(permissions)
  if (!landing)
    return {
      kind: 'none',
      source: 'permissions',
      landing: 'dashboard',
      pages: new Set(),
    }
  return {
    kind: 'admin',
    source: 'permissions',
    landing: settingsOnlyForExtracting(permissions, landing)
      ? 'settings/extracting'
      : landing,
    pages: openPages(permissions, ADMIN_SHELL_PAGES),
  }
}

/**
 * Owner 2026-12-10: a user whose first open section is the Settings hub and
 * whom the hub admits through `extracting.view` alone lands on the
 * extraction page itself (as on its own route before), not on a hub with
 * one card.
 */
function settingsOnlyForExtracting(
  permissions: ReadonlyMap<string, PermissionScope>,
  landing: RoutePage,
): boolean {
  if (landing !== 'settings') return false
  const settings = NAV_ENTRIES.find((entry) => entry.key === 'settings')
  return Boolean(
    settings?.requires.every(
      (gate) => gate.key === 'extracting.view' || !passes(permissions, gate),
    ),
  )
}
