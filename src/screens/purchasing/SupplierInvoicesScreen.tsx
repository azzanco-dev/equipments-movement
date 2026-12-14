import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Check,
  Download,
  Pencil,
  Plus,
  Printer,
  ReceiptText,
  X,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import {
  ExportDialog,
  type ExportCollected,
} from '@/components/data-list/ExportDialog'
import { useListRequest } from '@/components/data-list/useListRequest'
import { Price } from '@/components/purchasing/Price'
import {
  olderMonthKeys,
  presetMonthKeys,
} from '@/components/sales/CardMonthPicker'
import { PoPill } from '@/components/sales/PoPill'
import { UnitIdentityCell } from '@/components/sales/UnitIdentityCell'
import { SupplierFiguresDialog } from '@/components/supplierInvoices/SupplierFiguresDialog'
import { SupplierInvoicesList } from '@/components/supplierInvoices/SupplierInvoicesList'
import {
  QuantityPhrase,
  SupplierQuantity,
} from '@/components/supplierInvoices/SupplierQuantity'
import { SupplierStatementPrintSheet } from '@/components/supplierInvoices/SupplierStatementPrintSheet'
import { WaitingSalesInvoiceCell } from '@/components/supplierInvoices/WaitingSalesInvoiceCell'
import { AdjustedHoursMark } from '@/components/supplierInvoices/AdjustedHoursMark'
import { DeliveredCell } from '@/components/supplierInvoices/DeliveredCell'
import {
  AppLink,
  Badge,
  Button,
  Checkbox,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  IconButton,
  PageHeader,
  PRIMARY_ACTIVE_TRIGGER,
  SearchInput,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
  ToastProvider,
  Tooltip,
  useToast,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  currentSaudiMonthKey,
  monthKeyOf,
  monthLabel,
  monthShortLabel,
  monthStartOf,
  type MonthKey,
} from '@/lib/sales'
import { fetchEarliestCardDay } from '@/lib/salesData'
import type { ExportFileType, ExportScope } from '@/lib/exportOptions'
import {
  SUPPLIER_INVOICED_EXPORT_FILE_NAME,
  SUPPLIER_WAITING_EXPORT_FILE_NAME,
  supplierInvoicedExportColumns,
  supplierWaitingExportColumns,
  type SupplierInvoicedExportRow,
} from '@/lib/supplierInvoicesExport'
import {
  canSelect,
  deliveryTargets,
  parseSupplierInvoiceListQuery,
  parseSupplierTab,
  parseSupplierWaitingQuery,
  partyNameOf,
  refusedMonthId,
  rowFigures,
  rowStatus,
  selectionActions,
  selectionSummary,
  shownDue,
  SUPPLIER_STATUS_LABEL_KEYS,
  SUPPLIER_INVOICE_NEW_PATH,
  SUPPLIER_STATUS_TONES,
  SUPPLIER_TAB_PARAM,
  SUPPLIER_TAB_SCOPED_PARAMS,
  SUPPLIER_WAITING_PARAMS,
  supplierInvoiceNewHref,
  supplierDeliveredErrorMessage,
  unitsWords,
  type SupplierWaitingRow,
} from '@/lib/supplierInvoices'
import {
  companyOptionLoader,
  companyProjectOptionLoader,
  countSupplierInvoices,
  countSupplierMonthUnits,
  fetchFilterNames,
  fetchPartyWaitingRows,
  fetchStatementSupplier,
  fetchSupplierMonthUnitsByIds,
  fetchSupplierMonthUnitsPage,
  fetchSupplierWaitingPage,
  setSupplierDelivered,
  type StatementSupplier,
  supplierPartyOptionLoader,
} from '@/lib/supplierInvoicesData'

export interface SupplierInvoicesScreenProps {
  /** Opens a supplier PO page; absent when the shell does not open it. */
  onOpenPo?: (id: string) => void
  /** Opens a supplier invoice page (stage 2). */
  onOpenInvoice?: (id: string) => void
  /** «فاتورة مورد جديدة» / «تسجيل فاتورة المورد»: the shell opens the new
   *  invoice page (`purchasing.manage`). */
  canCreate?: boolean
  /** The column «فاتورة المبيعات» links to the sales invoice page when the
   *  shell opens it (`sales.view`); else the number is plain text. */
  canOpenSalesInvoice?: boolean
}

/**
 * «فواتير الموردين» (/purchasing/invoices, migration 0239, the Figma section
 * the owner approved; stage 1 of the screens, 2026-12-13): «بانتظار الفوترة»,
 * the SECOND MODEL (`466:10137`) — ONE flat list of the parties' unit-months
 * of a work month over `supplier_invoice_waiting_units`, searched by code /
 * plate / «ترقيم الشركة», filtered by supplier (the lessors and the owner
 * classes تكوين / F / B), company and project (the project follows the
 * company), sorted and paged in the database; the month from the presets
 * («شهر اقدم» for the older ones). A row that cannot go on an invoice shows
 * why and its box is locked; the ticked rows give the selection bar (one
 * supplier per invoice). «ساعات المورد» opens «تعديل ساعات المورد» for
 * `purchasing.manage` only (the pencil); a changed row carries the adjusted-hours
 * mark (`AdjustedHoursMark`, the «!» beside the supplier's figure) holding
 * the client's figures and the lines naming the other unit.
 * Everything is in the URL, so Back restores it.
 */
export function SupplierInvoicesScreen(props: SupplierInvoicesScreenProps) {
  // The toasts sit above the selection bar pinned to the bottom (the frame
  // `474:10908`: the bar's total stays readable).
  return (
    <ToastProvider viewportClassName="bottom-24">
      <SupplierWaitingScreen {...props} />
    </ToastProvider>
  )
}

const P = SUPPLIER_WAITING_PARAMS

/** The page's export writes the Excel file only (the approved dialog). */
const EXCEL_ONLY: readonly ExportFileType[] = ['xlsx']

/** «تحديد الكل» ticks at most this many units in one go (the rental
 *  contracts' rule, `RentalUnitsView`). */
const SELECT_ALL_LIMIT = 500

function SupplierWaitingScreen({
  onOpenPo,
  onOpenInvoice,
  canCreate = false,
  canOpenSalesInvoice = false,
}: SupplierInvoicesScreenProps) {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canManage = can('purchasing.manage')
  const toast = useToast()
  const pathname = usePathname()
  const params = useSearchParams()
  const query = useMemo(() => parseSupplierWaitingQuery(params), [params])
  // Stage 2: the tab «الفواتير» (`?tab=invoices`), its own sorts.
  const tab = parseSupplierTab(params)
  const invoiceQuery = useMemo(
    () => parseSupplierInvoiceListQuery(params),
    [params],
  )

  const currentMonth = currentSaudiMonthKey()
  const presets = useMemo(() => presetMonthKeys(currentMonth), [currentMonth])
  // The previous month by default: the month whose hours arrive now.
  const month: MonthKey = query.month ?? presets[1]

  const setParams = useCallback(
    (values: Record<string, string | number | null>) => {
      const next = new URLSearchParams(params.toString())
      for (const [key, value] of Object.entries(values))
        if (value === null || value === '') next.delete(key)
        else next.set(key, String(value))
      const text = next.toString()
      if (text !== params.toString())
        window.history.replaceState(
          null,
          '',
          text ? `${pathname}?${text}` : pathname,
        )
    },
    [params, pathname],
  )

  // --- The month tabs: the presets, then «شهر اقدم» down to the first card.
  const [earliestMonth, setEarliestMonth] = useState<MonthKey | null>(null)
  useEffect(() => {
    let live = true
    fetchEarliestCardDay()
      .then((day) => {
        if (live) setEarliestMonth(day ? monthKeyOf(day) : null)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])
  const older = olderMonthKeys(earliestMonth, currentMonth)
  const monthTab = presets.includes(month) ? month : 'older'

  // --- The search box: typed here, written to the URL ~300 ms later.
  const [searchInput, setSearchInput] = useState(query.search)
  const typing = useRef(false)
  useEffect(() => {
    if (!typing.current) setSearchInput(query.search)
  }, [query.search])
  useEffect(() => {
    if (!typing.current) return
    const timer = window.setTimeout(() => {
      typing.current = false
      setParams({ [P.search]: searchInput.trim() || null, [P.page]: null })
    }, 300)
    return () => window.clearTimeout(timer)
  }, [searchInput, setParams])

  // --- The filters' names (restored from the URL).
  const [names, setNames] = useState({ party: '', company: '', project: '' })
  useEffect(() => {
    let live = true
    fetchFilterNames(
      {
        party: query.party,
        companyId: query.company,
        projectId: query.project,
      },
      lang,
      t,
    )
      .then((found) => {
        if (live) setNames(found)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [query.party, query.company, query.project, lang, t])
  const loadParties = useMemo(() => supplierPartyOptionLoader(t), [t])
  const loadCompanies = useMemo(() => companyOptionLoader(lang), [lang])
  const loadProjects = useMemo(
    () => companyProjectOptionLoader(lang, query.company),
    [lang, query.company],
  )

  // --- The rows.
  const [rows, setRows] = useState<SupplierWaitingRow[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  const [salesInvoicesFailed, setSalesInvoicesFailed] = useState(false)
  const [deliveriesFailed, setDeliveriesFailed] = useState(false)
  const startRequest = useListRequest()
  const fetchRows = useCallback(async () => {
    const signal = startRequest()
    setLoading(true)
    setLoadError(false)
    try {
      const page = await fetchSupplierWaitingPage(
        {
          monthStart: monthStartOf(month),
          search: query.search,
          party: query.party,
          companyId: query.company,
          projectId: query.project,
          sort: query.sort,
          direction: query.direction,
          page: query.page,
          pageSize: query.pageSize,
        },
        signal,
      )
      if (signal.aborted) return
      setRows(page.rows)
      setTotal(page.count)
      setSalesInvoicesFailed(page.salesInvoicesFailed)
      setDeliveriesFailed(page.deliveriesFailed)
    } catch {
      if (signal.aborted) return
      setLoadError(true)
      setRows([])
      setTotal(0)
    }
    setLoading(false)
  }, [month, query, startRequest])

  useEffect(() => {
    if (tab === 'waiting') void fetchRows()
  }, [fetchRows, tab])

  // --- The tabs' counts: the waiting units of the month (known once its tab
  // read them unfiltered), the month's invoices (a head count).
  const [waitingCount, setWaitingCount] = useState<{
    month: string
    count: number
  } | null>(null)
  useEffect(() => {
    if (tab !== 'waiting' || loading || loadError) return
    if (!query.search && !query.party && !query.company && !query.project)
      setWaitingCount({ month, count: total })
  }, [
    tab,
    loading,
    loadError,
    total,
    month,
    query.search,
    query.party,
    query.company,
    query.project,
  ])
  const [invoiceCount, setInvoiceCount] = useState<{
    month: string
    count: number
  } | null>(null)
  useEffect(() => {
    let live = true
    countSupplierInvoices(monthStartOf(month))
      .then((count) => {
        if (live) setInvoiceCount({ month, count })
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [month])
  const onInvoiceCount = useCallback(
    (count: number | null) => {
      if (count !== null) setInvoiceCount({ month, count })
    },
    [month],
  )
  const changeTab = (next: string) =>
    setParams({
      [SUPPLIER_TAB_PARAM]: next === 'invoices' ? 'invoices' : null,
      ...Object.fromEntries(
        SUPPLIER_TAB_SCOPED_PARAMS.map((key) => [key, null]),
      ),
    })

  // --- The selection: kept across pages and filters, cleared with the month.
  const [selected, setSelected] = useState<Map<string, SupplierWaitingRow>>(
    () => new Map(),
  )
  useEffect(() => {
    setSelected(new Map())
  }, [month])
  // A reload refreshes the selected rows it shows (their figures and dues).
  useEffect(() => {
    setSelected((current) => {
      if (!current.size) return current
      let changed = false
      const next = new Map(current)
      for (const row of rows)
        if (next.has(row.card_month_id)) {
          if (!canSelect(row)) next.delete(row.card_month_id)
          else next.set(row.card_month_id, row)
          changed = true
        }
      return changed ? next : current
    })
  }, [rows])
  const toggle = (row: SupplierWaitingRow, on: boolean) =>
    setSelected((current) => {
      const next = new Map(current)
      if (on) next.set(row.card_month_id, row)
      else next.delete(row.card_month_id)
      return next
    })
  // «تحديد الكل» (owner 2026-12-14, «معتمد» on `505:61592`): the box in the
  // tick column's header ticks every row that can be ticked under the month,
  // the search and the filters, on every page (the first 500); a second press
  // clears. A tick it adds or removes by hand makes it the half state. The
  // rows read for it are the list's own, so the bar's total and the
  // delivery marks hold for the rows of the other pages too.
  const [selectingAll, setSelectingAll] = useState(false)
  const listKey = [
    month,
    query.search,
    query.party,
    query.company,
    query.project,
  ].join('|')
  const [allTicked, setAllTicked] = useState<{
    key: string
    ids: string[]
  } | null>(null)
  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const page = await fetchSupplierWaitingPage({
        monthStart: monthStartOf(month),
        search: query.search,
        party: query.party,
        companyId: query.company,
        projectId: query.project,
        sort: query.sort,
        direction: query.direction,
        page: 1,
        pageSize: SELECT_ALL_LIMIT,
      })
      const tickable = page.rows.filter(canSelect)
      setSelected(new Map(tickable.map((row) => [row.card_month_id, row])))
      setAllTicked({
        key: listKey,
        ids: tickable.map((row) => row.card_month_id),
      })
      if (page.count > page.rows.length)
        toast({
          title: t('rentalUnitsSelectAllCapped').replace(
            '{count}',
            String(SELECT_ALL_LIMIT),
          ),
          tone: 'warning',
        })
    } catch {
      toast({ title: t('supplierWaitLoadError'), tone: 'danger' })
    } finally {
      setSelectingAll(false)
    }
  }
  const tickableOnPage = rows.filter(canSelect)
  const allBox: boolean | 'indeterminate' = (() => {
    if (!selected.size) return false
    const all =
      allTicked?.key === listKey
        ? allTicked.ids
        : total <= rows.length
          ? tickableOnPage.map((row) => row.card_month_id)
          : null
    return all &&
      all.length === selected.size &&
      all.every((id) => selected.has(id))
      ? true
      : 'indeterminate'
  })()
  const summary = selectionSummary([...selected.values()])
  const mixed = summary.parties.length > 1
  const actions = selectionActions([...selected.values()])

  // --- «تم التسليم» (owner 2026-12-13, «اخر عمود يكون تم التسليم, بحيث
  // الموظف اذا ارسل يحط تم التسليم»; 0242): a row's button, the bar's button
  // for the ticked rows not marked yet, and the undo through the mark's menu
  // after a confirm. Every write reads the list again.
  const [delivering, setDelivering] = useState<Set<string>>(() => new Set())
  const [undoRow, setUndoRow] = useState<SupplierWaitingRow | null>(null)
  const [undoing, setUndoing] = useState(false)
  const toDeliver = deliveryTargets([...selected.values()])
  const codeOf = (id: string | null) =>
    id
      ? (rows.find((row) => row.card_month_id === id)?.equipment_code ??
        selected.get(id)?.equipment_code ??
        null)
      : null
  const deliveryRefused = (error: Parameters<typeof refusedMonthId>[0]) => {
    const code = codeOf(refusedMonthId(error))
    toast({
      title: t(supplierDeliveredErrorMessage(error)),
      description: code ?? undefined,
      tone: 'danger',
    })
  }
  const deliver = async (ids: string[]) => {
    if (!ids.length) return
    setDelivering((current) => new Set([...current, ...ids]))
    const result = await setSupplierDelivered(ids, true)
    setDelivering((current) => {
      const next = new Set(current)
      for (const id of ids) next.delete(id)
      return next
    })
    if (result.error) deliveryRefused(result.error)
    else
      toast({
        title: t('supplierDelivDone').replace(
          '{units}',
          unitsWords(ids.length, lang),
        ),
        tone: 'success',
      })
    void fetchRows()
  }
  const undoDelivered = async () => {
    if (!undoRow) return
    setUndoing(true)
    const result = await setSupplierDelivered([undoRow.card_month_id], false)
    setUndoing(false)
    if (result.error) deliveryRefused(result.error)
    else
      toast({
        title: t('supplierDelivUndone').replace(
          '{code}',
          undoRow.equipment_code ?? '',
        ),
        tone: 'success',
      })
    setUndoRow(null)
    void fetchRows()
  }

  // --- «طباعة مستخلص» (owner 2026-12-13): the ticked units of one supplier,
  // read again (their figures may have changed since the page loaded) with
  // the supplier's name and bank account, then printed through the browser.
  // Reads only; nothing is written.
  const [statement, setStatement] = useState<{
    rows: SupplierWaitingRow[]
    supplier: StatementSupplier | null
  } | null>(null)
  const [preparing, setPreparing] = useState(false)
  const printStatement = async () => {
    const picked = [...selected.values()]
    const first = picked[0]
    if (!first || actions.print !== 'ok') return
    setPreparing(true)
    try {
      const [fresh, supplier] = await Promise.all([
        fetchPartyWaitingRows(summary.parties[0], monthStartOf(month)),
        first.lessor_id
          ? fetchStatementSupplier(first.lessor_id)
          : Promise.resolve(null),
      ])
      const rows = fresh.filter(
        (row) => selected.has(row.card_month_id) && canSelect(row),
      )
      if (!rows.length) {
        toast({ title: t('supplierStmtNothing'), tone: 'warning' })
        return
      }
      if (rows.length < picked.length)
        toast({ title: t('supplierStmtSomeLeft'), tone: 'warning' })
      setStatement({ rows, supplier })
    } catch {
      toast({ title: t('supplierStmtFailed'), tone: 'danger' })
    } finally {
      setPreparing(false)
    }
  }

  // --- «تصدير» (owner 2026-12-14, «مهمة زيادة, استخراج اكسل للفواتير» then
  // «مبدئيا التصدير في فواتير الموردين»; the dialogs `510:67131` /
  // `510:68433`): the approved export dialog, Excel only, one row per unit of
  // the month on either tab, for every reader of the page. The current scope
  // follows the tab's search and filters; «كل السجلات» keeps the month. With
  // ticked rows on «بانتظار الفوترة» the dialog offers «المحدد فقط» (the
  // proposal `510:68934`). Every read throws on failure: no short file.
  const [exportOpen, setExportOpen] = useState(false)
  const invoicedTab = tab === 'invoices'
  const exportColumns = useMemo(
    () =>
      (invoicedTab
        ? supplierInvoicedExportColumns(t, lang)
        : supplierWaitingExportColumns(t, lang)) as ReturnType<
        typeof supplierInvoicedExportColumns
      >,
    [invoicedTab, t, lang],
  )
  const exportRequest = useCallback(
    (scope: ExportScope) => {
      const current = scope === 'current'
      return {
        monthStart: monthStartOf(month),
        invoiced: invoicedTab,
        search: current ? query.search : '',
        party: current ? query.party : '',
        companyId: current && !invoicedTab ? query.company : '',
        projectId: current && !invoicedTab ? query.project : '',
        sort: query.sort,
        direction: query.direction,
      }
    },
    [month, invoicedTab, query],
  )
  const countExportRows = useCallback(
    (scope: ExportScope, signal: AbortSignal) =>
      countSupplierMonthUnits(exportRequest(scope), signal),
    [exportRequest],
  )
  const collectExportRows = useCallback(
    async (
      scope: ExportScope,
      maxRows: number,
    ): Promise<ExportCollected<SupplierInvoicedExportRow>> => {
      const { collectAllPages, OUTSIDE_EXPORT_PAGE_SIZE } =
        await import('@/lib/adminHomeExport')
      const request = exportRequest(scope)
      const collected = await collectAllPages<SupplierInvoicedExportRow>(
        (page, pageSize) =>
          fetchSupplierMonthUnitsPage(request, page, pageSize),
        { pageSize: OUTSIDE_EXPORT_PAGE_SIZE, maxRows },
      )
      return { ...collected, columns: exportColumns }
    },
    [exportRequest, exportColumns],
  )
  const exportFilters = invoicedTab
    ? Number(Boolean(query.party))
    : [query.party, query.company, query.project].filter(Boolean).length
  const exportTabName = t(invoicedTab ? 'supplierInvTab' : 'supplierWaitTab')

  // --- «تعديل ساعات المورد».
  const [editing, setEditing] = useState<SupplierWaitingRow | null>(null)

  const filtered =
    Boolean(query.search) ||
    Boolean(query.party) ||
    Boolean(query.company) ||
    Boolean(query.project)

  // The second model of «بانتظار الفوترة» (owner 2026-12-14, «معتمد» on the
  // frames `492:49316` at 1440 and `493:51613` at the 976 content; «خلي
  // فيقما يسوي نموذج ثاني لفواتير الموردين, يستوعب البيانات ويكون فيه زر تم
  // التسليم مايكون في المزيد»): six grouped columns plus the tick, each cell
  // two or three lines, no sideways scroll from the 976 content width up.
  // Long names wrap; numbers, amounts, PO pills and status badges do not.
  const hoursCell = (row: SupplierWaitingRow) => {
    const figures = rowFigures(row)
    const supplierAdditional = figures.supplierAdditional ?? 0
    const clientAdditional = figures.clientAdditional ?? 0
    return (
      <span className="flex flex-col items-start gap-0.5 whitespace-normal text-start">
        {/* The hours, the additional, the adjusted-hours mark and the pencil
            on one line (the mark holds the client's figures and why). */}
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="whitespace-nowrap">
            <SupplierQuantity value={figures.supplier} days={figures.days} />
          </span>
          {(supplierAdditional > 0 || clientAdditional > 0) && (
            <span className="whitespace-nowrap text-xs text-muted">
              <QuantityPhrase
                template={t('supplierWaitAdditional')}
                value={supplierAdditional}
                days={figures.days}
              />
            </span>
          )}
          {row.supplier_figures_differ && <AdjustedHoursMark row={row} />}
          {canManage && !row.supplier_invoice_id && (
            <IconButton
              variant="ghost"
              size="sm"
              icon={<Pencil size={14} aria-hidden="true" />}
              label={t('supplierFigEditFor').replace(
                '{code}',
                row.equipment_code ?? '',
              )}
              onClick={() => setEditing(row)}
            />
          )}
        </span>
        {/* The supplier's price, then its additional price. */}
        {row.supplier_price === null ? (
          <span className="text-muted">—</span>
        ) : (
          <span className="whitespace-nowrap">
            <Price
              value={row.supplier_price}
              unit={row.supplier_rate_unit ?? undefined}
            />
          </span>
        )}
        {row.supplier_additional_amount !== null && (
          <span className="inline-flex flex-wrap items-baseline gap-x-1 text-xs text-muted">
            {t('supplierWaitAdditionalPrice')}
            <span className="whitespace-nowrap">
              <Price
                value={row.supplier_additional_amount}
                unit={row.supplier_rate_unit ?? undefined}
              />
            </span>
          </span>
        )}
      </span>
    )
  }

  const columns: DataTableColumn<SupplierWaitingRow>[] = [
    {
      key: 'select',
      header: (
        <Tooltip content={t('selectAll')}>
          <Checkbox
            aria-label={t('selectAll')}
            data-select-all=""
            checked={allBox}
            disabled={selectingAll || loading || total === 0}
            onCheckedChange={() => {
              if (allBox === true) setSelected(new Map())
              else void selectAll()
            }}
          />
        </Tooltip>
      ),
      width: '2.5rem',
      // The table's edge columns keep only the padding they need, as
      // DataTable's own expand column (`pe-0`).
      className: 'pe-0',
      headerClassName: 'pe-0',
      cell: (row) => (
        <Checkbox
          checked={selected.has(row.card_month_id)}
          disabled={!canSelect(row)}
          onCheckedChange={(on) => toggle(row, on === true)}
          aria-label={t('supplierWaitSelectUnit').replace(
            '{code}',
            row.equipment_code ?? '',
          )}
        />
      ),
    },
    // «المعدة»: the number and the plate, the type, the supplier. Sorts by
    // the number (the list's default sort).
    {
      key: 'equipment_code',
      header: t('supplierWaitUnit'),
      sortable: true,
      width: '18%',
      cell: (row) => (
        <span className="flex flex-col whitespace-normal text-start">
          <UnitIdentityCell
            code={row.equipment_code}
            type={row.equipment_type}
            plate={row.equipment_plate_number}
            chassis={row.equipment_chassis_number}
            companyNumber={row.contractor_equipment_code}
            wrapType
          />
          <span className="text-xs text-muted">{partyNameOf(row, t)}</span>
        </span>
      ),
    },
    // «المشروع وامر الشراء»: the project, the company, the PO pill.
    {
      key: 'project',
      header: t('supplierWaitProjectPo'),
      width: '19%',
      cell: (row) => (
        <span className="flex flex-col items-start gap-0.5 whitespace-normal text-start">
          <span className="font-semibold">
            {localizedName(lang, row.project_name_ar, row.project_name_en) ||
              '—'}
          </span>
          <span className="text-xs text-muted">
            {localizedName(lang, row.company_name_ar, row.company_name_en)}
          </span>
          {row.supplier_po_number ? (
            <PoPill
              className="mt-0.5 whitespace-nowrap"
              number={row.supplier_po_number}
              href={
                onOpenPo && row.supplier_po_id
                  ? `/purchasing/${row.supplier_po_id}`
                  : undefined
              }
              onNavigate={
                onOpenPo && row.supplier_po_id
                  ? () => onOpenPo(row.supplier_po_id as string)
                  : undefined
              }
            />
          ) : (
            <span className="text-muted">—</span>
          )}
        </span>
      ),
    },
    // «الساعات والسعر».
    {
      key: 'hours',
      header: t('supplierWaitHoursPrice'),
      width: '16%',
      cell: hoursCell,
    },
    // «المستحق والحالة»: the amount first (one start edge down the page, so
    // the amounts compare), «من غير الاضافي» when it applies, the status.
    // Sorts by the due.
    {
      key: 'supplier_due_total',
      header: t('supplierWaitDueStatus'),
      sortLabel: t('supplierWaitDue'),
      sortable: true,
      width: '16%',
      cell: (row) => {
        const due = shownDue(row)
        const status = rowStatus(row)
        const held = row.display_status === 'held'
        return (
          <span className="flex flex-col items-start gap-0.5 whitespace-normal text-start">
            {due.value === null ? (
              <span className="text-muted">—</span>
            ) : (
              <span className="whitespace-nowrap font-semibold">
                <Price value={due.value} />
              </span>
            )}
            {due.value !== null && due.withoutAdditional && (
              <span className="text-xs text-warning">
                {t('supplierWaitWithoutAdditional')}
              </span>
            )}
            <Badge tone={SUPPLIER_STATUS_TONES[status]} size="sm">
              {t(SUPPLIER_STATUS_LABEL_KEYS[status])}
            </Badge>
            {held && status !== 'no_timesheet' && (
              <span className="text-xs text-muted">
                {t('supplierWaitHeld').replace(
                  '{reason}',
                  localizedName(
                    lang,
                    row.hold_reason_name_ar,
                    row.hold_reason_name_en,
                  ) || '—',
                )}
              </span>
            )}
          </span>
        )
      },
    },
    // Owner 2026-12-13 («اضف عمود رقم فاتورة المبيعات, وقابل للضغط view»,
    // then «خلي رقم فاتورة المبيعات في مربع اخضر بالايقونة نفس الي في ساعاات
    // التشغيل» / «واذا ضغط عليها يعرض الملف»): the client's invoice (0236)
    // the month is on, in the hours page's green box; a press opens its file
    // (its page when it has none). A long number wraps inside the box.
    {
      key: 'sales_invoice',
      header: t('supplierWaitSalesInvoice'),
      hideBelow: 'lg',
      width: '15%',
      cell: (row) =>
        row.sales_invoice_id && row.sales_invoice_number ? (
          <WaitingSalesInvoiceCell
            id={row.sales_invoice_id}
            number={row.sales_invoice_number}
            filePath={row.sales_invoice_file_path ?? null}
            canOpenPage={canOpenSalesInvoice}
            wrap
          />
        ) : (
          <span className="text-muted">
            {salesInvoicesFailed && row.status === 'invoiced' ? '؟' : '—'}
          </span>
        ),
    },
    // «التسليم» (0242): the button in the row, the mark with its menu, «—».
    {
      key: 'delivered',
      header: t('supplierWaitDeliveryColumn'),
      width: '16%',
      cell: (row) => (
        <DeliveredCell
          row={row}
          failed={deliveriesFailed}
          canManage={canManage}
          busy={delivering.has(row.card_month_id)}
          onDeliver={(target) => void deliver([target.card_month_id])}
          onUndo={setUndoRow}
        />
      ),
    },
  ]

  const monthBar = (
    <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto">
      <Tabs
        value={monthTab}
        onValueChange={(next) =>
          setParams({
            [P.month]: next === 'older' ? (older[0] ?? month) : next,
            [P.page]: null,
          })
        }
        className="shrink-0"
      >
        <TabsList variant="segmented" aria-label={t('supplierWaitMonth')}>
          {presets.map((key) => (
            <TabsTrigger
              key={key}
              value={key}
              className={PRIMARY_ACTIVE_TRIGGER}
            >
              <span className="whitespace-nowrap">
                {monthShortLabel(key, lang)}
              </span>
            </TabsTrigger>
          ))}
          {(older.length > 0 || monthTab === 'older') && (
            <TabsTrigger value="older" className={PRIMARY_ACTIVE_TRIGGER}>
              <span className="whitespace-nowrap">{t('cardMonthOlder')}</span>
            </TabsTrigger>
          )}
        </TabsList>
      </Tabs>
      {monthTab === 'older' && (
        <Select
          aria-label={t('cardMonthOlder')}
          className="w-[170px] shrink-0"
          value={month}
          onValueChange={(next) =>
            setParams({ [P.month]: next, [P.page]: null })
          }
          options={(older.includes(month) ? older : [month, ...older]).map(
            (key) => ({ value: key, label: monthLabel(key, lang) }),
          )}
        />
      )}
    </div>
  )

  return (
    <div className="space-y-4 pb-24">
      <PageHeader
        title={t('supplierPageTitle')}
        description={t('supplierInvoicesDesc')}
        actions={
          canCreate ? (
            <Button variant="primary" asChild>
              <AppLink href={SUPPLIER_INVOICE_NEW_PATH}>
                <Plus size={16} aria-hidden="true" />
                {t('supplierInvNew')}
              </AppLink>
            </Button>
          ) : undefined
        }
      />

      <div className="flex flex-wrap items-end justify-between gap-3">
        <Tabs value={tab} onValueChange={changeTab}>
          <TabsList variant="underline" aria-label={t('supplierInvoices')}>
            <TabsTrigger value="waiting">
              <span className="inline-flex items-center gap-2">
                {t('supplierWaitTab')}
                {waitingCount?.month === month && (
                  <span className="text-xs tabular-nums text-muted">
                    {waitingCount.count}
                  </span>
                )}
              </span>
            </TabsTrigger>
            <TabsTrigger value="invoices">
              <span className="inline-flex items-center gap-2">
                {t('supplierInvTab')}
                {invoiceCount?.month === month && (
                  <span className="text-xs tabular-nums text-muted">
                    {invoiceCount.count}
                  </span>
                )}
              </span>
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {monthBar}
      </div>

      {/* The search, the filters and, at the end of the row, «تصدير» (the
          drawing's «شريط الادوات والتصدير»). */}
      <div className="flex flex-wrap items-center gap-3">
        <div
          className={
            tab === 'waiting'
              ? 'grid min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,1.4fr)_repeat(3,minmax(0,1fr))]'
              : 'grid min-w-0 flex-1 gap-3 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]'
          }
        >
          <SearchInput
            value={searchInput}
            onValueChange={(value) => {
              typing.current = true
              setSearchInput(value)
            }}
            placeholder={t(
              tab === 'waiting' ? 'supplierWaitSearch' : 'supplierInvSearch',
            )}
            aria-label={t(
              tab === 'waiting' ? 'supplierWaitSearch' : 'supplierInvSearch',
            )}
          />
          <AsyncSearchSelect
            value={query.party}
            selectedOption={
              query.party ? { value: query.party, label: names.party } : null
            }
            onChange={(value, option) => {
              setNames((current) => ({
                ...current,
                party: String(option?.label ?? ''),
              }))
              setParams({ [P.party]: value || null, [P.page]: null })
            }}
            loadOptions={loadParties}
            placeholder={t('supplierWaitSupplier')}
          />
          {tab === 'waiting' && (
            <>
              <AsyncSearchSelect
                value={query.company}
                selectedOption={
                  query.company
                    ? { value: query.company, label: names.company }
                    : null
                }
                onChange={(value, option) => {
                  setNames((current) => ({
                    ...current,
                    company: String(option?.label ?? ''),
                    project: '',
                  }))
                  setParams({
                    [P.company]: value || null,
                    [P.project]: null,
                    [P.page]: null,
                  })
                }}
                loadOptions={loadCompanies}
                placeholder={t('supplierWaitCompany')}
              />
              <AsyncSearchSelect
                key={query.company || 'none'}
                value={query.project}
                selectedOption={
                  query.project
                    ? { value: query.project, label: names.project }
                    : null
                }
                onChange={(value, option) => {
                  setNames((current) => ({
                    ...current,
                    project: String(option?.label ?? ''),
                  }))
                  setParams({ [P.project]: value || null, [P.page]: null })
                }}
                loadOptions={loadProjects}
                placeholder={t('supplierWaitProjectFilter')}
                disabled={!query.company}
              />
            </>
          )}
        </div>
        <Button
          size="sm"
          variant="outline"
          icon={<Download size={14} aria-hidden="true" />}
          onClick={() => setExportOpen(true)}
          disabled={tab === 'waiting' && loadError}
        >
          {t('exportButton')}
        </Button>
      </div>
      <ExportDialog<SupplierInvoicedExportRow>
        open={exportOpen}
        onOpenChange={setExportOpen}
        listId={
          invoicedTab
            ? SUPPLIER_INVOICED_EXPORT_FILE_NAME
            : SUPPLIER_WAITING_EXPORT_FILE_NAME
        }
        title={exportTabName}
        fileName={`${
          invoicedTab
            ? SUPPLIER_INVOICED_EXPORT_FILE_NAME
            : SUPPLIER_WAITING_EXPORT_FILE_NAME
        }-${month}`}
        columns={exportColumns}
        contextLabel={t('supplierExportContext')
          .replace('{tab}', exportTabName)
          .replace('{month}', monthLabel(month, lang))}
        search={query.search}
        activeFilters={exportFilters}
        countRows={countExportRows}
        collectRows={collectExportRows}
        fileTypes={EXCEL_ONLY}
        selectedOnly={
          !invoicedTab && selected.size > 0
            ? {
                count: selected.size,
                collectRows: async (maxRows) => {
                  const ids = [...selected.keys()]
                  const rows = await fetchSupplierMonthUnitsByIds(
                    monthStartOf(month),
                    ids.slice(0, maxRows),
                  )
                  return {
                    rows: rows.map((row) => ({ ...row, invoice: null })),
                    columns: exportColumns,
                    total: ids.length,
                    capped: ids.length > maxRows,
                  }
                },
              }
            : undefined
        }
      />

      {tab === 'invoices' ? (
        <SupplierInvoicesList
          monthStart={monthStartOf(month)}
          query={invoiceQuery}
          setParams={setParams}
          onOpenInvoice={onOpenInvoice}
          onCount={onInvoiceCount}
        />
      ) : loadError ? (
        <ErrorState
          description={t('supplierWaitLoadError')}
          onRetry={() => void fetchRows()}
        />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptText size={28} aria-hidden="true" />}
          title={t(
            filtered ? 'supplierWaitEmptyFiltered' : 'supplierWaitEmpty',
          )}
        />
      ) : (
        <DataTable
          size="md"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.card_month_id}
          loading={loading}
          loadingRows={8}
          caption={t('supplierWaitTab')}
          sort={{ key: query.sort, direction: query.direction }}
          onSortChange={(key, direction) =>
            setParams({
              [P.sort]: key === 'equipment_code' ? null : key,
              [P.direction]: direction === 'asc' ? null : direction,
              [P.page]: null,
            })
          }
          cellTextClassName="text-[13px]"
          cellClassName="py-2"
        />
      )}
      {/* The selection bar (owner 2026-12-14, the light blue one of the
          frames `510:66741` / `510:66779` / `510:66817`): floating, centred
          near the bottom of the list over its last rows, held in view while
          the list scrolls (sticky, above the phone's safe area); it sits
          before the pagination, which stays usable. His text: «الاجمالي قبل
          الضريبة» and the amount; ticked rows of more than one supplier add
          «اختر معدات مورد واحد!» and turn off the print and the register.
          On a phone a spacer under the list keeps the last row reachable. */}
      {tab === 'waiting' && summary.count > 0 && (
        <>
          <div aria-hidden="true" className="h-24 md:hidden" />
          <div
            className="pointer-events-none sticky z-20 flex h-0 justify-center"
            style={{ bottom: 'max(1rem, env(safe-area-inset-bottom))' }}
          >
            <div
              data-selection-bar=""
              className="pointer-events-auto absolute bottom-0 flex max-w-[calc(100vw-2rem)] flex-wrap items-center gap-x-6 gap-y-2 rounded-xl border border-info bg-info-soft px-4 py-2.5 shadow-xl"
            >
              <div className="flex flex-col items-start gap-0.5 text-start">
                <span className="inline-flex items-baseline gap-2">
                  <span className="text-xs text-muted">
                    {t('supplierWaitSelectedTotal')}
                  </span>
                  <Price
                    value={summary.total}
                    className="text-sm font-semibold text-fg"
                  />
                </span>
                {mixed && (
                  <span className="inline-flex items-center gap-1.5 py-0.5 text-xs text-warning">
                    <AlertTriangle size={13} aria-hidden="true" />
                    {t('supplierWaitPickOne')}
                  </span>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  variant="ghost"
                  size="sm"
                  icon={<X size={14} aria-hidden="true" />}
                  onClick={() => setSelected(new Map())}
                >
                  {t('supplierWaitClearSelection')}
                </Button>
                <span aria-hidden="true" className="h-4 w-px bg-border" />
                {canManage &&
                  (toDeliver.length ? (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Check size={14} aria-hidden="true" />}
                      loading={toDeliver.some((id) => delivering.has(id))}
                      onClick={() => void deliver(toDeliver)}
                    >
                      {t('supplierWaitDeliver')}
                    </Button>
                  ) : (
                    <Tooltip content={t('supplierDelivNothing')}>
                      <span tabIndex={0}>
                        <Button
                          variant="outline"
                          size="sm"
                          icon={<Check size={14} aria-hidden="true" />}
                          disabled
                        >
                          {t('supplierWaitDeliver')}
                        </Button>
                      </span>
                    </Tooltip>
                  ))}
                <Button
                  variant="outline"
                  size="sm"
                  icon={<Printer size={14} aria-hidden="true" />}
                  disabled={actions.print !== 'ok' || preparing}
                  loading={preparing}
                  onClick={() => void printStatement()}
                >
                  {t('supplierStmtPrint')}
                </Button>
                {canCreate &&
                  (actions.register === 'mixed' ? (
                    <Button variant="primary" size="sm" disabled>
                      {t('supplierInvRegister')}
                    </Button>
                  ) : actions.register === 'not_ready' ? (
                    <Tooltip content={t('supplierWaitRegisterNotReady')}>
                      <span tabIndex={0}>
                        <Button variant="primary" size="sm" disabled>
                          {t('supplierInvRegister')}
                        </Button>
                      </span>
                    </Tooltip>
                  ) : (
                    <Button variant="primary" size="sm" asChild>
                      <AppLink
                        href={supplierInvoiceNewHref({
                          party: summary.parties[0],
                          month,
                          pick: [...selected.keys()],
                        })}
                      >
                        {t('supplierInvRegister')}
                      </AppLink>
                    </Button>
                  ))}
              </div>
            </div>
          </div>
        </>
      )}
      {tab === 'waiting' && !loadError && total > 0 && (
        <DataListPagination
          page={query.page}
          pageSize={query.pageSize}
          total={total}
          onPage={(page) => setParams({ [P.page]: page === 1 ? null : page })}
          onPageSize={(size) =>
            setParams({
              [P.pageSize]: size === 20 ? null : size,
              [P.page]: null,
            })
          }
        />
      )}

      <ConfirmDialog
        open={undoRow !== null}
        onOpenChange={(open) => {
          if (!open) setUndoRow(null)
        }}
        title={t('supplierDelivUndoTitle')}
        description={t('supplierDelivUndoBody').replace(
          '{code}',
          undoRow?.equipment_code ?? '',
        )}
        confirmLabel={t('supplierDelivUndoConfirm')}
        loading={undoing}
        onConfirm={() => void undoDelivered()}
      />
      {statement && (
        <SupplierStatementPrintSheet
          rows={statement.rows}
          monthStart={monthStartOf(month)}
          supplier={statement.supplier}
          onDone={() => setStatement(null)}
        />
      )}

      <SupplierFiguresDialog
        row={editing}
        partyName={editing ? partyNameOf(editing, t) : ''}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onSaved={(changed) => {
          setEditing(null)
          if (changed) toast({ title: t('supplierFigSaved'), tone: 'success' })
          void fetchRows()
        }}
      />
    </div>
  )
}
