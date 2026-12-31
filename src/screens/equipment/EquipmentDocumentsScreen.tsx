'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Download, FileCheck2, X } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import {
  Button,
  EmptyState,
  ErrorState,
  PageHeader,
  ToastProvider,
  useToast,
} from '@/components/ui'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { useDataListState } from '@/components/data-list/useDataListState'
import {
  DEFAULT_OFFICER_OWNER_FILTER,
  EQUIPMENT_OFFICER_ROLE,
} from '@/components/equipment/list/equipmentListState'
import { DocumentCards } from '@/components/equipment/documents/DocumentCards'
import { DocumentRows } from '@/components/equipment/documents/DocumentRows'
import { DocumentsFilters } from '@/components/equipment/documents/DocumentsFilters'
import { MissingByTypeTable } from '@/components/equipment/documents/MissingByTypeTable'
import { documentExportColumns } from '@/components/equipment/documents/documentExport'
import { useDocumentRowActions } from '@/components/equipment/documents/useDocumentRowActions'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { codeMatchesTerm } from '@/lib/equipmentCodeHistory'
import {
  documentFiltersActive,
  documentListQuery,
  equipmentDocumentListConfig,
  readDocumentFilters,
  readDocumentsView,
  viewTotal,
  withDocumentsView,
  writeDocumentFilters,
  type DocumentCounts,
  type DocumentsCard,
  type DocumentsView,
  type EquipmentDocumentListRow,
  type MissingByTypeRow,
} from '@/lib/equipmentDocumentList'
import {
  DOCUMENT_EXPORT_LIMIT,
  fetchAllDocumentRows,
  fetchDocumentCounts,
  fetchDocumentRows,
  fetchDocumentTypeOptions,
  fetchMissingByType,
  fetchPreviousUnits,
  type DocumentTypeOption,
} from '@/lib/equipmentDocumentListData'
import {
  EQUIPMENT_DOCUMENTS_MANAGE,
  EQUIPMENT_DOCUMENTS_VIEW,
} from '@/lib/equipmentDocuments'
import { saudiDateKey } from '@/lib/saudiTime'

const EMPTY_LABEL: Record<DocumentsCard | 'all', TranslationKey> = {
  all: 'eqDocsListEmptyAll',
  expired: 'eqDocsListEmptyExpired',
  expiring: 'eqDocsListEmptyExpiring',
  missing: 'eqDocsListEmptyMissing',
  complete: 'eqDocsListEmptyComplete',
}

/** A read with the key of what was asked, so an older answer is never taken
 *  for the current one. */
interface Loaded<T> {
  key: string
  value: T
}

/**
 * «قائمة المستندات» (/equipment/documents, owner 2026-12-23, Figma «المعدات»
 * section 6, its general filter as his picture «لوحة المعدات»): the uploaded
 * documents of the active fleet, the soonest expiry first, under four cards
 * that count UNITS — «منتهية», «تنتهي خلال شهر», «ناقصة» (by type, then one
 * type's units) and «مكتملة». Search, filters, sort, paging and every number
 * come from the database (0283, 0288) through ONE query, and the whole state
 * is in the URL. Seen with
 * equipment.documents.view, written with equipment.documents.manage.
 */
export function EquipmentDocumentsScreen() {
  return (
    <ToastProvider>
      <DocumentsPage />
    </ToastProvider>
  )
}

function DocumentsPage() {
  const { t, lang } = useI18n()
  const toast = useToast()
  const permissions = usePermissions()
  const canView = permissions.can(EQUIPMENT_DOCUMENTS_VIEW)
  const canManage = permissions.can(EQUIPMENT_DOCUMENTS_MANAGE)
  const pathname = usePathname()
  const params = useSearchParams()
  const topRef = useRef<HTMLDivElement>(null)

  // «مسؤول المعدات» opens on العزاني, F and B, as on the equipment list.
  const officer = permissions.assignedRole?.key === EQUIPMENT_OFFICER_ROLE
  const config = useMemo(
    () => ({
      ...equipmentDocumentListConfig,
      defaultFilters: officer ? [DEFAULT_OFFICER_OWNER_FILTER] : [],
    }),
    [officer],
  )
  const list = useDataListState(config)
  const values = useMemo(
    () => readDocumentFilters(list.filters),
    [list.filters],
  )
  const freshOwners = useMemo(
    () => readDocumentFilters(config.defaultFilters).owners,
    [config],
  )
  const active = documentFiltersActive(values, freshOwners)

  const search = params.toString()
  const view = useMemo(
    () => readDocumentsView((name) => new URLSearchParams(search).get(name)),
    [search],
  )
  const setView = (next: DocumentsView) => {
    const query = withDocumentsView(search, next)
    if (query !== search)
      window.history.replaceState(
        null,
        '',
        query ? `${pathname}?${query}` : pathname,
      )
  }
  const inMissing = view.card === 'missing'
  const openTypes = inMissing && !view.typeId

  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey((key) => key + 1), [])
  const [failedKey, setFailedKey] = useState<string | null>(null)

  // --- The units a previous code of which matches the search, once a term.
  const [previous, setPrevious] = useState<Loaded<string[]> | null>(null)
  const previousIds = !list.search
    ? NO_IDS
    : previous?.key === list.search
      ? previous.value
      : null

  // --- The one query of the rows and the numbers; null while it waits.
  const today = saudiDateKey()
  const query = useMemo(
    () =>
      previousIds
        ? documentListQuery(list.search, previousIds, values, today)
        : null,
    [list.search, previousIds, today, values],
  )
  const queryKey = `${reloadKey}|${list.search}|${JSON.stringify(values)}|${today}`
  const viewKey = `${view.card ?? ''}|${view.typeId ?? ''}`
  const loadError = failedKey === queryKey

  useEffect(() => {
    if (!canView || !list.search) return
    const controller = new AbortController()
    fetchPreviousUnits(list.search, controller.signal)
      .then((ids) => {
        if (!controller.signal.aborted)
          setPrevious({ key: list.search, value: ids })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedKey(queryKey)
      })
    return () => controller.abort()
    // The filters do not change what a search term matches.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, list.search, reloadKey])

  // --- Every number of the page, in one call; not on a card, sort or page
  // change. The previous numbers stay while the next load.
  const [counts, setCounts] = useState<Loaded<DocumentCounts> | null>(null)
  useEffect(() => {
    if (!canView || !query) return
    const controller = new AbortController()
    fetchDocumentCounts(query, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setCounts({ key: queryKey, value })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedKey(queryKey)
      })
    return () => controller.abort()
    // `query` and `reloadKey` are what queryKey is made of.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, query, reloadKey])

  // --- «ناقصة» by type (its opened type takes its total from here too).
  const [byType, setByType] = useState<Loaded<MissingByTypeRow[]> | null>(null)
  useEffect(() => {
    if (!canView || !query || !inMissing) return
    const controller = new AbortController()
    fetchMissingByType(query, controller.signal)
      .then((value) => {
        if (!controller.signal.aborted) setByType({ key: queryKey, value })
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailedKey(queryKey)
      })
    return () => controller.abort()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canView, inMissing, query, reloadKey])

  // --- The rows of the open list.
  const [rows, setRows] = useState<Loaded<EquipmentDocumentListRow[]> | null>(
    null,
  )
  const [rowsLoading, setRowsLoading] = useState(true)
  // The units of one type have no expiry to sort by.
  const sort = view.typeId ? 'equipment_code' : list.sort
  const direction = view.typeId ? 'asc' : list.direction
  useEffect(() => {
    if (!canView || openTypes) return
    setRowsLoading(true)
    if (!query) return
    const controller = new AbortController()
    const from = (list.page - 1) * list.pageSize
    fetchDocumentRows({
      query,
      view,
      sort,
      direction,
      from,
      to: from + list.pageSize - 1,
      signal: controller.signal,
    })
      .then((value) => {
        if (controller.signal.aborted) return
        setRows({ key: viewKey, value })
        setRowsLoading(false)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setFailedKey(queryKey)
        setRowsLoading(false)
      })
    return () => controller.abort()
    // `view` is read through its key: a query change that leaves the view as
    // it was makes a new object only.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    canView,
    direction,
    list.page,
    list.pageSize,
    openTypes,
    query,
    reloadKey,
    sort,
    viewKey,
  ])

  // --- The names of the filter «المستند» and of an opened type.
  const [types, setTypes] = useState<DocumentTypeOption[]>([])
  useEffect(() => {
    if (!canView) return
    const controller = new AbortController()
    fetchDocumentTypeOptions(controller.signal)
      .then((next) => {
        if (!controller.signal.aborted) setTypes(next)
      })
      // The list works without them; a retry of the page asks again.
      .catch(() => undefined)
    return () => controller.abort()
  }, [canView, reloadKey])

  // --- The total, from the numbers of THIS query only when it decides.
  const totalOf = (
    numbers: DocumentCounts | undefined,
    missing: MissingByTypeRow[] | undefined,
  ): number | null =>
    view.typeId
      ? missing
        ? (missing.find((row) => row.document_type_id === view.typeId)
            ?.missing_count ?? 0)
        : null
      : numbers
        ? viewTotal(numbers, view)
        : null
  const total = totalOf(counts?.value, byType?.value)
  const freshTotal = totalOf(
    counts?.key === queryKey ? counts.value : undefined,
    byType?.key === queryKey ? byType.value : undefined,
  )
  // A renewal or an upload can empty the last page: go to the one before.
  const pages =
    freshTotal === null ? null : Math.ceil(freshTotal / list.pageSize)
  const pastEnd = !openTypes && pages !== null && list.page > Math.max(1, pages)
  const setPage = list.setPage
  useEffect(() => {
    if (pastEnd && pages !== null) setPage(Math.max(1, pages))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pastEnd, pages])

  const actions = useDocumentRowActions(reload, types)
  const shownRows = rows?.key === viewKey ? rows.value : []
  const typesLoading = byType?.key !== queryKey
  const empty = openTypes
    ? !typesLoading && byType?.value.length === 0
    : !rowsLoading && shownRows.length === 0 && !pastEnd
  const filtered = active || Boolean(list.search)
  const typeName =
    types.find((type) => type.id === view.typeId)?.name ??
    byType?.value.find((row) => row.document_type_id === view.typeId)
      ?.document_name ??
    shownRows[0]?.document_name ??
    ''
  const foundByPreviousCode = useMemo(
    () =>
      new Set(
        previousIds?.length && query
          ? shownRows
              .filter(
                (row) =>
                  previousIds.includes(row.equipment_id) &&
                  !codeMatchesTerm(row.equipment_code, query.term),
              )
              .map((row) => row.equipment_id)
          : [],
      ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [previousIds, query, rows, viewKey],
  )

  // --- «تصدير»: every row of the open list under its filters.
  const [exporting, setExporting] = useState(false)
  const runExport = async () => {
    if (!query) return
    setExporting(true)
    try {
      const [{ exportRowsToExcel }, { rows: all, capped }] = await Promise.all([
        import('@/lib/excelExport'),
        fetchAllDocumentRows({
          query,
          view,
          sort: inMissing ? 'equipment_code' : sort,
          direction: inMissing ? 'asc' : direction,
        }),
      ])
      exportRowsToExcel(
        t('eqDocsListTitle'),
        documentExportColumns(t, inMissing),
        all,
        { fileName: `equipment-documents-${today}`, rtl: lang === 'ar' },
      )
      if (capped)
        toast({
          title: t('eqDocsListExportCapped').replace(
            '{count}',
            DOCUMENT_EXPORT_LIMIT.toLocaleString('en-US'),
          ),
          tone: 'warning',
        })
    } catch {
      toast({ title: t('logsExportFailed'), tone: 'danger' })
    }
    setExporting(false)
  }

  const changePage = (page: number) => {
    list.setPage(page)
    window.requestAnimationFrame(() =>
      topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
    )
  }

  if (!canView) return null

  return (
    <div ref={topRef} className="scroll-mt-20 space-y-4">
      <PageHeader
        title={t('eqDocsListTitle')}
        // As drawn for the phone: the title and «تصدير» on one line.
        className="!flex-row !items-center justify-between"
        description={
          <span className="hidden sm:inline">{t('eqDocsListDesc')}</span>
        }
        actions={
          <Button
            variant="outline"
            icon={<Download size={16} aria-hidden="true" />}
            loading={exporting}
            disabled={
              loadError ||
              !query ||
              (openTypes ? typesLoading || !byType?.value.length : !freshTotal)
            }
            onClick={() => void runExport()}
          >
            {t('exportButton')}
          </Button>
        }
      />

      <DocumentCards
        units={loadError ? 'failed' : (counts?.value.units ?? null)}
        pressed={view.card}
        onPress={(card) => setView({ card, typeId: null })}
      />

      <DocumentsFilters
        card={view.card}
        value={values}
        onChange={(next) => list.setFilters(writeDocumentFilters(next))}
        active={active}
        onClear={() => list.setFilters([...config.defaultFilters])}
        types={types}
        searchInput={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
      />

      {view.typeId && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="min-w-0 text-sm font-semibold">
            {t('eqDocsListUnitsWithout').replace('{name}', typeName)}
          </h2>
          <Button
            variant="outline"
            size="sm"
            icon={<X size={14} aria-hidden="true" />}
            onClick={() => setView({ ...view, typeId: null })}
          >
            {t('eqDocsListAllTypes')}
          </Button>
        </div>
      )}

      {loadError ? (
        <ErrorState title={t('eqDocsListLoadError')} onRetry={reload} />
      ) : empty ? (
        <EmptyState
          icon={<FileCheck2 size={28} aria-hidden="true" />}
          title={t(
            filtered
              ? 'eqDocsListEmptyFiltered'
              : EMPTY_LABEL[view.card ?? 'all'],
          )}
        />
      ) : openTypes ? (
        <MissingByTypeTable
          rows={byType?.value ?? []}
          loading={typesLoading}
          hrefOf={(row) =>
            `${pathname}?${withDocumentsView(search, { ...view, typeId: row.document_type_id })}`
          }
          onOpen={(row) => setView({ ...view, typeId: row.document_type_id })}
        />
      ) : (
        <>
          <DocumentRows
            rows={shownRows}
            loading={rowsLoading || rows?.key !== viewKey || pastEnd}
            missing={inMissing}
            canManage={canManage}
            busyId={actions.busyId}
            previousCodeIds={foundByPreviousCode}
            sort={list.sort}
            direction={list.direction}
            onSort={list.setSort}
            onUpload={actions.upload}
            onView={actions.view}
            onEdit={actions.edit}
            onDelete={actions.remove}
          />
          {total !== null && total > 0 && (
            <DataListPagination
              page={list.page}
              pageSize={list.pageSize}
              total={total}
              onPage={changePage}
              onPageSize={list.setPageSize}
            />
          )}
        </>
      )}
      {actions.dialogs}
    </div>
  )
}

const NO_IDS: string[] = []
