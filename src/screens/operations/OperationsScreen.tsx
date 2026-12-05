import { useCallback, useMemo } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Clock, CreditCard } from 'lucide-react'
import {
  EmptyState,
  PageHeader,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  OPERATIONS_TAB_KEY,
  operationsTabParam,
  readOperationsTab,
  type OperationsTab,
} from '@/lib/operations'
import { EquipmentCardsScreen } from '@/screens/sales/EquipmentCardsScreen'

export interface OperationsScreenProps {
  onSelectCard: (cardId: string) => void
}

/**
 * «العمليات والتشغيل» (/operations, owner 2026-12-05: «نبغى نضيف قسم جديد
 * "التشغيل" وتحته العمليات والتشغيل», «صفحة وحدة», «ساعات التشغيل + كروت
 * المعدات»): the one page of the sidebar section «التشغيل», with two tabs.
 * «كروت المعدات» is the cards list as it was at /sales/cards (that URL still
 * opens this page); «ساعات التشغيل» is an empty state until its page is
 * built. Gated on sales.view by the router.
 *
 * The open tab is in the URL (`?tab=hours`), written with
 * `history.replaceState` like the unified lists, so a tab switch adds no
 * history entry. A switch changes the `tab` key ONLY: the cards list's own
 * keys (`q`, `filters`, `sort`, `dir`, `page`, `size`) stay in the URL, so
 * coming back to the cards finds the list as it was left.
 */
export function OperationsScreen({ onSelectCard }: OperationsScreenProps) {
  const { t } = useI18n()
  const pathname = usePathname()
  const params = useSearchParams()
  const tab = useMemo(
    () => readOperationsTab((name) => params.get(name)),
    [params],
  )

  const setTab = useCallback(
    (next: OperationsTab) => {
      const query = new URLSearchParams(params.toString())
      const value = operationsTabParam(next)
      if (value) query.set(OPERATIONS_TAB_KEY, value)
      else query.delete(OPERATIONS_TAB_KEY)
      const search = query.toString()
      if (search !== params.toString())
        window.history.replaceState(
          null,
          '',
          search ? `${pathname}?${search}` : pathname,
        )
    },
    [params, pathname],
  )

  return (
    <div className="space-y-4">
      <PageHeader title={t('navOperations')} description={t('operationsDesc')} />
      <Tabs
        value={tab}
        onValueChange={(next) => setTab(next as OperationsTab)}
        className="space-y-4"
      >
        <TabsList aria-label={t('operationsTabsLabel')}>
          <TabsTrigger value="cards">
            <CreditCard size={16} aria-hidden="true" />
            {t('operationsTabCards')}
          </TabsTrigger>
          <TabsTrigger value="hours">
            <Clock size={16} aria-hidden="true" />
            {t('operationsTabHours')}
          </TabsTrigger>
        </TabsList>
        {/* Only the open tab is mounted (and reads). */}
        <TabsContent value="cards" className="mt-0">
          <EquipmentCardsScreen onSelectCard={onSelectCard} />
        </TabsContent>
        <TabsContent value="hours" className="mt-0">
          {/* Not built yet: the hours page is the next step. The old hidden
              screens (/sales/timesheets, /sales/months) are not shown here. */}
          <EmptyState
            icon={<Clock size={28} aria-hidden="true" />}
            title={t('operationsTabHours')}
            description={t('operationsHoursEmptyDesc')}
          />
        </TabsContent>
      </Tabs>
    </div>
  )
}
