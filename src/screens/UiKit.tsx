import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  FileText,
  Info,
  LayoutDashboard,
  LogIn,
  LogOut,
  MapPin,
  Moon,
  Search,
  Settings,
  Sun,
  Truck,
  Wrench,
} from 'lucide-react'
import { useAuth } from '@/auth/AuthContext'
import { usePermissions } from '@/auth/PermissionsContext'
import { rolesPageAccess } from '@/lib/permissions'
import { useI18n } from '@/i18n/I18nContext'
import { useTheme } from '@/theme/ThemeContext'
import { AuthScreen } from '@/screens/AuthScreen'
import { FullPageSpinner } from '@/components/Spinner'
import {
  BadgesShowcase,
  ButtonsShowcase,
  FieldsShowcase,
} from '@/screens/ui-kit/ComponentShowcase'
import { OverlayShowcase } from '@/screens/ui-kit/OverlayShowcase'
import { BadgeStylesShowcase } from '@/screens/ui-kit/BadgeStylesShowcase'
import { SelectPlaceholderShowcase } from '@/screens/ui-kit/SelectPlaceholderShowcase'
import { DateAndFloatingShowcase } from '@/screens/ui-kit/DateAndFloatingShowcase'
import { FeedbackAndFormShowcase } from '@/screens/ui-kit/FeedbackAndFormShowcase'
import { PhotoGalleryShowcase } from '@/screens/ui-kit/PhotoGalleryShowcase'
import { LastEntrySummaryShowcase } from '@/screens/ui-kit/LastEntrySummaryShowcase'
import { ImageCompressionShowcase } from '@/screens/ui-kit/ImageCompressionShowcase'
import { LightboxShowcase } from '@/screens/ui-kit/LightboxShowcase'
import { MiniTableShowcase } from '@/screens/ui-kit/MiniTableShowcase'
import { NoticeShowcase } from '@/screens/ui-kit/NoticeShowcase'
import { DetailPagesShowcase } from '@/screens/ui-kit/DetailPagesShowcase'
import { FilterBarShowcase } from '@/screens/ui-kit/FilterBarShowcase'
import { MultiSelectShowcase } from '@/screens/ui-kit/MultiSelectShowcase'
import { DataTableShowcase } from '@/screens/ui-kit/DataTableShowcase'
import { HomeMockupShowcase } from '@/screens/ui-kit/HomeMockupShowcase'
import { EquipmentInquiryShowcase } from '@/screens/ui-kit/EquipmentInquiryShowcase'
import { RolesPageMockup } from '@/screens/ui-kit/RolesPageMockup'
import { PurchasingMockup } from '@/screens/ui-kit/PurchasingMockup'
import { SiteUnitsMockup } from '@/screens/ui-kit/SiteUnitsMockup'
import { MobileSearchFieldShowcase } from '@/screens/ui-kit/MobileSearchFieldShowcase'
import { InquiryRedesignMockup } from '@/screens/ui-kit/InquiryRedesignMockup'
import { InquiryAllStatesShowcase } from '@/screens/ui-kit/InquiryAllStatesShowcase'
import { HomeRedesignMockup } from '@/screens/ui-kit/HomeRedesignMockup'
import { DenseDashboardMockup } from '@/screens/ui-kit/DenseDashboardMockup'
import { SalesMockup } from '@/screens/ui-kit/SalesMockup'
import { ActivityMockup } from '@/screens/ui-kit/ActivityMockup'
import { BankLogosMockup } from '@/screens/ui-kit/BankLogosMockup'
import { BreadcrumbsMockup } from '@/screens/ui-kit/BreadcrumbsMockup'
import { InstallmentsMockup } from '@/screens/ui-kit/InstallmentsMockup'
import { PartyDocumentsMockup } from '@/screens/ui-kit/PartyDocumentsMockup'
import { ClientPoPageMockup } from '@/screens/ui-kit/ClientPoPageMockup'
import { HomeDashboardV2Mockup } from '@/screens/ui-kit/HomeDashboardV2Mockup'
import { AppHeaderV2Mockup } from '@/screens/ui-kit/AppHeaderV2Mockup'
import { TakweenBrandShowcase } from '@/screens/ui-kit/TakweenBrandShowcase'
import {
  UiKitGroup,
  UiKitIndex,
  UiKitSection,
  useActiveSection,
  type UiKitIndexGroup,
  type UiKitStatus,
} from '@/screens/ui-kit/UiKitLayout'
import {
  PALETTE_DIRECTIONS,
  contrastRatio,
  type PaletteDirection,
  type PaletteTokens,
} from '@/screens/ui-kit/palettes'

// Review page for design-system decisions. It is open in development so the
// product owner and Claude can review without a session; production requires
// an admin. All preview content is sample data.
// Roles stage 4a: «admin» is the permission `settings.roles` (an admin-only
// key, 0126), not `profiles.role`; fail closed while it loads or failed.
const OPEN_WITHOUT_SESSION = process.env.NODE_ENV !== 'production'

export function UiKit() {
  const { profile, loading } = useAuth()
  const permissions = usePermissions()
  const { t } = useI18n()
  if (!OPEN_WITHOUT_SESSION) {
    if (loading) return <FullPageSpinner />
    if (!profile) return <AuthScreen />
    const access = rolesPageAccess(permissions.status, permissions.permissions)
    if (access === 'loading') return <FullPageSpinner />
    if (access !== 'allowed')
      return (
        <div className="flex min-h-[100dvh] items-center justify-center p-4">
          <p className="card max-w-md text-center">
            {t(
              access === 'error'
                ? 'permissionsLoadError'
                : 'userPermissionError',
            )}
          </p>
        </div>
      )
  }
  return <UiKitContent />
}

type Mode = 'light' | 'dark'

// Approved by the product owner on 2026-09-15.
const APPROVED_PALETTE: PaletteDirection['id'] = 'current'

// One entry per section of the page. «معتمد» marks only what AGENTS.md
// records as approved by the owner: the palette and tokens (2026-09-15), the
// control heights (2026-09-16) and the shared components built on Radix. The
// rest stays «قيد المراجعة».
type SectionDef = {
  id: string
  title: string
  purpose: string
  status: UiKitStatus
  defaultOpen?: boolean
  element: ReactNode
}

const SCREEN_SECTIONS: SectionDef[] = [
  {
    // Owner 2026-11-08: «طيب برضه ابغاك تسوي تصميم جديد للheader اللي فيه
    // اللوقو والايقونات», after the home v2 mockup. Approved the same day as
    // «ب» («اعتمد الشعار مع القائمة الجانبية»), the WhatsApp state staying
    // in the sidebar («بوابة الواتس خليها نفس مكانها»).
    id: 'app-header-v2',
    title: 'نموذج الهيدر الجديد (من الصور المرجعية)',
    purpose:
      'الشريط العلوي: الشعار الكامل في مربع بعرض القائمة الجانبية، بحث عام بـ Ctrl K، التاريخ والوقت، ايقونات اللغة والمظهر، والمستخدم بقائمته. حالة واتساب تبقى في القائمة الجانبية. المعتمد: «ب»، وطبق على الهيدر.',
    status: 'approved',
    defaultOpen: true,
    element: <AppHeaderV2Mockup />,
  },
  {
    // Owner 2026-11-18: installments become a section of this program in the
    // simplest shape («ابغاه يكون ضمن البرنامج الرئيسي», «بابسط شكل»), drawn
    // in Figma first, then «سويها في ui-kit». The contract takes a free title
    // («مانبغى نحصرها على المعدات»). Database: migration 0203, not applied.
    // Approved 2026-11-18 («اعتمد وابني»): the real screens are /installments
    // and /installments/:id (src/screens/installments).
    id: 'installments',
    title: 'نموذج شاشات الاقساط',
    purpose:
      'صفحة واحدة بتبويبات «اللوحة» و«العقود» و«الاستحقاقات» و«الجهات»، وصفحة العقد بجدول اقساطه وسداداته وسجله، ونوافذ العقد الجديد وتسجيل السداد والغاءه واضافة جهة. بتصميم النموذج السابق على النموذج المبسط. نموذج تفاعلي ببيانات تجريبية: لا شي ينحفظ.',
    status: 'approved',
    defaultOpen: true,
    element: <InstallmentsMockup />,
  },
  {
    // Owner 2026-11-08: «نبغى نشتغل على الرئيسية … خليه يعيد بناء الرئيسية
    // بناء على استلهام من هذا الصور … خليه يسويها في ui-kit» (four reference
    // dashboards; EM-252 «الارقام الحالية تاخذ كامل الصفحة»). Layout and
    // density from the images, our data only. Two densities to compare.
    // Approved 2026-11-09 («اعتمد الرئيسية الي في ui-kit», «ب بمسافات
    // الحالية»): variant «ب» is the live admin home.
    id: 'home-dashboard-v2',
    title: 'نموذج الرئيسية الجديدة v2 (من الصور المرجعية)',
    purpose:
      'شريط من 8 مربعات بارقام وشريط صغير، ثم حالة الاسطول والمشاريع الاكثر معدات والورشة حسب الغرض، ثم اخر الحركات ويحتاج انتباهك والورشة والموردون، ثم التوفر حسب النوع وافاقي والدخول والخروج اليومي. نسختان: «ا» مضغوطة و«ب» بمسافات الرئيسية الحالية، ببيانات عينة. المعتمد: «ب»، وطبق على الرئيسية.',
    status: 'approved',
    defaultOpen: true,
    element: <HomeDashboardV2Mockup />,
  },
  {
    // Owner 2026-12-28: «نقدر نلتزم بالهوية حقهم؟ ابغاك تجرب في ui-kit
    // حقهم», then «الكحلي اساسي» and «لا خليك عالكحلي» after the gold was
    // tried. Fourth on purpose: tests pin the sections before it.
    id: 'takween-brand',
    title: 'هوية تكوين',
    purpose:
      'نفس عناصر الموقع مرتين: بالواننا، وبكحلي شعار تكوين مكان الاسود. المعتمد: الكحلي فقط، والذهبي يبقى في الشعار. موقع تكوين ياخذها من اعداد الشعار نفسه.',
    status: 'approved',
    defaultOpen: true,
    element: <TakweenBrandShowcase />,
  },
  {
    // Owner 2026-11-08 (Notion EM-262): «صفحة /client-po-lab عجبتني ابغاك
    // تستلهم منها لصفحة تفاصيل po العميل», with that day's decisions: no
    // approval, four price units, a contract quantity or «حسب العمل», the
    // contract value over the lines with both. Two variants to compare.
    id: 'client-po-page',
    title: 'نموذج صفحة PO العميل الجديدة',
    purpose:
      'صفحة تفاصيل PO العميل بروح صفحة التجربة: راس فيه حلقة مدة الامر، اربع بطاقات للقيمة والضريبة والمعدات، بنود بشريط المستهلك او «حسب العمل»، والتفاصيل والسجل بجانبها. نسختان: «ا» راس داكن و«ب» راس فاتح، ببيانات عينة.',
    status: 'review',
    defaultOpen: true,
    element: <ClientPoPageMockup />,
  },
  {
    // Owner 2026-11-07: «نبغى نضيف امكانية رفع الملفات pdf او صور في
    // معلومات الموردين والشركات», then «ابدا» on the plan; approved the same
    // day («الاولى ونفذ»): src/components/parties/PartyDocumentsSection.tsx.
    // The colourful redesign («حسن الشكل … واضف الوان وحياة») was approved
    // the same day («Approved, apply it») and applied to the section.
    id: 'party-documents',
    title: 'مستندات الموردين والشركات',
    purpose:
      'قسم «المستندات» في تفاصيل المورد والشركة: السجل التجاري وشهادة الضريبة وشهادة الايبان (للموردين) والعنوان الوطني ومستندات اخرى، PDF او صورة حتى 5 ميغا. لكل نوع لونه وايقونته.',
    status: 'approved',
    defaultOpen: true,
    element: <PartyDocumentsMockup />,
  },
  {
    // Owner 2026-11-07: «نبغى نضبط ازرار الرجوع الي عندنا كلها» then
    // «ونضيف breadcrumbs». Approved the same day as variant «ب» (the trail
    // with a small back button): src/components/ui/PageTrail.tsx.
    id: 'breadcrumbs',
    title: 'المسار وازرار الرجوع',
    purpose:
      'مسار الصفحة فوق عنوان كل صفحة تفاصيل واعدادات، وسطر رجوع واحد على الجوال، وقاعدة رجوع وحدة لكل الصفحات ترجعك لنفس القائمة بفلاترها. المعتمد: «ب».',
    status: 'approved',
    defaultOpen: true,
    element: <BreadcrumbsMockup />,
  },
  {
    // Owner 2026-11-05: «ابغاك تضيف شعارات البنوك، اول سويها في ui-kit»; the
    // logos come from the banks' own websites (public/banks/, downloaded
    // with his OK).
    id: 'bank-logos',
    title: 'شعارات البنوك',
    purpose:
      'شعار كل بنك في قائمة البنوك، وكيف يظهر في اختيار البنك بنموذج المورد، وجدول البنوك في الاعدادات، وتفاصيل المورد. البنك بدون ملف يظهر باول حرفين من اسمه.',
    status: 'approved',
    defaultOpen: true,
    element: <BankLogosMockup />,
  },
  {
    // Owner 2026-11-02: a unit was set to «مباعة» and nobody could tell who
    // did it → «خلنا نسوي سجل تعديلات المعدات، يكون ضمن النشاط، وصفحة النشاط
    // يبغالها اعادة بناء برضه». The database side is migration 0168; the
    // rebuilt page is reviewed here first.
    id: 'activity-redesign',
    title: 'نموذج صفحة النشاط الجديدة',
    purpose:
      'قائمة واحدة للحركات وتعديلات المعدات (قبل وبعد لكل حقل)، بشريط بحث وفلاتر وترتيب، وصف يتوسع للتفاصيل، وكروت على الجوال، مع كرت «سجل التعديلات» لصفحة المعدة، ببيانات عينة.',
    status: 'review',
    defaultOpen: true,
    element: <ActivityMockup />,
  },
  {
    // Owner 2026-11-01: the sales phase starts with «PO العملاء»; its four
    // screens are reviewed here as mockups, with the phase-1 decisions,
    // before anything real is built.
    id: 'sales-mockup',
    title: 'نماذج شاشات المبيعات',
    purpose:
      'قائمة PO العملاء بعرضيها، وصفحة PO العميل، وكرت المبيعات في صفحة المعدة، وتذكرة المعدة بكعبين، ببيانات عينة وبلا اتصال بالقاعدة.',
    status: 'review',
    defaultOpen: true,
    element: <SalesMockup />,
  },
  {
    // Owner 2026-11-01 (EM-252): «الارقام الحالية ماخذه كامل الصفحة», with a
    // board of dashboard designs as the reference look.
    id: 'dense-dashboard',
    title: 'نموذج لوحة التحكم الكثيفة',
    purpose:
      'معلومات الرئيسية نفسها بمربعات صغيرة ورسوم وجداول مضغوطة في شاشتين بدل خمس، بنسختين للمقارنة، ببيانات عينة.',
    status: 'review',
    defaultOpen: true,
    element: <DenseDashboardMockup />,
  },
  {
    // Owner 2026-10-29: «ابغى اعيد تشكيل الرئيسية … ايش رايك», then «Build
    // the mockup» on the proposal.
    id: 'home-redesign',
    title: 'نموذج الرئيسية الجديدة',
    purpose:
      'يحتاج انتباهك اولا، ثم الحالة الان بتبويبات بدل ثلاث جداول، ثم حركة اليوم، والتحليل اخيرا. كل قسم حسب الصلاحية، ببيانات عينة.',
    status: 'review',
    defaultOpen: true,
    element: <HomeRedesignMockup />,
  },
  {
    // Owner 2026-10-27: «في ui-kit سوي معدة فيها جميع الحالات عشان اشوفها».
    id: 'inquiry-all-states',
    title: 'نموذج الاستعلام بكل الحالات',
    purpose:
      'معدة عينة مرت في 2026 بكل الحالات، على مكونات صفحة الاستعلام الحقيقية، مع اختيار وين هي الحين.',
    status: 'review',
    defaultOpen: true,
    element: <InquiryAllStatesShowcase />,
  },
  {
    // Owner 2026-10-26: «صفحة الاستعلام ابغى تحسين جذري لها», then «ابدا
    // بالنموذج في /ui-kit مع شريط النشاط» and «اضف الوان وحيوية اكثر … مو
    // مشكلة لو تضيف gradient خفيف».
    // Applied to /inquiry the same day («طيب الحين طبق على الصفحة»), with
    // the month rings for the year («اختار مبدئيا الحلقات»).
    id: 'inquiry-redesign',
    title: 'نموذج صفحة الاستعلام الجديدة',
    purpose:
      'بداية مثل واجهات الAI، الحين، ارقام السنة بستة اشكال للمقارنة (المطبق: الحلقات)، والرحلة كاملة، ببيانات عينة.',
    status: 'approved',
    defaultOpen: true,
    element: <InquiryRedesignMockup />,
  },
  {
    // Owner 2026-10-26: the /components keyboard trials' idea; behaviour
    // APPROVED the same day («خلاص اعتمد هذا السلوك») after the lift trials.
    id: 'mobile-search-field',
    title: 'حقل بحث للجوال',
    purpose:
      'بطريقة Base UI: الضغط يفتح الكيبورد والجوال يرفع الحقل بنفسه، والقائمة تحته حتى الكيبورد او فوقه اذا ضاق المكان، وتبقى مع «تم».',
    status: 'approved',
    defaultOpen: true,
    element: <MobileSearchFieldShowcase />,
  },
  {
    // Owner request 2026-10-24: a purchasing sub-page, three designs first.
    id: 'site-units-mockup',
    title: 'نموذج صفحة المعدات في المشاريع',
    purpose:
      'كل معدة داخل مشروع مع رقم امر الشراء المفتوح او زر الاضافة، بثلاث تصاميم ببيانات عينة.',
    status: 'review',
    defaultOpen: true,
    element: <SiteUnitsMockup />,
  },
  {
    // purchasing-screens (owner decision 2026-10-19): the three purchasing
    // screens are reviewed here as mockups before they get their routes.
    id: 'purchasing-mockup',
    title: 'نماذج شاشات المشتريات',
    purpose:
      'قائمة اوامر الشراء وصفحة الامر وكرت المشتريات في صفحة المعدة، ببيانات عينة وبلا اتصال بالقاعدة.',
    status: 'review',
    defaultOpen: true,
    element: <PurchasingMockup />,
  },
  {
    id: 'roles-mockup',
    title: 'نموذج صفحة الادوار والصلاحيات',
    purpose:
      'تقسيم الصفحة: قائمة الادوار في البداية، والدور المختار بجداول صلاحياته ومستخدميه وسجله.',
    status: 'approved',
    defaultOpen: true,
    element: <RolesPageMockup />,
  },
  {
    id: 'home-mockup',
    title: 'نموذج الصفحة الرئيسية',
    purpose: 'بحث موحد عن المعدة فوق كل شيء، وقوائم منفصلة للمشاريع والورشة.',
    status: 'review',
    defaultOpen: true,
    element: <HomeMockupShowcase />,
  },
  {
    id: 'equipment-inquiry',
    title: 'نموذج استعلام معدة',
    purpose: 'حقل بحث واحد مع اقتراحات، ثم خط زمني لزيارات المعدة.',
    status: 'review',
    defaultOpen: true,
    element: <EquipmentInquiryShowcase />,
  },
]

const COMPONENT_SECTIONS: SectionDef[] = [
  {
    id: 'buttons',
    title: 'الازرار',
    purpose:
      'Button و IconButton بالارتفاع المعتمد: 40 على الجوال و36 على الكمبيوتر.',
    status: 'approved',
    element: <ButtonsShowcase />,
  },
  {
    id: 'fields',
    title: 'الحقول',
    purpose: 'Field و Input و Textarea و SearchInput بنفس ارتفاع الازرار.',
    status: 'approved',
    element: <FieldsShowcase />,
  },
  {
    id: 'badges',
    title: 'الشارات',
    purpose:
      'Badge بالالوان الوظيفية المعتمدة، و MovementBadge للدخول والخروج.',
    status: 'approved',
    element: <BadgesShowcase />,
  },
  {
    // Owner request 2026-10-24: five candidate looks for the shared Badge.
    id: 'badge-styles',
    title: 'نماذج شكل الشارة',
    purpose:
      'خمسة اشكال مقترحة للشارة. المعتمد 2026-10-24: ناعم مربع بحجم وسط، مطبق على كل الموقع.',
    status: 'approved',
    defaultOpen: true,
    element: <BadgeStylesShowcase />,
  },
  {
    id: 'overlays',
    title: 'القوائم والنوافذ والتبويبات',
    purpose: 'Select و Dialog و ConfirmDialog و DropdownMenu و Tabs على Radix.',
    status: 'approved',
    element: <OverlayShowcase />,
  },
  {
    id: 'select-placeholder',
    title: 'نصوص القوائم والتلميح',
    purpose: 'النصوص الطويلة داخل القوائم وتوحيد لون وحجم التلميح.',
    status: 'review',
    element: <SelectPlaceholderShowcase />,
  },
  {
    id: 'date-floating',
    title: 'التاريخ والعناصر العائمة',
    purpose: 'Popover و Tooltip و DatePicker و DateRangeFilter.',
    status: 'approved',
    element: <DateAndFloatingShowcase />,
  },
  {
    id: 'feedback-form',
    title: 'عناصر النماذج والحالات',
    purpose:
      'Checkbox و Switch و RadioGroup و Toast وحالات التحميل والفراغ والخطا.',
    status: 'approved',
    element: <FeedbackAndFormShowcase />,
  },
  {
    id: 'photo-gallery',
    title: 'معرض صور الحركة',
    purpose: 'PhotoGallery: حاويات ثابتة بدون قص لصور الحركة.',
    status: 'review',
    element: <PhotoGalleryShowcase />,
  },
  {
    id: 'last-entry',
    title: 'بيانات اخر دخول',
    purpose: 'ملخص اخر دخول كما يظهر في نموذج الخروج.',
    status: 'review',
    element: <LastEntrySummaryShowcase />,
  },
  {
    id: 'image-compression',
    title: 'مختبر ضغط الصور',
    purpose: 'تجربة ضغط الصور قبل الرفع ومقارنة الحجم والجودة.',
    status: 'review',
    element: <ImageCompressionShowcase />,
  },
  {
    id: 'lightbox',
    title: 'عارض الصور',
    purpose: 'Lightbox بملء الشاشة مع التنقل بين الصور.',
    status: 'review',
    element: <LightboxShowcase />,
  },
  {
    id: 'mini-table',
    title: 'الجداول الصغيرة',
    purpose: 'MiniTable لاخر السجلات في صفحات التفاصيل والرئيسية.',
    status: 'review',
    element: <MiniTableShowcase />,
  },
  {
    id: 'notice',
    title: 'التنبيهات (Notice)',
    purpose: 'الرسائل داخل الصفحة والنماذج بالالوان الوظيفية.',
    status: 'review',
    element: <NoticeShowcase />,
  },
  {
    id: 'detail-pages',
    title: 'صفحات التفاصيل',
    purpose: 'نماذج تفاصيل الحركة والمعدة والسائق على المكونات المشتركة.',
    status: 'review',
    element: <DetailPagesShowcase />,
  },
  {
    id: 'filter-bar',
    title: 'شريط الفلاتر',
    purpose: 'شريط البحث والفلاتر الموحد للقوائم الكبيرة.',
    status: 'review',
    element: <FilterBarShowcase />,
  },
  {
    id: 'multi-select',
    title: 'الاختيار المتعدد',
    purpose: 'MultiSelect للفلاتر التي تقبل اكثر من قيمة.',
    status: 'review',
    element: <MultiSelectShowcase />,
  },
  {
    id: 'data-table',
    title: 'الجداول (DataTable)',
    purpose: 'الجدول المشترك: الترتيب داخل عنوان العمود والسحب للتمرير.',
    status: 'review',
    element: <DataTableShowcase />,
  },
]

const COLOR_SECTION_IDS = {
  tokens: 'approved-tokens',
  comparison: 'palette-comparison',
} as const

const INDEX_GROUPS: UiKitIndexGroup[] = [
  {
    id: 'group-screens',
    title: 'نماذج الشاشات',
    items: SCREEN_SECTIONS.map(({ id, title }) => ({
      id,
      title: title.replace(/^نموذج (صفحة )?/, ''),
    })),
  },
  {
    id: 'group-components',
    title: 'المكونات',
    items: COMPONENT_SECTIONS.map(({ id, title }) => ({ id, title })),
  },
  {
    id: 'group-colors',
    title: 'الالوان والرموز',
    items: [
      { id: COLOR_SECTION_IDS.tokens, title: 'الالوان المعتمدة' },
      { id: COLOR_SECTION_IDS.comparison, title: 'مقارنة الاتجاهات' },
    ],
  },
]

const ALL_SECTION_IDS = INDEX_GROUPS.flatMap((group) =>
  group.items.map((item) => item.id),
)

function renderSections(sections: SectionDef[]) {
  return sections.map(({ element, ...section }) => (
    <UiKitSection key={section.id} {...section}>
      {element}
    </UiKitSection>
  ))
}

function UiKitContent() {
  const [paletteId, setPaletteId] =
    useState<PaletteDirection['id']>(APPROVED_PALETTE)
  const [mode, setMode] = useState<Mode>('light')
  const palette =
    PALETTE_DIRECTIONS.find((item) => item.id === paletteId) ??
    PALETTE_DIRECTIONS[0]
  const tokens = palette[mode]
  const activeId = useActiveSection(ALL_SECTION_IDS)

  return (
    // The review page is Arabic-first regardless of the interface language.
    <div dir="rtl" lang="ar" className="mx-auto max-w-[1700px] px-4 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 py-6">
        <div className="flex items-center gap-3">
          <img
            src="/azzanco-logo.png"
            alt=""
            aria-hidden="true"
            className="h-10 w-10 rounded-lg object-contain"
          />
          <div>
            <h1 className="text-xl font-bold">مكتبة الواجهة</h1>
            <p className="text-sm text-muted">
              تم اعتماد الالوان الحالية. الخطوة التالية: بناء الـ components. كل
              البيانات في المعاينة تجريبية.
            </p>
          </div>
        </div>
        <ThemeToggle />
      </header>

      {/* Mobile: a sticky chip row under the header. */}
      <UiKitIndex
        groups={INDEX_GROUPS}
        activeId={activeId}
        variant="chips"
        className="lg:hidden"
      />

      <div className="py-6 lg:grid lg:grid-cols-[200px_minmax(0,1fr)] lg:gap-8">
        {/* Desktop: a sticky index column at the start side. */}
        <div className="hidden lg:block">
          <UiKitIndex
            groups={INDEX_GROUPS}
            activeId={activeId}
            variant="side"
          />
        </div>

        <div className="min-w-0 space-y-10">
          <UiKitGroup
            id="group-screens"
            title="نماذج الشاشات"
            description="نماذج تفاعلية ببيانات تجريبية لاعتماد اتجاه الشاشات قبل بنائها."
          >
            {renderSections(SCREEN_SECTIONS)}
          </UiKitGroup>

          <UiKitGroup
            id="group-components"
            title="المكونات"
            description="المكونات المشتركة في src/components/ui؛ تعتمد هنا قبل نقل الشاشات اليها."
          >
            {renderSections(COMPONENT_SECTIONS)}
          </UiKitGroup>

          <UiKitGroup
            id="group-colors"
            title="الالوان والرموز"
            description="الالوان المعتمدة كما هي في src/index.css، ومرجع المقارنة الذي اعتمدت منه."
          >
            <UiKitSection
              id={COLOR_SECTION_IDS.tokens}
              title="الالوان المعتمدة"
              purpose="قيم الرموز الحية للوضع الفاتح والداكن."
              status="approved"
              defaultOpen
            >
              <ApprovedTokens />
            </UiKitSection>

            <UiKitSection
              id={COLOR_SECTION_IDS.comparison}
              title="مقارنة اتجاهات الالوان (مرجع)"
              purpose="الاتجاهات الاربعة التي قورنت في 2026-09-15 ومعاينة كل اتجاه."
              status="approved"
            >
              <div className="space-y-3">
                <section
                  aria-labelledby="directions-title"
                  className="space-y-3"
                >
                  <h2 id="directions-title" className="sr-only">
                    مقارنة اتجاهات الالوان
                  </h2>
                  <div
                    role="radiogroup"
                    aria-labelledby="directions-title"
                    className="grid gap-3 md:grid-cols-2 xl:grid-cols-4"
                  >
                    {PALETTE_DIRECTIONS.map((item) => (
                      <PaletteOption
                        key={item.id}
                        palette={item}
                        selected={item.id === paletteId}
                        onSelect={() => setPaletteId(item.id)}
                      />
                    ))}
                  </div>
                </section>

                <section aria-labelledby="preview-title" className="space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 id="preview-title" className="text-base font-semibold">
                      معاينة: {palette.name}
                    </h2>
                    <div
                      role="radiogroup"
                      aria-label="وضع العرض"
                      className="inline-flex rounded-lg border border-[var(--border)] p-0.5"
                    >
                      {(['light', 'dark'] as const).map((value) => (
                        <button
                          key={value}
                          role="radio"
                          aria-checked={mode === value}
                          onClick={() => setMode(value)}
                          className={`inline-flex h-7 items-center gap-1.5 rounded-md px-3 text-[13px] ${
                            mode === value ? 'nav-active' : 'text-muted'
                          }`}
                        >
                          {value === 'light' ? (
                            <Sun size={14} />
                          ) : (
                            <Moon size={14} />
                          )}
                          {value === 'light' ? 'فاتح' : 'داكن'}
                        </button>
                      ))}
                    </div>
                  </div>
                  <PalettePreview tokens={tokens} />
                </section>

                <ContrastChecks tokens={tokens} mode={mode} />
              </div>
            </UiKitSection>
          </UiKitGroup>
        </div>
      </div>
    </div>
  )
}

function ThemeToggle() {
  const { theme, toggleTheme } = useTheme()
  return (
    <button className="btn-outline" onClick={toggleTheme}>
      {theme === 'dark' ? <Sun size={15} /> : <Moon size={15} />}
      {theme === 'dark' ? 'عرض الفاتح' : 'عرض الداكن'}
    </button>
  )
}

const TOKEN_GROUPS: Array<{
  title: string
  items: Array<{ name: string; token: string; soft?: string }>
}> = [
  {
    title: 'الاساس',
    items: [
      { name: 'الخلفية', token: '--bg' },
      { name: 'السطح', token: '--surface' },
      { name: 'الحدود', token: '--border' },
      { name: 'النص', token: '--fg' },
      { name: 'النص الثانوي', token: '--muted' },
      { name: 'الرئيسي', token: '--primary' },
    ],
  },
  {
    title: 'الالوان الوظيفية',
    items: [
      { name: 'دخول', token: '--entry', soft: '--entry-soft' },
      { name: 'خروج', token: '--exit', soft: '--exit-soft' },
      { name: 'تحذير', token: '--warning', soft: '--warning-soft' },
      { name: 'خطا', token: '--danger', soft: '--danger-soft' },
      { name: 'معلومة', token: '--info', soft: '--info-soft' },
    ],
  },
]

// The approved tokens as defined in src/index.css, read live for the
// active theme.
function ApprovedTokens() {
  const { theme } = useTheme()
  const [values, setValues] = useState<Record<string, string>>({})
  useEffect(() => {
    const styles = getComputedStyle(document.documentElement)
    const tokens = TOKEN_GROUPS.flatMap((group) =>
      group.items.flatMap((item) => [item.token, item.soft ?? '']),
    ).filter(Boolean)
    setValues(
      Object.fromEntries(
        tokens.map((token) => [token, styles.getPropertyValue(token).trim()]),
      ),
    )
  }, [theme])

  return (
    <section aria-labelledby="tokens-title" className="card space-y-4">
      <h2 id="tokens-title" className="text-base font-semibold">
        الالوان المعتمدة ({theme === 'dark' ? 'داكن' : 'فاتح'})
      </h2>
      {TOKEN_GROUPS.map((group) => (
        <div key={group.title} className="space-y-2">
          <h3 className="text-sm font-medium text-muted">{group.title}</h3>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
            {group.items.map((item) => (
              <div
                key={item.token}
                className="flex items-center gap-2 rounded-lg border p-2"
              >
                <span className="flex shrink-0 overflow-hidden rounded-md border">
                  <span
                    className="h-8 w-8"
                    style={{ background: `var(${item.token})` }}
                  />
                  {item.soft && (
                    <span
                      className="h-8 w-8"
                      style={{ background: `var(${item.soft})` }}
                    />
                  )}
                </span>
                <span className="min-w-0">
                  <span className="block text-sm">{item.name}</span>
                  <span
                    dir="ltr"
                    className="block truncate text-[11px] text-muted"
                  >
                    {item.token} {values[item.token]}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      ))}
    </section>
  )
}

function PaletteOption({
  palette,
  selected,
  onSelect,
}: {
  palette: PaletteDirection
  selected: boolean
  onSelect: () => void
}) {
  const swatches: Array<[keyof PaletteTokens, string]> = [
    ['primary', 'رئيسي'],
    ['accent', 'مميز'],
    ['sidebar', 'القائمة'],
    ['entry', 'دخول'],
    ['exit', 'خروج'],
  ]
  return (
    <button
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`card flex flex-col gap-3 p-4 text-start transition-shadow ${
        selected ? 'ring-2 ring-[var(--ring)] ring-offset-2' : ''
      }`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="font-semibold">{palette.name}</span>
        {palette.id === APPROVED_PALETTE ? (
          <span className="badge status-entry border">
            <Check size={12} />
            معتمد
          </span>
        ) : (
          selected && <span className="badge nav-active">معروض</span>
        )}
      </div>
      <p className="text-xs leading-relaxed text-muted">{palette.summary}</p>
      <div className="flex gap-2">
        {swatches.map(([key, label]) => (
          <div key={key} className="flex flex-col items-center gap-1">
            <span
              className="h-8 w-8 rounded-lg border border-black/10"
              style={{ background: palette.light[key] }}
            />
            <span className="text-[11px] text-muted">{label}</span>
          </div>
        ))}
      </div>
    </button>
  )
}

function toVars(tokens: PaletteTokens) {
  return Object.fromEntries(
    Object.entries(tokens).map(([key, value]) => [`--k-${key}`, value]),
  ) as CSSProperties
}

const navItems = [
  { label: 'لوحة التحكم', icon: LayoutDashboard, active: true },
  { label: 'سجل الحركات', icon: FileText },
  { label: 'المعدات', icon: Truck },
  { label: 'الورشة', icon: Wrench },
  { label: 'التقارير', icon: BarChart3 },
  { label: 'الاعدادات', icon: Settings },
]

type Tone = 'entry' | 'exit' | 'warning' | 'danger' | 'info'

function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-medium"
      style={{
        color: `var(--k-${tone})`,
        background: `var(--k-${tone}Soft)`,
        borderColor: `color-mix(in srgb, var(--k-${tone}) 30%, transparent)`,
      }}
    >
      {children}
    </span>
  )
}

function PalettePreview({ tokens }: { tokens: PaletteTokens }) {
  return (
    <div
      style={toVars(tokens)}
      className="overflow-hidden rounded-2xl border border-[var(--k-border)] bg-[var(--k-bg)] text-[var(--k-fg)] shadow-sm"
    >
      <div className="flex h-14 items-center justify-between border-b border-[var(--k-border)] px-4">
        <div className="flex items-center gap-2">
          <img
            src="/azzanco-logo.png"
            alt=""
            aria-hidden="true"
            className="h-8 w-8 rounded-md object-contain"
          />
          <div>
            <p className="text-sm font-bold leading-tight">حركة المعدات</p>
            <p className="text-xs leading-tight text-[var(--k-muted)]">
              نظام دخول وخروج المعدات
            </p>
          </div>
        </div>
        <div className="text-end">
          <p className="text-xs font-medium">خالد العتيبي</p>
          <p className="text-xs text-[var(--k-muted)]">مدير النظام</p>
        </div>
      </div>

      <div className="flex">
        <aside className="hidden w-52 shrink-0 flex-col gap-1 bg-[var(--k-sidebar)] p-3 text-[var(--k-sidebarFg)] md:flex">
          {navItems.map(({ label, icon: Icon, active }) => (
            <span
              key={label}
              className={`flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm font-medium ${
                active
                  ? 'bg-[var(--k-sidebarActive)] text-[var(--k-sidebarActiveFg)]'
                  : ''
              }`}
            >
              <Icon
                size={18}
                className={active ? '' : 'text-[var(--k-sidebarMuted)]'}
              />
              {label}
            </span>
          ))}
        </aside>

        <main className="min-w-0 flex-1 space-y-5 p-4 sm:p-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <h3 className="text-lg font-bold">لوحة التحكم</h3>
              <p className="text-sm text-[var(--k-muted)]">
                ملخص حركة المعدات اليوم
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button className="inline-flex h-8 items-center gap-2 rounded-lg bg-[var(--k-primary)] px-3 text-[13px] text-[var(--k-primaryContrast)] hover:bg-[var(--k-primaryHover)]">
                <LogIn size={16} />
                تسجيل دخول
              </button>
              <button className="inline-flex h-8 items-center gap-2 rounded-lg border border-[var(--k-border)] bg-[var(--k-bg)] px-3 text-[13px] hover:bg-[var(--k-surfaceHover)]">
                <LogOut size={16} />
                تسجيل خروج
              </button>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatCard label="دخول اليوم" value="24" tone="entry" icon={LogIn} />
            <StatCard label="خروج اليوم" value="17" tone="exit" icon={LogOut} />
            <StatCard
              label="المعدات النشطة"
              value="312"
              tone="primary"
              icon={Truck}
            />
            <StatCard
              label="داخل الورشة"
              value="9"
              tone="warning"
              icon={Wrench}
            />
          </div>

          <div className="grid gap-4 xl:grid-cols-[1fr_340px]">
            <section className="space-y-3">
              <div className="flex gap-4 border-b border-[var(--k-border)] text-sm">
                <span className="-mb-px border-b-2 border-[var(--k-primaryText)] pb-2 font-semibold text-[var(--k-primaryText)]">
                  اخر الحركات
                </span>
                <span className="pb-2 text-[var(--k-muted)]">التقارير</span>
              </div>
              <div className="grid gap-3 lg:grid-cols-2">
                <SampleMovementCard
                  entry
                  code="A-1024"
                  type="حفار"
                  plate="1234 ا ب ج"
                  location="شركة البناء المتحد · طريق الملك فهد"
                  supervisor="خالد العتيبي"
                  driver="سعيد محمد"
                  date="15/09/2026"
                  today
                />
                <SampleMovementCard
                  code="TK-208"
                  type="رافعة شوكية"
                  plate="5521 ر س ع"
                  location="تكوين · مشروع المستودعات"
                  supervisor="فهد القحطاني"
                  driver="راشد علي"
                  date="14/09/2026"
                />
              </div>
            </section>

            <section className="space-y-3">
              <SampleAlert tone="entry" icon={CheckCircle2}>
                تم حفظ الحركة بنجاح
              </SampleAlert>
              <SampleAlert tone="warning" icon={AlertTriangle}>
                المعدة داخل الموقع منذ 12 يوم
              </SampleAlert>
              <SampleAlert tone="danger" icon={AlertCircle}>
                تعذر تحميل البيانات. حاول مرة اخرى.
              </SampleAlert>
              <SampleAlert tone="info" icon={Info}>
                اختر تاريخ البداية والنهاية لعرض التقرير.
              </SampleAlert>
            </section>
          </div>

          <div className="grid gap-4 lg:grid-cols-2">
            <SampleForm />
            <SampleWorkshopTable />
          </div>
        </main>
      </div>
    </div>
  )
}

function StatCard({
  label,
  value,
  tone,
  icon: Icon,
}: {
  label: string
  value: string
  tone: 'entry' | 'exit' | 'warning' | 'primary'
  icon: typeof LogIn
}) {
  const chip =
    tone === 'primary'
      ? { color: 'var(--k-primaryText)', background: 'var(--k-surface)' }
      : { color: `var(--k-${tone})`, background: `var(--k-${tone}Soft)` }
  return (
    <div className="rounded-xl border border-[var(--k-border)] bg-[var(--k-bg)] p-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="text-xs font-medium text-[var(--k-muted)]">
          {label}
        </span>
        <span className="rounded-lg p-1.5" style={chip}>
          <Icon size={18} />
        </span>
      </div>
      <p className="text-2xl font-bold">{value}</p>
    </div>
  )
}

function SampleMovementCard({
  entry = false,
  code,
  type,
  plate,
  location,
  supervisor,
  driver,
  date,
  today = false,
}: {
  entry?: boolean
  code: string
  type: string
  plate: string
  location: string
  supervisor: string
  driver: string
  date: string
  today?: boolean
}) {
  const tone = entry ? 'entry' : 'exit'
  return (
    <div
      className="rounded-xl border border-s-4 border-[var(--k-border)] bg-[var(--k-bg)] p-3"
      style={{ borderInlineStartColor: `var(--k-${tone})` }}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="truncate text-lg font-bold leading-5">{code}</p>
          <p className="mt-0.5 truncate text-[11px] text-[var(--k-muted)]">
            {type} · <span dir="ltr">{plate}</span>
          </p>
        </div>
        <div className="flex shrink-0 gap-1">
          {today && <Badge tone="info">اليوم</Badge>}
          <Badge tone={tone}>{entry ? 'دخول' : 'خروج'}</Badge>
        </div>
      </div>
      <div className="mt-2.5 flex min-w-0 items-center gap-1.5 rounded-md bg-[var(--k-surface)] px-2.5 py-2 text-xs">
        <MapPin size={14} className="shrink-0 text-[var(--k-muted)]" />
        <span className="truncate font-medium">{location}</span>
      </div>
      <div className="mt-2.5 grid grid-cols-3 gap-x-3 text-xs">
        {[
          ['المشرف', supervisor],
          ['السائق', driver],
          ['التاريخ', date],
        ].map(([label, value]) => (
          <div key={label} className="min-w-0">
            <p className="text-[11px] text-[var(--k-muted)]">{label}</p>
            <p className="truncate">{value}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

function SampleAlert({
  tone,
  icon: Icon,
  children,
}: {
  tone: Tone
  icon: typeof Info
  children: ReactNode
}) {
  return (
    <div
      className="flex items-start gap-2.5 rounded-lg border p-3 text-sm font-medium"
      style={{
        color: `var(--k-${tone})`,
        background: `var(--k-${tone}Soft)`,
        borderColor: `color-mix(in srgb, var(--k-${tone}) 35%, transparent)`,
      }}
    >
      <Icon size={18} className="mt-0.5 shrink-0" />
      <span>{children}</span>
    </div>
  )
}

function SampleForm() {
  const field =
    'h-8 w-full rounded-lg border border-[var(--k-border)] bg-[var(--k-bg)] px-3 text-sm'
  return (
    <section className="space-y-3 rounded-xl border border-[var(--k-border)] bg-[var(--k-bg)] p-4">
      <h4 className="text-sm font-semibold">نموذج</h4>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <p className="mb-1.5 text-sm font-medium">رقم المعدة</p>
          <div className={`${field} flex items-center gap-2`}>
            <Search size={15} className="text-[var(--k-muted)]" />
            <span>A-1024</span>
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-sm font-medium">الشركة (عند التركيز)</p>
          <div
            className={`${field} flex items-center justify-between`}
            style={{
              borderColor: 'var(--k-primaryText)',
              boxShadow:
                '0 0 0 3px color-mix(in srgb, var(--k-primaryText) 22%, transparent)',
            }}
          >
            <span>شركة البناء المتحد</span>
            <ChevronDown size={15} className="text-[var(--k-muted)]" />
          </div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex h-4 w-4 items-center justify-center rounded bg-[var(--k-primary)] text-[var(--k-primaryContrast)]">
            <Check size={12} />
          </span>
          معدة نشطة
        </span>
        <span className="inline-flex items-center gap-2">
          <span className="inline-flex h-5 w-9 items-center justify-end rounded-full bg-[var(--k-primary)] p-0.5">
            <span className="h-4 w-4 rounded-full bg-[var(--k-bg)]" />
          </span>
          ارسال تنبيه
        </span>
        <span className="font-medium text-[var(--k-primaryText)] underline">
          عرض الكل
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <button className="h-8 rounded-lg bg-[var(--k-primary)] px-3 text-[13px] text-[var(--k-primaryContrast)]">
          حفظ
        </button>
        <button className="h-8 rounded-lg border border-[var(--k-border)] px-3 text-[13px]">
          الغاء
        </button>
        <button className="h-8 rounded-lg bg-[var(--k-dangerSoft)] px-3 text-[13px] text-[var(--k-danger)]">
          حذف
        </button>
        <button className="h-8 rounded-lg bg-[var(--k-accent)] px-3 text-[13px] text-[var(--k-accentContrast)]">
          زر مميز
        </button>
      </div>
    </section>
  )
}

function SampleWorkshopTable() {
  const rows: Array<[string, string, 'maintenance' | 'parking', string]> = [
    ['A-311', 'شيول', 'maintenance', '3 ايام'],
    ['F-77', 'قلاب', 'parking', '5 ساعات'],
    ['B-19', 'بوكلين', 'maintenance', '12 يوم'],
  ]
  return (
    <section className="overflow-hidden rounded-xl border border-[var(--k-border)] bg-[var(--k-bg)]">
      <h4 className="p-4 pb-3 text-sm font-semibold">داخل الورشة</h4>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="bg-[var(--k-surface)] text-xs text-[var(--k-muted)]">
            <tr>
              {['المعدة', 'النوع', 'الغرض', 'المدة'].map((label) => (
                <th key={label} className="px-4 py-2.5 text-start font-medium">
                  {label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map(([code, type, purpose, duration]) => (
              <tr key={code} className="border-t border-[var(--k-border)]">
                <td className="px-4 py-2.5 font-semibold">{code}</td>
                <td className="px-4 py-2.5">{type}</td>
                <td className="px-4 py-2.5">
                  <Badge tone={purpose === 'maintenance' ? 'warning' : 'info'}>
                    {purpose === 'maintenance' ? 'صيانة' : 'وقوف'}
                  </Badge>
                </td>
                <td className="px-4 py-2.5 text-[var(--k-muted)]">
                  {duration}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}

function ContrastChecks({
  tokens,
  mode,
}: {
  tokens: PaletteTokens
  mode: Mode
}) {
  const checks: Array<[string, keyof PaletteTokens, keyof PaletteTokens]> = [
    ['النص على الخلفية', 'fg', 'bg'],
    ['النص الثانوي', 'muted', 'bg'],
    ['نص الزر الرئيسي', 'primaryContrast', 'primary'],
    ['الروابط والتركيز', 'primaryText', 'bg'],
    ['القائمة الجانبية', 'sidebarFg', 'sidebar'],
    ['شارة الدخول', 'entry', 'entrySoft'],
    ['شارة الخروج', 'exit', 'exitSoft'],
    ['رسالة الخطا', 'danger', 'dangerSoft'],
  ]
  return (
    <section className="card space-y-3">
      <h2 className="text-base font-semibold">
        وضوح النصوص ({mode === 'light' ? 'فاتح' : 'داكن'})
      </h2>
      <p className="text-xs text-muted">
        نسبة التباين حسب معيار WCAG. المطلوب 4.5 او اكثر للنص العادي.
      </p>
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {checks.map(([label, fg, bg]) => {
          const ratio = contrastRatio(tokens[fg], tokens[bg])
          const passes = ratio >= 4.5
          return (
            <div
              key={label}
              className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border)] px-3 py-2"
            >
              <span className="flex items-center gap-2 text-sm">
                <span
                  className="inline-flex h-6 w-9 items-center justify-center rounded text-xs font-bold"
                  style={{ color: tokens[fg], background: tokens[bg] }}
                >
                  نص
                </span>
                {label}
              </span>
              <span
                dir="ltr"
                className={`text-xs font-semibold ${passes ? 'text-green-700 dark:text-green-400' : 'text-red-600 dark:text-red-400'}`}
              >
                {ratio.toFixed(1)}:1 {passes ? '✓' : '✗'}
              </span>
            </div>
          )
        })}
      </div>
    </section>
  )
}
