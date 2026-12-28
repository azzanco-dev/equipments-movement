import { useState } from 'react'
import {
  ArrowLeftRight,
  Building2,
  LayoutDashboard,
  Plus,
  Trash2,
  Truck,
} from 'lucide-react'
import {
  Badge,
  Button,
  Checkbox,
  Field,
  Input,
  PRIMARY_ACTIVE_TRIGGER,
  RadioGroup,
  RadioGroupItem,
  StatCard,
  Switch,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { Notice } from '@/components/ui/Notice'
import { SITE_BRANDS, type SiteBrand } from '@/lib/siteBrand'

// A TRIAL of a second company's identity on /ui-kit (owner 2026-12-28,
// «نقدر نلتزم بالهوية حقهم؟ ابغاك تجرب في ui-kit حقهم»). The same real
// components are drawn twice: with our tokens, and inside a wrapper that
// carries `data-brand="takween"` (the block in src/index.css). Nothing here
// changes the site: no page sets that attribute yet. All copy is sample data.

const NAV = [
  { label: 'الرئيسية', icon: LayoutDashboard, active: false },
  { label: 'الدخوليات', icon: ArrowLeftRight, active: true },
  { label: 'المعدات', icon: Truck, active: false },
  { label: 'الشركات', icon: Building2, active: false },
]

function Sample({ brand, accent }: { brand: SiteBrand; accent?: boolean }) {
  const [kind, setKind] = useState('site')
  return (
    <div className="flex flex-col gap-5 rounded-xl border border-border bg-bg p-4 text-fg">
      {/* The header's logo tile and the sidebar's items. */}
      <div className="overflow-hidden rounded-lg border border-border">
        <div className="flex h-16 items-center justify-center bg-logo-tile px-4">
          <img
            src={brand.logoFull}
            alt={brand.logoAlt.ar}
            className="h-11 w-auto max-w-full object-contain"
          />
        </div>
        {accent && (
          <div
            className="h-0.5"
            style={{ backgroundColor: 'var(--brand-amber)' }}
            aria-hidden="true"
          />
        )}
        <nav className="flex flex-col gap-0.5 border-t border-border bg-bg p-3">
          {NAV.map(({ label, icon: Icon, active }) => (
            <span
              key={label}
              className={
                active
                  ? 'flex h-9 items-center gap-3 rounded-lg bg-primary px-3.5 text-[13px] font-semibold text-primary-contrast'
                  : 'flex h-9 items-center gap-3 rounded-lg px-3.5 text-[13px] text-fg'
              }
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </span>
          ))}
        </nav>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="primary" icon={<Plus size={15} />}>
          دخولية جديدة
        </Button>
        <Button variant="outline">الغاء</Button>
        <Button variant="ghost">تعديل</Button>
        <Button variant="danger" icon={<Trash2 size={15} />}>
          حذف
        </Button>
      </div>

      <Tabs value={kind} onValueChange={setKind}>
        <TabsList variant="segmented">
          <TabsTrigger value="site" className={PRIMARY_ACTIVE_TRIGGER}>
            المشاريع
          </TabsTrigger>
          <TabsTrigger value="workshop" className={PRIMARY_ACTIVE_TRIGGER}>
            الورشة
          </TabsTrigger>
          <TabsTrigger value="all" className={PRIMARY_ACTIVE_TRIGGER}>
            الكل
          </TabsTrigger>
        </TabsList>
      </Tabs>

      <Tabs defaultValue="details">
        <TabsList variant="underline">
          <TabsTrigger value="details">البيانات</TabsTrigger>
          <TabsTrigger value="photos">الصور</TabsTrigger>
          <TabsTrigger value="visits">الزيارات</TabsTrigger>
        </TabsList>
      </Tabs>

      <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
        <Checkbox defaultChecked label="مفعل" />
        <Switch defaultChecked label="يظهر في القائمة" />
        <RadioGroup defaultValue="a" style={{ flexDirection: 'row', gap: 16 }}>
          <RadioGroupItem value="a" label="دخول" />
          <RadioGroupItem value="b" label="خروج" />
        </RadioGroup>
      </div>

      <Field label="اسم المشروع" required>
        {(control) => (
          <Input {...control} defaultValue="مشروع تجريبي" readOnly />
        )}
      </Field>

      <div className="flex flex-wrap items-center gap-2">
        <Badge tone="success">دخول</Badge>
        <Badge tone="warning">خروج</Badge>
        <Badge tone="info">صيانة</Badge>
        <Badge tone="danger">متاخر</Badge>
        <Badge tone="neutral">متاحة</Badge>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <StatCard label="داخل المشاريع" value="128" />
        <StatCard label="في الورشة" value="14" tone="warning" />
        <StatCard label="متاحة" value="37" tone="success" />
      </div>

      <Notice tone="info" size="compact">
        الوان الدخول والخروج والتنبيهات تبقى مثل ما هي في الموقعين.
      </Notice>
    </div>
  )
}

export function TakweenBrandShowcase() {
  return (
    <div className="grid gap-6 xl:grid-cols-3">
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">الواننا (العزاني)</h3>
        <Sample brand={SITE_BRANDS.azzanco} />
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">تكوين: الكحلي فقط</h3>
        <div data-brand="takween">
          <Sample brand={SITE_BRANDS.takween} />
        </div>
        <p className="text-xs text-muted">
          الكحلي ياخذ مكان الاسود في الازرار والاختيار النشط.
        </p>
      </section>
      <section className="flex flex-col gap-2">
        <h3 className="text-sm font-semibold">تكوين: الكحلي مع الذهبي</h3>
        <div data-brand="takween" data-brand-accent="gold">
          <Sample brand={SITE_BRANDS.takween} accent />
        </div>
        <p className="text-xs text-muted">
          الذهبي فوق الكحلي وبجنبه: خط تحت الشعار، ايقونة الزر الاساسي والقسم
          المفتوح، علامة الاختيار، وخط التاب المفتوح. ما ينكتب به نص على الابيض
          لانه فاتح.
        </p>
      </section>
    </div>
  )
}
