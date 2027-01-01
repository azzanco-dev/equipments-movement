import { useCallback, useState } from 'react'
import {
  Banknote,
  FilePlus2,
  FileText,
  LayoutDashboard,
  ReceiptText,
  Scale,
  Users,
  Wallet,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { useLoad } from '@/components/installments/useLoad'
import { ReceivableBalanceDialog } from '@/components/receivables/ReceivableBalanceDialog'
import { ReceivableCreditNoteDialog } from '@/components/receivables/ReceivableCreditNoteDialog'
import { ReceivableInvoiceDialog } from '@/components/receivables/ReceivableInvoiceDialog'
import { ReceivablePaymentDialog } from '@/components/receivables/ReceivablePaymentDialog'
import { ReceivablesClientsTab } from '@/components/receivables/ReceivablesClientsTab'
import { ReceivablesInvoicesTab } from '@/components/receivables/ReceivablesInvoicesTab'
import { ReceivablesOverviewTab } from '@/components/receivables/ReceivablesOverviewTab'
import { ReceivablesPaymentsTab } from '@/components/receivables/ReceivablesPaymentsTab'
import { clientName } from '@/components/receivables/parts'
import { useReceivablesUrl } from '@/components/receivables/useReceivablesUrl'
import {
  AppLink,
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  ToastProvider,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  allowedReceivablesTabs,
  openReceivablesTab,
  RECEIVABLE_MATCH_PATH,
  RECEIVABLES_URL_KEYS,
  type ReceivableClientRow,
  type ReceivablesTab,
} from '@/lib/receivables'
import { fetchReceivablesBoard } from '@/lib/receivablesData'

/**
 * «مديونيات العملاء» (/receivables, migrations 0276 / 0277; the Figma page
 * `569:20328` the owner approved, built on his word of 2026-12-22): ONE page
 * with four tabs — «نظرة عامة» (the default; «لوحة» until 2026-12-23),
 * «العملاء», «الفواتير», «السدادات» (this order since 2026-12-24) — over the 0277 / 0279 readers, gated on
 * `receivables.view`; each tab has its own key beside it (0312). The page
 * opens on the first tab the user holds. The tab and each list's search,
 * filters, sort and page live in the URL, so Back restores them.
 */
export function ReceivablesScreen() {
  // The successes show their Toasts through this provider; no shell
  // provides one.
  return (
    <ToastProvider>
      <ReceivablesScreenInner />
    </ToastProvider>
  )
}

type PageDialog = 'invoice' | 'balance' | 'payment' | 'credit'

function ReceivablesScreenInner() {
  const { t, lang } = useI18n()
  const toast = useToast()
  const { can } = usePermissions()
  // Fail closed: `can` answers false until the permissions are ready.
  const canManage = can('receivables.manage')
  const canPay = can('receivables.payments')
  const url = useReceivablesUrl()
  // 0312: a tab per key; a URL for one the user lacks opens the first held.
  const tabs = allowedReceivablesTabs(can)
  const tab = openReceivablesTab(url.get(RECEIVABLES_URL_KEYS.tab), tabs)
  // Bumped after every write: each read of the page runs again.
  const [version, setVersion] = useState(0)
  const [dialog, setDialog] = useState<PageDialog | null>(null)
  // «تسديد» on a card of «اقدم المديونيات»: a payment of that company.
  const [payFor, setPayFor] = useState<ReceivableClientRow | null>(null)

  const saved = (message: TranslationKey) => {
    setDialog(null)
    setPayFor(null)
    setVersion((current) => current + 1)
    toast({
      title: t(message),
      tone: message.endsWith('FileFailed') ? 'warning' : 'success',
    })
  }

  // The board's figures show on two tabs only: no read without either.
  const needsBoard = tabs.includes('board') || tabs.includes('clients')
  const loader = useCallback(
    async (signal: AbortSignal) =>
      needsBoard ? fetchReceivablesBoard(signal) : null,
    [needsBoard],
  )
  const board = useLoad(loader, version)

  const setTab = (next: ReceivablesTab) =>
    url.update({ [RECEIVABLES_URL_KEYS.tab]: next === 'board' ? null : next })

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('receivables')}
        description={t('receivablesDesc')}
        // Five buttons: beside the title only where they fit.
        className="sm:flex-col sm:items-stretch 2xl:flex-row 2xl:items-center"
        actions={
          canManage || canPay ? (
            <>
              {canManage && (
                <Button asChild variant="outline">
                  <AppLink href={RECEIVABLE_MATCH_PATH}>
                    <Scale size={16} aria-hidden="true" />
                    {t('rcvMatchTitle')}
                  </AppLink>
                </Button>
              )}
              {canManage && (
                <Button
                  variant="outline"
                  icon={<FileText size={16} aria-hidden="true" />}
                  onClick={() => setDialog('balance')}
                >
                  {t('rcvOpeningBalance')}
                </Button>
              )}
              {canPay && (
                <Button
                  variant={canManage ? 'outline' : 'primary'}
                  icon={<Wallet size={16} aria-hidden="true" />}
                  onClick={() => setDialog('payment')}
                >
                  {t('rcvRecordPayment')}
                </Button>
              )}
              {canPay && (
                // Owner 2026-12-24, «خلي زر اشعار دائن يكون في مكان اضافي
                // ايضا, مثل النظرة العامة»: the client, his line and the
                // invoice picked in the dialog, as «تسجيل سداد».
                <Button
                  variant="outline"
                  icon={<ReceiptText size={16} aria-hidden="true" />}
                  onClick={() => setDialog('credit')}
                >
                  {t('rcvCreditNote')}
                </Button>
              )}
              {canManage && (
                <Button
                  variant="primary"
                  icon={<FilePlus2 size={16} aria-hidden="true" />}
                  onClick={() => setDialog('invoice')}
                >
                  {t('rcvAddInvoiceTitle')}
                </Button>
              )}
            </>
          ) : undefined
        }
      />

      {tab === null ? (
        <EmptyState
          icon={<Wallet size={28} aria-hidden="true" />}
          title={t('rcvNoTabs')}
          description={t('rcvNoTabsHint')}
        />
      ) : (
        <Tabs
          value={tab}
          onValueChange={(next) => setTab(next as ReceivablesTab)}
          className="space-y-4"
        >
          <div className="border-b pb-3">
            <TabsList variant="buttons" aria-label={t('rcvTabsLabel')}>
              {tabs.includes('board') && (
                <TabsTrigger value="board">
                  <LayoutDashboard size={16} aria-hidden="true" />
                  {t('rcvTabBoard')}
                </TabsTrigger>
              )}
              {tabs.includes('clients') && (
                <TabsTrigger value="clients">
                  <Users size={16} aria-hidden="true" />
                  {t('rcvTabClients')}
                </TabsTrigger>
              )}
              {tabs.includes('invoices') && (
                <TabsTrigger value="invoices">
                  <FileText size={16} aria-hidden="true" />
                  {t('rcvTabInvoices')}
                </TabsTrigger>
              )}
              {tabs.includes('payments') && (
                <TabsTrigger value="payments">
                  <Banknote size={16} aria-hidden="true" />
                  {t('rcvTabPayments')}
                </TabsTrigger>
              )}
            </TabsList>
          </div>

          {/* Only the open tab is mounted (and reads); it is always one the
              user holds. */}
          <TabsContent value="board" className="mt-0">
            {board.status === 'failed' ? (
              <ErrorState
                description={t('rcvBoardLoadError')}
                onRetry={board.reload}
              />
            ) : !board.data ? (
              <BoardSkeleton />
            ) : (
              <ReceivablesOverviewTab
                board={board.data}
                version={version}
                canPay={canPay}
                tabs={tabs}
                onPay={(line) => {
                  setPayFor(line)
                  setDialog('payment')
                }}
              />
            )}
          </TabsContent>
          <TabsContent value="invoices" className="mt-0">
            <ReceivablesInvoicesTab version={version} />
          </TabsContent>
          <TabsContent value="clients" className="mt-0">
            {board.status === 'failed' ? (
              <ErrorState
                description={t('rcvBoardLoadError')}
                onRetry={board.reload}
              />
            ) : !board.data ? (
              <Skeleton className="h-64 w-full" />
            ) : (
              <ReceivablesClientsTab board={board.data} version={version} />
            )}
          </TabsContent>
          <TabsContent value="payments" className="mt-0">
            <ReceivablesPaymentsTab
              version={version}
              canPay={canPay}
              onSaved={saved}
            />
          </TabsContent>
        </Tabs>
      )}

      {canManage && (
        <ReceivableInvoiceDialog
          open={dialog === 'invoice'}
          onOpenChange={(open) => setDialog(open ? 'invoice' : null)}
          invoice={null}
          onSaved={saved}
        />
      )}
      {canManage && (
        <ReceivableBalanceDialog
          open={dialog === 'balance'}
          onOpenChange={(open) => setDialog(open ? 'balance' : null)}
          onSaved={saved}
        />
      )}
      {canPay && (
        <ReceivableCreditNoteDialog
          open={dialog === 'credit'}
          onOpenChange={(open) => setDialog(open ? 'credit' : null)}
          preselect={null}
          onSaved={saved}
        />
      )}
      {canPay && (
        <ReceivablePaymentDialog
          open={dialog === 'payment'}
          onOpenChange={(open) => {
            setDialog(open ? 'payment' : null)
            if (!open) setPayFor(null)
          }}
          startClient={
            payFor
              ? { value: payFor.company_id, label: clientName(lang, payFor) }
              : null
          }
          onSaved={saved}
        />
      )}
    </div>
  )
}

function BoardSkeleton() {
  const { t } = useI18n()
  return (
    <div className="space-y-4" aria-busy="true">
      <span className="sr-only" role="status">
        {t('loading')}
      </span>
      <div className="grid gap-3 md:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-24 w-full" />
        ))}
      </div>
      <div className="grid gap-5 md:grid-cols-2 xl:grid-cols-3">
        {[0, 1, 2].map((index) => (
          <Skeleton key={index} className="h-56 w-full" />
        ))}
      </div>
      <Skeleton className="h-64 w-full" />
    </div>
  )
}
