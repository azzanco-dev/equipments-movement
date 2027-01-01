'use client'

import { usePathname, useRouter, useSearchParams } from 'next/navigation'
import dynamic from 'next/dynamic'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { useAuth } from '@/auth/AuthContext'
import { usePermissions } from '@/auth/PermissionsContext'
import { useI18n } from '@/i18n/I18nContext'
import { FullPageSpinner } from '@/components/Spinner'
import { Button } from '@/components/ui/Button'
import { Layout } from '@/components/Layout'
import { TabTitleProvider, useTabTitleRecord } from '@/components/TabTitle'
import { tabTitle } from '@/lib/pageTitle'
import { pageTrail } from '@/lib/pageTrail'
import {
  RENTAL_CONTRACTS_LIST_HREF,
  rentalContractHref,
} from '@/lib/rentalContracts'
import {
  backTargetPath,
  planBack,
  readLastUrls,
  readTrail,
  noteBackPush,
  recordCurrentVisit,
  rememberedUrl,
  type TrailEntry,
} from '@/lib/backNavigation'
import { holdScroll, keptScrollOf } from '@/lib/keepScroll'
import {
  PageTrailProvider,
  type PageTrailValue,
} from '@/components/ui/PageTrail'
import { AuthScreen } from '@/screens/AuthScreen'
import {
  LayoutDashboard,
  FileStack,
  FileText,
  Truck,
  Building2,
  Users,
  Briefcase,
  Contact,
  Settings,
  FileUp,
  History,
  Search,
  ShoppingCart,
  Receipt,
  CalendarClock,
  Clock,
  Gauge,
  Wallet,
} from 'lucide-react'
import { FirstLoginPasswordDialog } from '@/components/FirstLoginPasswordDialog'
import { RouteFallback } from '@/components/RouteFallback'
import { MovementDetailSkeleton } from '@/components/movement/MovementDetailSkeleton'
import {
  navKeyOfPage,
  planShell,
  routePageOf,
  visibleNavItems,
  type NavChildKey,
  type NavItemKey,
  type RoutePage,
  type ShellPlan,
} from '@/lib/navPermissions'
import { movementSkeletonShape } from '@/lib/actionPermissions'
import type { TranslationKey } from '@/i18n/translations'

// What `<main>` shows while a screen's code downloads. These render inside the
// shell, so none of them is the full-screen loader: that one belongs to the
// auth bootstrap only. The list screens and the movement detail get a
// placeholder shaped like their own first frame, so the hand-over to the
// screen's skeleton does not read as a page disappearing and coming back.
const screenLoading = () => <RouteFallback />
const listLoading = () => <RouteFallback variant="list" />
const movementDetailLoading = () => <MovementDetailFallback />

/**
 * The movement detail page's own skeleton, with the same permission-based
 * shape the page picks before its movement row arrives
 * (`movementSkeletonShape`; the neutral site shape until the permissions are
 * ready), so the chunk fallback and the page's first frame are the same
 * picture.
 */
function MovementDetailFallback() {
  const shape = movementSkeletonShape(usePermissions())
  return (
    <MovementDetailSkeleton
      context={shape.context}
      isAdmin={shape.adminMenu}
      canUpload={shape.canUpload}
    />
  )
}

/**
 * Which home a signed-in user lands on, remembered from their last visit on
 * this device. It is only a hint for which public code chunk to warm up while
 * the profile is still loading; it never decides what is rendered — routing
 * below reads the shell from the loaded profile and permissions only.
 */
const LANDING_HINT_KEY = 'em.landing-hint'
type LandingHint = 'admin-home' | 'home'

function landingHintForShell({
  kind,
  landing,
}: ShellPlan): LandingHint | null {
  // The admin shell without home.admin lands on a section, not the home.
  if (kind === 'admin') return landing === 'dashboard' ? 'admin-home' : null
  if (kind === 'foreman' || kind === 'workshop') return 'home'
  return null
}

function readLandingHint(): LandingHint | null {
  try {
    const value = window.localStorage.getItem(LANDING_HINT_KEY)
    return value === 'admin-home' || value === 'home' ? value : null
  } catch {
    return null
  }
}

/**
 * Starts downloading the screen the current URL is about to need, so the chunk
 * is on its way while the profile request is still in flight instead of
 * starting only after it. The `import()` calls resolve to the same chunks the
 * `dynamic()` screens above use; a failed warm-up is ignored because the
 * screen's own import reports a real failure.
 */
function preloadScreenForPath(segments: string[]) {
  const ignore = () => undefined
  if (segments[0] === 'movements' && segments[1]) {
    if (segments[1] === 'new')
      void import('@/screens/MovementCreate').catch(ignore)
    else void import('@/screens/MovementDetail').catch(ignore)
    return
  }
  if (segments.length > 0 && segments[0] !== 'dashboard') return
  const hint = readLandingHint()
  if (hint === 'admin-home')
    void import('@/screens/admin-home/AdminHomeScreen').catch(ignore)
  else if (hint === 'home') void import('@/screens/HomeScreen').catch(ignore)
}

const HomeScreen = dynamic(
  () => import('@/screens/HomeScreen').then((module) => module.HomeScreen),
  { loading: screenLoading },
)
const AdminHomeScreen = dynamic(
  () =>
    import('@/screens/admin-home/AdminHomeScreen').then(
      (module) => module.AdminHomeScreen,
    ),
  { loading: screenLoading },
)
const LogsScreen = dynamic(
  () =>
    import('@/screens/admin-home/LogsScreen').then(
      (module) => module.LogsScreen,
    ),
  { loading: listLoading },
)
const EquipmentInquiryScreen = dynamic(
  () =>
    import('@/screens/inquiry/EquipmentInquiryScreen').then(
      (module) => module.EquipmentInquiryScreen,
    ),
  { loading: screenLoading },
)
const AdminEquipment = dynamic(
  () =>
    import('@/screens/AdminEquipment').then((module) => module.AdminEquipment),
  { loading: listLoading },
)
const EquipmentDocumentsScreen = dynamic(
  () =>
    import('@/screens/equipment/EquipmentDocumentsScreen').then(
      (module) => module.EquipmentDocumentsScreen,
    ),
  { loading: listLoading },
)
const EquipmentDetail = dynamic(
  () =>
    import('@/screens/EquipmentDetail').then(
      (module) => module.EquipmentDetail,
    ),
  { loading: screenLoading },
)
const EquipmentFormPage = dynamic(
  () =>
    import('@/screens/equipment/EquipmentFormPage').then(
      (module) => module.EquipmentFormPage,
    ),
  { loading: screenLoading },
)
const AdminProjects = dynamic(
  () =>
    import('@/screens/AdminProjects').then((module) => module.AdminProjects),
  { loading: listLoading },
)
const AdminCompanies = dynamic(
  () =>
    import('@/screens/AdminCompanies').then((module) => module.AdminCompanies),
  { loading: listLoading },
)
const AdminLessors = dynamic(
  () => import('@/screens/AdminLessors').then((module) => module.AdminLessors),
  { loading: listLoading },
)
const AdminUsers = dynamic(
  () => import('@/screens/AdminUsers').then((module) => module.AdminUsers),
  { loading: listLoading },
)
// Purchasing (migration 0136, screens 2026-10-19): the supplier PO list and
// page, behind the `purchasing.view` gates of src/lib/navPermissions.ts.
const SupplierPosListScreen = dynamic(
  () =>
    import('@/screens/purchasing/SupplierPosListScreen').then(
      (module) => module.SupplierPosListScreen,
    ),
  { loading: listLoading },
)
// «المعدات في المشاريع» (owner 2026-10-24, migration 0147).
const SiteUnitsScreen = dynamic(
  () =>
    import('@/screens/purchasing/SiteUnitsScreen').then(
      (module) => module.SiteUnitsScreen,
    ),
  { loading: listLoading },
)
const SupplierPoDetail = dynamic(
  () =>
    import('@/screens/purchasing/SupplierPoDetail').then(
      (module) => module.SupplierPoDetail,
    ),
  { loading: screenLoading },
)
// «عقود التاجير» (2026-12-06): the page that replaced «اسعار المعدات» and
// «PO العملاء», and the contract page, behind the `sales.view` gates.
const RentalContractsScreen = dynamic(
  () =>
    import('@/screens/sales/RentalContractsScreen').then(
      (module) => module.RentalContractsScreen,
    ),
  { loading: listLoading },
)
const ClientPoDetail = dynamic(
  () =>
    import('@/screens/sales/ClientPoDetail').then(
      (module) => module.ClientPoDetail,
    ),
  { loading: screenLoading },
)
// «العمليات والتشغيل» (owner 2026-12-05; two pages since 2026-12-06): «كروت
// المعدات» (the cards list that was at /sales/cards) and «ساعات التشغيل»;
// behind the `sales.view` gate.
const OperationsCardsScreen = dynamic(
  () =>
    import('@/screens/operations/OperationsScreen').then(
      (module) => module.OperationsCardsScreen,
    ),
  { loading: listLoading },
)
// «ساعات التشغيل»: the month's hub (migration 0225, applied 2026-12-07).
const OperationsHoursScreen = dynamic(
  () =>
    import('@/screens/operations/OperationsHoursHubScreen').then(
      (module) => module.OperationsHoursHubScreen,
    ),
  { loading: listLoading },
)
// 0251: «ساعات التشغيل» of the foremen (/hours).
const ForemanHoursScreen = dynamic(
  () =>
    import('@/screens/operations/ForemanHoursScreen').then(
      (module) => module.ForemanHoursScreen,
    ),
  { loading: listLoading },
)
// 0266: «استخراج كروت الساعات» (/timesheet-extract).
const TimesheetExtractScreen = dynamic(
  () =>
    import('@/screens/operations/TimesheetExtractScreen').then(
      (module) => module.TimesheetExtractScreen,
    ),
  { loading: screenLoading },
)
const EquipmentCardDetail = dynamic(
  () =>
    import('@/screens/sales/EquipmentCardDetail').then(
      (module) => module.EquipmentCardDetail,
    ),
  { loading: screenLoading },
)
// Sales phase 2 (migration 0172, screens 2026-11-04): «كروت التشغيل» (the
// batch entry of one project's month) and «الشهور» (every month of every card).
const CardMonthsBatchScreen = dynamic(
  () =>
    import('@/screens/sales/CardMonthsBatchScreen').then(
      (module) => module.CardMonthsBatchScreen,
    ),
  { loading: screenLoading },
)
const CardMonthsListScreen = dynamic(
  () =>
    import('@/screens/sales/CardMonthsListScreen').then(
      (module) => module.CardMonthsListScreen,
    ),
  { loading: listLoading },
)
// «عروض الاسعار» (migration 0199, owner 2026-11-16): the quotation list and
// page, behind the `sales.view` gates.
const QuotationsListScreen = dynamic(
  () =>
    import('@/screens/sales/QuotationsListScreen').then(
      (module) => module.QuotationsListScreen,
    ),
  { loading: listLoading },
)
const QuotationDetail = dynamic(
  () =>
    import('@/screens/sales/QuotationDetail').then(
      (module) => module.QuotationDetail,
    ),
  { loading: screenLoading },
)
// «فواتير الموردين» (migration 0239, owner 2026-12-13): behind
// `purchasing.view`; the writes inside need `purchasing.manage`.
const SupplierInvoicesScreen = dynamic(
  () =>
    import('@/screens/purchasing/SupplierInvoicesScreen').then(
      (module) => module.SupplierInvoicesScreen,
    ),
  { loading: screenLoading },
)
// «فواتير المبيعات» (migration 0236, owner 2026-12-09): the list, «فاتورة
// جديدة» and the invoice page, behind the `sales.view` / `sales.manage` gates.
const SalesInvoicesListScreen = dynamic(
  () =>
    import('@/screens/sales/SalesInvoicesListScreen').then(
      (module) => module.SalesInvoicesListScreen,
    ),
  { loading: listLoading },
)
// Stage 2 of «فواتير الموردين» (0239): «فاتورة مورد جديدة» and the invoice
// page, behind `purchasing.manage` / `purchasing.view`.
const SupplierInvoiceNewScreen = dynamic(
  () =>
    import('@/screens/purchasing/SupplierInvoiceNewScreen').then(
      (module) => module.SupplierInvoiceNewScreen,
    ),
  { loading: screenLoading },
)
const SupplierInvoiceDetail = dynamic(
  () =>
    import('@/screens/purchasing/SupplierInvoiceDetail').then(
      (module) => module.SupplierInvoiceDetail,
    ),
  { loading: screenLoading },
)
const SalesInvoiceNewScreen = dynamic(
  () =>
    import('@/screens/sales/SalesInvoiceNewScreen').then(
      (module) => module.SalesInvoiceNewScreen,
    ),
  { loading: screenLoading },
)
const SalesInvoiceDetail = dynamic(
  () =>
    import('@/screens/sales/SalesInvoiceDetail').then(
      (module) => module.SalesInvoiceDetail,
    ),
  { loading: screenLoading },
)
// «الاقساط» (migration 0203, owner 2026-11-18): the one page with its four
// tabs and the contract page, behind the `installments.view` gates; a hidden
// entry, opened by URL only.
const InstallmentsScreen = dynamic(
  () =>
    import('@/screens/installments/InstallmentsScreen').then(
      (module) => module.InstallmentsScreen,
    ),
  { loading: screenLoading },
)
const InstallmentContractDetail = dynamic(
  () =>
    import('@/screens/installments/InstallmentContractDetail').then(
      (module) => module.InstallmentContractDetail,
    ),
  { loading: screenLoading },
)
const InstallmentContractFormScreen = dynamic(
  () =>
    import('@/screens/installments/InstallmentContractFormScreen').then(
      (module) => module.InstallmentContractFormScreen,
    ),
  { loading: screenLoading },
)
// «مديونيات العملاء» (migrations 0276 / 0277): the page with its three tabs and
// the client + project page, behind the `receivables.view` gates.
const ReceivablesScreen = dynamic(
  () =>
    import('@/screens/receivables/ReceivablesScreen').then(
      (module) => module.ReceivablesScreen,
    ),
  { loading: screenLoading },
)
const ReceivableAccountScreen = dynamic(
  () =>
    import('@/screens/receivables/ReceivableAccountScreen').then(
      (module) => module.ReceivableAccountScreen,
    ),
  { loading: screenLoading },
)
const ReceivableMatchScreen = dynamic(
  () =>
    import('@/screens/receivables/ReceivableMatchScreen').then(
      (module) => module.ReceivableMatchScreen,
    ),
  { loading: screenLoading },
)
const UserDetail = dynamic(
  () => import('@/screens/UserDetail').then((module) => module.UserDetail),
  { loading: screenLoading },
)
const AdminDrivers = dynamic(
  () => import('@/screens/AdminDrivers').then((module) => module.AdminDrivers),
  { loading: listLoading },
)
const DriverDetail = dynamic(
  () => import('@/screens/DriverDetail').then((module) => module.DriverDetail),
  { loading: screenLoading },
)
const MovementDetail = dynamic(
  () =>
    import('@/screens/MovementDetail').then((module) => module.MovementDetail),
  { loading: movementDetailLoading },
)
const MovementCreate = dynamic(
  () =>
    import('@/screens/MovementCreate').then((module) => module.MovementCreate),
  { loading: screenLoading },
)
const AdminSettings = dynamic(
  () =>
    import('@/screens/AdminSettings').then((module) => module.AdminSettings),
  { loading: screenLoading },
)
// wave 22B: Settings › «الادوار والصلاحيات». Rendered only in the admin
// shell, behind the `settings.roles` page gate (wave 23); the page itself
// checks `settings.roles` again (rolesPageAccess).
const RolesSettings = dynamic(
  () =>
    import('@/components/roles/RolesSettings').then(
      (module) => module.RolesSettings,
    ),
  { loading: screenLoading },
)
// Settings › «استخراج بيانات الاقامة» (owner 2026-12-10; its own route
// /extracting before, which now redirects here). Behind the
// `settings/extracting` page gate (extracting.view); the page checks the
// permission again and fails closed.
const ExtractingScreen = dynamic(
  () => import('@/screens/Extracting').then((module) => module.Extracting),
  { loading: screenLoading },
)
const MovementImport = dynamic(
  () =>
    import('@/screens/MovementImport').then((module) => module.MovementImport),
  { loading: screenLoading },
)
const ActivityScreen = dynamic(
  () =>
    import('@/screens/ActivityScreen').then((module) => module.ActivityScreen),
  { loading: listLoading },
)
// wave-15-export: the print page of the PDF export, without the app chrome.
const PrintExport = dynamic(
  () => import('@/screens/PrintExport').then((module) => module.PrintExport),
  { loading: screenLoading },
)

// wave 23: the label and icon of each sidebar entry. WHICH entries show is
// decided by the user's permissions in src/lib/navPermissions.ts.
const NAV_PRESENTATION: Record<
  NavItemKey,
  { label: TranslationKey; icon: ReactNode }
> = {
  dashboard: { label: 'dashboard', icon: <LayoutDashboard size={18} /> },
  // Owner 2026-10-20: the sidebar calls the log «الدخوليات».
  logs: { label: 'navLogs', icon: <FileText size={18} /> },
  inquiry: { label: 'inquiryPageTitle', icon: <Search size={18} /> },
  hours: { label: 'operationsTabHours', icon: <Clock size={18} /> },
  // «المعدات» (2026-12-23): the parent of the list and the documents.
  fleet: { label: 'equipment', icon: <Truck size={18} /> },
  // «العملاء» (2026-12-05): the parent of «الشركات» and «المشاريع», with the
  // icon the companies had (the client's icon of the details dialog too).
  clients: { label: 'navClients', icon: <Briefcase size={18} /> },
  lessors: { label: 'lessors', icon: <Building2 size={18} /> },
  purchasing: { label: 'purchasing', icon: <ShoppingCart size={18} /> },
  sales: { label: 'sales', icon: <Receipt size={18} /> },
  // Owner 2026-12-12 («غير ايقونة تخطيط القلب حق العمليات»): a gauge, not
  // the heartbeat line.
  operations: { label: 'navOperations', icon: <Gauge size={18} /> },
  // «الفواتير» (2026-12-13): a stack of documents, the invoices of both
  // sides (the sales already have the single receipt).
  invoices: { label: 'navInvoices', icon: <FileStack size={18} /> },
  drivers: { label: 'drivers', icon: <Contact size={18} /> },
  users: { label: 'users', icon: <Users size={18} /> },
  activity: { label: 'activityLog', icon: <History size={18} /> },
  'movement-import': { label: 'movementImport', icon: <FileUp size={18} /> },
  installments: { label: 'installments', icon: <CalendarClock size={18} /> },
  receivables: { label: 'receivables', icon: <Wallet size={18} /> },
  settings: { label: 'settings', icon: <Settings size={18} /> },
}

const NAV_CHILD_LABELS: Record<NavChildKey, TranslationKey> = {
  equipment: 'navEquipmentList',
  'equipment/documents': 'navEquipmentDocuments',
  companies: 'companies',
  projects: 'projects',
  'purchasing/orders': 'supplierPos',
  'purchasing/units': 'siteUnits',
  'purchasing/invoices': 'supplierInvoices',
  'sales/timesheets': 'cardTimesheets',
  'sales/months': 'cardMonths',
  'sales/invoices': 'salesInvoices',
  'sales/quotations': 'quotations',
  'operations/cards': 'operationsTabCards',
  'operations/contracts': 'clientPos',
  'operations/hours': 'operationsTabHours',
  // 0266: a page of «العمليات والتشغيل» since 2026-12-21.
  'timesheet-extract': 'timesheetExtractTitle',
}

/**
 * wave 23 (routing by permissions, step 2): the account has a profile but its
 * permissions open no page at all. Fail closed, with a way out.
 */
function NoPermissionsPage({ onSignOut }: { onSignOut: () => void }) {
  const { t } = useI18n()
  return (
    <div className="flex min-h-[100dvh] items-center justify-center p-4">
      <div className="card w-full max-w-md space-y-4 text-center">
        <h1 className="text-lg font-semibold">{t('noPermissionsTitle')}</h1>
        <p className="text-muted">{t('noPermissionsBody')}</p>
        <Button variant="primary" className="mx-auto" onClick={onSignOut}>
          {t('signOut')}
        </Button>
      </div>
    </div>
  )
}

function AppContent() {
  const { profile, session, loading, profileLoadError, retryProfile, signOut } =
    useAuth()
  const { t } = useI18n()
  // wave 23: the shell, its page guards and the sidebar follow the
  // permissions (re-evaluated when the roles page calls reload()). Roles
  // stage 4a: no role fallback; while they load the bootstrap spinner stays
  // up and a failed load shows the load-error page with a retry (planShell
  // in src/lib/navPermissions.ts).
  const permissionState = usePermissions()
  const router = useRouter()
  const pathname = usePathname()
  const searchParams = useSearchParams()
  const segments = pathname.split('/').filter(Boolean)
  const movementType = searchParams.get('type') === 'exit' ? 'exit' : 'entry'
  // The id of a detail page (/movements/:id, /equipment/:id, ...).
  const detailId = segments[1] ?? ''

  const {
    status: permissionStatus,
    permissions,
    reload: reloadPermissions,
  } = permissionState
  const shell = useMemo(
    () => planShell({ status: permissionStatus, permissions }),
    [permissionStatus, permissions],
  )
  const requested = routePageOf(segments)
  // A page this user may not open renders the shell's landing page: its home,
  // as an unknown URL always did, or the first open section of an admin shell
  // without home.admin.
  const page: RoutePage = shell.pages.has(requested) ? requested : shell.landing

  // The browser tab's title follows the page (owner 2026-10-25); a detail
  // page adds its record through useTabTitle. Signed out: the app's name.
  const tabTitleRecord = useTabTitleRecord()
  const documentTitle = profile
    ? tabTitle(page, t, tabTitleRecord, movementType)
    : t('tabAppName')
  useEffect(() => {
    if (documentTitle) document.title = documentTitle
  }, [documentTitle])

  // Every page opens at its top, except a link that asked to keep the page
  // where it is (AppLink `keepScroll`, src/lib/keepScroll.ts).
  useEffect(() => {
    const top = keptScrollOf(pathname, Date.now())
    if (top === null) {
      window.scrollTo({ top: 0, left: 0, behavior: 'instant' })
      return
    }
    return holdScroll(top)
  }, [pathname])

  // The back rule (owner 2026-11-07, «نبغى نضبط ازرار الرجوع»): the app's
  // own trail of the URLs shown in this tab (src/lib/backNavigation.ts).
  const searchString = searchParams.toString()
  const currentUrl = searchString ? `${pathname}?${searchString}` : pathname
  // The router remounts this component on every path change, so whether this
  // is the tab's first render is kept by the module, not by a ref here.
  const [navTrail, setNavTrail] = useState<readonly TrailEntry[]>([])
  useEffect(() => {
    setNavTrail(recordCurrentVisit(currentUrl))
  }, [currentUrl])

  // Warm the screen's chunk as soon as a session is known, while the profile
  // is still loading.
  const signedIn = Boolean(session)
  useEffect(() => {
    if (!signedIn) return
    preloadScreenForPath(pathname.split('/').filter(Boolean))
  }, [signedIn, pathname])

  const landingHint = profile ? landingHintForShell(shell) : null
  useEffect(() => {
    if (!landingHint) return
    try {
      window.localStorage.setItem(LANDING_HINT_KEY, landingHint)
    } catch {
      // Storage can be unavailable (private mode); the hint is optional.
    }
  }, [landingHint])

  // The admin shell without home.admin has no dashboard: a URL it does not
  // open (including /dashboard, where the header logo points) lands on its
  // first open section, and the URL is replaced so it matches the page.
  // The identity-extraction page is a Settings page since 2026-12-10
  // (`settings/extracting`); a user it alone opens lands there.
  const landingRedirect =
    profile && !shell.pages.has(requested)
      ? shell.landing !== 'dashboard'
        ? `/${shell.landing}`
        : null
      : null
  useEffect(() => {
    if (landingRedirect) router.replace(landingRedirect)
  }, [landingRedirect, router])

  // Full-screen loader for the auth bootstrap, which includes the
  // permissions (roles stage 4a: every account waits for them, nothing is
  // decided from the role meanwhile).
  const waitingForPermissions =
    Boolean(profile) && !profileLoadError && shell.kind === 'pending'
  if (loading || waitingForPermissions) return <FullPageSpinner />
  if (session && profileLoadError)
    return (
      <div className="flex min-h-[100dvh] items-center justify-center p-4">
        <div className="card w-full max-w-md space-y-4 text-center">
          <p>{t('profileLoadError')}</p>
          <Button variant="primary" className="mx-auto" onClick={retryProfile}>
            {t('retry')}
          </Button>
        </div>
      </div>
    )
  if (!profile) return <AuthScreen />

  const passwordDialog = <FirstLoginPasswordDialog />

  // wave-15-export: the PDF export's print page renders outside the layout
  // (no sidebar or header). It reads a payload the export left in this tab
  // and fetches nothing; wave 23 opens it for `movements.export`.
  if (requested === 'print/export' && shell.pages.has('print/export'))
    return <PrintExport payloadKey={searchParams.get('key')} />

  // Fail closed: the permissions failed to load (or, defensively, are still
  // loading). Nothing is guessed from the role; the user retries or signs
  // out.
  if (shell.kind === 'unavailable' || shell.kind === 'pending')
    return (
      <div className="flex min-h-[100dvh] items-center justify-center p-4">
        <div className="card w-full max-w-md space-y-4 text-center">
          <p>{t('permissionsLoadError')}</p>
          <div className="flex flex-wrap justify-center gap-2">
            <Button variant="primary" onClick={() => void reloadPermissions()}>
              {t('retry')}
            </Button>
            <Button variant="outline" onClick={() => void signOut()}>
              {t('signOut')}
            </Button>
          </div>
        </div>
      </div>
    )
  if (shell.kind === 'none')
    return <NoPermissionsPage onSignOut={() => void signOut()} />

  const openMovement = (id: string) => router.push(`/movements/${id}`)
  const backToDashboard = () => router.push('/dashboard')
  // Back: the page before in this tab, else the parent list with the filters
  // it last had (the one back rule of every detail and settings page).
  const goBackTo = (fallbackPath: string) => () => {
    const plan = planBack(
      readTrail(),
      rememberedUrl(readLastUrls(), fallbackPath),
    )
    if (plan.kind === 'history') router.back()
    else {
      noteBackPush(plan.url)
      router.push(plan.url)
    }
  }
  const navigate = (target: string) => router.push(`/${target}`)

  // Every shell has the sidebar (owner 2026-10-28: «نبغى نضيف السايد بار
  // للجميع، بس التابات الي فيه بحسب صلاحيات كل مستخدم»): the admin shell
  // (home.admin, or any admin-shell section without a home, with the
  // dashboard closed and the landing on the first section) and the foreman
  // and workshop homes alike. Each page renders only when its gate passes;
  // the shell decides which home renders at 'dashboard' — AdminHomeScreen
  // for home.admin, the field HomeScreen (its list from the home.*
  // permission scope) for home.foreman / home.workshop. Every other kind
  // returned above; the compiler checks it, so nothing falls through.
  const shellKind: 'admin' | 'foreman' | 'workshop' = shell.kind
  const fieldHome = shellKind === 'foreman' || shellKind === 'workshop'
  // The sidebar lists the sections the permissions pass; the routable set is
  // the shell's open pages, so the menu and the guards agree.
  const navItems = visibleNavItems(permissionState, shell.pages).map(
    (item) => ({
      key: item.key,
      label: t(NAV_PRESENTATION[item.key].label),
      icon: NAV_PRESENTATION[item.key].icon,
      children: item.children?.map((child) => ({
        key: child,
        label: t(NAV_CHILD_LABELS[child]),
      })),
    }),
  )
  const canOpenEquipment = shell.pages.has('equipment/:id')
  const canCreateMovement = shell.pages.has('movements/new')
  const canOpenLogs = shell.pages.has('logs')

  // The trail above a detail or settings page (approved on /ui-kit «المسار
  // وازرار الرجوع», variant «ب»); a parent the shell does not open is text.
  const trail = pageTrail(page, t, tabTitleRecord, {
    fieldHome,
    movementType,
    recordPath:
      page === 'installments/:id/edit'
        ? `/installments/${detailId}`
        : page === 'equipment/:id/edit'
          ? `/equipment/${detailId}`
          : undefined,
    opens: (path) =>
      shell.pages.has(routePageOf(path.split('/').filter(Boolean))),
  })
  let trailValue: PageTrailValue | null = null
  if (trail) {
    const lastUrls = readLastUrls()
    const toParent =
      backTargetPath(navTrail, trail.parentPath) === trail.parentPath
    trailValue = {
      trail: {
        ...trail,
        crumbs: trail.crumbs.map((crumb) =>
          crumb.href
            ? { ...crumb, href: rememberedUrl(lastUrls, crumb.href) }
            : crumb,
        ),
      },
      back: goBackTo(trail.parentPath),
      backLabel: toParent
        ? t('backToPage').replace('{name}', trail.parentLabel)
        : t('back'),
      phoneLabel: toParent ? trail.parentLabel : t('back'),
    }
  }

  return (
    <PageTrailProvider value={trailValue}>
      <Layout
        activePage={navKeyOfPage(page)}
        onNavigate={navigate}
        navItems={navItems}
        opens={(target) => shell.pages.has(target)}
      >
        {landingRedirect ? (
          <RouteFallback />
        ) : page === 'movements/new' ? (
          <MovementCreate
            movementType={movementType}
            // 2026-10-28: on the workshop home the shell decides the form:
            // the workshop form for a holder of movements.workshop.create,
            // even when he also holds movements.site.create. Never on the
            // admin or foreman shell.
            workshopForm={
              shellKind === 'workshop' &&
              permissions.has('movements.workshop.create')
            }
            // A field home goes back to its home, the admin shell to the log.
            onClose={goBackTo(fieldHome ? '/dashboard' : '/logs')}
            onViewMovement={openMovement}
            onGoHome={backToDashboard}
          />
        ) : page === 'movements/:id' ? (
          <MovementDetail
            movementId={detailId}
            onBack={goBackTo(fieldHome ? '/dashboard' : '/logs')}
            onNavigateMovement={openMovement}
          />
        ) : page === 'equipment/new' ? (
          <EquipmentFormPage
            equipmentId={null}
            onBack={goBackTo('/equipment')}
            onSaved={(id) => router.replace(`/equipment/${id}`)}
          />
        ) : page === 'equipment/:id/edit' ? (
          <EquipmentFormPage
            equipmentId={detailId}
            onBack={goBackTo(`/equipment/${detailId}`)}
            // Back to the unit it was opened from, so the trail has no second
            // copy of it.
            onSaved={(id) => goBackTo(`/equipment/${id}`)()}
          />
        ) : page === 'equipment/:id' ? (
          <EquipmentDetail
            equipmentId={detailId}
            onBack={goBackTo('/equipment')}
            onEdit={(equipment) =>
              router.push(`/equipment/${encodeURIComponent(equipment.id)}/edit`)
            }
            onSelectMovement={openMovement}
            onOpenPo={
              shell.pages.has('purchasing/:id')
                ? (id) => router.push(`/purchasing/${id}`)
                : undefined
            }
            onOpenClientPo={
              shell.pages.has('sales/:id')
                ? (id) => router.push(`/sales/${id}`)
                : undefined
            }
          />
        ) : page === 'sales/:id' ? (
          <ClientPoDetail
            poId={detailId}
            onBack={goBackTo(RENTAL_CONTRACTS_LIST_HREF)}
            onOpenEquipment={
              canOpenEquipment
                ? (id) => router.push(`/equipment/${id}`)
                : undefined
            }
          />
        ) : page === 'sales/cards/:id' ? (
          <EquipmentCardDetail
            cardId={segments[2] ?? ''}
            onBack={goBackTo('/operations/cards')}
            onOpenEquipment={
              canOpenEquipment
                ? (id) => router.push(`/equipment/${id}`)
                : undefined
            }
            onOpenMovement={
              shell.pages.has('movements/:id') ? openMovement : undefined
            }
            onOpenClientPo={(id) => router.push(`/sales/${id}`)}
            onOpenSupplierPo={
              shell.pages.has('purchasing/:id')
                ? (id) => router.push(`/purchasing/${id}`)
                : undefined
            }
            onOpenCard={(id) => router.push(`/sales/cards/${id}`)}
          />
        ) : page === 'sales/quotations/:id' ? (
          <QuotationDetail
            quotationId={segments[2] ?? ''}
            onBack={goBackTo('/sales/quotations')}
            onDeleted={() => router.replace('/sales/quotations')}
            onOpenQuotation={(id) => router.push(`/sales/quotations/${id}`)}
          />
        ) : page === 'purchasing/invoices/new' ? (
          <SupplierInvoiceNewScreen
            onBack={goBackTo('/purchasing/invoices')}
            onSaved={(target) => router.replace(target)}
          />
        ) : page === 'purchasing/invoices/:id' ? (
          <SupplierInvoiceDetail
            invoiceId={segments[2] ?? ''}
            onBack={goBackTo('/purchasing/invoices')}
            onDeleted={() => router.replace('/purchasing/invoices?tab=invoices')}
          />
        ) : page === 'sales/invoices/new' ? (
          <SalesInvoiceNewScreen
            onBack={goBackTo('/sales/invoices')}
            onSaved={(target) => router.replace(target)}
          />
        ) : page === 'sales/invoices/:id' ? (
          <SalesInvoiceDetail
            invoiceId={segments[2] ?? ''}
            onBack={goBackTo('/sales/invoices')}
            onDeleted={() => router.replace('/sales/invoices')}
          />
        ) : page === 'installments/new' ? (
          <InstallmentContractFormScreen
            contractId={null}
            onBack={goBackTo('/installments')}
            onSaved={(id) => router.replace(`/installments/${id}`)}
          />
        ) : page === 'installments/:id/edit' ? (
          <InstallmentContractFormScreen
            contractId={detailId}
            onBack={goBackTo(`/installments/${detailId}`)}
            // Back to the contract it was opened from, so the trail has no
            // second copy of it.
            onSaved={(id) => goBackTo(`/installments/${id}`)()}
          />
        ) : page === 'receivables/match' ? (
          <ReceivableMatchScreen onBack={goBackTo('/receivables')} />
        ) : page === 'receivables/:id' ? (
          <ReceivableAccountScreen
            // Remount per account: its chips and sort start over.
            key={`${segments[1] ?? ''}/${segments[2] ?? ''}`}
            companyId={segments[1] ?? ''}
            projectSegment={segments[2]}
            onBack={goBackTo('/receivables')}
          />
        ) : page === 'installments/:id' ? (
          <InstallmentContractDetail
            contractId={detailId}
            onBack={goBackTo('/installments')}
            onDeleted={() => router.replace('/installments?tab=contracts')}
          />
        ) : page === 'purchasing/:id' ? (
          <SupplierPoDetail
            poId={detailId}
            onBack={goBackTo('/purchasing/orders')}
            onDeleted={() => router.replace('/purchasing/orders')}
            onOpenEquipment={
              canOpenEquipment
                ? (id) => router.push(`/equipment/${id}`)
                : undefined
            }
          />
        ) : page === 'drivers/:id' ? (
          <DriverDetail driverId={detailId} onBack={goBackTo('/drivers')} />
        ) : page === 'users/:id' ? (
          <UserDetail userId={detailId} onBack={goBackTo('/users')} />
        ) : (
          <>
            {page === 'dashboard' && fieldHome && (
              <HomeScreen
                movementsScope={shell.homeScope}
                onSelectMovement={openMovement}
                onCreateMovement={(type) =>
                  router.push(`/movements/new?type=${type}`)
                }
              />
            )}
            {page === 'dashboard' && !fieldHome && (
              <AdminHomeScreen
                onSelectMovement={openMovement}
                canOpenLogs={canOpenLogs}
                canOpenPage={(target) => shell.pages.has(target)}
                onSelectEquipment={
                  canOpenEquipment
                    ? (id) => router.push(`/equipment/${id}`)
                    : undefined
                }
                onCreateMovement={
                  canCreateMovement
                    ? (type) => router.push(`/movements/new?type=${type}`)
                    : undefined
                }
              />
            )}
            {page === 'logs' && (
              <LogsScreen
                onSelectMovement={openMovement}
                // 2026-10-28: a holder of movements.workshop.classify without
                // a home (a custom role in this shell) classifies here. The
                // home.admin holders keep the /logs of before.
                selfClassify={
                  permissions.has('movements.workshop.classify') &&
                  !permissions.has('home.admin')
                }
              />
            )}
            {page === 'inquiry' && (
              <EquipmentInquiryScreen onSelectMovement={openMovement} />
            )}
            {page === 'equipment' && (
              <AdminEquipment
                onSelectEquipment={(id) => router.push(`/equipment/${id}`)}
              />
            )}
            {page === 'equipment/documents' && <EquipmentDocumentsScreen />}
            {page === 'projects' && <AdminProjects />}
            {page === 'companies' && <AdminCompanies />}
            {page === 'lessors' && <AdminLessors />}
            {page === 'purchasing/orders' && (
              <SupplierPosListScreen
                onSelectPo={(id) => router.push(`/purchasing/${id}`)}
              />
            )}
            {page === 'purchasing/units' && (
              <SiteUnitsScreen
                onSelectPo={(id) => router.push(`/purchasing/${id}`)}
                onSelectMovement={
                  shell.pages.has('movements/:id') ? openMovement : undefined
                }
              />
            )}
            {page === 'purchasing/invoices' && (
              <SupplierInvoicesScreen
                canCreate={shell.pages.has('purchasing/invoices/new')}
                canOpenSalesInvoice={shell.pages.has('sales/invoices/:id')}
                onOpenInvoice={
                  shell.pages.has('purchasing/invoices/:id')
                    ? (id) => router.push(`/purchasing/invoices/${id}`)
                    : undefined
                }
                onOpenPo={
                  shell.pages.has('purchasing/:id')
                    ? (id) => router.push(`/purchasing/${id}`)
                    : undefined
                }
              />
            )}
            {page === 'operations/contracts' && (
              <RentalContractsScreen
                onOpenCard={(id) => router.push(`/sales/cards/${id}`)}
                onOpenSupplierPo={
                  shell.pages.has('purchasing/:id')
                    ? (id) => router.push(`/purchasing/${id}`)
                    : undefined
                }
                onSelectContract={(id) => router.push(rentalContractHref(id))}
              />
            )}
            {page === 'operations/cards' && (
              <OperationsCardsScreen
                onSelectCard={(id) => router.push(`/sales/cards/${id}`)}
                // The card's pills are links only to pages the shell opens.
                onOpenSupplierPo={
                  shell.pages.has('purchasing/:id')
                    ? (id) => router.push(`/purchasing/${id}`)
                    : undefined
                }
                onOpenContract={
                  shell.pages.has('sales/:id')
                    ? (id) => router.push(`/sales/${id}`)
                    : undefined
                }
              />
            )}
            {page === 'operations/hours' && <OperationsHoursScreen />}
            {page === 'hours' && <ForemanHoursScreen />}
            {page === 'timesheet-extract' && <TimesheetExtractScreen />}
            {page === 'sales/timesheets' && (
              <CardMonthsBatchScreen
                onOpenCard={(id) => router.push(`/sales/cards/${id}`)}
              />
            )}
            {page === 'sales/months' && (
              <CardMonthsListScreen
                onSelectCard={(id) => router.push(`/sales/cards/${id}`)}
              />
            )}
            {page === 'sales/invoices' && (
              <SalesInvoicesListScreen
                onSelectInvoice={(id) =>
                  router.push(`/sales/invoices/${encodeURIComponent(id)}`)
                }
                canCreate={shell.pages.has('sales/invoices/new')}
              />
            )}
            {page === 'sales/quotations' && (
              <QuotationsListScreen
                onSelectQuotation={(id) =>
                  router.push(`/sales/quotations/${id}`)
                }
                canOpenTerms={shell.pages.has('settings/quotation-terms')}
              />
            )}
            {page === 'drivers' && (
              <AdminDrivers
                onSelectDriver={(id) => router.push(`/drivers/${id}`)}
              />
            )}
            {page === 'users' && (
              <AdminUsers
                onSelectUser={(id) => router.push(`/users/${id}`)}
                // A page of the Settings hub since 2026-12-05.
                onBack={goBackTo('/settings')}
              />
            )}
            {page === 'installments' && (
              <InstallmentsScreen />
            )}
            {page === 'receivables' && <ReceivablesScreen />}
            {page === 'movement-import' && <MovementImport />}
            {page === 'activity' && <ActivityScreen />}
            {page === 'settings/roles' && <RolesSettings />}
            {page === 'settings/extracting' && (
              <ExtractingScreen onBack={goBackTo('/settings')} />
            )}
            {/* AdminSettings picks its sub-page from the pathname. */}
            {(page === 'settings' ||
              page === 'settings/equipment-types' ||
              page === 'settings/workshop-opening-balance' ||
              page === 'settings/afaqy' ||
              page === 'settings/banks' ||
              page === 'settings/quotation-terms' ||
              page === 'settings/assignments' ||
              page === 'settings/document-types') && <AdminSettings />}
          </>
        )}
      </Layout>
      {passwordDialog}
    </PageTrailProvider>
  )
}

export default function App() {
  return (
    <TabTitleProvider>
      <AppContent />
    </TabTitleProvider>
  )
}
