import { Clock } from 'lucide-react'
import { EmptyState, PageHeader } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { EquipmentCardsScreen } from '@/screens/sales/EquipmentCardsScreen'

export interface OperationsCardsScreenProps {
  onSelectCard: (cardId: string) => void
  /** Given only when the shell opens the supplier PO page. */
  onOpenSupplierPo?: (poId: string) => void
  /** Given only when the shell opens the rental contract (client PO) page. */
  onOpenContract?: (poId: string) => void
}

/**
 * «العمليات والتشغيل» (owner 2026-12-05: «نبغى نضيف قسم جديد "التشغيل" وتحته
 * العمليات والتشغيل»). Since 2026-12-06 (owner «خليها صفحتين, الكروت
 * والساعات, كلها تحت العمليات والتشغيل») it is a sidebar parent with TWO
 * pages — they were two tabs of one page the day before:
 *
 * - «كروت المعدات» = /operations/cards (/operations and the old
 *   /sales/cards open it): the wide cards list, with its own search,
 *   filters, chips, sort and paging in the URL;
 * - «ساعات التشغيل» = /operations/hours: an empty state until its page is
 *   built.
 *
 * Both are gated on sales.view by the router.
 */
export function OperationsCardsScreen({
  onSelectCard,
  onOpenSupplierPo,
  onOpenContract,
}: OperationsCardsScreenProps) {
  const { t } = useI18n()
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('operationsTabCards')}
        description={t('opsCardsPageDesc')}
      />
      <EquipmentCardsScreen
        onSelectCard={onSelectCard}
        onOpenSupplierPo={onOpenSupplierPo}
        onOpenContract={onOpenContract}
      />
    </div>
  )
}

/** «ساعات التشغيل» (/operations/hours): not built yet — the hours page is
 *  the next step. The old hidden screens (/sales/timesheets, /sales/months)
 *  are not shown here. */
export function OperationsHoursScreen() {
  const { t } = useI18n()
  return (
    <div className="space-y-4">
      <PageHeader
        title={t('operationsTabHours')}
        description={t('opsHoursPageDesc')}
      />
      <EmptyState
        icon={<Clock size={28} aria-hidden="true" />}
        title={t('operationsTabHours')}
        description={t('operationsHoursEmptyDesc')}
      />
    </div>
  )
}
