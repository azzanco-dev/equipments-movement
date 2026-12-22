import { useCallback } from 'react'
import { FileText, LayoutDashboard, Users } from 'lucide-react'
import { useLoad } from '@/components/installments/useLoad'
import { ReceivablesBoardTab } from '@/components/receivables/ReceivablesBoardTab'
import { ReceivablesClientsTab } from '@/components/receivables/ReceivablesClientsTab'
import { ReceivablesInvoicesTab } from '@/components/receivables/ReceivablesInvoicesTab'
import { useReceivablesUrl } from '@/components/receivables/useReceivablesUrl'
import {
  ErrorState,
  PageHeader,
  Skeleton,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  readReceivablesTab,
  RECEIVABLES_URL_KEYS,
  type ReceivablesTab,
} from '@/lib/receivables'
import { fetchReceivablesBoard } from '@/lib/receivablesData'

/**
 * «مديونيات العملاء» (/receivables, migrations 0276 / 0277; the Figma page
 * `569:20328` the owner approved, built on his word of 2026-12-22): ONE page
 * with three tabs — «لوحة» (the default), «الفواتير», «العملاء» — over the
 * 0277 readers, gated on `receivables.view`. The tab and each list's search,
 * filters, sort and page live in the URL, so Back restores them.
 */
export function ReceivablesScreen() {
  const { t } = useI18n()
  const url = useReceivablesUrl()
  const tab = readReceivablesTab(url.get(RECEIVABLES_URL_KEYS.tab))
  const version = 0

  const loader = useCallback(
    (signal: AbortSignal) => fetchReceivablesBoard(signal),
    [],
  )
  const board = useLoad(loader, version)

  const setTab = (next: ReceivablesTab) =>
    url.update({ [RECEIVABLES_URL_KEYS.tab]: next === 'board' ? null : next })

  return (
    <div className="space-y-4">
      <PageHeader title={t('receivables')} description={t('receivablesDesc')} />

      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next as ReceivablesTab)}
        className="space-y-4"
      >
        <div className="border-b pb-3">
          <TabsList variant="buttons" aria-label={t('rcvTabsLabel')}>
            <TabsTrigger value="board">
              <LayoutDashboard size={16} aria-hidden="true" />
              {t('rcvTabBoard')}
            </TabsTrigger>
            <TabsTrigger value="invoices">
              <FileText size={16} aria-hidden="true" />
              {t('rcvTabInvoices')}
            </TabsTrigger>
            <TabsTrigger value="clients">
              <Users size={16} aria-hidden="true" />
              {t('rcvTabClients')}
            </TabsTrigger>
          </TabsList>
        </div>

        {/* Only the open tab is mounted (and reads). */}
        <TabsContent value="board" className="mt-0">
          {board.status === 'failed' ? (
            <ErrorState
              description={t('rcvBoardLoadError')}
              onRetry={board.reload}
            />
          ) : !board.data ? (
            <BoardSkeleton />
          ) : (
            <ReceivablesBoardTab board={board.data} />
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
      </Tabs>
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
      <Skeleton className="h-40 w-full" />
      <Skeleton className="h-64 w-full" />
    </div>
  )
}
