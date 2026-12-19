import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Receipt } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import {
  ApproveCardPricingDialog,
  ReturnCardPricingDialog,
  type CardPricingTarget,
} from '@/components/sales/CardPricingDialogs'
import { LinkCardsToContractDialog } from '@/components/sales/LinkCardsToContractDialog'
import {
  RentalUnitsList,
  isRentValueChanged,
  isRentValueInvalid,
  typedRentValue,
} from '@/components/sales/RentalUnitsList'
import {
  EmptyState,
  ErrorState,
  Notice,
  ToastProvider,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  SUPPLIER_FILTER_KEY,
  lessorFilterOptions,
} from '@/lib/equipmentSupplier'
import { rentalUnitsListConfig } from '@/lib/listConfigs'
import {
  NO_RENTAL_UNITS_CHIP_COUNTS,
  RENTAL_UNITS_URL_PREFIX,
  isLinkableUnit,
  linkSelectionBlocker,
  linkableCardOf,
  readRentalUnitsChip,
  readRentalUnitsNoContract,
  rentValueMode,
  rentalLinkedMessage,
  rentalUnitsWords,
  toggleRentalSelection,
  withRentalUnitsChip,
  withRentalUnitsNoContract,
  type LinkableCard,
  type LinkCardsResult,
  type RentalUnitsChip,
} from '@/lib/rentalContracts'
import type { RentalUnitsChipSummary } from '@/lib/rentalUnitsChipCounts'
import { cardPricingFormMessage, parseCardPrice } from '@/lib/sales'
import {
  countRentalUnits,
  fetchRentalUnitsChipSummary,
  fetchRentalUnitsPage,
  saveUnitPrices,
  type RentalUnitRow,
} from '@/lib/salesData'
import { supabase } from '@/lib/supabase'

export interface RentalUnitsViewProps {
  /** Plain-click handlers of the shell; without them the links route by
   *  their href (`/sales/cards/:id`, `/purchasing/:id`, `/sales/:id`). */
  onOpenCard?: (cardId: string) => void
  onOpenSupplierPo?: (poId: string) => void
  onOpenContract?: (contractId: string) => void
}

/** The supplier filter's search (the admin log's), under the view column. */
const SUPPLIER_ASYNC_FIELDS = {
  [SUPPLIER_FILTER_KEY]: lessorFilterOptions(supabase),
}

/** «تحديد الكل» ticks at most this many units in one go. */
const SELECT_ALL_LIMIT = 500

/** A typed value with the row it was typed on (kept across pages). */
interface RentDraft {
  text: string
  row: RentalUnitRow
}

/**
 * «عقود التاجير» › «حسب المعدات» (stage 2 of the rental cycle, 2026-12-06),
 * the container of `RentalUnitsList`: the list state with the prefix `u`,
 * the chip (`uchip`) and the toggle (`unocontract`) in the URL, the rows and
 * the chips' counts on the server (aborted on every change; a failed read is
 * an `ErrorState` with retry, never an empty list), the typed rent values
 * kept by card id across pages and saved in ONE call with the card's unit
 * (`saveUnitPrices`), «اعتماد» / «رجوع للتعديل» through the existing
 * dialogs, the selection kept across pages and the link dialog. Permissions
 * as «اسعار المعدات»: `sales.view` to read, `sales.manage` to type, save,
 * tick and link, `sales.approve` to approve and return.
 */
export function RentalUnitsView(props: RentalUnitsViewProps) {
  return (
    <ToastProvider>
      <UnitsView {...props} />
    </ToastProvider>
  )
}

function UnitsView({
  onOpenCard,
  onOpenSupplierPo,
  onOpenContract,
}: RentalUnitsViewProps) {
  const { t, lang } = useI18n()
  const { can, status } = usePermissions()
  const canView = can('sales.view')
  const canManage = can('sales.manage')
  const canApprove = can('sales.approve')
  // RLS hides every supplier unit from a reader without `purchasing.view`
  // (the supplier side); the Al-Azani cards (0252) still show. Said once
  // the permissions are read, never while loading.
  const noPurchasing = status === 'ready' && !can('purchasing.view')
  const toast = useToast()
  const pathname = usePathname()
  const params = useSearchParams()
  const list = useDataListState(rentalUnitsListConfig, RENTAL_UNITS_URL_PREFIX)

  const chip = useMemo(
    () => readRentalUnitsChip((name) => params.get(name)),
    [params],
  )
  const noContract = useMemo(
    () => readRentalUnitsNoContract((name) => params.get(name)),
    [params],
  )
  const replaceSearch = useCallback(
    (search: string) => {
      if (search !== params.toString())
        window.history.replaceState(
          null,
          '',
          search ? `${pathname}?${search}` : pathname,
        )
    },
    [params, pathname],
  )
  const setChip = (next: RentalUnitsChip) =>
    replaceSearch(withRentalUnitsChip(params.toString(), next))
  const setNoContract = (on: boolean) =>
    replaceSearch(withRentalUnitsNoContract(params.toString(), on))

  const companyProjectFilters = useCompanyProjectFilters()
  const asyncFields = useMemo(
    () => ({ ...companyProjectFilters, ...SUPPLIER_ASYNC_FIELDS }),
    [companyProjectFilters],
  )

  const [rows, setRows] = useState<RentalUnitRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey((key) => key + 1), [])

  const [drafts, setDrafts] = useState<Record<string, RentDraft>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<TranslationKey | null>(null)
  const [selection, setSelection] = useState<Map<string, LinkableCard>>(
    () => new Map(),
  )
  const [selectedRows, setSelectedRows] = useState<Map<string, RentalUnitRow>>(
    () => new Map(),
  )
  const [linking, setLinking] = useState<LinkableCard[] | null>(null)
  const [selectingAll, setSelectingAll] = useState(false)
  const [approving, setApproving] = useState<CardPricingTarget | null>(null)
  const [returning, setReturning] = useState<CardPricingTarget | null>(null)

  // --- The rows: aborted on every change of the query. No count (0257: the
  // pager's total is the chosen chip's number, below).
  useEffect(() => {
    if (!canView) return
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    fetchRentalUnitsPage({
      search: list.search,
      filters: list.filters,
      chip,
      noContract,
      sort: list.sort,
      direction: list.direction,
      page: list.page,
      pageSize: list.pageSize,
      signal: controller.signal,
      count: false,
    })
      .then(({ rows: next }) => {
        if (controller.signal.aborted) return
        setRows(next)
        setLoading(false)
        // A typed value follows its row's fresh state; one whose row can no
        // longer be typed on (approved, closed contract) is dropped.
        setDrafts((current) => {
          let changed = false
          const updated: Record<string, RentDraft> = { ...current }
          for (const row of next) {
            const draft = updated[row.card_id]
            if (!draft) continue
            changed = true
            if (rentValueMode(row) !== 'editable') delete updated[row.card_id]
            else updated[row.card_id] = { text: draft.text, row }
          }
          return changed ? updated : current
        })
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoadError(true)
        setRows([])
        setLoading(false)
      })
    return () => controller.abort()
  }, [
    canView,
    chip,
    noContract,
    list.direction,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
    reloadKey,
  ])

  // --- The chips' numbers, both without and with the toggle «بدون عقد
  // تاجير», in ONE read (0257 `rental_units_chip_counts`, owner 2026-12-19
  // «ابدا في بطء حسب المعدات»; it replaced ten exact head counts), again
  // when the search, the filters or a write change — not on a page, sort,
  // chip or toggle change. The previous numbers stay on screen while the next
  // load (no flash to empty); a failed read shows the chips without numbers,
  // never zeros.
  const summaryKey = [
    JSON.stringify(list.filters),
    list.search,
    reloadKey,
  ].join('|')
  const [summary, setSummary] = useState<
    ({ key: string } & RentalUnitsChipSummary) | null
  >(null)
  const [summaryFailed, setSummaryFailed] = useState<string | null>(null)
  useEffect(() => {
    if (!canView) return
    const controller = new AbortController()
    const key = [JSON.stringify(list.filters), list.search, reloadKey].join(
      '|',
    )
    fetchRentalUnitsChipSummary({
      search: list.search,
      filters: list.filters,
      signal: controller.signal,
    })
      .then((next) => {
        if (controller.signal.aborted) return
        setSummary({ key, ...next })
        setSummaryFailed(null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setSummaryFailed(key)
      })
    return () => controller.abort()
  }, [canView, list.filters, list.search, reloadKey])
  const summaryError = summaryFailed === summaryKey
  const shown = summaryError ? null : summary
  const counts = shown
    ? noContract
      ? shown.noContract
      : shown.all
    : NO_RENTAL_UNITS_CHIP_COUNTS
  const noContractCount = shown ? shown.noContract[chip] : null
  // The numbers of THIS search, filters and write (not the previous ones).
  const fresh = summary?.key === summaryKey ? summary : null

  // --- The pager's total: the chosen chip's number under the toggle. While
  // the numbers load the pager waits (the rows show at once); if their read
  // failed, the chip's exact count is read on its own, so the pages still
  // work. Never a stale or made-up total.
  const totalKey = [summaryKey, chip, noContract].join('|')
  const [fallbackTotal, setFallbackTotal] = useState<{
    key: string
    total: number
  } | null>(null)
  useEffect(() => {
    if (!canView || !summaryError) return
    const controller = new AbortController()
    countRentalUnits({
      search: list.search,
      filters: list.filters,
      chip,
      noContract,
      signal: controller.signal,
    })
      .then((count) => {
        if (!controller.signal.aborted)
          setFallbackTotal({ key: totalKey, total: count })
      })
      .catch(() => undefined)
    return () => controller.abort()
    // The key carries the search, the filters, the write, the chip and the
    // toggle.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, summaryError, totalKey])
  const freshTotal = fresh
    ? (noContract ? fresh.noContract : fresh.all)[chip]
    : null
  const total: number | null =
    freshTotal ??
    (summaryError && fallbackTotal?.key === totalKey
      ? fallbackTotal.total
      : null)

  // --- The typed values.
  const draftEntries = Object.entries(drafts)
  const changed = draftEntries.filter(([, draft]) =>
    isRentValueChanged(draft.row, draft.text),
  )
  const invalid = changed.filter(([, draft]) => isRentValueInvalid(draft.text))
  const draftTexts = useMemo(
    () =>
      Object.fromEntries(
        Object.entries(drafts).map(([id, draft]) => [id, draft.text]),
      ),
    [drafts],
  )
  const setDraft = (row: RentalUnitRow, text: string) => {
    setSaveError(null)
    setDrafts((current) => ({ ...current, [row.card_id]: { text, row } }))
  }
  const clearDrafts = (ids?: readonly string[]) =>
    setDrafts((current) => {
      if (!ids) return {}
      const next = { ...current }
      for (const id of ids) delete next[id]
      return next
    })

  // The unsaved-changes guard: leaving the site with typed values asks first.
  const dirty = changed.length > 0
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const save = async () => {
    if (!canManage || changed.length === 0 || invalid.length > 0) return
    setSaving(true)
    setSaveError(null)
    const result = await saveUnitPrices(
      changed.map(([cardId, draft]) => ({
        cardId,
        price: parseCardPrice(draft.text),
        cardRateUnit: draft.row.card_rate_unit,
      })),
    )
    setSaving(false)
    if (result.error) {
      setSaveError(cardPricingFormMessage(result.error))
      return
    }
    clearDrafts(changed.map(([cardId]) => cardId))
    toast({
      title: t('rentalUnitsSavedToast').replace(
        '{units}',
        rentalUnitsWords(result.data ?? changed.length, lang, 'nominative'),
      ),
      tone: 'success',
    })
    reload()
  }

  // --- The selection (kept across pages, by card id).
  const toggle = (row: RentalUnitRow, selected: boolean) => {
    const card = linkableCardOf(
      row,
      typedRentValue(row, drafts[row.card_id]?.text),
    )
    setSelection((current) => toggleRentalSelection(current, card, selected))
    setSelectedRows((current) => {
      const next = new Map(current)
      if (selected) next.set(row.card_id, row)
      else next.delete(row.card_id)
      return next
    })
  }
  const clearSelection = () => {
    setSelection(new Map())
    setSelectedRows(new Map())
  }
  const selectionBlocker = linkSelectionBlocker([...selection.values()])
  /** The dialog's card with the value typed now (not when it was ticked). */
  const cardFor = (row: RentalUnitRow) =>
    linkableCardOf(row, typedRentValue(row, drafts[row.card_id]?.text))
  const linkSelection = () => {
    if (selection.size === 0 || selectionBlocker) return
    setLinking(
      [...selection.keys()].map((id) => {
        const row = selectedRows.get(id)
        return row ? cardFor(row) : selection.get(id)!
      }),
    )
  }
  // «تحديد الكل» (owner 2026-12-06): every unit with no open contract under
  // the current search, filters and chip, on every page (the first 500).
  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const { rows: all, total: count } = await fetchRentalUnitsPage({
        search: list.search,
        filters: list.filters,
        chip,
        noContract: true,
        sort: list.sort,
        direction: list.direction,
        page: 1,
        pageSize: SELECT_ALL_LIMIT,
        count: true,
      })
      const linkable = all.filter(isLinkableUnit)
      setSelection(new Map(linkable.map((row) => [row.card_id, cardFor(row)])))
      setSelectedRows(new Map(linkable.map((row) => [row.card_id, row])))
      if ((count ?? 0) > all.length)
        toast({
          title: t('rentalUnitsSelectAllCapped').replace(
            '{count}',
            String(SELECT_ALL_LIMIT),
          ),
          tone: 'warning',
        })
    } catch {
      toast({ title: t('rentalUnitsLoadError'), tone: 'danger' })
    } finally {
      setSelectingAll(false)
    }
  }
  const onLinked = (result: LinkCardsResult) => {
    const ids = (linking ?? []).map((card) => card.cardId)
    setSelection((current) => {
      const next = new Map(current)
      for (const id of ids) next.delete(id)
      return next
    })
    setSelectedRows((current) => {
      const next = new Map(current)
      for (const id of ids) next.delete(id)
      return next
    })
    clearDrafts(ids)
    toast({ title: rentalLinkedMessage(result.linked, lang), tone: 'success' })
    reload()
  }

  // --- Approve / return: the dialogs show the SAVED prices.
  const target = (row: RentalUnitRow): CardPricingTarget => ({
    card_id: row.card_id,
    equipment_code: row.equipment_code,
    client_price: row.effective_client_price,
    client_price_unit: row.effective_client_price_unit ?? row.card_rate_unit,
    supplier_price: row.supplier_price,
    supplier_rate_unit: row.supplier_rate_unit,
    supplier_po_number: row.supplier_po_number,
  })
  const notify = (
    key: 'cardPricingApprovedToast' | 'cardPricingReturnedToast',
    card: CardPricingTarget,
  ) =>
    void toast({
      title: t(key).replace('{unit}', card.equipment_code ?? '—'),
      tone: 'success',
    })

  // Fail closed: without `sales.view` (or before it is known) nothing shows;
  // the page gate of the shell decides first.
  if (!canView) return null

  const filtered =
    Boolean(list.search.trim()) ||
    list.filters.length > 0 ||
    chip !== 'all' ||
    noContract

  const emptyOrError = loadError ? (
    <ErrorState description={t('rentalUnitsLoadError')} onRetry={reload} />
  ) : !loading && rows.length === 0 ? (
    <EmptyState
      icon={<Receipt size={28} aria-hidden="true" />}
      title={filtered ? t('cardPricesEmpty') : t('rentalUnitsEmpty')}
    />
  ) : undefined

  return (
    <>
      <RentalUnitsList
        rows={rows}
        loading={loading}
        emptyOrError={emptyOrError}
        toolbar={
          <DataListToolbar
            config={rentalUnitsListConfig}
            search={list.searchInput}
            onSearch={list.setSearchInput}
            sort={list.sort}
            direction={list.direction}
            onSort={list.setSort}
            filterFields={rentalUnitsListConfig.filterFields}
            filters={list.filters}
            onFilters={list.setFilters}
            asyncFields={asyncFields}
          />
        }
        notices={
          <>
            {noPurchasing && (
              <Notice tone="info" size="compact">
                {t('rentalUnitsNoPurchasingView')}
              </Notice>
            )}
            {saveError && (
              <Notice tone="danger" size="compact">
                {t(saveError)}
              </Notice>
            )}
            {invalid.length > 0 && (
              <Notice tone="warning" size="compact">
                {t('cardPriceInvalidRows').replace(
                  '{units}',
                  invalid
                    .map(([, draft]) => draft.row.equipment_code ?? '—')
                    .join('، '),
                )}
              </Notice>
            )}
          </>
        }
        pager={
          !loadError && total !== null && total > 0 ? (
            <DataListPagination
              page={list.page}
              pageSize={list.pageSize}
              total={total}
              onPage={list.setPage}
              onPageSize={list.setPageSize}
            />
          ) : undefined
        }
        chip={chip}
        counts={counts}
        onChip={setChip}
        noContract={noContract}
        noContractCount={noContractCount}
        onNoContract={setNoContract}
        canManage={canManage}
        canApprove={canApprove}
        drafts={draftTexts}
        onDraft={setDraft}
        changedCount={changed.length}
        hasInvalid={invalid.length > 0}
        saving={saving}
        onSave={save}
        onClear={() => {
          setSaveError(null)
          clearDrafts()
        }}
        selection={selection}
        onToggle={toggle}
        onClearSelection={clearSelection}
        selectionBlocker={selectionBlocker}
        onLinkSelection={linkSelection}
        onLinkOne={(row) => setLinking([cardFor(row)])}
        onSelectAll={selectAll}
        selectingAll={selectingAll}
        onApprove={(row) => setApproving(target(row))}
        onReturn={(row) => setReturning(target(row))}
        onOpenCard={onOpenCard}
        onOpenSupplierPo={onOpenSupplierPo}
        onOpenContract={onOpenContract}
      />

      {canManage && linking && linking.length > 0 && (
        <LinkCardsToContractDialog
          open
          onOpenChange={(next) => {
            if (!next) setLinking(null)
          }}
          cards={linking}
          onLinked={onLinked}
        />
      )}

      {canApprove && (
        <>
          <ApproveCardPricingDialog
            card={approving}
            open={approving !== null}
            onOpenChange={(next) => {
              if (!next) setApproving(null)
            }}
            onApproved={(card) => {
              setApproving(null)
              notify('cardPricingApprovedToast', card)
              reload()
            }}
          />
          <ReturnCardPricingDialog
            card={returning}
            open={returning !== null}
            onOpenChange={(next) => {
              if (!next) setReturning(null)
            }}
            onReturned={(card) => {
              setReturning(null)
              notify('cardPricingReturnedToast', card)
              reload()
            }}
          />
        </>
      )}
    </>
  )
}
