import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { CreditCard } from 'lucide-react'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  OperationsCardsChips,
  OperationsCardsList,
  type CardsChipCounts,
} from '@/components/sales/OperationsCardsList'
import { EmptyState, ErrorState } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { applyListFilters } from '@/lib/applyListFilters'
import { equipmentCardsListConfig } from '@/lib/listConfigs'
import {
  CARDS_CHIPS,
  applyCardsChip,
  readCardsChip,
  withCardsChip,
  type CardsChip,
} from '@/lib/operationsCards'
import {
  OPERATIONS_CARDS_SELECT,
  type OperationsCardRow,
} from '@/lib/salesData'
import { buildSearchFilter } from '@/lib/search'
import { supabase } from '@/lib/supabase'

export interface EquipmentCardsScreenProps {
  onSelectCard: (cardId: string) => void
  /** Given only when the shell opens the supplier PO page. */
  onOpenSupplierPo?: (poId: string) => void
  /** Given only when the shell opens the rental contract (client PO) page. */
  onOpenContract?: (poId: string) => void
}

const FILTER_KEYS = new Set(
  equipmentCardsListConfig.filterFields.map((field) => field.key),
)

/** No chip has a number yet (or its read failed). */
const NO_COUNTS: CardsChipCounts = {
  all: null,
  inside: null,
  exited: null,
  no_contract: null,
}

/**
 * «كروت المعدات», a page of «العمليات والتشغيل» (/operations/cards, whose
 * wrapper gives the page header — /operations and /sales/cards open it). Since 2026-12-06
 * (owner, the Figma frame «كروت المعدات / القائمة») every «كرت المعدة» of
 * `sales_equipment_cards` is a WIDE CARD — the unit, its place and visit,
 * the supplier with its PO, the rental contract (the client PO) — with its
 * money READ ONLY at the end (owner «الاول», 2026-12-06): «قيمة الايجار»,
 * «سعر المورد», «الهامش» and the pricing status. Writing a price, approving
 * it and linking a rental contract belong to the rental contracts page,
 * which reuses the same card.
 *
 * Above the toolbar the chips «الكل / داخل الان / خرجت / بدون عقد تاجير»
 * with their counts; the chip lives in the URL (`chip`) beside the list's
 * own keys and is applied on the server like the search, the filters
 * (company, project, with or without a contract or a supplier PO), the sort
 * and the paging — the newest entry first. A card opens the card page.
 */
export function EquipmentCardsScreen({
  onSelectCard,
  onOpenSupplierPo,
  onOpenContract,
}: EquipmentCardsScreenProps) {
  const { t } = useI18n()
  const pathname = usePathname()
  const params = useSearchParams()
  const list = useDataListState(equipmentCardsListConfig)
  const [rows, setRows] = useState<OperationsCardRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [counts, setCounts] = useState<CardsChipCounts>(NO_COUNTS)
  const [reloadKey, setReloadKey] = useState(0)

  const chip = useMemo(
    () => readCardsChip((name) => params.get(name)),
    [params],
  )
  // A chip changes its own key and goes back to the first page; every other
  // key of the URL (the list's own) stays.
  const setChip = useCallback(
    (next: CardsChip) => {
      const search = withCardsChip(params.toString(), next)
      if (search !== params.toString())
        window.history.replaceState(
          null,
          '',
          search ? `${pathname}?${search}` : pathname,
        )
    },
    [params, pathname],
  )

  const companyProjectFilters = useCompanyProjectFilters()
  const asyncFields = useMemo(
    () => ({ ...companyProjectFilters }),
    [companyProjectFilters],
  )

  // One query builder for the rows and for every chip's count: the search
  // and the filters, then the chip. `head` reads no row, only the count.
  const cardsQuery = useCallback(
    (columns: string, head: boolean, forChip: CardsChip) => {
      let query = supabase
        .from('sales_equipment_cards')
        .select(columns, { count: 'exact', head })
      const searchFilter = buildSearchFilter(
        equipmentCardsListConfig.searchFields,
        list.search,
      )
      if (searchFilter) query = query.or(searchFilter)
      query = applyListFilters(query, list.filters, FILTER_KEYS)
      return applyCardsChip(query, forChip)
    },
    [list.filters, list.search],
  )

  const startListRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(false)
    const ascending = list.direction === 'asc'
    const { data, error, count } = await cardsQuery(
      OPERATIONS_CARDS_SELECT,
      false,
      chip,
    )
      .order(list.sort, { ascending, nullsFirst: false })
      // Within the sort key the newest card first, then the card id:
      // deterministic paging.
      .order('created_at', { ascending: false })
      .order('card_id', { ascending: true })
      .range((list.page - 1) * list.pageSize, list.page * list.pageSize - 1)
      .abortSignal(signal)
    if (signal.aborted) return
    if (error) {
      setLoadError(true)
      setRows([])
      setTotal(0)
    } else {
      setRows((data as unknown as OperationsCardRow[] | null) ?? [])
      setTotal(count ?? 0)
    }
    setLoading(false)
  }, [
    cardsQuery,
    chip,
    list.direction,
    list.page,
    list.pageSize,
    list.sort,
    startListRequest,
  ])

  useEffect(() => {
    fetchRows()
  }, [fetchRows, reloadKey])

  // The chips' counts: one head-only count per chip under the current
  // search and filters (no row is read), again only when those change. A
  // count that fails shows no number, never 0.
  useEffect(() => {
    const controller = new AbortController()
    Promise.all(
      CARDS_CHIPS.map(async (value) => {
        const { count, error } = await cardsQuery(
          'card_id',
          true,
          value,
        ).abortSignal(controller.signal)
        return [value, error ? null : count] as const
      }),
    )
      .then((entries) => {
        if (!controller.signal.aborted)
          setCounts({ ...NO_COUNTS, ...Object.fromEntries(entries) })
      })
      .catch(() => {
        if (!controller.signal.aborted) setCounts(NO_COUNTS)
      })
    return () => controller.abort()
  }, [cardsQuery, reloadKey])

  const retry = useCallback(() => setReloadKey((key) => key + 1), [])
  const filtered =
    Boolean(list.search.trim()) || list.filters.length > 0 || chip !== 'all'

  return (
    <div className="space-y-4">
      <OperationsCardsChips chip={chip} counts={counts} onChip={setChip} />
      <DataListToolbar
        config={equipmentCardsListConfig}
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filterFields={equipmentCardsListConfig.filterFields}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={asyncFields}
      />
      {loadError ? (
        <ErrorState
          description={t('equipmentCardsLoadError')}
          onRetry={retry}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<CreditCard size={28} aria-hidden="true" />}
          title={
            filtered
              ? t('equipmentCardsEmptyFiltered')
              : t('equipmentCardsEmpty')
          }
        />
      ) : (
        <OperationsCardsList
          rows={rows}
          loading={loading}
          onOpenCard={onSelectCard}
          onOpenSupplierPo={onOpenSupplierPo}
          onOpenContract={onOpenContract}
        />
      )}
      {!loadError && total > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={total}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      )}
    </div>
  )
}
