import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { usePermissions } from '@/auth/PermissionsContext'
import { ChevronDown, FileSpreadsheet, Plus, Upload } from 'lucide-react'
import {
  AppLink,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  PageHeader,
  SearchInput,
} from '@/components/ui'
import type { AsyncSearchSelectOption } from '@/components/AsyncSearchSelect'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { useDataListState } from '@/components/data-list/useDataListState'
import { useListRequest } from '@/components/data-list/useListRequest'
import { EquipmentExcelUpdate } from '@/components/EquipmentExcelUpdate'
import { EquipmentListFilters } from '@/components/equipment/list/EquipmentListFilters'
import {
  STATE_CHOICES,
  STATE_CHOICE_VALUES,
  equipmentEditHref,
  equipmentListDefaultFilters,
  readEquipmentListFilters,
  withoutStateFilter,
  writeEquipmentListFilters,
  type StateChoice,
} from '@/components/equipment/list/equipmentListState'
import { useEquipmentListDocs } from '@/components/equipment/list/useEquipmentListDocs'
import { useI18n } from '@/i18n/I18nContext'
import { equipmentListActions } from '@/lib/actionPermissions'
import { applyListFilters } from '@/lib/applyListFilters'
import { lessorFilterOptions } from '@/lib/equipmentSupplier'
import { equipmentListConfig } from '@/lib/listConfigs'
import { toLatinDigits } from '@/lib/plate'
import { buildSearchFilter, sanitizeSearchTerm } from '@/lib/search'
import {
  codeMatchesTerm,
  fetchPreviousCodeMatchIds,
  previousCodeOrPart,
} from '@/lib/equipmentCodeHistory'
import {
  STATE_ROW_EMBED,
  STATE_ROW_ORDER,
  applyStateRowFilters,
  equipmentStatePlan,
  isMissingStateRow,
} from '@/lib/equipmentStateRow'
import { supabase } from '@/lib/supabase'
import type { Equipment } from '@/lib/types'
import { EquipmentImportDialog } from './EquipmentImportDialog'
import { EquipmentTable } from './EquipmentTable'

// wave 20: `equipment_state` / `equipment_is_new` are PostgREST computed
// fields (migration 0125), selected, filtered and sorted like columns.
// 2026-11-28 (the approved list): only what the rows and cards show.
const LIST_SELECT =
  'id,code,type,plate_number,plate_digits,plate_letters_en,chassis_number,ownership_status,lessor_id,status,created_at,updated_at,equipment_state,equipment_is_new,lessor:lessors(id,name)'

const ALLOWED_FILTERS = new Set(
  equipmentListConfig.filterFields.map((field) => field.key),
)
const supplierSource = lessorFilterOptions(supabase)

export interface EquipmentListScreenProps {
  /** Kept for the router's call; the rows and cards are real links now. */
  onSelectEquipment?: (id: string) => void
}

/**
 * The equipment list as approved on 2026-11-28 (Figma «نموذج 4 صف كامل»):
 * the filters beside the search, full rows from 1360 px and cards below it,
 * the documents ring for equipment.documents.view. Search (code, previous
 * codes «رقم سابق», plate, chassis, type), filters, sort and paging stay
 * server-side in the unified list state (URL), so Back restores the list.
 * «اضافة معدة» opens /equipment/new; the old `?edit=<id>` opens
 * /equipment/<id>/edit.
 */
// The router still passes `onSelectEquipment`; the rows are links now.
// eslint-disable-next-line @typescript-eslint/no-unused-vars
export function EquipmentListScreen(_props: EquipmentListScreenProps = {}) {
  const { t } = useI18n()
  const router = useRouter()
  const permissions = usePermissions()
  // Add and the Excel import follow equipment.create / .import (the row
  // policies re-check them); nothing is granted while the permissions load.
  const actions = equipmentListActions(permissions)
  // The documents column (0216); `can` is false while the permissions load.
  const canViewDocs = permissions.can('equipment.documents.view')
  const editId = useSearchParams().get('edit')
  // The defaults of a fresh visit follow the user's role (owner 2026-12-21:
  // «مسؤول المعدات» opens on العزاني, F and B); nothing while the role loads
  // or when it failed to load.
  const roleKey = permissions.assignedRole?.key ?? null
  const listConfig = useMemo(
    () => ({
      ...equipmentListConfig,
      defaultFilters: equipmentListDefaultFilters(roleKey),
    }),
    [roleKey],
  )
  const freshOwners = useMemo(
    () => readEquipmentListFilters(listConfig.defaultFilters).owners,
    [listConfig],
  )
  const list = useDataListState(listConfig)
  const [equipment, setEquipment] = useState<Equipment[]>([])
  // Rows found through a previous code only (EM-196), for the «رقم سابق»
  // badge.
  const [previousCodeIds, setPreviousCodeIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [importOpen, setImportOpen] = useState(false)
  const [updateExcelOpen, setUpdateExcelOpen] = useState(false)
  const [supplierOptions, setSupplierOptions] = useState<
    AsyncSearchSelectOption[]
  >([])
  const [stateCounts, setStateCounts] = useState<
    Partial<Record<StateChoice | 'all', number>>
  >({})
  const listTopRef = useRef<HTMLDivElement>(null)

  const values = useMemo(
    () => readEquipmentListFilters(list.filters),
    [list.filters],
  )

  // The old `?edit=<id>` deep link (the dialog of before) opens the edit
  // page; that page has its own gate (equipment.edit).
  useEffect(() => {
    if (editId) router.replace(equipmentEditHref(editId))
  }, [editId, router])

  // Supplier ids restored from the URL get their names once.
  const supplierKey = values.suppliers.join(',')
  const supplierOptionsRef = useRef(supplierOptions)
  supplierOptionsRef.current = supplierOptions
  useEffect(() => {
    if (!supplierKey) return
    const ids = supplierKey.split(',')
    const known = supplierOptionsRef.current
    if (ids.every((id) => known.some((option) => option.value === id))) return
    let live = true
    void supplierSource.resolveOptions(ids).then((options) => {
      if (live && options.length) setSupplierOptions(options)
    })
    return () => {
      live = false
    }
  }, [supplierKey])

  const changePage = (nextPage: number) => {
    list.setPage(nextPage)
    window.requestAnimationFrame(() =>
      listTopRef.current?.scrollIntoView({
        behavior: 'smooth',
        block: 'start',
      }),
    )
  }

  const startListRequest = useListRequest()
  const fetchEquipment = useCallback(async () => {
    const signal = startListRequest()
    setLoading(true)
    setLoadError(null)
    const term = toLatinDigits(sanitizeSearchTerm(list.search))
    let previousIds: string[] = []
    if (term) {
      // A previous code still finds the same unit: the ids whose old code
      // matches join the search as one more `or` part, so paging and the
      // total stay server-side.
      const previous = await fetchPreviousCodeMatchIds(supabase, term, signal)
      if (signal.aborted) return
      if (previous.error) {
        setLoadError(t('equipmentLoadError'))
        setEquipment([])
        setTotal(0)
        setLoading(false)
        return
      }
      previousIds = previous.ids
    }
    // The config's `searchFields` is the search (code, normalized type,
    // plate, chassis, plate digits); a previous code joins it as one more
    // `or` part.
    const searchFilter = buildSearchFilter(
      equipmentListConfig.searchFields,
      list.search,
    )
    // A state filter or the sort by state reads the state through the view
    // `equipment_state_rows` (0281, owner 2026-12-23 «ابدأ بالرئيسية»): one
    // plan instead of the computed field once per unit, for the page and its
    // count. Same rows, same order. While 0281 is not in the database the
    // computed field answers as before.
    const plan = equipmentStatePlan(list.filters, list.sort, ALLOWED_FILTERS)
    const ascending = list.direction === 'asc'
    const buildQuery = (viaStateRow: boolean) => {
      let query = supabase
        .from('equipment')
        .select(
          viaStateRow ? `${LIST_SELECT},${STATE_ROW_EMBED}` : LIST_SELECT,
          {
            count: 'exact',
          },
        )
        .order(
          viaStateRow && list.sort === 'equipment_state'
            ? STATE_ROW_ORDER
            : list.sort,
          { ascending },
        )
        .order('id', { ascending })
        .range((list.page - 1) * list.pageSize, list.page * list.pageSize - 1)
      if (searchFilter) {
        const previousPart = previousCodeOrPart(previousIds)
        query = query.or(
          previousPart ? `${searchFilter},${previousPart}` : searchFilter,
        )
      }
      if (!viaStateRow)
        return applyListFilters(query, list.filters, ALLOWED_FILTERS)
      query = applyListFilters(query, plan.otherFilters, ALLOWED_FILTERS)
      return applyStateRowFilters(query, plan.stateFilters)
    }
    let result = await buildQuery(plan.viaStateRow).abortSignal(signal)
    if (signal.aborted) return
    if (plan.viaStateRow && result.error && isMissingStateRow(result.error)) {
      result = await buildQuery(false).abortSignal(signal)
      if (signal.aborted) return
    }
    const { data, error, count } = result
    if (error) setLoadError(t('equipmentLoadError'))
    const rows = (data as unknown as Equipment[]) ?? []
    const previousSet = new Set(previousIds)
    setPreviousCodeIds(
      new Set(
        rows
          .filter(
            (row) =>
              previousSet.has(row.id) && !codeMatchesTerm(row.code, term),
          )
          .map((row) => row.id),
      ),
    )
    setEquipment(rows)
    setTotal(count ?? 0)
    setLoading(false)
  }, [
    list.direction,
    startListRequest,
    t,
    list.filters,
    list.page,
    list.pageSize,
    list.search,
    list.sort,
  ])

  useEffect(() => {
    fetchEquipment()
  }, [fetchEquipment])

  // The state select's counts: the units under the other filters beside the
  // search (not the search itself), one head count per choice. A failed
  // count shows no number. The counts by state read the view
  // `equipment_state_rows` (migration 0248, owner 2026-12-15, «ليش صفحة
  // المعدات تثقل على الكل؟»): it computes every unit's state in one pass and
  // carries the list's filter columns under the same names. Counting on
  // `equipment` by the computed field ran the state once per unit for each
  // of the five counts (about 7 s each when sent together).
  const countFilters = useMemo(
    () => withoutStateFilter(list.filters),
    [list.filters],
  )
  useEffect(() => {
    const controller = new AbortController()
    setStateCounts({})
    const base = (table: 'equipment' | 'equipment_state_rows') =>
      applyListFilters(
        supabase.from(table).select('id', { count: 'exact', head: true }),
        countFilters,
        ALLOWED_FILTERS,
      )
    for (const choice of ['all', ...STATE_CHOICES] as const) {
      const request =
        choice === 'all'
          ? base('equipment')
          : base('equipment_state_rows').in('equipment_state', [
              ...STATE_CHOICE_VALUES[choice],
            ])
      void request.abortSignal(controller.signal).then(({ count, error }) => {
        if (controller.signal.aborted || error || count === null) return
        setStateCounts((current) => ({ ...current, [choice]: count }))
      })
    }
    return () => controller.abort()
  }, [countFilters])

  const docs = useEquipmentListDocs(
    canViewDocs,
    useMemo(() => equipment.map((row) => row.id), [equipment]),
  )

  const addButton = actions.create ? (
    <Button asChild variant="primary">
      <AppLink href="/equipment/new">
        <Plus size={16} aria-hidden="true" />
        {t('eqListAdd')}
      </AppLink>
    </Button>
  ) : undefined

  const optionsMenu = actions.importRows ? (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline">
          {t('options')}
          <ChevronDown size={15} aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuItem
          icon={<FileSpreadsheet size={15} aria-hidden="true" />}
          onSelect={() => setUpdateExcelOpen(true)}
        >
          {t('updateEquipmentExcel')}
        </DropdownMenuItem>
        <DropdownMenuItem
          icon={<Upload size={15} aria-hidden="true" />}
          onSelect={() => setImportOpen(true)}
        >
          {t('importExcel')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  ) : undefined

  return (
    <div ref={listTopRef} className="scroll-mt-20 space-y-4">
      <PageHeader
        title={t('eqListTitle')}
        description={t('eqListDesc')}
        actions={
          optionsMenu || addButton ? (
            <>
              {optionsMenu}
              {addButton}
            </>
          ) : undefined
        }
      />

      <EquipmentListFilters
        value={values}
        onChange={(next) => list.setFilters(writeEquipmentListFilters(next))}
        freshOwners={freshOwners}
        onClear={() => {
          setSupplierOptions([])
          list.setFilters([...listConfig.defaultFilters])
        }}
        search={
          <SearchInput
            // codes and plates are Latin: typed from the left, as the old
            // equipment toolbar did (owner 2026-11-29, «والبحث يبدا من يسار»)
            dir="ltr"
            value={list.searchInput}
            onValueChange={list.setSearchInput}
            placeholder={t('eqListSearch')}
            aria-label={t('eqListSearch')}
          />
        }
        stateCounts={stateCounts}
        supplierOptions={supplierOptions}
        onSupplierOptions={setSupplierOptions}
        loadSuppliers={supplierSource.loadOptions}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
      />

      <EquipmentTable
        rows={equipment}
        loading={loading}
        error={loadError}
        onRetry={fetchEquipment}
        docs={docs}
        emptyAction={addButton}
        previousCodeMatchIds={previousCodeIds}
      />
      {!loadError && total > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={total}
          onPage={changePage}
          onPageSize={list.setPageSize}
        />
      )}

      <EquipmentImportDialog
        open={importOpen}
        onOpenChange={setImportOpen}
        onImported={fetchEquipment}
      />
      <EquipmentExcelUpdate
        open={updateExcelOpen}
        onClose={() => setUpdateExcelOpen(false)}
        onUpdated={fetchEquipment}
      />
    </div>
  )
}
