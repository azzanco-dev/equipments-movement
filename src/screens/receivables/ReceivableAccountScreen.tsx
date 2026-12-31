import { useCallback, useMemo, useState } from 'react'
import {
  Building2,
  CheckCircle2,
  ChevronDown,
  Clock,
  FileCheck,
  Files,
  FileText,
  FolderKanban,
  MoreHorizontal,
  Pencil,
  Printer,
  ReceiptText,
  Trash2,
  Gavel,
  Undo2,
  Wallet,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useTabTitle } from '@/components/TabTitle'
import { Price } from '@/components/purchasing/Price'
import { ReceivableAccountsPerson } from '@/components/receivables/ReceivableAccountsPerson'
import { ReceivableBalanceDialog } from '@/components/receivables/ReceivableBalanceDialog'
import {
  ReceivableCreditNoteDialog,
  ReceivableCreditVoidDialog,
} from '@/components/receivables/ReceivableCreditNoteDialog'
import {
  DeleteReceivableInvoiceDialog,
  ReceivableInvoiceDialog,
} from '@/components/receivables/ReceivableInvoiceDialog'
import { ReceivablePaymentDialog } from '@/components/receivables/ReceivablePaymentDialog'
import { ReceivableCompanyFigureCards } from '@/components/receivables/ReceivableFigureCards'
import { ReceivableStatementDialog } from '@/components/receivables/ReceivableStatementDialog'
import { AccountConfirmationDialog } from '@/components/receivables/AccountConfirmationDialog'
import {
  CompanyStatusBadge,
  useCompanyStatuses,
} from '@/components/receivables/companyStatus'
import {
  CourtBadge,
  courtDetail,
  useCourtMarks,
} from '@/components/receivables/courtStatus'
import {
  ReceivableCourtDialog,
  ReceivableCourtReturnDialog,
} from '@/components/receivables/ReceivableCourtDialog'
import {
  loadReceivableCompany,
  receivableCompanyKey,
} from '@/components/receivables/openingAccount'
import { useCachedLoad } from '@/components/receivables/useCachedLoad'
import {
  ReceivableVoidDialog,
  type VoidTarget,
} from '@/components/receivables/ReceivableVoidDialog'
import {
  AttachPaymentFileButton,
  StoredFileButton,
} from '@/components/receivables/dialogParts'
import {
  clientName,
  formatAmount,
  projectName,
  ReceivableChips,
  RECEIVABLE_BAND_FILL,
  ReceivableKindBadge,
  ReceivableStatusBadge,
} from '@/components/receivables/parts'
import { EventTimeline, type TimelineItem } from '@/components/sales/EventTimeline'
import {
  AppLink,
  Badge,
  Button,
  DescriptionList,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  EmptyState,
  ErrorState,
  IconButton,
  Notice,
  PageTrailBar,
  Select,
  Skeleton,
  ToastProvider,
  cn,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { translations, type TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import {
  accountChipCounts,
  ageWords,
  accountItems,
  amountOf,
  bandsOfItems,
  countWords,
  INVOICE_COUNT_KEYS,
  LATE_INVOICE_COUNT_KEYS,
  OPEN_INVOICE_COUNT_KEYS,
  PAID_INVOICE_COUNT_KEYS,
  projectOfSegment,
  RECEIVABLE_ACCOUNT_CHIPS,
  RECEIVABLE_ACCOUNT_SORTS,
  RECEIVABLE_AGE_BAND_LABEL,
  RECEIVABLE_AGE_BANDS,
  RECEIVABLE_METHOD_LABEL,
  RECEIVABLES_PATH,
  RECEIVABLES_TAB_KEYS,
  receivableAccountPath,
  type ReceivableAccountChip,
  type ReceivableAccountSort,
  type ReceivableAllocationRow,
  type ReceivableClientRow,
  type ReceivableCourtMark,
  type ReceivableCreditNoteRow,
  type ReceivableEventRow,
  type ReceivableItemRow,
  type ReceivableProjectRow,
  type ReceivableTone,
} from '@/lib/receivables'
import {
  fetchReceivableAccountItems,
  fetchReceivableAllocations,
  fetchReceivableCreditNotes,
  fetchReceivableEvents,
  fetchReceivableProject,
} from '@/lib/receivablesData'
import { invoiceMonthsRange } from '@/lib/salesInvoices'

const CHIP_LABEL: Record<ReceivableAccountChip, TranslationKey> = {
  open: 'rcvChipOpen',
  late: 'rcvStatusLate',
  paid: 'rcvStatusPaid',
  all: 'rcvChipAll',
}
const CHIP_TONE: Record<ReceivableAccountChip, ReceivableTone> = {
  open: 'neutral',
  late: 'danger',
  paid: 'success',
  all: 'neutral',
}
const SORT_LABEL: Record<ReceivableAccountSort, TranslationKey> = {
  oldest: 'rcvSortOldest',
  newest: 'rcvSortNewest',
  remaining: 'rcvSortRemaining',
}

export interface ReceivableAccountScreenProps {
  companyId: string
  /** The project segment of the URL: an id, «none», or missing (the
   *  client's project with the largest remaining opens). */
  projectSegment?: string
  /** The ONE back rule (`goBackTo('/receivables')`): the tab it came from
   *  with its list state, else the remembered or plain `/receivables`. */
  onBack: () => void
}

/**
 * The company page of «مديونيات العملاء» since 2026-12-24 (owner «شفت
 * الكروت الي مسويها انا ابغاها على مستوى الشركات … الصفحة الي تفتح تكون
 * صفحة الشركة»): /receivables/<company> and /receivables/<company>/<project
 * | none>. On top the company card: the company, «عليه متاخر», its four
 * figures and its projects, each a link with its remaining (the open one
 * marked). Under it the chosen project (the URL's, else the one with the
 * largest remaining), as the client + project page was (the Figma frame
 * `570:29642`): its header with its figures and actions, «بيانات الحساب»,
 * «اعمار المتبقي» and «سجل الحساب»; the invoices as wide cards with their
 * payment lines, the chips المفتوحة / متاخرة / مسددة / الكل (the paid ones
 * folded under «المفتوحة») and the sort. An old client + project link lands
 * here at that project. The writes by key: «تسجيل سداد» and «تسديد» on an
 * open card and «الغاء» on a payment line (`receivables.payments`); «رصيد
 * افتتاحي» and a typed invoice's «تعديل» / «حذف» (`receivables.manage`).
 */
export function ReceivableAccountScreen({
  companyId,
  projectSegment,
  onBack,
}: ReceivableAccountScreenProps) {
  const { t } = useI18n()
  // Owner 2026-12-23, «ونسيت زر الرجوع كنك؟»: the shared trail on every
  // state of the page (loading, failed, not found, the account): back +
  // «مديونيات العملاء › <client · project>» from 768 px, one back line on a
  // phone; the record's crumb is the tab title, a placeholder until it loads.
  return (
    <div className="space-y-3">
      <PageTrailBar onBack={onBack} fallbackLabel={t('receivables')} />
      {/* The successes show their Toasts through this provider; no shell
          provides one. */}
      <ToastProvider>
        <ReceivableCompany
          companyId={companyId}
          project={projectOfSegment(projectSegment)}
        />
      </ToastProvider>
    </div>
  )
}

/** The company card and, under it, its chosen project. */
function ReceivableCompany({
  companyId,
  project,
}: {
  companyId: string
  /** The URL's project: an id, null for «بدون مشروع», undefined for none. */
  project: string | null | undefined
}) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { can } = usePermissions()
  // A write on the project moves the company's figures too.
  const [version, setVersion] = useState(0)
  const loader = useCallback(
    (signal: AbortSignal) => loadReceivableCompany(companyId, signal),
    [companyId],
  )
  // Kept by the module (owner 2026-12-24, «مفروض الي فوق تبقى بس الي تحت
  // يتغير بانيميشن وskeleton»): a press on another project is a new URL and
  // the app remounts, so the company card shows its kept answer at once
  // while it reads again; only the project part below waits.
  // A press on the company started this read already (openingAccount.tsx):
  // it is taken instead of reading again.
  const load = useCachedLoad(receivableCompanyKey(companyId), loader, version)
  const [statementOpen, setStatementOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  // 0314: «في المحكمة». A set or a clear reads the mark and the log again.
  const [courtVersion, setCourtVersion] = useState(0)
  const [courtDialog, setCourtDialog] = useState<'send' | 'return' | null>(null)
  const court = useCourtMarks(courtVersion)
  // Off until the marks are read (0314 not applied): fail closed.
  const canCourt = court.ready && can('receivables.manage')
  const courtDone = (message: TranslationKey) => {
    setCourtDialog(null)
    setCourtVersion((current) => current + 1)
    toast({ title: t(message), tone: 'success' })
  }

  if (load.status === 'failed' && !load.data)
    return (
      <ErrorState description={t('rcvAccountLoadError')} onRetry={load.reload} />
    )
  if (!load.data) return <PageSkeleton />
  const { client, lines } = load.data
  if (!client || lines.length === 0) return <AccountNotFound />
  // The largest remaining first (the reader's order).
  const chosen = project === undefined ? lines[0].project_id : project
  const courtMark = court.marks.get(client.company_id)
  return (
    <div className="space-y-4">
      <CompanyCard
        client={client}
        lines={lines}
        chosen={chosen}
        version={version}
        court={courtMark}
        onCourt={
          canCourt
            ? () => setCourtDialog(courtMark ? 'return' : 'send')
            : undefined
        }
        onStatement={() => setStatementOpen(true)}
        onConfirm={() => setConfirmOpen(true)}
      />
      <ReceivableAccount
        key={chosen ?? 'none'}
        companyId={companyId}
        projectId={chosen}
        courtVersion={courtVersion}
        onChanged={() => setVersion((current) => current + 1)}
      />
      <ReceivableStatementDialog
        open={statementOpen}
        onOpenChange={setStatementOpen}
        companyId={client.company_id}
        projectId={null}
        names={(own) => ({ client: clientName(own, client), project: '' })}
        wholeCompany={{
          projectName: (own, projectId) => {
            const line = lines.find((entry) => entry.project_id === projectId)
            const word = (key: TranslationKey) => translations[own][key]
            return line ? projectName(own, word, line) : word('rcvNoProject')
          },
        }}
      />
      <AccountConfirmationDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        companyId={client.company_id}
        projectId={null}
        client={clientName(lang, client)}
        clientNames={{ ar: client.company_name_ar, en: client.company_name_en }}
        project=""
        wholeCompany
      />
      {canCourt && (
        <ReceivableCourtDialog
          open={courtDialog === 'send'}
          onOpenChange={(open) => !open && setCourtDialog(null)}
          companyId={client.company_id}
          client={clientName(lang, client)}
          onSaved={() => courtDone('rcvCourtSent')}
        />
      )}
      {canCourt && (
        <ReceivableCourtReturnDialog
          open={courtDialog === 'return'}
          onOpenChange={(open) => !open && setCourtDialog(null)}
          companyId={client.company_id}
          client={clientName(lang, client)}
          onSaved={() => courtDone('rcvCourtReturned')}
        />
      )}
    </div>
  )
}

/**
 * The company with its status, its four figures and its projects, each a
 * link to it (owner 2026-12-24: «بدال عليه متاخر خليه نشط غير نشط», «في
 * صفحة الشركة اجمالي الفواتير المتبقية, المسدد هذا الشهر, عدد المشاريع,
 * المتاخر», then «عادي تكون حدود, بس المربعات كلها بحدود وخلفية وحدة, اقلها
 * غير الخلفية, طريقة توزيعهم خليها ابسط»): the figures on their light tints,
 * the projects white tiles with a border (the open one on the info tint),
 * and «كشف حساب الشركة» for every project at once.
 */
export function CompanyCard({
  client,
  lines,
  chosen,
  version = 0,
  court,
  onCourt,
  onStatement,
  onConfirm,
}: {
  client: ReceivableClientRow
  lines: readonly ReceivableProjectRow[]
  chosen: string | null
  version?: number
  /** 0314: the mark «في المحكمة», with its note, who and when. */
  court?: ReceivableCourtMark
  /** «وضع علامة المحكمة» / «حذف علامة المحكمة»; no button without it. */
  onCourt?: () => void
  /** «كشف حساب الشركة» (all its projects); no button without it. */
  onStatement?: () => void
  /** «مصادقة حساب» of the whole company (0297); no button without it. */
  onConfirm?: () => void
}) {
  const { t, lang } = useI18n()
  const statuses = useCompanyStatuses([client.company_id], version)
  const lateProjects = lines.filter((line) => amountOf(line.overdue) > 0).length
  return (
    <section className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex items-start gap-2">
            <Building2 size={18} aria-hidden="true" className="mt-1.5 shrink-0 text-muted" />
            <h1 className="min-w-0 text-xl font-bold [overflow-wrap:anywhere]">
              {clientName(lang, client)}
            </h1>
            <span className="mt-1.5 flex shrink-0 flex-wrap items-center gap-1.5">
              <CompanyStatusBadge active={statuses.get(client.company_id)} />
              <CourtBadge mark={court} />
            </span>
          </div>
          <p className="text-xs text-muted">
            {[
              client.oldest_open_age !== null
                ? t('rcvOldestAge').replace(
                    '{age}',
                    ageWords(client.oldest_open_age, t),
                  )
                : null,
              client.last_paid_on
                ? t('rcvLastPaidOn').replace(
                    '{date}',
                    formatDate(client.last_paid_on),
                  )
                : null,
            ]
              .filter(Boolean)
              .join(' · ')}
          </p>
          {court && (
            <p className="text-xs text-warning [overflow-wrap:anywhere]">
              {t('rcvInCourt')} {courtDetail(court, t)}
            </p>
          )}
        </div>
        {(onStatement || onConfirm || onCourt) && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {onCourt && (
              // Owner 2026-12-31: a button, not a switch («لالا خليه زر نفس
              // اول»), named by the state («خلاص خليها في المحكمة»), and
              // told apart from the buttons beside it («ماله اي تمييز»): the
              // soft red one. Taking the client out of court is a plain one.
              <Button
                variant={court ? 'outline' : 'danger'}
                icon={
                  court ? (
                    <Undo2 size={16} aria-hidden="true" />
                  ) : (
                    <Gavel size={16} aria-hidden="true" />
                  )
                }
                onClick={onCourt}
              >
                {t(court ? 'rcvCourtReturn' : 'rcvCourtSend')}
              </Button>
            )}
            {onStatement && (
              <Button
                variant="outline"
                icon={<Printer size={16} aria-hidden="true" />}
                onClick={onStatement}
              >
                {t('rcvCompanyStatement')}
              </Button>
            )}
            {onConfirm && (
              <Button
                variant="outline"
                icon={<FileCheck size={16} aria-hidden="true" />}
                onClick={onConfirm}
              >
                {t('rcvConfirmButton')}
              </Button>
            )}
          </div>
        )}
      </div>
      <ReceivableCompanyFigureCards
        client={client}
        projects={lines.length}
        lateProjects={lateProjects}
        version={version}
      />
      <nav aria-label={t('rcvCompanyProjects')} className="space-y-2">
        <h2 className="text-sm font-semibold">{t('rcvCompanyProjects')}</h2>
        <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {lines.map((line) => {
            const current = line.project_id === chosen
            const late = amountOf(line.overdue) > 0
            return (
              <li key={line.project_id ?? 'none'}>
                <AppLink
                  href={receivableAccountPath(line.company_id, line.project_id)}
                  keepScroll
                  aria-current={current ? 'page' : undefined}
                  className={cn(
                    'flex items-center justify-between gap-3 rounded-lg border px-3 py-2 transition-colors',
                    current
                      ? 'border-info bg-info-soft'
                      : 'bg-bg hover:bg-surface-hover',
                  )}
                >
                  <span className="min-w-0">
                    <span
                      className={cn(
                        'block truncate-safe text-[13px]',
                        current ? 'font-bold' : 'font-medium',
                      )}
                    >
                      {projectName(lang, t, line)}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                      {line.open_items > 0
                        ? countWords(line.open_items, OPEN_INVOICE_COUNT_KEYS, t)
                        : t('rcvStatusPaid')}
                      {late && (
                        <Badge size="sm" tone="danger">
                          {t('rcvHasOverdue')}
                        </Badge>
                      )}
                    </span>
                  </span>
                  <Price
                    value={line.remaining}
                    className="shrink-0 text-[13px] font-semibold"
                  />
                </AppLink>
              </li>
            )
          })}
        </ul>
      </nav>
    </section>
  )
}

function AccountNotFound() {
  const { t } = useI18n()
  const { can } = usePermissions()
  // 0312: without «العملاء» the link goes to the section's first tab.
  const hasClients = can(RECEIVABLES_TAB_KEYS.clients)
  return (
    <EmptyState
      icon={<Wallet size={28} aria-hidden="true" />}
      title={t('rcvAccountEmpty')}
      action={
        <AppLink
          href={hasClients ? `${RECEIVABLES_PATH}?tab=clients` : RECEIVABLES_PATH}
          className="text-sm font-medium underline"
        >
          {t(hasClients ? 'rcvBackToClients' : 'receivables')}
        </AppLink>
      }
    />
  )
}

/** The first load of the page: the company card and the project part. */
function PageSkeleton() {
  const { t } = useI18n()
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only" role="status">
        {t('loading')}
      </span>
      <div className="space-y-2">
        <Skeleton className="h-7 w-64 max-w-full" />
        <Skeleton className="h-4 w-48 max-w-full" />
      </div>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {[0, 1, 2, 3].map((index) => (
          <Skeleton key={index} className="h-[104px] w-full" />
        ))}
      </div>
      <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        <Skeleton className="h-14 w-full" />
        <Skeleton className="h-14 w-full" />
      </div>
      <ProjectSkeletonBody />
    </div>
  )
}

/** A press on another project: only the part under the company card waits;
 *  the company card stays as it is. */
function ProjectSkeleton() {
  const { t } = useI18n()
  return (
    <div aria-busy="true">
      <span className="sr-only" role="status">
        {t('loading')}
      </span>
      <ProjectSkeletonBody />
    </div>
  )
}

/** The project part's shape: its box with the figures, then the invoices
 *  beside the side box. */
function ProjectSkeletonBody() {
  return (
    <div className="space-y-4">
      <Skeleton className="h-36 w-full" />
      <div className="grid gap-4 xl:grid-cols-3">
        <Skeleton className="h-72 w-full" />
        <div className="space-y-3 xl:col-span-2">
          <Skeleton className="h-8 w-56 max-w-full" />
          <Skeleton className="h-32 w-full" />
          <Skeleton className="h-32 w-full" />
        </div>
      </div>
    </div>
  )
}

function ReceivableAccount({
  companyId,
  projectId,
  courtVersion,
  onChanged,
}: {
  companyId: string
  projectId: string | null
  /** 0314: moves when the client's mark changed (the log reads again). */
  courtVersion: number
  /** A write is done: the company card reads again. */
  onChanged: () => void
}) {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { can } = usePermissions()
  const canOpenSales = can('sales.view')
  // Fail closed: `can` answers false until the permissions are ready.
  const canManage = can('receivables.manage')
  const canPay = can('receivables.payments')
  const [dialog, setDialog] = useState<AccountDialog | null>(null)

  const loader = useCallback(
    async (signal: AbortSignal) => {
      const [line, items, events] = await Promise.all([
        fetchReceivableProject(companyId, projectId, signal),
        fetchReceivableAccountItems(companyId, projectId, signal),
        fetchReceivableEvents(companyId, projectId, signal),
      ])
      const ids = items.map((item) => item.id)
      const [allocations, credits] = await Promise.all([
        fetchReceivableAllocations(ids, signal),
        // 0290: a read of its own. Until the migration is applied it fails
        // alone: the page goes on, its notice says so, and «اشعار دائن»
        // stays off.
        fetchReceivableCreditNotes(ids, signal).then(
          (rows) => ({ rows, failed: false }),
          () => ({ rows: [] as ReceivableCreditNoteRow[], failed: true }),
        ),
      ])
      return {
        line,
        items,
        events,
        allocations,
        credits: credits.rows,
        creditsFailed: credits.failed,
      }
    },
    [companyId, projectId],
  )
  // Kept by the module: a project seen before shows at once while it reads
  // again; a new one shows the skeleton of this part only.
  const load = useCachedLoad(
    `receivable-account:${companyId}:${projectId ?? 'none'}`,
    loader,
    courtVersion,
  )
  const data = load.data

  const client = data?.line ? clientName(lang, data.line) : null
  const project = data?.line ? projectName(lang, t, data.line) : null
  useTabTitle(client && project ? `${client} · ${project}` : null)

  /** A write is done: the page reads again and the toast says so. */
  const done = (message: TranslationKey) => {
    setDialog(null)
    load.reload()
    onChanged()
    toast({
      title: t(message),
      tone: message.endsWith('FileFailed') ? 'warning' : 'success',
    })
  }

  if (load.status === 'failed' && !data)
    return (
      <ErrorState description={t('rcvAccountLoadError')} onRetry={load.reload} />
    )
  if (!data) return <ProjectSkeleton />
  if (!data.line) return <AccountNotFound />
  const line = data.line
  const fixedClient = { value: line.company_id, label: client ?? '' }
  const fixedProject = line.project_id
    ? { value: line.project_id, label: project ?? '' }
    : null
  const close = (open: boolean) => {
    if (!open) setDialog(null)
  }
  return (
    <>
      <ReceivableAccountView
        data={{ ...data, line }}
        canOpenSales={canOpenSales}
        canManage={canManage}
        canPay={canPay}
        onAction={setDialog}
        onFile={(message) =>
          message === 'rcvFileAttached' ? done(message) : toast({ title: t(message), tone: 'danger' })
        }
      />
      <ReceivableStatementDialog
        open={dialog?.kind === 'statement'}
        onOpenChange={close}
        companyId={line.company_id}
        projectId={line.project_id}
        names={(own) => ({
          client: clientName(own, line),
          project: projectName(own, (key) => translations[own][key], line),
        })}
        bands={bandsOfItems(data.items)}
      />
      <AccountConfirmationDialog
        open={dialog?.kind === 'confirm'}
        onOpenChange={close}
        companyId={line.company_id}
        projectId={line.project_id}
        client={client ?? ''}
        clientNames={{ ar: line.company_name_ar, en: line.company_name_en }}
        project={project ?? ''}
      />
      {canPay && (
        <ReceivablePaymentDialog
          open={dialog?.kind === 'payment'}
          onOpenChange={close}
          fixed={{
            client: fixedClient,
            projectId: line.project_id,
            projectLabel: project ?? '',
          }}
          preselect={dialog?.kind === 'payment' ? dialog.itemId : null}
          onSaved={done}
        />
      )}
      {canPay && (
        <ReceivablePaymentDialog
          open={dialog?.kind === 'editPayment'}
          onOpenChange={close}
          paymentId={dialog?.kind === 'editPayment' ? dialog.paymentId : null}
          onSaved={done}
        />
      )}
      {canPay && (
        <ReceivableVoidDialog
          target={dialog?.kind === 'void' ? dialog.target : null}
          onOpenChange={close}
          onVoided={() => done('rcvPaymentVoidedDone')}
        />
      )}
      {canPay && (
        <ReceivableCreditNoteDialog
          open={dialog?.kind === 'credit'}
          onOpenChange={close}
          items={data.items}
          preselect={dialog?.kind === 'credit' ? dialog.itemId : null}
          client={client ?? ''}
          onSaved={done}
        />
      )}
      {canPay && (
        <ReceivableCreditVoidDialog
          note={dialog?.kind === 'voidCredit' ? dialog.note : null}
          onOpenChange={close}
          onVoided={() => done('rcvCreditVoided')}
        />
      )}
      {canManage && (
        <ReceivableBalanceDialog
          open={dialog?.kind === 'balance'}
          onOpenChange={close}
          fixed={{ client: fixedClient, project: fixedProject }}
          onSaved={done}
        />
      )}
      {canManage && line.project_id !== null && (
        <ReceivableInvoiceDialog
          open={dialog?.kind === 'invoice'}
          onOpenChange={close}
          invoice={dialog?.kind === 'invoice' ? dialog.item : null}
          fixed={{ client: fixedClient, project: fixedProject }}
          onSaved={done}
        />
      )}
      {canManage && (
        <DeleteReceivableInvoiceDialog
          open={dialog?.kind === 'delete'}
          onOpenChange={close}
          invoice={dialog?.kind === 'delete' ? dialog.item : null}
          onDeleted={() => done('rcvInvoiceDeleted')}
        />
      )}
    </>
  )
}

/** The dialog the client + project page has open. */
export type AccountDialog =
  | { kind: 'statement' }
  /** 0297: «مصادقة حساب» of this line. */
  | { kind: 'confirm' }
  | { kind: 'payment'; itemId: string | null }
  | { kind: 'void'; target: VoidTarget }
  /** «تعديل السداد» (0284). */
  | { kind: 'editPayment'; paymentId: string }
  | { kind: 'balance' }
  /** item null = a new typed invoice of this line. */
  | { kind: 'invoice'; item: ReceivableItemRow | null }
  | { kind: 'delete'; item: ReceivableItemRow }
  /** 0290: «اشعار دائن» on an invoice, and its cancellation. */
  /** itemId null: the project box's button, the invoice picked in it. */
  | { kind: 'credit'; itemId: string | null }
  | { kind: 'voidCredit'; note: ReceivableCreditNoteRow }

/** What the client + project page reads. */
export interface ReceivableAccountData {
  line: ReceivableProjectRow
  items: ReceivableItemRow[]
  events: ReceivableEventRow[]
  allocations: ReceivableAllocationRow[]
  /** 0290: the credit notes on the items; empty when their read failed. */
  credits?: ReceivableCreditNoteRow[]
  creditsFailed?: boolean
}

/** The client + project page from its data (no reading of its own). */
export function ReceivableAccountView({
  data,
  canOpenSales,
  canManage = false,
  canPay = false,
  onAction,
  onFile,
}: {
  data: ReceivableAccountData
  canOpenSales: boolean
  canManage?: boolean
  canPay?: boolean
  onAction?: (dialog: AccountDialog) => void
  /** A payment's file was attached (or refused): the page says so. */
  onFile?: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const [chip, setChip] = useState<ReceivableAccountChip>('open')
  const [sort, setSort] = useState<ReceivableAccountSort>('oldest')
  const [unfolded, setUnfolded] = useState(false)

  const view = useMemo(
    () => accountItems(data.items, chip, sort),
    [chip, data, sort],
  )
  const counts = useMemo(() => accountChipCounts(data.items), [data])
  const bands = useMemo(() => bandsOfItems(data.items), [data])
  const sharesOf = useMemo(() => {
    const byItem = new Map<string, ReceivableAllocationRow[]>()
    for (const share of data.allocations) {
      const list = byItem.get(share.item_id) ?? []
      list.push(share)
      byItem.set(share.item_id, list)
    }
    return byItem
  }, [data])
  const creditsOf = useMemo(() => {
    const byItem = new Map<string, ReceivableCreditNoteRow[]>()
    for (const note of data.credits ?? []) {
      const list = byItem.get(note.item_id) ?? []
      list.push(note)
      byItem.set(note.item_id, list)
    }
    return byItem
  }, [data])
  // «اشعار دائن» needs the notes read: off while their read failed.
  const canCredit = canPay && !data.creditsFailed
  const timeline = useMemo(
    () => timelineItems(data.events, data.items, t),
    [data, t],
  )

  const { line } = data
  const client = clientName(lang, line)
  const project = projectName(lang, t, line)
  const overdue = amountOf(line.overdue)
  const openItems = data.items.filter((item) => item.is_open)
  // What «اشعار دائن» may go on: an open invoice, never a balance's part.
  const creditableCount = openItems.filter((item) => item.kind !== 'balance').length
  const oldestOpen = openItems[0] ?? null
  const remaining = amountOf(line.remaining)
  const foldedPaid = view.folded.reduce(
    (sum, item) => sum + amountOf(item.total),
    0,
  )

  // Owner 2026-12-24, «عادي تكون حدود, بس المربعات كلها بحدود وخلفية
  // وحدة, اقلها غير الخلفية, طريقة توزيعهم خليها ابسط»: three kinds of box,
  // each with its own fill — the project's box (its title, actions and
  // figures in ONE box, on the grey surface), the invoice cards (white with
  // a border, straight on the page: no box around them), and ONE side box
  // (the account facts and the ages together, on the grey surface) with the
  // log under it. The part fades in when it changes.
  return (
    <div className="space-y-4 motion-safe:animate-[fade-in-opacity_240ms_ease-out]">
      <section className="space-y-4 rounded-xl border bg-surface p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          {/* The company is the page's h1 (its card above); this box is the
              chosen project. */}
          <div className="flex flex-wrap items-center gap-2">
            <FolderKanban size={16} aria-hidden="true" className="text-muted" />
            <h2 className="text-base font-bold">
              {line.project_id === null
                ? t('rcvNoProject')
                : t('rcvProjectNamed').replace('{project}', project ?? '')}
            </h2>
            {overdue > 0 && (
              <Badge size="sm" tone="danger">
                {t('rcvHasOverdue')}
              </Badge>
            )}
          </div>
          {onAction && (
            <div className="flex flex-wrap gap-2">
              <Button
                variant="outline"
                icon={<Printer size={16} aria-hidden="true" />}
                onClick={() => onAction({ kind: 'statement' })}
              >
                {t('rcvProjectStatement')}
              </Button>
              <Button
                variant="outline"
                icon={<FileCheck size={16} aria-hidden="true" />}
                onClick={() => onAction({ kind: 'confirm' })}
              >
                {t('rcvConfirmButton')}
              </Button>
              {canManage && (
                <Button
                  variant="outline"
                  icon={<FileText size={16} aria-hidden="true" />}
                  onClick={() => onAction({ kind: 'balance' })}
                >
                  {line.has_balance ? t('rcvEditBalanceTitle') : t('rcvOpeningBalance')}
                </Button>
              )}
              {canManage && line.project_id !== null && (
                <Button
                  variant="outline"
                  icon={<Files size={16} aria-hidden="true" />}
                  onClick={() => onAction({ kind: 'invoice', item: null })}
                >
                  {t('rcvAddInvoiceTitle')}
                </Button>
              )}
              {canCredit && (
                // Owner 2026-12-24, «خلي زر اشعار دائن يكون في مكان اضافي
                // ايضا»: beside «تسجيل سداد» too, the invoice picked in the
                // dialog (the card's button stays).
                <Button
                  variant="outline"
                  icon={<ReceiptText size={16} aria-hidden="true" />}
                  disabled={creditableCount === 0}
                  onClick={() => onAction({ kind: 'credit', itemId: null })}
                >
                  {t('rcvCreditNote')}
                </Button>
              )}
              {canPay && (
                <Button
                  variant="primary"
                  icon={<Wallet size={16} aria-hidden="true" />}
                  disabled={line.open_items === 0}
                  onClick={() => onAction({ kind: 'payment', itemId: null })}
                >
                  {t('rcvRecordPayment')}
                </Button>
              )}
            </div>
          )}
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 border-t pt-4 lg:grid-cols-4">
          <ProjectFigure
            label={t('rcvInvoicesTotal')}
            value={line.total}
            hint={countWords(line.invoices, INVOICE_COUNT_KEYS, t)}
          />
          <ProjectFigure
            label={t('rcvPaid')}
            value={line.paid}
            tone="success"
            hint={countWords(line.paid_invoices, PAID_INVOICE_COUNT_KEYS, t)}
          />
          <ProjectFigure
            label={t('rcvRemaining')}
            value={remaining}
            tone="info"
            hint={countWords(line.open_items, OPEN_INVOICE_COUNT_KEYS, t)}
          />
          <ProjectFigure
            label={t('rcvOverdue')}
            value={overdue}
            tone={overdue > 0 ? 'danger' : undefined}
            hint={
              line.late_items > 0
                ? countWords(line.late_items, LATE_INVOICE_COUNT_KEYS, t)
                : t('rcvNothingLate')
            }
          />
        </dl>
      </section>

      <div className="grid gap-4 xl:grid-cols-3">
        <div className="space-y-4">
          <aside className="space-y-4 rounded-xl border bg-surface p-4">
            <section className="space-y-2">
              <h2 className="text-sm font-semibold">{t('rcvAccountFacts')}</h2>
              <DescriptionList
                items={[
                  {
                    key: 'client',
                    icon: <Building2 size={16} />,
                    label: t('rcvClient'),
                    value: client,
                  },
                  {
                    key: 'project',
                    icon: <FolderKanban size={16} />,
                    label: t('rcvProject'),
                    value: project,
                  },
                  {
                    key: 'invoices',
                    icon: <Files size={16} />,
                    label: t('rcvInvoicesColumn'),
                    value:
                      line.old_invoices > 0
                        ? t('rcvInvoicesWithOld')
                            .replace(
                              '{invoices}',
                              countWords(line.invoices, INVOICE_COUNT_KEYS, t),
                            )
                            .replace('{old}', String(line.old_invoices))
                        : countWords(line.invoices, INVOICE_COUNT_KEYS, t),
                  },
                  {
                    key: 'oldest',
                    icon: <Clock size={16} />,
                    label: t('rcvOldestOpen'),
                    value: oldestOpen ? itemTitle(oldestOpen, t) : '—',
                  },
                  {
                    key: 'last',
                    icon: <Wallet size={16} />,
                    label: t('rcvLastPaymentLabel'),
                    value: line.last_paid_on ? (
                      <bdi dir="ltr">{formatDate(line.last_paid_on)}</bdi>
                    ) : (
                      '—'
                    ),
                  },
                ]}
              />
              <ReceivableAccountsPerson
                companyId={line.company_id}
                projectId={line.project_id}
              />
            </section>
            <section className="space-y-3 border-t pt-4">
              <h2 className="text-sm font-semibold">{t('rcvAccountAges')}</h2>
              <ul className="space-y-3">
                {RECEIVABLE_AGE_BANDS.map((band) => {
                  const value = bands[band]
                  return (
                    <li key={band} className="space-y-1">
                      <div className="flex items-baseline justify-between gap-3 text-sm">
                        <span className="text-xs text-muted">
                          {t(RECEIVABLE_AGE_BAND_LABEL[band])}
                        </span>
                        {value > 0 ? (
                          <Price value={value} className="font-semibold" />
                        ) : (
                          <span className="text-muted">—</span>
                        )}
                      </div>
                      <div className="h-1 rounded-full bg-bg" aria-hidden="true">
                        <span
                          className={cn(
                            'block h-full rounded-full',
                            RECEIVABLE_BAND_FILL[band],
                          )}
                          style={{
                            width: `${remaining > 0 ? Math.round((value / remaining) * 100) : 0}%`,
                          }}
                        />
                      </div>
                    </li>
                  )
                })}
              </ul>
            </section>
          </aside>
          <section className="hidden space-y-3 rounded-xl border bg-surface p-4 xl:block">
            <h2 className="text-sm font-semibold">{t('rcvAccountLog')}</h2>
            <EventTimeline items={timeline} emptyLabel={t('rcvNoEvents')} />
          </section>
        </div>

        <section className="space-y-3 xl:col-span-2">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{t('rcvTabInvoices')}</h2>
            <Select
              aria-label={t('rcvSortLabel')}
              value={sort}
              onValueChange={(next) => setSort(next as ReceivableAccountSort)}
              options={RECEIVABLE_ACCOUNT_SORTS.map((value) => ({
                value,
                label: t(SORT_LABEL[value]),
              }))}
              className="w-44"
            />
          </div>
          <ReceivableChips
            chips={RECEIVABLE_ACCOUNT_CHIPS.map((value) => ({
              value,
              label: CHIP_LABEL[value],
              tone: CHIP_TONE[value],
              count: counts[value],
            }))}
            value={chip}
            onChange={(next) => {
              setChip(next)
              setUnfolded(false)
            }}
            label={t('rcvChipsLabel')}
          />
          {data.creditsFailed && (
            <Notice tone="warning" size="compact">
              {t('rcvCreditLoadError')}
            </Notice>
          )}
          {view.shown.length === 0 && view.folded.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted">
              {t('rcvNoInvoicesHere')}
            </p>
          ) : (
            <ul className="space-y-3">
              {view.shown.map((item) => (
                <li key={item.id}>
                  <ItemCard
                    item={item}
                    shares={sharesOf.get(item.id) ?? []}
                    credits={creditsOf.get(item.id) ?? []}
                    canCredit={canCredit}
                    canOpenSales={canOpenSales}
                    canManage={canManage}
                    canPay={canPay}
                    onAction={onAction}
                    onFile={onFile}
                  />
                </li>
              ))}
              {view.folded.length > 0 && (
                <li>
                  <button
                    type="button"
                    onClick={() => setUnfolded((current) => !current)}
                    aria-expanded={unfolded}
                    className="flex w-full items-center justify-between gap-3 rounded-xl border bg-surface px-4 py-3 text-sm transition-colors hover:bg-surface-hover"
                  >
                    <span className="flex items-center gap-2 font-semibold">
                      <ChevronDown
                        size={16}
                        aria-hidden="true"
                        className={cn(
                          'transition-transform',
                          unfolded && 'rotate-180',
                        )}
                      />
                      {t('rcvPaidInvoicesFolded')}
                      <span className="text-xs font-normal text-muted tabular-nums">
                        {view.folded.length}
                      </span>
                    </span>
                    <Price value={foldedPaid} className="text-success" />
                  </button>
                </li>
              )}
              {unfolded &&
                view.folded.map((item) => (
                  <li key={item.id}>
                    <ItemCard
                      item={item}
                      shares={sharesOf.get(item.id) ?? []}
                      credits={creditsOf.get(item.id) ?? []}
                      canCredit={canCredit}
                      canOpenSales={canOpenSales}
                      canManage={canManage}
                      canPay={canPay}
                      onAction={onAction}
                      onFile={onFile}
                    />
                  </li>
                ))}
            </ul>
          )}
        </section>

        {/* Below xl the log comes after the invoices (facts, records,
            timeline); from xl it sits under the side box. */}
        <section className="space-y-3 rounded-xl border bg-surface p-4 xl:hidden">
          <h2 className="text-sm font-semibold">{t('rcvAccountLog')}</h2>
          <EventTimeline items={timeline} emptyLabel={t('rcvNoEvents')} />
        </section>
      </div>
    </div>
  )
}

/** The number of an item, «رصيد افتتاحي» for a balance's unlisted part. */
function itemTitle(
  item: ReceivableItemRow,
  t: (key: TranslationKey) => string,
): string {
  return item.kind === 'balance'
    ? t('rcvOpeningBalance')
    : (item.invoice_number ?? '—')
}

/** One figure of the project's box: plain text in its column, the value in
 *  its tone's ink (no box of its own: the box is the project's). */
function ProjectFigure({
  label,
  value,
  hint,
  tone,
}: {
  label: string
  value: number | string
  hint: string
  tone?: 'success' | 'info' | 'danger'
}) {
  return (
    <div className="min-w-0 space-y-0.5">
      <dt className="text-xs text-muted">{label}</dt>
      <dd
        className={cn(
          'text-lg font-bold',
          tone === 'success' && 'text-success',
          tone === 'info' && 'text-info',
          tone === 'danger' && 'text-danger',
        )}
      >
        <Price value={value} />
      </dd>
      <dd className="text-[11px] text-muted">{hint}</dd>
    </div>
  )
}

/** One invoice as a wide card (the approved detail-page record list): the
 *  number and its badges, the dates and the age, the amounts before VAT,
 *  the remaining in a fixed end block, then its payment lines. White with a
 *  border, straight on the page. */
function ItemCard({
  item,
  shares,
  credits = [],
  canCredit = false,
  canOpenSales,
  canManage,
  canPay,
  onAction,
  onFile,
}: {
  item: ReceivableItemRow
  shares: readonly ReceivableAllocationRow[]
  /** 0290: the credit notes on this item, cancelled ones included. */
  credits?: readonly ReceivableCreditNoteRow[]
  /** «اشعار دائن»: `receivables.payments` and the notes read. */
  canCredit?: boolean
  canOpenSales: boolean
  canManage: boolean
  canPay: boolean
  onAction?: (dialog: AccountDialog) => void
  onFile?: (message: TranslationKey) => void
}) {
  const { t, lang } = useI18n()
  const late = item.status === 'late'
  // A typed invoice of its own is changed here; one listed under an opening
  // balance, and the balance's unlisted part, through «رصيد افتتاحي».
  const ownOld = item.kind === 'old' && !item.opening_balance_id
  const ofBalance = item.kind === 'balance' || Boolean(item.opening_balance_id)
  const menu = canManage && onAction && (ownOld || ofBalance)
  const label = itemTitle(item, t)
  const number =
    item.kind === 'balance' ? (
      <span className="font-bold">{t('rcvOpeningBalance')}</span>
    ) : (
      <bdi dir="ltr" className="font-bold tabular-nums">
        {item.invoice_number}
      </bdi>
    )
  const facts = [
    t('rcvIssuedOn').replace('{date}', formatDate(item.issue_date)),
    item.work_month_from
      ? t('rcvWorkOf').replace(
          '{month}',
          invoiceMonthsRange(item.work_month_from, item.work_month_to, lang),
        )
      : null,
    t('rcvAgeWords').replace('{age}', ageWords(item.age_days, t)),
  ].filter(Boolean)
  // A credit note goes on an open invoice, never on a balance's unlisted part.
  const creditable = canCredit && Boolean(onAction) && item.is_open && item.kind !== 'balance'

  return (
    <div className="space-y-3 rounded-xl border bg-bg p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            {item.kind === 'sales' && item.sales_invoice_id && canOpenSales ? (
              <AppLink
                href={`/sales/invoices/${item.sales_invoice_id}`}
                className="hover:underline"
              >
                {number}
              </AppLink>
            ) : (
              number
            )}
            <ReceivableKindBadge kind={item.kind} showSales />
            {item.kind === 'balance' && item.opening_balance_id && (
              <Badge size="sm">{t('rcvUnlisted')}</Badge>
            )}
            <ReceivableStatusBadge status={item.status} />
            {menu && (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <IconButton
                    size="sm"
                    variant="ghost"
                    label={t('rcvItemOptions').replace('{invoice}', label)}
                    icon={<MoreHorizontal size={16} aria-hidden="true" />}
                    className="text-muted"
                  />
                </DropdownMenuTrigger>
                <DropdownMenuContent>
                  {ownOld ? (
                    <>
                      <DropdownMenuItem
                        icon={<Pencil size={14} />}
                        onSelect={() => onAction({ kind: 'invoice', item })}
                      >
                        {t('rcvEditInvoiceTitle')}
                      </DropdownMenuItem>
                      <DropdownMenuItem
                        icon={<Trash2 size={14} />}
                        tone="danger"
                        disabled={amountOf(item.paid) > 0}
                        onSelect={() => onAction({ kind: 'delete', item })}
                      >
                        {t('rcvDeleteInvoiceAction')}
                      </DropdownMenuItem>
                    </>
                  ) : (
                    <DropdownMenuItem
                      icon={<Pencil size={14} />}
                      onSelect={() => onAction({ kind: 'balance' })}
                    >
                      {t('rcvEditBalanceTitle')}
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
          <p className={cn('text-xs', late ? 'text-danger' : 'text-muted')}>
            {facts.join(' · ')}
          </p>
          {item.note && <p className="text-xs text-muted">{item.note}</p>}
          {(item.file_path || (canPay && onAction && item.is_open) || creditable) && (
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {canPay && onAction && item.is_open && (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Wallet size={14} aria-hidden="true" />}
                  onClick={() => onAction({ kind: 'payment', itemId: item.id })}
                >
                  {t('rcvPayItem')}
                </Button>
              )}
              {creditable && onAction && (
                <Button
                  variant="outline"
                  size="sm"
                  icon={<ReceiptText size={14} aria-hidden="true" />}
                  onClick={() => onAction({ kind: 'credit', itemId: item.id })}
                >
                  {t('rcvCreditNote')}
                </Button>
              )}
              {item.file_path && (
                <StoredFileButton
                  path={item.file_path}
                  name={item.file_name}
                  label={t('rcvInvoiceFile')}
                />
              )}
            </div>
          )}
        </div>
        {item.amount_before_vat !== null && (
          <dl className="grid shrink-0 grid-cols-[auto_auto] gap-x-3 text-xs sm:text-end">
            <dt className="text-muted">{t('rcvBeforeVat')}</dt>
            <dd>
              <Price value={item.amount_before_vat} />
            </dd>
            <dt className="text-muted">{t('rcvVat')}</dt>
            <dd className="text-muted">
              <Price value={item.vat_amount} />
            </dd>
          </dl>
        )}
        <div className="shrink-0 space-y-0.5 sm:w-44 sm:text-end">
          <p className="text-xs text-muted">{t('rcvRemaining')}</p>
          <Price
            value={item.remaining}
            className={cn('text-xl font-bold', late && 'text-danger')}
          />
          <p className="text-xs text-muted">
            {t('rcvOutOf').replace('{amount}', formatAmount(amountOf(item.total)))}
          </p>
        </div>
      </div>
      {shares.length > 0 && (
        <ul className="space-y-1.5">
          {shares.map((share) => {
            const voided = share.status === 'voided'
            return (
              <li
                key={share.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs',
                  voided ? 'bg-surface text-muted' : 'bg-success-soft',
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <CheckCircle2
                    size={14}
                    aria-hidden="true"
                    className={voided ? 'text-muted' : 'text-success'}
                  />
                  <span className="font-semibold">
                    {voided ? t('rcvPaymentVoided') : t('rcvPayment')}
                  </span>
                  <bdi dir="ltr">{formatDate(share.paid_on)}</bdi>
                  <span>· {t(RECEIVABLE_METHOD_LABEL[share.method])}</span>
                  {share.reference && (
                    <span>
                      · <bdi dir="auto">{share.reference}</bdi>
                    </span>
                  )}
                  {voided && share.void_reason && (
                    <span>· {share.void_reason}</span>
                  )}
                </span>
                <span className="flex items-center gap-1">
                  {share.file_path ? (
                    <StoredFileButton
                      path={share.file_path}
                      name={share.file_name}
                      label={t('rcvTransferFile')}
                    />
                  ) : (
                    !voided &&
                    canPay &&
                    onFile && (
                      <AttachPaymentFileButton
                        paymentId={share.payment_id}
                        onDone={onFile}
                      />
                    )
                  )}
                  {!voided && canPay && onAction && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t('rcvEditPaymentTitle')}
                      icon={<Pencil size={14} aria-hidden="true" />}
                      className="text-muted"
                      onClick={() =>
                        onAction({ kind: 'editPayment', paymentId: share.payment_id })
                      }
                    />
                  )}
                  {!voided && canPay && onAction && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t('rcvVoidTitle')}
                      icon={<Undo2 size={14} aria-hidden="true" />}
                      className="text-muted"
                      onClick={() =>
                        onAction({
                          kind: 'void',
                          target: {
                            paymentId: share.payment_id,
                            amount: share.amount,
                            paidOn: share.paid_on,
                          },
                        })
                      }
                    />
                  )}
                  <Price
                    value={share.amount}
                    className={cn(
                      'text-sm font-semibold',
                      voided ? 'line-through' : 'text-success',
                    )}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      )}
      {credits.length > 0 && (
        <ul className="space-y-1.5" aria-label={t('rcvCreditNote')}>
          {credits.map((note) => {
            const voided = note.status === 'voided'
            return (
              <li
                key={note.id}
                className={cn(
                  'flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-xs',
                  voided ? 'bg-surface text-muted' : 'bg-info-soft',
                )}
              >
                <span className="flex flex-wrap items-center gap-2">
                  <ReceiptText
                    size={14}
                    aria-hidden="true"
                    className={voided ? 'text-muted' : 'text-info'}
                  />
                  <span className="font-semibold">
                    {t(voided ? 'rcvCreditLineVoided' : 'rcvCreditLine').replace(
                      '{number}',
                      note.note_number,
                    )}
                  </span>
                  <bdi dir="ltr">{formatDate(note.issued_on)}</bdi>
                  <span>· {note.reason}</span>
                  {voided && note.void_reason && <span>· {note.void_reason}</span>}
                </span>
                <span className="flex items-center gap-1">
                  {note.file_path ? (
                    <StoredFileButton
                      path={note.file_path}
                      name={note.file_name}
                      label={t('rcvCreditFile')}
                    />
                  ) : (
                    !voided &&
                    canCredit &&
                    onFile && (
                      <AttachPaymentFileButton
                        paymentId={note.id}
                        kind="credit"
                        onDone={onFile}
                      />
                    )
                  )}
                  {!voided && canCredit && onAction && (
                    <IconButton
                      size="sm"
                      variant="ghost"
                      label={t('rcvCreditVoidTitle')}
                      icon={<Undo2 size={14} aria-hidden="true" />}
                      className="text-muted"
                      onClick={() => onAction({ kind: 'voidCredit', note })}
                    />
                  )}
                  <Price
                    value={note.amount}
                    className={cn(
                      'text-sm font-semibold',
                      voided ? 'line-through' : 'text-info',
                    )}
                  />
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}

const EVENT_LABEL: Record<ReceivableEventRow['event_type'], TranslationKey> = {
  invoice_added: 'rcvEventInvoiceAdded',
  invoice_updated: 'rcvEventInvoiceUpdated',
  invoice_deleted: 'rcvEventInvoiceDeleted',
  balance_added: 'rcvEventBalanceAdded',
  balance_updated: 'rcvEventBalanceUpdated',
  balance_deleted: 'rcvEventBalanceDeleted',
  payment_recorded: 'rcvEventPaymentRecorded',
  payment_voided: 'rcvEventPaymentVoided',
  court_marked: 'rcvCourtSend',
  court_cleared: 'rcvCourtReturn',
  payment_updated: 'rcvEventPaymentUpdated',
  credit_note_recorded: 'rcvEventCreditRecorded',
  credit_note_voided: 'rcvEventCreditVoided',
}

const payloadText = (value: unknown) =>
  typeof value === 'string' ? value : value === null ? '' : String(value ?? '')
const payloadAmount = (value: unknown) =>
  formatAmount(amountOf(value as number | string | null | undefined))

/** «سجل الحساب»: the log of 0276 and the sales invoices of the line (the
 *  log does not carry them), newest first. */
function timelineItems(
  events: readonly ReceivableEventRow[],
  items: readonly ReceivableItemRow[],
  t: (key: TranslationKey) => string,
): TimelineItem[] {
  const fromEvents = events.map((event): TimelineItem => {
    const payload = event.payload ?? {}
    // 0302: a payment over several lines logs on each its own share
    // (line_amount) beside the whole amount.
    const part = event.event_type.startsWith('payment') && payload.line_amount != null
    const label = t(EVENT_LABEL[event.event_type])
      .replace('{number}', payloadText(payload.number))
      .replace('{amount}', payloadAmount(part ? payload.line_amount : payload.amount))
    const whole = part
      ? t('rcvPartOfPayment').replace('{amount}', payloadAmount(payload.amount))
      : null
    let detail: string | null = null
    if (event.event_type.startsWith('invoice'))
      detail = payloadAmount(payload.total)
    else if (event.event_type === 'payment_recorded') {
      const numbers = Array.isArray(payload.items)
        ? (payload.items as { number?: string | null }[])
            .map((entry) => entry.number ?? t('rcvFromBalance'))
            .join('، ')
        : ''
      const method = payloadText(payload.method) as keyof typeof RECEIVABLE_METHOD_LABEL
      detail = [
        whole,
        numbers ? t('rcvOnInvoices').replace('{numbers}', numbers) : null,
        RECEIVABLE_METHOD_LABEL[method] ? t(RECEIVABLE_METHOD_LABEL[method]) : null,
      ]
        .filter(Boolean)
        .join(' · ')
    } else if (event.event_type === 'payment_voided')
      detail = [whole, payloadText(payload.reason) || null].filter(Boolean).join(' · ') || null
    // 0284: an edit keeps the amount before (0302: this line's share).
    else if (event.event_type === 'payment_updated') {
      const now = part ? payload.line_amount : payload.amount
      const before = part ? payload.old_line_amount : payload.old_amount
      detail =
        [
          whole,
          amountOf(before as number | string | null) !== amountOf(now as number | string | null)
            ? t('rcvWasAmount').replace('{amount}', payloadAmount(before))
            : null,
        ]
          .filter(Boolean)
          .join(' · ') || null
    }
    else if (event.event_type.startsWith('balance'))
      detail = payloadAmount(payload.amount)
    // 0290: the invoice it is on, and its reason.
    else if (event.event_type.startsWith('credit_note'))
      detail =
        [
          payloadText(payload.invoice_number)
            ? t('rcvCreditOnInvoice').replace('{number}', payloadText(payload.invoice_number))
            : null,
          payloadText(payload.reason) || null,
        ]
          .filter(Boolean)
          .join(' · ') || null
    // 0314: the note it was marked with.
    else if (event.event_type.startsWith('court'))
      detail = payloadText(payload.note) || null
    return {
      id: event.id,
      label,
      detail,
      actor: event.actor_name,
      created_at: event.created_at,
    }
  })
  const fromSales = items
    .filter((item) => item.kind === 'sales')
    .map(
      (item): TimelineItem => ({
        id: `sales:${item.id}`,
        label: t('rcvEventSalesAdded').replace(
          '{number}',
          item.invoice_number ?? '',
        ),
        detail: t('rcvFromSalesInvoices').replace(
          '{amount}',
          formatAmount(amountOf(item.total)),
        ),
        actor: item.created_by_name,
        created_at: item.created_at,
      }),
    )
  return [...fromEvents, ...fromSales]
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, 15)
}
