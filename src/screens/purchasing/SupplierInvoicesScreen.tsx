import {
  useCallback,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import {
  AlertTriangle,
  Banknote,
  Check,
  CircleCheck,
  CirclePause,
  Download,
  FileClock,
  Hourglass,
  MessageSquareText,
  Plus,
  Printer,
  ReceiptText,
  Truck,
  X,
} from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { DataListToolbar } from '@/components/data-list/DataListToolbar'
import {
  ExportDialog,
  type ExportCollected,
} from '@/components/data-list/ExportDialog'
import { countActiveFilters } from '@/components/data-list/FilterBar'
import { useCompanyProjectFilters } from '@/components/data-list/relationFilters'
import { useDataListState } from '@/components/data-list/useDataListState'
import { Price } from '@/components/purchasing/Price'
import {
  olderMonthKeys,
  presetMonthKeys,
} from '@/components/sales/CardMonthPicker'
import { PoPill } from '@/components/sales/PoPill'
import { UnitIdentityCell } from '@/components/sales/UnitIdentityCell'
import { AdjustedHoursMark } from '@/components/supplierInvoices/AdjustedHoursMark'
import { SupplierCashDialog } from '@/components/supplierInvoices/SupplierCashDialog'
import { SupplierFiguresDialog } from '@/components/supplierInvoices/SupplierFiguresDialog'
import {
  QuantityPhrase,
  SupplierQuantity,
} from '@/components/supplierInvoices/SupplierQuantity'
import {
  SupplierMonthPriceWas,
  SupplierPrice,
} from '@/components/supplierInvoices/SupplierPrice'
import { useSupplierPaymentFlow } from '@/components/supplierInvoices/SupplierInvoicePayment'
import {
  SupplierInvoiceRowActions,
  type InvoiceRowAction,
} from '@/components/supplierInvoices/SupplierInvoiceRowActions'
import { SupplierRowActions } from '@/components/supplierInvoices/SupplierRowActions'
import { SupplierStatementPrintSheet } from '@/components/supplierInvoices/SupplierStatementPrintSheet'
import {
  useAnnounceShare,
  useSheetReady,
} from '@/components/supplierInvoices/useSheetFile'
import { WaitingSalesInvoiceCell } from '@/components/supplierInvoices/WaitingSalesInvoiceCell'
import {
  AppLink,
  Badge,
  Button,
  Checkbox,
  cn,
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  PageHeader,
  PRIMARY_ACTIVE_TRIGGER,
  Select,
  FigureCard,
  Tabs,
  TabsList,
  TabsTrigger,
  ToastProvider,
  Tooltip,
  useToast,
  WhatsAppIcon,
  type DataTableColumn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { formatDate } from '@/lib/dateFormat'
import type { ExportFileType, ExportScope } from '@/lib/exportOptions'
import {
  supplierDuesInvoicedListConfig,
  supplierDuesWaitingListConfig,
} from '@/lib/listConfigs'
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
import { renderSheetPdf, shareSheetPdf } from '@/lib/sheetPdf'
import {
  argsKey,
  bandedInvoiceRows,
  canSelectDue,
  chipCount,
  duesBadgeStatus,
  invoicedChipCount,
  isPaymentTab,
  isRecordedRow,
  parseSupplierDuesTab,
  readSupplierDuesChip,
  readSupplierDuesInvoicedChip,
  supplierDuesTotal,
  stripAmount,
  SUPPLIER_DUES_CHIP_KEY,
  SUPPLIER_DUES_CHIP_LABEL_KEYS,
  SUPPLIER_DUES_CHIP_TONE,
  SUPPLIER_DUES_CHIPS,
  SUPPLIER_DUES_FILTER_KEYS,
  SUPPLIER_DUES_INVOICED_CHIP_LABEL_KEYS,
  SUPPLIER_DUES_INVOICED_CHIP_TONE,
  SUPPLIER_DUES_INVOICED_CHIPS,
  SUPPLIER_DUES_TAB_PARAM,
  supplierDuesArgs,
  type SupplierDuesChip,
  type SupplierDuesInvoicedChip,
  type SupplierDuesChipTone,
  type SupplierDuesCounts,
  type SupplierDuesRecordedRow,
  type SupplierDuesRow,
  type SupplierDuesStats,
  type SupplierDuesTab,
} from '@/lib/supplierDues'
import {
  SUPPLIER_CASH_EXPORT_FILE_NAME,
  SUPPLIER_INVOICED_EXPORT_FILE_NAME,
  SUPPLIER_WAITING_EXPORT_FILE_NAME,
  supplierInvoicedExportColumns,
  supplierWaitingExportColumns,
  type SupplierDuesExportRow,
} from '@/lib/supplierInvoicesExport'
import {
  deliveryTargets,
  isSupplierOwnerClass,
  partyNameOf,
  paymentStatusOf,
  refusedMonthId,
  rowFigures,
  selectionActions,
  selectionSummary,
  shownMonthPrice,
  shownMonthAdditionalPrice,
  SUPPLIER_INVOICE_NEW_PATH,
  SUPPLIER_PAYMENT_LABEL_KEYS,
  SUPPLIER_PAYMENT_TONE,
  SUPPLIER_STATUS_LABEL_KEYS,
  SUPPLIER_STATUS_TONES,
  supplierDeliveredErrorMessage,
  supplierInvoiceNewHref,
  supplierInvoicePath,
  unitsInInvoicesWords,
  unitsWords,
  type SupplierPaymentStatus,
} from '@/lib/supplierInvoices'
import {
  countSupplierDues,
  fetchCardMonthsRecordedAt,
  fetchStatementSupplier,
  fetchSupplierDuesByMonthIds,
  fetchSupplierDuesExportPage,
  fetchSupplierDuesPage,
  fetchSupplierDuesSummary,
  fetchSupplierInvoiceHead,
  setSupplierDelivered,
  supplierPartyFilter,
  type StatementSupplier,
  type SupplierDuesRequest,
} from '@/lib/supplierInvoicesData'

export interface SupplierInvoicesScreenProps {
  /** Opens a supplier PO page; absent when the shell does not open it. */
  onOpenPo?: (id: string) => void
  /** Opens a supplier invoice page. */
  onOpenInvoice?: (id: string) => void
  /** «فاتورة مورد جديدة» / «تسجيل فاتورة المورد»: the shell opens the new
   *  invoice page (`purchasing.manage`). */
  canCreate?: boolean
  /** The column «فاتورة المبيعات» links to the sales invoice page when the
   *  shell opens it (`sales.view`); else the number is plain text. */
  canOpenSalesInvoice?: boolean
}

/**
 * «استحقاقات وفواتير الموردين» (/purchasing/invoices; stage 3 of the reworked
 * page over migration 0245, the frames the owner approved: `498:53359` /
 * `498:54198` «بانتظار الفوترة», `498:54956` / `498:55463` «المفوتر»,
 * `501:58886` the filter dialog). EVERY supplier unit of the work month,
 * one row per card-month over `supplier_dues_units`: the month tabs, the
 * summary strip (`supplier_dues_stats`, before VAT), the two tabs with their
 * counts and, on «بانتظار الفوترة», the state chips
 * (`supplier_dues_counts`), then the shared toolbar (search, the filter
 * dialog with the supplier, company and project multi-selects, the sort,
 * «تصدير»). The rows, the counts and the strip are three reads that run side
 * by side; a page or a sort change reads the rows only, the search adds the
 * counts, the month or a filter all three. A month with no hours record
 * («بدون ساعات») is shown with a dash and is never ticked. Everything is in
 * the URL, so Back restores it.
 */
export function SupplierInvoicesScreen(props: SupplierInvoicesScreenProps) {
  // The toasts sit above the selection bar pinned to the bottom (the frame
  // `474:10908`: the bar's total stays readable).
  return (
    <ToastProvider viewportClassName="bottom-24">
      <SupplierDuesScreen {...props} />
    </ToastProvider>
  )
}

/** The URL key of the work month (`YYYY-MM`). */
const MONTH_KEY = 'month'
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/

/** The page's export writes the Excel file only (the approved dialog). */
const EXCEL_ONLY: readonly ExportFileType[] = ['xlsx']

/** «تحديد الكل» ticks at most this many units in one go (the rental
 *  contracts' rule, `RentalUnitsView`). */
const SELECT_ALL_LIMIT = 500

/** The shares of «المفوتر»'s six columns (%), and with «الاجراءات» (its
 *  6.5rem taken from the names, the invoices and the payment, the amount
 *  kept at its width; measured at the 976 and 1136 content widths). */
const INVOICED_SHARES = {
  plain: { unit: 18, project: 20, hours: 16, due: 13, invoices: 17, payment: 16 },
  actions: { unit: 15.5, project: 17.5, hours: 14.5, due: 13, invoices: 14.5, payment: 13.5 },
} as const

/** A table row with a note: the hours page's «border-info bg-info-soft», as
 *  an outline drawn inside the row (a table row takes no border of its own). */
const NOTE_ROW = 'bg-info-soft outline outline-1 -outline-offset-1 outline-info'

// The strip's payment icons, and its amounts a step smaller while six cards
// share a row (from `xl`, 0256) below `2xl` (a long amount stays on the card).
const STRIP_PAYMENT_ICON: Record<SupplierPaymentStatus, ReactNode> = {
  unpaid: <Hourglass />,
  paid: <CircleCheck />,
  held: <CirclePause />,
}
const STRIP_AMOUNT = 'xl:text-sm 2xl:text-base'

/** One line of the «نقدي» card's foot: «بانتظار السداد: 1,200.00». */
function CashFootLine({
  template,
  amount,
}: {
  template: string
  amount: number | string | null | undefined
}) {
  const [before, after = ''] = template.split('{amount}')
  return (
    <span className="block">
      {before}
      <Price value={amount ?? 0} />
      {after}
    </span>
  )
}

/** The foot of an amount card (owner 2026-12-15, «خليها كلها الاجمالي, ووضح
 *  في الكرت كم الضريبة»): the VAT inside the total, then the units line. */
function AmountFoot({
  amount,
  units,
}: {
  amount: number | string | null | undefined
  units: ReactNode
}) {
  const { t } = useI18n()
  const [before, after = ''] = t('supplierDuesStatVatPart').split('{vat}')
  return (
    <>
      <span className="block">
        {before}
        <Price value={stripAmount(amount).vat} />
        {after}
      </span>
      <span className="block">{units}</span>
    </>
  )
}

const CHIP_DOT: Record<SupplierDuesChipTone, string> = {
  neutral: 'bg-muted',
  success: 'bg-success',
  warning: 'bg-warning',
  info: 'bg-info',
}
const CHIP_ACTIVE: Record<SupplierDuesChipTone, string> = {
  neutral:
    'data-[state=active]:border-fg data-[state=active]:bg-surface-hover data-[state=active]:text-fg',
  success:
    'data-[state=active]:border-success data-[state=active]:bg-success-soft data-[state=active]:text-success',
  warning:
    'data-[state=active]:border-warning data-[state=active]:bg-warning-soft data-[state=active]:text-warning',
  info: 'data-[state=active]:border-info data-[state=active]:bg-info-soft data-[state=active]:text-info',
}

function SupplierDuesScreen({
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

  // --- The URL: the month, the tab, the chip; the list state (search, the
  // filters, the sort, the page) through the shared hook.
  const tab = parseSupplierDuesTab(params)
  // «المفوتر» and «نقدي» (0256) list units on a supplier invoice: the same
  // payment chips, columns and row «خيارات».
  const cashTab = tab === 'cash'
  const payTab = isPaymentTab(tab)
  const list = useDataListState(
    payTab ? supplierDuesInvoicedListConfig : supplierDuesWaitingListConfig,
  )
  const chip: SupplierDuesChip = payTab
    ? 'all'
    : readSupplierDuesChip((name) => params.get(name))
  // «المفوتر»'s chips (stage 4): the payment state of the unit's invoice.
  const invoicedChip: SupplierDuesInvoicedChip = payTab
    ? readSupplierDuesInvoicedChip((name) => params.get(name))
    : 'all'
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

  const currentMonth = currentSaudiMonthKey()
  const presets = useMemo(() => presetMonthKeys(currentMonth), [currentMonth])
  const requestedMonth = params.get(MONTH_KEY) ?? ''
  // The previous month by default: the month whose hours arrive now.
  const month: MonthKey = MONTH_PATTERN.test(requestedMonth)
    ? (requestedMonth as MonthKey)
    : presets[1]
  const monthStart = monthStartOf(month)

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

  // --- The filters: the dialog's three multi-selects, as the readers'
  // arrays (stable while the URL's filters do not change).
  const args = useMemo(() => supplierDuesArgs(list.filters), [list.filters])
  const filtersKey = argsKey(args)
  const companyProjectFilters = useCompanyProjectFilters()
  const asyncFields = useMemo(
    () => ({
      ...companyProjectFilters,
      [SUPPLIER_DUES_FILTER_KEYS.party]: supplierPartyFilter(t),
    }),
    [companyProjectFilters, t],
  )

  // A write (the delivery, the supplier's figures) reads all three again.
  const [reloadKey, setReloadKey] = useState(0)
  const reload = useCallback(() => setReloadKey((key) => key + 1), [])

  // --- The chips, the tab counts and the strip: ONE read,
  // `supplier_dues_summary` (0249; the lead's order of 2026-12-15 on the
  // owner's «طبقه»), again when the month, the filters, the search or a
  // write change — not on a page, sort, tab or chip change. The previous
  // row stays on screen while the next loads, so the cards do not flash to
  // their skeleton on every keystroke (only the first load shows them); a
  // failed read shows the cards' error and chips without numbers, never
  // zeros.
  const summaryKey = [monthStart, filtersKey, list.search, reloadKey].join('|')
  const [duesSummary, setDuesSummary] = useState<{
    key: string
    counts: SupplierDuesCounts
    stats: SupplierDuesStats
  } | null>(null)
  const [summaryFailed, setSummaryFailed] = useState<string | null>(null)
  useEffect(() => {
    const controller = new AbortController()
    const key = [monthStart, argsKey(args), list.search, reloadKey].join('|')
    fetchSupplierDuesSummary(
      { monthStart, args, search: list.search },
      controller.signal,
    )
      .then((next) => {
        if (controller.signal.aborted) return
        setDuesSummary({ key, ...next })
        setSummaryFailed(null)
      })
      .catch(() => {
        if (!controller.signal.aborted) setSummaryFailed(key)
      })
    return () => controller.abort()
  }, [monthStart, args, list.search, reloadKey])
  const summaryError = summaryFailed === summaryKey
  const stats = summaryError ? null : (duesSummary?.stats ?? null)
  const statsError = summaryError
  const counts = summaryError ? null : (duesSummary?.counts ?? null)
  // The counts of THIS month, filters and search (not the previous row).
  const freshCounts =
    duesSummary?.key === summaryKey ? duesSummary.counts : null

  // --- The rows: plus the tab, the chip, the sort and the page; no count
  // (the pager's total is the summary's, below).
  const [rows, setRows] = useState<SupplierDuesRow[]>([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState(false)
  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError(false)
    fetchSupplierDuesPage(
      {
        monthStart,
        args,
        search: list.search,
        tab,
        chip,
        invoicedChip,
        sort: list.sort,
        direction: list.direction,
        page: list.page,
        pageSize: list.pageSize,
      },
      controller.signal,
    )
      .then((page) => {
        if (controller.signal.aborted) return
        setRows(page.rows)
        setLoading(false)
      })
      .catch(() => {
        if (controller.signal.aborted) return
        setLoadError(true)
        setRows([])
        setLoading(false)
      })
    return () => controller.abort()
  }, [
    monthStart,
    args,
    list.search,
    tab,
    chip,
    invoicedChip,
    list.sort,
    list.direction,
    list.page,
    list.pageSize,
    reloadKey,
  ])

  // --- «تاريخ تقييد الساعات» (owner 2026-12-20): when each shown hours
  // record was first saved, read once per page of rows. A failed read only
  // drops the tooltip; the hours still show.
  const [recordedAt, setRecordedAt] = useState<Map<string, string>>(
    () => new Map(),
  )
  useEffect(() => {
    const ids = rows.flatMap((row) =>
      row.card_month_id ? [row.card_month_id] : [],
    )
    if (ids.length === 0) {
      setRecordedAt(new Map())
      return
    }
    const controller = new AbortController()
    fetchCardMonthsRecordedAt(ids, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setRecordedAt(found)
      })
      .catch(() => {
        if (!controller.signal.aborted) setRecordedAt(new Map())
      })
    return () => controller.abort()
  }, [rows])

  // --- The pager's total: the summary's count of the open tab and chip
  // under the same month, filters and search. While the summary loads the
  // pager waits (the rows show at once); if it failed, the exact count of
  // the tab is read on its own (`countSupplierDues`), so the pages still
  // work. Never a stale or made-up total.
  const totalKey = [summaryKey, tab, chip, invoicedChip].join('|')
  const [fallbackTotal, setFallbackTotal] = useState<{
    key: string
    total: number
  } | null>(null)
  useEffect(() => {
    if (!summaryError) return
    const controller = new AbortController()
    countSupplierDues(
      {
        monthStart,
        args,
        search: list.search,
        tab,
        chip,
        invoicedChip,
        sort: list.sort,
        direction: list.direction,
      },
      controller.signal,
    )
      .then((count) => {
        if (!controller.signal.aborted)
          setFallbackTotal({ key: totalKey, total: count })
      })
      .catch(() => undefined)
    return () => controller.abort()
    // The sort does not change a count.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [summaryError, totalKey])
  const total: number | null = freshCounts
    ? supplierDuesTotal(freshCounts, tab, chip, invoicedChip)
    : summaryError && fallbackTotal?.key === totalKey
      ? fallbackTotal.total
      : null

  const changeTab = (next: string) =>
    setParams({
      tab: SUPPLIER_DUES_TAB_PARAM[next as SupplierDuesTab] ?? null,
      [SUPPLIER_DUES_CHIP_KEY]: null,
      sort: null,
      dir: null,
      page: null,
    })
  const changeChip = (next: SupplierDuesChip | SupplierDuesInvoicedChip) =>
    setParams({
      [SUPPLIER_DUES_CHIP_KEY]: next === 'all' ? null : next,
      page: null,
    })

  // --- The selection: kept across pages, chips and filters, cleared with
  // the month; only rows with a hours record (keyed by their record id).
  const [selected, setSelected] = useState<
    Map<string, SupplierDuesRecordedRow>
  >(() => new Map())
  useEffect(() => {
    setSelected(new Map())
  }, [month])
  // A reload refreshes the selected rows it shows (their figures and dues).
  useEffect(() => {
    setSelected((current) => {
      if (!current.size) return current
      let changed = false
      const next = new Map(current)
      for (const row of rows) {
        if (!isRecordedRow(row) || !next.has(row.card_month_id)) continue
        if (row.can_select !== true) next.delete(row.card_month_id)
        else next.set(row.card_month_id, row)
        changed = true
      }
      return changed ? next : current
    })
  }, [rows])
  const toggle = (row: SupplierDuesRecordedRow, on: boolean) =>
    setSelected((current) => {
      const next = new Map(current)
      if (on) next.set(row.card_month_id, row)
      else next.delete(row.card_month_id)
      return next
    })
  // «تحديد الكل» (owner 2026-12-14, «معتمد» on `505:61592`): the box in the
  // tick column's header ticks every row that can be ticked under the month,
  // the search, the filters and the chip, on every page (the first 500
  // TICKABLE rows: the read asks the server for `can_select` rows only, so
  // rows without hours never use up the cap); a second press clears. The
  // rows read for it are the list's own, so the bar's total and the delivery
  // marks hold for the other pages' rows too.
  const [selectingAll, setSelectingAll] = useState(false)
  const listKey = [month, list.search, filtersKey, chip].join('|')
  const [allTicked, setAllTicked] = useState<{
    key: string
    ids: string[]
  } | null>(null)
  const selectAll = async () => {
    setSelectingAll(true)
    try {
      const page = await fetchSupplierDuesPage(
        {
          monthStart,
          args,
          search: list.search,
          tab: 'waiting',
          chip,
          sort: list.sort,
          direction: list.direction,
          page: 1,
          pageSize: SELECT_ALL_LIMIT,
          selectableOnly: true,
        },
        undefined,
        // Its own count: the 500 cap counts tickable rows only.
        { count: true },
      )
      const tickable = page.rows.filter(canSelectDue)
      setSelected(new Map(tickable.map((row) => [row.card_month_id, row])))
      setAllTicked({
        key: listKey,
        ids: tickable.map((row) => row.card_month_id),
      })
      if ((page.count ?? 0) > page.rows.length)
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
  const tickableOnPage = rows.filter(canSelectDue)
  const allBox: boolean | 'indeterminate' = (() => {
    if (!selected.size) return false
    const all =
      allTicked?.key === listKey
        ? allTicked.ids
        : total !== null && total <= rows.length
          ? tickableOnPage.map((row) => row.card_month_id)
          : null
    return all &&
      all.length === selected.size &&
      all.every((id) => selected.has(id))
      ? true
      : 'indeterminate'
  })()
  const picked = [...selected.values()]
  const summary = selectionSummary(picked)
  const mixed = summary.parties.length > 1
  const actions = selectionActions(picked)

  // --- «تسليم الكرت» (owner 2026-12-13; 0242): a row's button, the bar's
  // button for the ticked rows not marked yet, and the undo through the
  // mark's menu after a confirm. Every write reads the page again.
  const [delivering, setDelivering] = useState<Set<string>>(() => new Set())
  const [undoRow, setUndoRow] = useState<SupplierDuesRecordedRow | null>(null)
  const [undoing, setUndoing] = useState(false)
  const toDeliver = deliveryTargets(picked)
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
    reload()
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
    reload()
  }

  // --- «الاجراءات» of «المفوتر» (owner 2026-12-16, «مستخلص السداد بيصير
  // قبل السداد ومن صف الفاتورة», «ممكن زر خيارات, سداد, ايقاف عن السداد»):
  // the invoice's header is read on the press (its total, units and
  // supplier), then the invoice page's own dialogs and confirms run
  // (`useSupplierPaymentFlow`); every write reads the list and the summary
  // again, so all the invoice's rows change together.
  const payFlow = useSupplierPaymentFlow({
    canManage,
    onChanged: reload,
  })
  const [openingInvoice, setOpeningInvoice] = useState<string | null>(null)
  const invoiceAction = async (row: SupplierDuesRow, action: InvoiceRowAction) => {
    const id = row.supplier_invoice_id
    if (!id || openingInvoice) return
    setOpeningInvoice(id)
    try {
      const invoice = await fetchSupplierInvoiceHead(id)
      if (
        !invoice ||
        paymentStatusOf(invoice.payment_status) !==
          paymentStatusOf(row.supplier_invoice_payment_status)
      ) {
        // Deleted, or its payment changed since the list was read.
        toast({ title: t('supplierPayStateChanged'), tone: 'danger' })
        reload()
        return
      }
      if (action === 'print') void payFlow.printAgain(invoice)
      else if (action === 'share') void payFlow.shareVoucher(invoice)
      else payFlow.open(action, invoice)
    } catch {
      toast({ title: t('supplierInvLoadError'), tone: 'danger' })
    } finally {
      setOpeningInvoice(null)
    }
  }

  // --- «طباعة مستخلص» (owner 2026-12-13): the ticked units of one supplier,
  // read again by their record ids (their figures may have changed since the
  // page loaded) with the supplier's name and bank account, then printed
  // through the browser. Reads only; nothing is written.
  const [statement, setStatement] = useState<{
    rows: SupplierDuesRecordedRow[]
    supplier: StatementSupplier | null
    /** Printed, or laid out for «مشاركة عبر الواتس». */
    mode: 'print' | 'file'
  } | null>(null)
  const [preparing, setPreparing] = useState<'print' | 'share' | null>(null)
  const statementReady = useSheetReady()
  const announceShare = useAnnounceShare()
  /** The ticked rows read again, the printable ones, and the supplier; a
   *  toast and null when nothing can be printed or the read failed. */
  const readStatement = async (): Promise<{
    rows: SupplierDuesRecordedRow[]
    supplier: StatementSupplier | null
  } | null> => {
    const first = picked[0]
    if (!first || actions.print !== 'ok') return null
    try {
      const [fresh, supplier] = await Promise.all([
        fetchSupplierDuesByMonthIds(monthStart, [...selected.keys()]),
        first.lessor_id
          ? fetchStatementSupplier(first.lessor_id)
          : Promise.resolve(null),
      ])
      const printable = fresh.filter(canSelectDue)
      if (!printable.length) {
        toast({ title: t('supplierStmtNothing'), tone: 'warning' })
        return null
      }
      if (printable.length < picked.length)
        toast({ title: t('supplierStmtSomeLeft'), tone: 'warning' })
      return { rows: printable, supplier }
    } catch {
      toast({ title: t('supplierStmtFailed'), tone: 'danger' })
      return null
    }
  }
  const printStatement = async () => {
    if (preparing) return
    setPreparing('print')
    try {
      const read = await readStatement()
      if (read) setStatement({ ...read, mode: 'print' })
    } finally {
      setPreparing(null)
    }
  }
  // «مشاركة عبر الواتس» (owner 2026-12-17, «طيب زر مشاركة المستخلص عبر
  // الواتس»): the same rows and sheet, laid out off screen and drawn to a PDF
  // file, then the phone's share sheet (a download where files cannot be
  // shared). Reads only; nothing is written.
  const shareStatement = async () => {
    if (preparing) return
    setPreparing('share')
    try {
      const read = await readStatement()
      if (!read) return
      let pdf: Blob
      let title: string
      try {
        const waiting = statementReady.wait()
        setStatement({ ...read, mode: 'file' })
        const { root, info } = await waiting
        pdf = await renderSheetPdf(root, info.issuedAt)
        title = info.title
      } catch {
        toast({ title: t('sheetShareFailed'), tone: 'danger' })
        return
      } finally {
        setStatement(null)
      }
      // The file alone, named by the work month (owner 2026-12-17).
      announceShare(await shareSheetPdf(pdf, title))
    } finally {
      setPreparing(null)
    }
  }

  // --- «تصدير» (owner 2026-12-14; the dialogs `510:67131` / `510:68433`):
  // the approved export dialog, Excel only, one row per unit of the tab. The
  // current scope follows the search, the filters and the chip; «كل
  // السجلات» keeps the month and the tab. With ticked rows on «بانتظار
  // الفوترة» the dialog offers «المحدد فقط». Every read throws on failure:
  // no short file.
  const [exportOpen, setExportOpen] = useState(false)
  const exportColumns = useMemo(
    () =>
      payTab
        ? supplierInvoicedExportColumns(t, lang)
        : supplierWaitingExportColumns(t, lang),
    [payTab, t, lang],
  )
  const exportRequest = useCallback(
    (scope: ExportScope): SupplierDuesRequest => {
      const current = scope === 'current'
      return {
        monthStart,
        args: current ? args : supplierDuesArgs([]),
        search: current ? list.search : '',
        tab,
        chip: current ? chip : 'all',
        invoicedChip: current ? invoicedChip : 'all',
        sort: list.sort,
        direction: list.direction,
      }
    },
    [
      monthStart,
      args,
      list.search,
      tab,
      chip,
      invoicedChip,
      list.sort,
      list.direction,
    ],
  )
  const countExportRows = useCallback(
    (scope: ExportScope, signal: AbortSignal) =>
      countSupplierDues(exportRequest(scope), signal),
    [exportRequest],
  )
  const collectExportRows = useCallback(
    async (
      scope: ExportScope,
      maxRows: number,
    ): Promise<ExportCollected<SupplierDuesExportRow>> => {
      const { collectAllPages, OUTSIDE_EXPORT_PAGE_SIZE } =
        await import('@/lib/adminHomeExport')
      const request = exportRequest(scope)
      const collected = await collectAllPages<SupplierDuesExportRow>(
        (page, pageSize) =>
          fetchSupplierDuesExportPage(request, page, pageSize),
        { pageSize: OUTSIDE_EXPORT_PAGE_SIZE, maxRows },
      )
      return { ...collected, columns: exportColumns }
    },
    [exportRequest, exportColumns],
  )
  const exportFilters =
    countActiveFilters(list.filters) +
    (chip === 'all' ? 0 : 1) +
    (invoicedChip === 'all' ? 0 : 1)
  const exportTabName = t(
    cashTab
      ? 'supplierCashTab'
      : payTab
        ? 'supplierDuesInvoicedTab'
        : 'supplierWaitTab',
  )
  const exportFileName = cashTab
    ? SUPPLIER_CASH_EXPORT_FILE_NAME
    : payTab
      ? SUPPLIER_INVOICED_EXPORT_FILE_NAME
      : SUPPLIER_WAITING_EXPORT_FILE_NAME

  // --- «تعديل ساعات المورد».
  const [editing, setEditing] = useState<SupplierDuesRecordedRow | null>(null)

  // --- «تسجيل نقدي» (owner 2026-12-17; 0256): the ticked units become
  // «نقدي» entries, one per unit, then the selection clears and the page is
  // read again (the units move to the tab «نقدي»).
  const [cashOpen, setCashOpen] = useState(false)

  const filtered =
    Boolean(list.search) ||
    list.filters.length > 0 ||
    chip !== 'all' ||
    invoicedChip !== 'all'

  // The second model of the table (owner 2026-12-14, «معتمد» on the frames
  // `492:49316` / `493:51613`, carried into `498:53359` / `498:54956`):
  // grouped columns, each cell two or three lines, no sideways scroll from
  // the 976 content width up. Long names wrap; numbers, amounts, PO pills
  // and status badges do not.
  const hoursCell = (row: SupplierDuesRow) => {
    const recorded = isRecordedRow(row) ? row : null
    const figures = recorded ? rowFigures(recorded) : null
    const supplierAdditional = figures?.supplierAdditional ?? 0
    const clientAdditional = figures?.clientAdditional ?? 0
    const note = row.operations_note?.trim()
    const additionalWas = shownMonthAdditionalPrice(row)
    const savedAt = row.card_month_id
      ? recordedAt.get(row.card_month_id)
      : undefined
    return (
      <span className="flex flex-col items-start gap-0.5 whitespace-normal text-start">
        {/* The hours and the additional, then in a fixed order: the
            adjusted-hours mark, the operations note («تعديل ساعات المورد»
            lives in the row's «خيارات» since 2026-12-15). */}
        <span className="inline-flex flex-wrap items-center gap-x-2 gap-y-0.5">
          {figures ? (
            // Bold, with the day the hours were recorded on hover (owner
            // 2026-12-20, «خلي الساعات bold واذا سويت hover عليها تعطيني tip
            // بتاريخ تقييد الساعة»).
            <Tooltip
              content={
                savedAt
                  ? t('supplierDuesHoursRecordedOn').replace(
                      '{date}',
                      formatDate(savedAt),
                    )
                  : null
              }
            >
              <span
                className="whitespace-nowrap font-bold"
                tabIndex={savedAt ? 0 : undefined}
              >
                <SupplierQuantity value={figures.supplier} days={figures.days} />
              </span>
            </Tooltip>
          ) : (
            <span className="text-muted">—</span>
          )}
          {figures && (supplierAdditional > 0 || clientAdditional > 0) && (
            <span className="whitespace-nowrap text-xs text-muted">
              <QuantityPhrase
                template={t('supplierWaitAdditional')}
                value={supplierAdditional}
                days={figures.days}
              />
            </span>
          )}
          {recorded?.supplier_figures_differ && (
            <AdjustedHoursMark row={recorded} />
          )}
          {note && (
            <Tooltip
              content={
                <span className="block whitespace-pre-line text-start">
                  {t('supplierDuesOpsNote')}
                  {'\n'}
                  {note}
                </span>
              }
            >
              <button
                type="button"
                className="inline-flex size-6 items-center justify-center rounded-md text-muted hover:bg-surface-hover hover:text-fg focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                aria-label={t('supplierDuesOpsNoteFor').replace(
                  '{code}',
                  row.equipment_code ?? '',
                )}
              >
                <MessageSquareText size={14} aria-hidden="true" />
              </button>
            </Tooltip>
          )}
        </span>
        {/* The supplier's price, then its additional price. */}
        {row.supplier_price === null ? (
          <span className="text-xs text-muted">
            {row.has_supplier_po ? '—' : t('supplierDuesNoPrice')}
          </span>
        ) : (
          // 0244: a lower month price shows the «سعر الشهر» badge and the
          // PO price struck under it (U097 of `498:53359`).
          <SupplierPrice
            price={row.supplier_price}
            unit={row.supplier_rate_unit}
            poPrice={shownMonthPrice(row)?.poPrice ?? null}
          />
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
        {/* 0261: a lower «ايجار الشهر للاضافي» shows the same badge and the
            PO line's additional amount struck under «الاضافي». */}
        {additionalWas && <SupplierMonthPriceWas poPrice={additionalWas.poPrice} />}
      </span>
    )
  }

  const unitColumn: DataTableColumn<SupplierDuesRow> = {
    // «المعدة»: the number and the plate, the type, a supplier's name.
    key: 'equipment_code',
    header: t('supplierWaitUnit'),
    sortable: true,
    width: '21%',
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
        {/* Owner 2026-12-22: a supplier's name only. Takween, F and B are
            not written under the unit: the line took room in every row. */}
        {!isSupplierOwnerClass(row.owner_class) && (
          <span className="text-xs text-muted">{partyNameOf(row, t)}</span>
        )}
      </span>
    ),
  }
  const projectColumn: DataTableColumn<SupplierDuesRow> = {
    // «المشروع وامر الشراء»: the project, the company, the PO pill.
    key: 'project',
    header: t('supplierWaitProjectPo'),
    // Sorted by the company's name, then the project's (2026-12-15).
    sortLabel: t('supplierDuesSortProject'),
    sortable: true,
    width: '22%',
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
  }
  const hoursColumn: DataTableColumn<SupplierDuesRow> = {
    key: 'hours',
    header: t('supplierWaitHoursPrice'),
    width: '16%',
    cell: hoursCell,
  }
  const salesInvoiceOf = (row: SupplierDuesRow) =>
    row.sales_invoice_id && row.sales_invoice_number ? (
      <WaitingSalesInvoiceCell
        id={row.sales_invoice_id}
        number={row.sales_invoice_number}
        filePath={row.sales_invoice_file_path ?? null}
        canOpenPage={canOpenSalesInvoice}
        wrap
      />
    ) : null

  const waitingColumns: DataTableColumn<SupplierDuesRow>[] = [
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
          checked={isRecordedRow(row) && selected.has(row.card_month_id)}
          disabled={!canSelectDue(row)}
          onCheckedChange={(on) => {
            if (canSelectDue(row)) toggle(row, on === true)
          }}
          aria-label={t('supplierWaitSelectUnit').replace(
            '{code}',
            row.equipment_code ?? '',
          )}
        />
      ),
    },
    unitColumn,
    projectColumn,
    hoursColumn,
    // «المستحق والحالة»: the amount first (one start edge down the page, so
    // the amounts compare), «من غير الاضافي» when it applies, the badge.
    {
      key: 'due_amount',
      header: t('supplierWaitDueStatus'),
      sortLabel: t('supplierWaitDue'),
      sortable: true,
      width: '16%',
      cell: (row) => {
        const status = duesBadgeStatus(row)
        const held = row.display_status === 'held'
        return (
          <span className="flex flex-col items-start gap-0.5 whitespace-normal text-start">
            {row.due_amount === null ? (
              <span className="text-muted">—</span>
            ) : (
              <span className="whitespace-nowrap font-semibold">
                <Price value={row.due_amount} />
              </span>
            )}
            {row.due_without_additional && (
              <span className="text-xs text-warning">
                {t('supplierWaitWithoutAdditional')}
              </span>
            )}
            <Badge tone={SUPPLIER_STATUS_TONES[status]} size="sm">
              {t(SUPPLIER_STATUS_LABEL_KEYS[status])}
            </Badge>
            {held && row.recorded && status !== 'no_timesheet' && (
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
    // Owner 2026-12-13: the client's invoice the month is on, in the hours
    // page's green box; a press opens its file (its page when it has none).
    {
      key: 'sales_invoice',
      header: t('supplierWaitSalesInvoice'),
      sortable: true,
      hideBelow: 'lg',
      width: '15%',
      cell: (row) =>
        salesInvoiceOf(row) ?? <span className="text-muted">—</span>,
    },
    // «الاجراءات» (owner 2026-12-15, the frames `515:69388` / `515:69876`):
    // one «خيارات» per row with something to do, green once delivered; the
    // freed width went to the unit and the project. A month with no hours
    // record has nothing: an empty cell.
    {
      key: 'actions',
      header: t('supplierWaitActions'),
      // «الاجراءات حسب التسليم» (owner 2026-12-15).
      sortLabel: t('supplierDuesSortDelivery'),
      sortable: true,
      width: '6.5rem',
      cell: (row) =>
        isRecordedRow(row) ? (
          <SupplierRowActions
            row={row}
            canManage={canManage}
            busy={
              delivering.has(row.card_month_id) ||
              (undoing && undoRow?.card_month_id === row.card_month_id)
            }
            days={rowFigures(row).days}
            onEdit={setEditing}
            onDeliver={(target) => void deliver([target.card_month_id])}
            onUndo={setUndoRow}
          />
        ) : null,
    },
  ]

  // «السداد» (stage 4, 0246; `498:54956`): the payment state of the unit's
  // invoice in its badge, the payment date under «مسدد», the hold note under
  // «معلّق عن السداد» in two lines at most (the whole note on hover). The
  // actions are the invoice's «خيارات» in «الاجراءات» (owner 2026-12-16,
  // which replaced the drawing's «السداد والايقاف من صفحة الفاتورة بس»).
  const paymentCell = (row: SupplierDuesRow) => {
    if (!row.supplier_invoice_payment_status) return null
    const status = paymentStatusOf(row.supplier_invoice_payment_status)
    const note = row.supplier_invoice_hold_note?.trim()
    return (
      <span className="flex flex-col items-start gap-1 whitespace-normal text-start">
        <Badge tone={SUPPLIER_PAYMENT_TONE[status]} size="sm">
          {t(SUPPLIER_PAYMENT_LABEL_KEYS[status])}
        </Badge>
        {status === 'paid' && row.supplier_invoice_paid_on && (
          <bdi dir="ltr" className="text-xs text-muted tabular-nums">
            {formatDate(row.supplier_invoice_paid_on)}
          </bdi>
        )}
        {status === 'held' && note && (
          <Tooltip
            content={<span className="whitespace-pre-line">{note}</span>}
          >
            <span
              tabIndex={0}
              className="line-clamp-2 break-words text-xs text-muted"
            >
              {note}
            </span>
          </Tooltip>
        )}
      </span>
    )
  }

  // «المفوتر» (owner 2026-12-14, «المفوتر خليه يظهر المعدات, بدال الفواتير,
  // ونبغى نضيف عمود فاتورة المبيعات برضه»): one row per invoiced unit, no
  // tick and no pencil (nothing acts on several units here, and the hours
  // do not change after the invoice), then «السداد» (stage 4). The widths
  // of the drawing's six columns (204 / 227 / 181 / 147 / 193 / 182 of 1134);
  // with «الاجراءات» (owner 2026-12-16, for `purchasing.manage` only) its
  // fixed width is taken from them (`INVOICED_SHARES`).
  const shares = INVOICED_SHARES[canManage ? 'actions' : 'plain']
  const invoicedColumns: DataTableColumn<SupplierDuesRow>[] = [
    { ...unitColumn, width: `${shares.unit}%` },
    { ...projectColumn, width: `${shares.project}%` },
    { ...hoursColumn, width: `${shares.hours}%` },
    {
      key: 'due_amount',
      header: t('supplierWaitDue'),
      sortable: true,
      width: `${shares.due}%`,
      cell: (row) =>
        row.due_amount === null ? (
          <span className="text-muted">—</span>
        ) : (
          <span className="whitespace-nowrap font-semibold">
            <Price value={row.due_amount} />
          </span>
        ),
    },
    // «الفواتير»: the supplier invoice's number in a pill that opens its
    // page, then the sales invoice's green box or «بدون فاتورة مبيعات».
    {
      key: 'supplier_invoice_number',
      header: t('supplierDuesInvoicesColumn'),
      sortLabel: t('supplierExportInvNumber'),
      sortable: true,
      width: `${shares.invoices}%`,
      cell: (row) => (
        <span className="flex flex-col items-start gap-1.5 whitespace-normal text-start">
          {row.supplier_invoice_id && row.supplier_invoice_number ? (
            <PoPill
              neutral
              className="whitespace-nowrap"
              number={row.supplier_invoice_number}
              ariaLabel={t('supplierDuesOpenInvoice').replace(
                '{number}',
                row.supplier_invoice_number,
              )}
              href={supplierInvoicePath(row.supplier_invoice_id)}
              onNavigate={
                onOpenInvoice
                  ? () => onOpenInvoice(row.supplier_invoice_id as string)
                  : undefined
              }
            />
          ) : (
            <span className="text-muted">—</span>
          )}
          {salesInvoiceOf(row) ?? (
            <span className="text-xs text-muted">
              {t('supplierDuesNoSalesInvoice')}
            </span>
          )}
        </span>
      ),
    },
    {
      key: 'payment',
      header: t('supplierDuesPayColumn'),
      sortLabel: t('supplierExportPayStatus'),
      sortable: true,
      width: `${shares.payment}%`,
      cell: paymentCell,
    },
    ...(canManage
      ? [
          {
            key: 'invoice_actions',
            header: t('supplierWaitActions'),
            width: '6.5rem',
            cell: (row: SupplierDuesRow) =>
              row.supplier_invoice_id && row.supplier_invoice_payment_status ? (
                <SupplierInvoiceRowActions
                  code={row.equipment_code ?? ''}
                  status={row.supplier_invoice_payment_status}
                  busy={
                    openingInvoice === row.supplier_invoice_id ||
                    payFlow.busyId === row.supplier_invoice_id
                  }
                  onAction={(action) => void invoiceAction(row, action)}
                />
              ) : null,
          } satisfies DataTableColumn<SupplierDuesRow>,
        ]
      : []),
  ]

  // Every second supplier invoice on a light grey band while the list is
  // sorted by the invoice (the proposal on `498:54956`).
  const banded = useMemo(
    () =>
      payTab && list.sort === 'supplier_invoice_number'
        ? bandedInvoiceRows(rows)
        : new Set<string>(),
    [payTab, list.sort, rows],
  )

  const monthBar = (
    <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto">
      <Tabs
        value={monthTab}
        onValueChange={(next) =>
          setParams({
            [MONTH_KEY]: next === 'older' ? (older[0] ?? month) : next,
            page: null,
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
          onValueChange={(next) => setParams({ [MONTH_KEY]: next, page: null })}
          options={(older.includes(month) ? older : [month, ...older]).map(
            (key) => ({ value: key, label: monthLabel(key, lang) }),
          )}
        />
      )}
    </div>
  )

  // The summary strip (`498:53359`): «معدات الموردين في الشهر» with how many
  // have their hours, «بانتظار الفوترة» with its amount before VAT and its
  // units, then (stage 4, 0246) «المتبقي للسداد», «مسدد» and «موقوف عن
  // السداد», each with its amount before VAT in the drawn colour and its
  // units in how many invoices.
  // The strip (owner 2026-12-15, «هل نقدر نسوي الكروت حق الموردين نفس تبع
  // الاقساط؟ الوان هادية»): the installments' tinted figure cards, the two
  // month figures neutral, the three payment ones in their badge's tone.
  const strip = statsError ? (
    <ErrorState description={t('supplierDuesStatsLoadError')} onRetry={reload} />
  ) : (
    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
      <FigureCard
        tone="neutral"
        icon={<Truck />}
        title={t('supplierDuesStatUnits')}
        loading={!stats}
        value={stats?.units_total ?? 0}
        foot={
          stats
            ? t('supplierDuesStatUnitsHint')
                .replace('{count}', String(stats.units_with_hours))
                .replace('{total}', String(stats.units_total))
            : undefined
        }
      />
      <FigureCard
        tone="neutral"
        icon={<FileClock />}
        title={t('supplierWaitTab')}
        loading={!stats}
        footLines={2}
        valueClassName={STRIP_AMOUNT}
        value={<Price value={stripAmount(stats?.waiting_amount).total} />}
        foot={
          stats ? (
            <AmountFoot
              amount={stats.waiting_amount}
              units={unitsWords(stats.waiting_units, lang)}
            />
          ) : undefined
        }
      />
      {(['unpaid', 'paid', 'held'] as const).map((status) => (
        <FigureCard
          key={status}
          tone={SUPPLIER_PAYMENT_TONE[status]}
          icon={STRIP_PAYMENT_ICON[status]}
          // The card names the MONEY left to pay; the state's word in the
          // tab is «بانتظار السداد» (owner 2026-12-16).
          title={t(
            status === 'unpaid'
              ? 'supplierPayRemainingCard'
              : SUPPLIER_PAYMENT_LABEL_KEYS[status],
          )}
          loading={!stats}
          footLines={2}
          valueClassName={STRIP_AMOUNT}
          value={<Price value={stripAmount(stats?.[`${status}_amount`]).total} />}
          foot={
            stats ? (
              <AmountFoot
                amount={stats[`${status}_amount`]}
                units={unitsInInvoicesWords(
                  stats[`${status}_units`],
                  stats[`${status}_invoices`],
                  lang,
                )}
              />
            ) : undefined
          }
        />
      ))}
      {/* 0256 «نقدي» (owner 2026-12-17): the month's cash entries, no VAT,
          their units (owner 2026-12-19, «في كرت النقدي اضف عدد المعدات»),
          then what waits and what is paid; the three payment cards before
          it count the tax invoices only. */}
      <FigureCard
        tone="neutral"
        icon={<Banknote />}
        title={t('supplierCashTab')}
        loading={!stats}
        footLines={stats && Number(stats.cash_held_amount) > 0 ? 4 : 3}
        valueClassName={STRIP_AMOUNT}
        value={<Price value={stats?.cash_amount ?? 0} />}
        foot={
          stats ? (
            <>
              <span className="block">
                {unitsWords(stats.cash_units, lang)}
              </span>
              <CashFootLine
                template={t('supplierCashFootUnpaid')}
                amount={stats.cash_unpaid_amount}
              />
              <CashFootLine
                template={t('supplierCashFootPaid')}
                amount={stats.cash_paid_amount}
              />
              {Number(stats.cash_held_amount) > 0 && (
                <CashFootLine
                  template={t('supplierCashFootHeld')}
                  amount={stats.cash_held_amount}
                />
              )}
            </>
          ) : undefined
        }
      />
    </div>
  )

  // The chips of «بانتظار الفوترة» (the unit's way), or of «المفوتر» (the
  // payment state, stage 4: الكل، المتبقي للسداد، مسدد، معلّق عن السداد).
  const chipSet = payTab
    ? {
        value: invoicedChip as string,
        values: SUPPLIER_DUES_INVOICED_CHIPS as readonly string[],
        label: t('supplierDuesPayChipsLabel'),
        tone: (value: string) =>
          SUPPLIER_DUES_INVOICED_CHIP_TONE[value as SupplierDuesInvoicedChip],
        text: (value: string) =>
          t(
            SUPPLIER_DUES_INVOICED_CHIP_LABEL_KEYS[
              value as SupplierDuesInvoicedChip
            ],
          ),
        count: (value: string) =>
          invoicedChipCount(
            counts,
            value as SupplierDuesInvoicedChip,
            cashTab ? 'cash' : 'invoiced',
          ),
      }
    : {
        value: chip as string,
        values: SUPPLIER_DUES_CHIPS as readonly string[],
        label: t('supplierDuesChipsLabel'),
        tone: (value: string) =>
          SUPPLIER_DUES_CHIP_TONE[value as SupplierDuesChip],
        text: (value: string) =>
          t(SUPPLIER_DUES_CHIP_LABEL_KEYS[value as SupplierDuesChip]),
        count: (value: string) => chipCount(counts, value as SupplierDuesChip),
      }
  const chips = (
    <Tabs
      value={chipSet.value}
      onValueChange={(next) =>
        changeChip(next as SupplierDuesChip | SupplierDuesInvoicedChip)
      }
      className="max-w-full"
    >
      <TabsList variant="chips" aria-label={chipSet.label}>
        {chipSet.values.map((value) => {
          const tone = chipSet.tone(value)
          const count = chipSet.count(value)
          return (
            <TabsTrigger
              key={value}
              value={value}
              className={cn(
                'bg-bg text-fg hover:bg-surface-hover data-[state=active]:font-semibold',
                CHIP_ACTIVE[tone],
              )}
            >
              {value === chipSet.value ? (
                <Check size={14} aria-hidden="true" />
              ) : (
                <span
                  aria-hidden="true"
                  className={cn('size-2 rounded-full', CHIP_DOT[tone])}
                />
              )}
              {chipSet.text(value)}
              {count !== null && (
                <span className="text-xs tabular-nums opacity-70">
                  {count}
                </span>
              )}
            </TabsTrigger>
          )
        })}
      </TabsList>
    </Tabs>
  )

  const tabCount = (count: number | undefined) =>
    count === undefined ? null : (
      <span className="text-xs tabular-nums text-muted">{count}</span>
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

      {monthBar}
      {strip}

      <Tabs value={tab} onValueChange={changeTab}>
        <TabsList variant="underline" aria-label={t('supplierInvoices')}>
          <TabsTrigger value="waiting">
            <span className="inline-flex items-center gap-2">
              {t('supplierWaitTab')}
              {tabCount(counts?.all_count)}
            </span>
          </TabsTrigger>
          <TabsTrigger value="invoiced">
            <span className="inline-flex items-center gap-2">
              {t('supplierDuesInvoicedTab')}
              {tabCount(counts?.invoiced)}
            </span>
          </TabsTrigger>
          {/* 0256 «نقدي»: the units recorded without a tax invoice. */}
          <TabsTrigger value="cash">
            <span className="inline-flex items-center gap-2">
              {t('supplierCashTab')}
              {tabCount(counts?.cash)}
            </span>
          </TabsTrigger>
        </TabsList>
      </Tabs>

      {chips}

      {/* The search, the filter dialog, the sort and, at the end of the row,
          «تصدير» (the drawing's «شريط الادوات والتصدير»). */}
      <DataListToolbar
        config={
          payTab
            ? supplierDuesInvoicedListConfig
            : supplierDuesWaitingListConfig
        }
        search={list.searchInput}
        onSearch={list.setSearchInput}
        sort={list.sort}
        direction={list.direction}
        onSort={list.setSort}
        filterFields={supplierDuesWaitingListConfig.filterFields}
        filters={list.filters}
        onFilters={list.setFilters}
        asyncFields={asyncFields}
        actions={
          <Button
            size="sm"
            variant="outline"
            icon={<Download size={14} aria-hidden="true" />}
            onClick={() => setExportOpen(true)}
            disabled={loadError}
          >
            {t('exportButton')}
          </Button>
        }
      />
      <ExportDialog<SupplierDuesExportRow>
        open={exportOpen}
        onOpenChange={setExportOpen}
        listId={exportFileName}
        title={exportTabName}
        fileName={`${exportFileName}-${month}`}
        columns={exportColumns}
        contextLabel={t('supplierExportContext')
          .replace('{tab}', exportTabName)
          .replace('{month}', monthLabel(month, lang))}
        search={list.search}
        activeFilters={exportFilters}
        countRows={countExportRows}
        collectRows={collectExportRows}
        fileTypes={EXCEL_ONLY}
        selectedOnly={
          !payTab && selected.size > 0
            ? {
                count: selected.size,
                collectRows: async (maxRows) => {
                  const ids = [...selected.keys()]
                  const found = await fetchSupplierDuesByMonthIds(
                    monthStart,
                    ids.slice(0, maxRows),
                  )
                  return {
                    rows: found,
                    columns: exportColumns,
                    total: ids.length,
                    capped: ids.length > maxRows,
                  }
                },
              }
            : undefined
        }
      />

      {loadError ? (
        <ErrorState description={t('supplierWaitLoadError')} onRetry={reload} />
      ) : !loading && rows.length === 0 ? (
        <EmptyState
          icon={<ReceiptText size={28} aria-hidden="true" />}
          title={t(
            filtered
              ? 'supplierWaitEmptyFiltered'
              : cashTab
                ? 'supplierCashEmpty'
                : payTab
                  ? 'supplierDuesEmptyInvoiced'
                  : 'supplierWaitEmpty',
          )}
        />
      ) : (
        <DataTable
          size="md"
          columns={payTab ? invoicedColumns : waitingColumns}
          rows={rows}
          rowKey={(row) => row.row_id}
          // Owner 2026-12-22 («ونفس الشي خلي الي عليه ملاحظة بلون نفس
          // الساعات»): a row whose month carries the operations note (typed
          // on the hours page) has the look of that page's row with a note,
          // a light blue fill inside a thin blue line; it wins over the
          // grey band of the invoices.
          rowClassName={(row) =>
            row.operations_note?.trim()
              ? NOTE_ROW
              : banded.has(row.row_id)
                ? 'bg-surface'
                : undefined
          }
          loading={loading}
          loadingRows={8}
          caption={exportTabName}
          sort={{ key: list.sort, direction: list.direction }}
          onSortChange={(key, direction) => list.setSort(key, direction)}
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
      {!payTab && summary.count > 0 && (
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
                  disabled={actions.print !== 'ok' || preparing === 'share'}
                  loading={preparing === 'print'}
                  onClick={() => void printStatement()}
                >
                  {t('supplierStmtPrint')}
                </Button>
                {/* «مشاركة عبر الواتس» (owner 2026-12-17): the same rule. */}
                <Button
                  variant="outline"
                  size="sm"
                  icon={<WhatsAppIcon size={14} />}
                  disabled={actions.print !== 'ok' || preparing === 'print'}
                  loading={preparing === 'share'}
                  onClick={() => void shareStatement()}
                >
                  {t('sheetShareWhatsapp')}
                </Button>
                {/* «تسجيل نقدي» (0256): ONE entry for the ticked units of
                    one supplier, every unit ready (as a tax invoice). */}
                {canCreate &&
                  (actions.cash === 'mixed' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Banknote size={14} aria-hidden="true" />}
                      disabled
                    >
                      {t('supplierCashRegister')}
                    </Button>
                  ) : actions.cash === 'ok' ? (
                    <Button
                      variant="outline"
                      size="sm"
                      icon={<Banknote size={14} aria-hidden="true" />}
                      onClick={() => setCashOpen(true)}
                    >
                      {t('supplierCashRegister')}
                    </Button>
                  ) : (
                    <Tooltip content={t('supplierWaitRegisterNotReady')}>
                      <span tabIndex={0}>
                        <Button
                          variant="outline"
                          size="sm"
                          icon={<Banknote size={14} aria-hidden="true" />}
                          disabled
                        >
                          {t('supplierCashRegister')}
                        </Button>
                      </span>
                    </Tooltip>
                  ))}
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
      {!loadError && total !== null && total > 0 && (
        <DataListPagination
          page={list.page}
          pageSize={list.pageSize}
          total={total}
          onPage={list.setPage}
          onPageSize={list.setPageSize}
        />
      )}
      {/* The pager waits for the summary's count (0249): a bar of its
          height, so nothing jumps when the count arrives. */}
      {!loadError && total === null && rows.length > 0 && (
        <div
          className="flex h-7 items-center"
          role="status"
          aria-busy="true"
          data-pager-waiting=""
        >
          <span className="sr-only">{t('loading')}</span>
          <span
            aria-hidden="true"
            className="block h-3.5 w-24 animate-pulse rounded bg-surface-hover"
          />
        </div>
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
          monthStart={monthStart}
          supplier={statement.supplier}
          onReady={statement.mode === 'file' ? statementReady.onReady : undefined}
          onDone={() => {
            // A file's sheet is unmounted by `shareStatement`.
            if (statement.mode === 'print') setStatement(null)
          }}
        />
      )}
      <SupplierCashDialog
        open={cashOpen}
        onOpenChange={setCashOpen}
        monthIds={[...selected.keys()]}
        total={summary.total}
        supplier={picked[0] ? partyNameOf(picked[0], t) : ''}
        codeOf={codeOf}
        onDone={() => {
          const count = selected.size
          setCashOpen(false)
          setSelected(new Map())
          toast({
            title: t('supplierCashDone').replace(
              '{units}',
              unitsWords(count, lang),
            ),
            tone: 'success',
          })
          reload()
        }}
      />
      {/* The invoice payment dialogs and «مستخلص السداد» of «المفوتر». */}
      {payFlow.node}

      <SupplierFiguresDialog
        row={editing}
        partyName={editing ? partyNameOf(editing, t) : ''}
        onOpenChange={(open) => {
          if (!open) setEditing(null)
        }}
        onSaved={(changed) => {
          setEditing(null)
          if (changed) toast({ title: t('supplierFigSaved'), tone: 'success' })
          reload()
        }}
      />
    </div>
  )
}
