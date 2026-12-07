import { usePathname, useSearchParams } from 'next/navigation'
import {
  PageHeader,
  PRIMARY_ACTIVE_TRIGGER,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  resolveRentalContractsView,
  withRentalContractsView,
  type RentalContractsView as RentalView,
} from '@/lib/rentalContracts'
import { RentalContractsView } from '@/screens/sales/RentalContractsView'
import { RentalUnitsView } from '@/screens/sales/RentalUnitsView'

const VIEWS: RentalView[] = ['units', 'contracts']

export interface RentalContractsScreenProps {
  onOpenCard?: (cardId: string) => void
  /** Passed only when the user may open the supplier PO page. */
  onOpenSupplierPo?: (poId: string) => void
  onSelectContract: (contractId: string) => void
}

/**
 * «عقود التاجير» (/operations/contracts, stage 2 of the rental cycle): the page
 * that replaced «اسعار المعدات» and «PO العملاء». Two views — «حسب المعدات»
 * (default, no `view` key) and «حسب العقود» (`view=contracts`) — kept in the
 * URL like the purchasing page; only the active view is mounted. The view
 * rule is `resolveRentalContractsView` / `withRentalContractsView`.
 */
export function RentalContractsScreen({
  onOpenCard,
  onOpenSupplierPo,
  onSelectContract,
}: RentalContractsScreenProps) {
  const { t } = useI18n()
  const pathname = usePathname()
  const params = useSearchParams()
  const view = resolveRentalContractsView(pathname, (name) => params.get(name))

  const setView = (next: RentalView) => {
    const search = withRentalContractsView(pathname, params.toString(), next)
    window.history.replaceState(
      null,
      '',
      search ? `${pathname}?${search}` : pathname,
    )
  }

  return (
    <div className="space-y-4">
      <PageHeader title={t('clientPos')} />
      <Tabs
        value={view}
        onValueChange={(value) => setView(value as RentalView)}
      >
        <TabsList variant="segmented" aria-label={t('poUnitsViewFilter')}>
          {VIEWS.map((value) => (
            <TabsTrigger
              key={value}
              value={value}
              className={PRIMARY_ACTIVE_TRIGGER}
            >
              {value === 'contracts'
                ? t('rentalViewContracts')
                : t('poUnitsViewUnits')}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      {view === 'units' ? (
        <RentalUnitsView
          onOpenCard={onOpenCard}
          onOpenSupplierPo={onOpenSupplierPo}
          onOpenContract={onSelectContract}
        />
      ) : (
        <RentalContractsView onSelectContract={onSelectContract} />
      )}
    </div>
  )
}
