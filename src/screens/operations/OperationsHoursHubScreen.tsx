import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { CalendarDays, Download, RefreshCw, Truck } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { HoursFigures } from '@/components/operations/hours/HoursFigures'
import { ForemanReturnDialog } from '@/components/operations/hours/ForemanReturnDialog'
import { HoursHoldDialog } from '@/components/operations/hours/HoursHoldDialog'
import { HoursAllowanceDialog } from '@/components/operations/hours/HoursAllowanceDialog'
import { HoursMonthBar } from '@/components/operations/hours/HoursMonthBar'
import { HoursProjectPanel } from '@/components/operations/hours/HoursProjectPanel'
import {
  HoursProjectPicker,
  HoursProjectsList,
} from '@/components/operations/hours/HoursProjectsList'
import { HoursProjectPanelSkeleton } from '@/components/operations/hours/HoursSkeletons'
import { LinkCardsToContractDialog } from '@/components/sales/LinkCardsToContractDialog'
import { useHoursUnitSearch } from '@/components/operations/hours/useHoursUnitSearch'
import { presetMonthKeys } from '@/components/sales/CardMonthPicker'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  ExportDialog,
  type ExportCollected,
} from '@/components/data-list/ExportDialog'
import {
  Button,
  ConfirmDialog,
  EmptyState,
  ErrorState,
  Notice,
  PageHeader,
  ToastProvider,
  useConfirm,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { localizedName } from '@/lib/localizedName'
import {
  bulkApproveIds,
  bulkInvoiceIds,
  bulkLinkCardIds,
  bulkReturnIds,
  bulkSubmitIds,
  hoursHubErrorMessage,
  hubFigures,
  hubRowKey,
  hoursSavePlan,
  initialDraft,
  isValidStandardHours,
  nextHubRow,
  orderHubRows,
  hoursSortParams,
  parseHoursSort,
  parseHoursSortDirection,
  parseHoursStateFilter,
  slotClearsHours,
  slotDraftInvalid,
  slotSaveItem,
  slotInvoiceable,
  slotMatchesState,
  slotSelectable,
  toNumber,
  unitMatchesByProject,
  type HoldReasonRow,
  type HoursAction,
  type HoursHubDraft,
  type HoursHubRow,
  type HoursSlotRow,
  type HoursSort,
  type HoursSortDirection,
  type HoursStateFilter,
} from '@/lib/operationsHours'
import {
  approveCardMonths,
  fetchHoldReasons,
  fetchHoursHub,
  fetchHoursMonthInvoices,
  fetchHoursSlots,
  type HoursMonthInvoice,
  holdCardMonth,
  releaseCardMonthHold,
  returnCardMonths,
  saveHoursMonth,
  submitCardMonths,
} from '@/lib/operationsHoursData'
import { ownershipBadge } from '@/lib/equipmentForm'
import type { ExportFileType, ExportScope } from '@/lib/exportOptions'
import type { PostgresLikeError } from '@/lib/formValidation'
import {
  OPERATIONS_HOURS_EXPORT_FILE_NAME,
  operationsHoursExportColumns,
  type HoursExportRow,
} from '@/lib/operationsHoursExport'
import {
  linkableCardOf,
  rentalLinkedMessage,
  rentalUnitsWords,
  type LinkCardsResult,
  type LinkableCard,
} from '@/lib/rentalContracts'
import {
  SALE_RATE_UNIT_LABEL_KEYS,
  cardMonthErrorText,
  cardMonthFormMessage,
  currentSaudiMonthKey,
  monthKeyOf,
  monthLabel,
  monthStartOf,
  type MonthKey,
} from '@/lib/sales'
import {
  allowanceErrorMessage,
  allowanceKey,
  groupAllowances,
  type MonthAllowance,
} from '@/lib/hoursAllowances'
import {
  addMonthAllowance,
  deleteMonthAllowance,
  fetchMonthAllowances,
  updateMonthAllowance,
} from '@/lib/hoursAllowancesData'
import {
  fetchForemanMarks,
  returnCardMonthsToForeman,
  type ForemanMark,
} from '@/lib/foremanHoursData'
import {
  deleteEquipmentCardMonth,
  fetchEarliestCardDay,
} from '@/lib/salesData'
import { newSalesInvoiceHref } from '@/lib/salesInvoices'

/** The URL parameters of the selection (Back restores it). */
const PARAM_MONTH = 'month'
const PARAM_COMPANY = 'company'
const PARAM_PROJECT = 'project'
/** «فلتر الحالة» of the units (owner 2026-12-16): `recorded`,
 *  `unrecorded`, `invoiced` or `uninvoiced`, absent = «الكل»; a change of
 *  project opens on «الكل» again, a change of month keeps it. */
const PARAM_STATE = 'state'
/** «فرز» of the units (owner 2026-12-22): `sort` (absent = «اخر تعديل»)
 *  and `dir` (absent = the field's own direction); kept across a change of
 *  project or month. */
const PARAM_SORT = 'sort'
const PARAM_DIR = 'dir'
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
/** How long a unit found by the search stays marked. */
const HIGHLIGHT_MS = 2500
/** The hours export writes the Excel file only (the approved dialog). */
const EXCEL_ONLY: readonly ExportFileType[] = ['xlsx']
/** «كل مشاريع الشهر» reads this many projects at a time. */
const EXPORT_PROJECTS_AT_ONCE = 4
/** The invoice numbers are read this many months at a time. */
const EXPORT_INVOICES_CHUNK = 200

/**
 * «ساعات التشغيل», stage 3 (owner 2026-12-06, the approved Figma frames
 * «ساعات التشغيل / الصفحة» and «/ الجوال»): the month's hub over migration
 * 0225 — the month tabs and line, the four figures, the projects grouped by
 * stage, the chosen project's units with «الاساسي» / «الاضافي» typed inline,
 * their due, their review status and its action, and the hold dialog. From
 * `lg` the page does not scroll: the projects and the units scroll inside
 * their cards. State lives in the URL (`month`, `company`, `project`).
 * Reads with `sales.view` (fail closed), types / saves / sends for review
 * with `sales.manage`, approves / returns / holds / releases with
 * `sales.approve`; the database checks each again. Mounted on
 * `/operations/hours` since 0225 was applied (2026-12-07).
 */
export function OperationsHoursHubScreen() {
  return (
    <ToastProvider>
      <HoursHub />
    </ToastProvider>
  )
}

function HoursHub() {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canView = can('sales.view')
  // 0254 (owner 2026-12-17): the hours have their own keys in «التشغيل»;
  // a sales invoice from the hours stays sales.manage.
  const canManage = can('hours.manage')
  const canApprove = can('hours.approve')
  const canInvoice = can('sales.manage')
  const toast = useToast()
  const { confirm, confirmDialog } = useConfirm()
  const pathname = usePathname()
  const params = useSearchParams()

  const currentMonth = currentSaudiMonthKey()
  const presets = useMemo(() => presetMonthKeys(currentMonth), [currentMonth])
  const monthParam = params.get(PARAM_MONTH) ?? ''
  // The previous month by default: the month whose hours arrive now.
  const month: MonthKey = MONTH_KEY.test(monthParam) ? monthParam : presets[1]
  const companyId = params.get(PARAM_COMPANY) ?? ''
  const projectId = params.get(PARAM_PROJECT) ?? ''
  const selected = companyId !== '' && projectId !== ''
  const stateChoice = parseHoursStateFilter(params.get(PARAM_STATE))
  const sort = parseHoursSort(params.get(PARAM_SORT))
  const direction = parseHoursSortDirection(params.get(PARAM_DIR), sort)

  const setParams = useCallback(
    (values: Record<string, string | null>) => {
      const next = new URLSearchParams(
        [...params.entries()].filter(([key]) => !(key in values)),
      )
      for (const [key, value] of Object.entries(values))
        if (value !== null && value !== '') next.set(key, value)
      const query = next.toString()
      if (query !== params.toString())
        window.history.replaceState(
          null,
          '',
          query ? `${pathname}?${query}` : pathname,
        )
    },
    [params, pathname],
  )

  // --- The month: the hub and the earliest card month. «يحتاج انتباهك»,
  // the card under the two sections, left the page on the owner's word
  // (2026-12-08, «والقسم الي تحت شيله») and is no longer read.
  const [hub, setHub] = useState<HoursHubRow[]>([])
  const [hubState, setHubState] = useState<'loading' | 'error' | 'ready'>(
    'loading',
  )
  const [earliestMonth, setEarliestMonth] = useState<MonthKey | null>(null)
  const startHubRequest = useListRequest()
  const loadHub = useCallback(
    async (quiet = false) => {
      const signal = startHubRequest()
      if (!canView) return
      if (!quiet) setHubState('loading')
      try {
        const [rows, earliestDay] = await Promise.all([
          fetchHoursHub(month, signal),
          fetchEarliestCardDay(signal),
        ])
        if (signal.aborted) return
        setHub(rows)
        setEarliestMonth(earliestDay ? monthKeyOf(earliestDay) : null)
        setHubState('ready')
      } catch {
        if (signal.aborted) return
        setHubState('error')
      }
    },
    [canView, month, startHubRequest],
  )
  useEffect(() => {
    loadHub()
  }, [loadHub])

  const ordered = useMemo(() => orderHubRows(hub), [hub])
  const selectedRow =
    hub.find(
      (row) => row.company_id === companyId && row.project_id === projectId,
    ) ?? null
  const selectedKey = selected
    ? hubRowKey({ company_id: companyId, project_id: projectId })
    : null

  // --- The search: projects and companies in memory over the hub rows,
  // equipment on the server (owner 2026-12-07).
  const [query, setQuery] = useState('')
  const unitSearch = useHoursUnitSearch(month, query)
  const unitMatches = useMemo(
    () => unitMatchesByProject(unitSearch.matches),
    [unitSearch.matches],
  )
  const [highlight, setHighlight] = useState<string | null>(null)
  const searchProps = {
    query,
    onQuery: setQuery,
    unitMatches,
    unitSearchState: unitSearch.state,
  }

  // --- The chosen project's units.
  const [rows, setRows] = useState<HoursSlotRow[]>([])
  const [rowsState, setRowsState] = useState<
    'idle' | 'loading' | 'error' | 'ready'
  >('idle')
  const [drafts, setDrafts] = useState<Record<string, HoursHubDraft>>({})
  const [standardDraft, setStandardDraft] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [busyCardId, setBusyCardId] = useState<string | null>(null)
  /** The page's save / action failure, as shown text. */
  const [saveError, setSaveError] = useState<string | null>(null)
  // The multi-select (owner 2026-12-08, «اختيار متعدد للمعدات في الساعات»):
  // card ids, cleared on a change of project or month, and after a reload
  // kept only for the units still there and selectable.
  const [selection, setSelection] = useState<ReadonlySet<string>>(
    () => new Set(),
  )
  const [bulkBusy, setBulkBusy] = useState(false)
  useEffect(() => {
    setSelection(new Set())
  }, [companyId, projectId, month])
  const startRowsRequest = useListRequest()
  // The sort is read through a ref: a change of sort re-reads the units
  // quietly and keeps what was typed (below), a change of project or month
  // reloads as before.
  const sortRef = useRef<{ sort: HoursSort; direction: HoursSortDirection }>({
    sort,
    direction,
  })
  sortRef.current = { sort, direction }
  /** The order of the rows on screen: the sort of the last read that
   *  succeeded (a failed sort change goes back to it). */
  const shownSort = useRef({ sort, direction })
  /** A sort change re-reads the units (owner 2026-12-22, «اضف تحميل لتغيير
   *  السورت»): true from the press to the end of that read. */
  const [sorting, setSorting] = useState(false)
  /** The sort whose read failed; the page is back on the previous one and
   *  «اعادة المحاولة» chooses it again. */
  const [sortFailed, setSortFailed] = useState<{
    sort: HoursSort
    direction: HoursSortDirection
  } | null>(null)
  const loadRows = useCallback(
    /** `keepDrafts`: a re-read after a save that stopped half way (a
     *  refused deletion) keeps what the user typed. `keepOnError`: a failed
     *  read keeps the rows on screen (a sort change). Resolves to how the
     *  read ended; an aborted one (a newer read owns the list) changes
     *  nothing. */
    async (
      quiet = false,
      keepDrafts = false,
      keepOnError = false,
    ): Promise<'ok' | 'error' | 'aborted'> => {
      const signal = startRowsRequest()
      if (!canView || !selected) {
        setRows([])
        setRowsState('idle')
        setSorting(false)
        return 'ok'
      }
      if (!quiet) setRowsState('loading')
      try {
        const slots = await fetchHoursSlots(
          { companyId, projectId, month, ...sortRef.current },
          signal,
        )
        if (signal.aborted) return 'aborted'
        setRows(slots)
        setSelection((current) => {
          if (!current.size) return current
          const kept = new Set(
            slots
              .filter(
                (slot) => slotSelectable(slot) && current.has(slot.card_id),
              )
              .map((slot) => slot.card_id),
          )
          return kept.size === current.size ? current : kept
        })
        if (!keepDrafts) {
          setDrafts({})
          setStandardDraft(null)
        }
        setRowsState('ready')
        setSorting(false)
        shownSort.current = sortRef.current
        return 'ok'
      } catch {
        if (signal.aborted) return 'aborted'
        setSorting(false)
        if (!keepOnError) {
          setRows([])
          setRowsState('error')
        }
        return 'error'
      }
    },
    [canView, selected, companyId, projectId, month, startRowsRequest],
  )
  useEffect(() => {
    setSaveError(null)
    setSortFailed(null)
    loadRows()
  }, [loadRows])
  // «ربط مع عقد تاجير» (owner 2026-12-22): the contracts page's own dialog
  // (`LinkCardsToContractDialog`, `create_client_po` /
  // `link_cards_to_client_po`, sales.manage) for ONE unit of the panel;
  // after the link the units are re-read quietly (what was typed stays), so
  // the row shows its contract and «الاضافي» opens when the contract has its
  // figure.
  const [linking, setLinking] = useState<LinkableCard[] | null>(null)
  /** The dialog was opened from the selection's bulk line: a link clears
   *  the selection as the other bulk actions do; from a row it drops that
   *  unit only. */
  const linkingBulk = useRef(false)
  const onLinked = (result: LinkCardsResult) => {
    const linkedIds = new Set((linking ?? []).map((card) => card.cardId))
    setLinking(null)
    setSelection((current) =>
      linkingBulk.current
        ? new Set()
        : new Set([...current].filter((id) => !linkedIds.has(id))),
    )
    toast({ title: rentalLinkedMessage(result.linked, lang), tone: 'success' })
    loadRows(true, true)
  }
  const sortKey = `${sort}:${direction}`
  const readSortKey = useRef(sortKey)
  useEffect(() => {
    if (readSortKey.current === sortKey) return
    readSortKey.current = sortKey
    const attempted = { sort, direction }
    const before = shownSort.current
    setSortFailed(null)
    setSorting(true)
    // A quiet re-read: skeleton rows in the list, what was typed stays; a
    // newer sort or project aborts this read (useListRequest).
    void loadRows(true, true, true).then((result) => {
      if (result !== 'error') return
      // The rows on screen are still in the previous order: the control
      // goes back to it, and the notice offers the chosen sort again.
      setSortFailed(attempted)
      const back = hoursSortParams(before.sort, before.sort, before.direction)
      readSortKey.current = `${before.sort}:${before.direction}`
      setParams({ [PARAM_SORT]: back.sort, [PARAM_DIR]: back.dir })
    })
    // setParams / sort / direction are read at the change itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sortKey, loadRows])
  // The invoice of every invoiced month shown (0236): its number replaces
  // the status word. A failed read leaves the word «مفوتر».
  const [invoices, setInvoices] = useState<Map<string, HoursMonthInvoice>>(
    () => new Map(),
  )
  const invoicedIds = useMemo(
    () =>
      rows
        .filter((row) => row.display_status === 'invoiced' && row.month_id)
        .map((row) => row.month_id!)
        .sort()
        .join(','),
    [rows],
  )
  // 0251: the months a foreman sent («كتبها …», the return reason). Not
  // fatal: before 0251 is applied the columns do not exist and the page
  // reads as before.
  const recordedIds = useMemo(
    () =>
      rows
        .filter((row) => row.month_id)
        .map((row) => row.month_id!)
        .sort()
        .join(','),
    [rows],
  )
  const [foremanMarks, setForemanMarks] = useState<Map<string, ForemanMark>>(
    () => new Map(),
  )
  useEffect(() => {
    const ids = recordedIds ? recordedIds.split(',') : []
    if (!ids.length) {
      setForemanMarks(new Map())
      return
    }
    const controller = new AbortController()
    fetchForemanMarks(ids, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setForemanMarks(found)
      })
      .catch(() => {
        if (!controller.signal.aborted) setForemanMarks(new Map())
      })
    return () => controller.abort()
  }, [recordedIds])
  useEffect(() => {
    const ids = invoicedIds ? invoicedIds.split(',') : []
    if (!ids.length) {
      setInvoices(new Map())
      return
    }
    const controller = new AbortController()
    fetchHoursMonthInvoices(ids, controller.signal)
      .then((found) => {
        if (!controller.signal.aborted) setInvoices(found)
      })
      .catch(() => {
        if (!controller.signal.aborted) setInvoices(new Map())
      })
    return () => controller.abort()
  }, [invoicedIds])
  // «اصدار فاتورة» opens «فاتورة جديدة» with the client and the months,
  // and returns here after the save (owner 2026-12-09).
  const backHere = params.toString() ? `${pathname}?${params.toString()}` : pathname
  const invoiceHrefFor = (monthIds: string[]) =>
    monthIds.length
      ? newSalesInvoiceHref({ companyId, monthIds, back: backHere })
      : null
  // The mark of a unit found by the search fades once its row is shown.
  useEffect(() => {
    if (!highlight || rowsState !== 'ready') return
    const timer = window.setTimeout(() => setHighlight(null), HIGHLIGHT_MS)
    return () => window.clearTimeout(timer)
  }, [highlight, rowsState])

  const refresh = () => {
    loadRows(true)
    loadHub(true)
  }

  // --- «البدل» (0296, owner 2026-12-26: «اضافة بدل, الاسم والقيمة»): the
  // allowances of the units shown, read from their own table (never through
  // new columns of the slots view), so the page reads as before while 0296
  // is not applied — no allowance then, and «اضافة بدل» answers that it is
  // not available yet. A failed read shows none.
  const cardIdsKey = useMemo(
    () => [...new Set(rows.map((row) => row.card_id))].sort().join(','),
    [rows],
  )
  const [allowances, setAllowances] = useState<Map<string, MonthAllowance[]>>(
    () => new Map(),
  )
  const [allowancesTick, setAllowancesTick] = useState(0)
  useEffect(() => {
    const ids = cardIdsKey ? cardIdsKey.split(',') : []
    if (!ids.length) {
      setAllowances(new Map())
      return
    }
    const controller = new AbortController()
    fetchMonthAllowances(ids, [monthStartOf(month)], controller.signal)
      .then((read) => {
        if (!controller.signal.aborted) setAllowances(groupAllowances(read.rows))
      })
      .catch(() => {
        if (!controller.signal.aborted) setAllowances(new Map())
      })
    return () => controller.abort()
  }, [cardIdsKey, month, allowancesTick])
  const allowancesOf = (row: HoursSlotRow) =>
    allowances.get(allowanceKey(row.card_id, row.month)) ?? null
  const [allowanceEdit, setAllowanceEdit] = useState<{
    row: HoursSlotRow
    allowance: MonthAllowance | null
  } | null>(null)
  const [allowanceSaving, setAllowanceSaving] = useState(false)
  const [allowanceError, setAllowanceError] = useState<TranslationKey | null>(
    null,
  )
  const openAllowance = (row: HoursSlotRow, allowance: MonthAllowance | null) => {
    setAllowanceError(null)
    setAllowanceEdit({ row, allowance })
  }
  // After a write: the allowances, the units (quietly, what was typed stays)
  // and the project list's figures are read again.
  const allowanceDone = (title: string) => {
    setAllowanceEdit(null)
    toast({ title, tone: 'success' })
    setAllowancesTick((tick) => tick + 1)
    loadRows(true, true)
    loadHub(true)
  }
  const saveAllowance = async (input: { name: string; amount: number }) => {
    if (!allowanceEdit) return
    const { row, allowance } = allowanceEdit
    setAllowanceSaving(true)
    setAllowanceError(null)
    const result = allowance
      ? await updateMonthAllowance({ id: allowance.id, ...input })
      : await addMonthAllowance({ cardId: row.card_id, month: row.month, ...input })
    setAllowanceSaving(false)
    if (result.error) {
      setAllowanceError(allowanceErrorMessage(result.error))
      return
    }
    allowanceDone(t(allowance ? 'allowanceSaved' : 'allowanceAdded'))
  }
  const removeAllowance = async () => {
    const target = allowanceEdit?.allowance
    if (!target) return
    const confirmed = await confirm({
      title: t('allowanceDeleteTitle').replace('{name}', target.name),
      description: t('allowanceDeleteDesc'),
      confirmLabel: t('delete'),
      tone: 'danger',
    })
    if (!confirmed) return
    setAllowanceSaving(true)
    setAllowanceError(null)
    const result = await deleteMonthAllowance(target.id)
    setAllowanceSaving(false)
    if (result.error) {
      const key = allowanceErrorMessage(result.error)
      setAllowanceError(key === 'allowanceErrSave' ? 'allowanceErrDelete' : key)
      return
    }
    allowanceDone(t('allowanceDeleted'))
  }

  const draftOf = useCallback(
    (row: HoursSlotRow): HoursHubDraft =>
      drafts[row.slot_id] ?? initialDraft(row),
    [drafts],
  )
  const setDraft = (row: HoursSlotRow, patch: Partial<HoursHubDraft>) => {
    setSaveError(null)
    setDrafts((current) => ({
      ...current,
      [row.slot_id]: { ...draftOf(row), ...patch },
    }))
  }

  // The month's standard hours: stored, else the suggestion; typed over.
  const storedStandard =
    rows[0]?.month_standard_hours ??
    selectedRow?.month_standard_hours ??
    rows[0]?.proposed_standard_hours ??
    selectedRow?.proposed_standard_hours ??
    null
  const standardText =
    standardDraft ?? (storedStandard === null ? '' : String(storedStandard))
  const standardInvalid =
    standardDraft !== null && !isValidStandardHours(standardDraft)
  const standardValue = isValidStandardHours(standardText)
    ? Number(standardText)
    : null
  const storedMonthStandard =
    rows[0]?.month_standard_hours ?? selectedRow?.month_standard_hours ?? null
  const standardChanged =
    standardDraft !== null &&
    !standardInvalid &&
    standardValue !== storedMonthStandard

  // «حفظ N»: the changed rows; an emptied basic of a recorded month is a
  // deletion of its hours (owner 2026-12-16, «امكانية اني اشيل الساعات
  // واسوي حفظ»).
  const savePlan = hoursSavePlan(rows, (row) => drafts[row.slot_id])
  const changed = savePlan.changed
  const rowChanged = (row: HoursSlotRow) =>
    Boolean(drafts[row.slot_id]) &&
    (slotClearsHours(row, drafts[row.slot_id]) ||
      slotSaveItem(row, drafts[row.slot_id]) !== null)
  const invalidRows = rows.filter(
    (row) => drafts[row.slot_id] && slotDraftInvalid(row, drafts[row.slot_id]),
  )
  const changedCardIds = new Set(changed.map((row) => row.card_id))
  const dirty = changed.length > 0 || standardChanged
  const writtenDue = rows.reduce(
    (sum, row) => (row.recorded ? sum + toNumber(row.client_due_total) : sum),
    0,
  )

  // The unsaved-changes guard: leaving the site, or the project / month.
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])
  const leaveOk = async () =>
    !dirty ||
    (await confirm({
      title: t('opsHubLeaveTitle'),
      description: t('opsHubLeaveDesc').replace(
        '{units}',
        rentalUnitsWords(Math.max(changed.length, 1), lang),
      ),
      confirmLabel: t('opsHubLeaveConfirm'),
      tone: 'danger',
    }))
  /** `cardId`: the unit the search by equipment found there, brought into
   *  view and marked for a moment once the project's units are shown. */
  const selectProject = async (row: HoursHubRow, cardId?: string) => {
    if (hubRowKey(row) === selectedKey) {
      if (cardId) setHighlight(cardId)
      return
    }
    if (!(await leaveOk())) return
    setHighlight(cardId ?? null)
    setParams({
      [PARAM_COMPANY]: row.company_id,
      [PARAM_PROJECT]: row.project_id,
      [PARAM_STATE]: null,
    })
  }
  const selectMonth = async (next: MonthKey) => {
    if (next === month) return
    if (!(await leaveOk())) return
    setParams({ [PARAM_MONTH]: next })
  }

  const fail = (error: PostgresLikeError | null) => {
    setSaveError(t(hoursHubErrorMessage(error)))
  }
  /** A refused deletion of a unit's hours: the mapped message (0225 / 0239
   *  guards), never the raw text, naming the unit. */
  const clearFailedText = (row: HoursSlotRow, error: PostgresLikeError) => {
    const reason =
      cardMonthFormMessage(error) === 'supplierPoSaveFailed'
        ? t(hoursHubErrorMessage(error))
        : cardMonthErrorText(t, error)
    return t('opsHoursClearFailed')
      .replace('{code}', row.equipment_code ?? '—')
      .replace('{reason}', reason)
  }

  /** «حفظ N»: first the deletions of the emptied months, one call per unit,
   *  then the other changed rows, the notes kept after a deletion and the
   *  standard hours in ONE call. Since 0229 what sales saves is ready for
   *  invoicing at once. */
  const save = async (): Promise<boolean> => {
    if (!canManage || !selected || standardInvalid || invalidRows.length)
      return false
    const { deletions, items } = savePlan
    if (!deletions.length && !items.length && !standardChanged) return true
    setSaving(true)
    setSaveError(null)
    // A save that stops after a deletion re-reads the rows (some months are
    // gone) and keeps the drafts.
    const stopped = (message: string) => {
      setSaving(false)
      setSaveError(message)
      loadRows(true, true)
      loadHub(true)
      return false
    }
    for (const row of deletions) {
      const removed = await deleteEquipmentCardMonth({
        cardId: row.card_id,
        month,
      })
      if (removed.error) return stopped(clearFailedText(row, removed.error))
    }
    if (items.length || standardChanged) {
      const result = await saveHoursMonth({
        month,
        items,
        companyId,
        projectId,
        standardHours: standardChanged ? standardValue : null,
      })
      if (result.error) {
        if (deletions.length)
          return stopped(t(hoursHubErrorMessage(result.error)))
        setSaving(false)
        fail(result.error)
        return false
      }
    }
    setSaving(false)
    const onlyDeletions =
      deletions.length > 0 &&
      changed.length === deletions.length &&
      !standardChanged
    toast({
      title: onlyDeletions
        ? t('opsHoursCleared').replace('{count}', String(deletions.length))
        : changed.length
          ? t('opsHoursSaved').replace(
              '{units}',
              rentalUnitsWords(changed.length, lang),
            )
          : t('opsHubStandardSaved').replace('{hours}', String(standardValue)),
      tone: 'success',
    })
    refresh()
    return true
  }
  const saveNext = async () => {
    const next = nextHubRow(ordered, selectedRow)
    if (!(await save())) return
    if (next)
      setParams({
        [PARAM_COMPANY]: next.company_id,
        [PARAM_PROJECT]: next.project_id,
        [PARAM_STATE]: null,
      })
  }

  // --- The bulk actions of the selection.
  const bulkCan = { manage: canManage, approve: canApprove }
  const submitIds = bulkSubmitIds(rows, selection, changedCardIds, bulkCan)
  const approveIds = bulkApproveIds(rows, selection, changedCardIds, bulkCan)
  const returnIds = bulkReturnIds(rows, selection, bulkCan)
  const invoiceIds = bulkInvoiceIds(rows, selection, canInvoice)
  const linkIds = bulkLinkCardIds(rows, selection, canInvoice)
  /** The dialog's card of a row (the card's price unit is NOT NULL; a row
   *  without it offers no link). */
  const linkableOf = (row: HoursSlotRow): LinkableCard | null =>
    row.card_rate_unit
      ? linkableCardOf({ ...row, card_rate_unit: row.card_rate_unit })
      : null
  const bulkLink = () => {
    const ids = new Set(linkIds)
    const cards = rows
      .filter((row) => ids.has(row.card_id))
      .map(linkableOf)
      .filter((card): card is LinkableCard => card !== null)
    if (!cards.length) return
    linkingBulk.current = true
    setLinking(cards)
  }
  const toggleUnit = (row: HoursSlotRow, checked: boolean) =>
    setSelection((current) => {
      const next = new Set(current)
      if (checked && slotSelectable(row)) next.add(row.card_id)
      else next.delete(row.card_id)
      return next
    })
  // Select-all acts on the units the state chip shows; a selected unit it
  // hides stays selected.
  const toggleAll = (checked: boolean) =>
    setSelection((current) => {
      const next = new Set(current)
      for (const row of rows)
        if (
          slotSelectable(row) &&
          slotMatchesState(row, stateChoice)
        ) {
          if (checked) next.add(row.card_id)
          else next.delete(row.card_id)
        }
      return next
    })
  /** «ارسال للمراجعة» on the selection: ONE send of the selected stored
   *  drafts (the review path; what sales types is ready at once). */
  const bulkSubmit = async () => {
    if (!submitIds.length) return
    setBulkBusy(true)
    setSaveError(null)
    const result = await submitCardMonths(submitIds)
    setBulkBusy(false)
    if (result.error) {
      fail(result.error)
      return
    }
    toast({
      title: t('opsHubSubmitted').replace(
        '{units}',
        rentalUnitsWords(submitIds.length, lang, 'nominative'),
      ),
      tone: 'success',
    })
    setSelection(new Set())
    refresh()
  }
  const bulkApprove = async () => {
    if (!approveIds.length) return
    setBulkBusy(true)
    setSaveError(null)
    const result = await approveCardMonths(approveIds)
    setBulkBusy(false)
    if (result.error) {
      fail(result.error)
      return
    }
    toast({
      title: t('opsHubApproved').replace(
        '{units}',
        rentalUnitsWords(approveIds.length, lang),
      ),
      tone: 'success',
    })
    setSelection(new Set())
    refresh()
  }

  // --- The row actions.
  const [holdRow, setHoldRow] = useState<HoursSlotRow | null>(null)
  const [holdError, setHoldError] = useState<TranslationKey | null>(null)
  const [holdSaving, setHoldSaving] = useState(false)
  const [returnRow, setReturnRow] = useState<HoursSlotRow | null>(null)
  /** The month ids of a bulk «رجوع للمراجعة» waiting for its confirm. */
  const [returnBulk, setReturnBulk] = useState<string[] | null>(null)
  const [returnSaving, setReturnSaving] = useState(false)
  const [reasons, setReasons] = useState<HoldReasonRow[]>([])
  const [reasonsState, setReasonsState] = useState<
    'loading' | 'error' | 'ready'
  >('loading')
  const loadReasons = useCallback(async () => {
    setReasonsState('loading')
    try {
      setReasons(await fetchHoldReasons())
      setReasonsState('ready')
    } catch {
      setReasonsState('error')
    }
  }, [])

  const run = async (
    row: HoursSlotRow,
    call: () => Promise<{ error: PostgresLikeError | null }>,
    success: string,
  ) => {
    setBusyCardId(row.card_id)
    setSaveError(null)
    const result = await call()
    setBusyCardId(null)
    if (result.error) {
      fail(result.error)
      return
    }
    toast({ title: success, tone: 'success' })
    refresh()
  }
  const code = (row: HoursSlotRow) => row.equipment_code ?? '—'
  const onAction = async (action: HoursAction, row: HoursSlotRow) => {
    if (action === 'submit') {
      if (row.month_id && row.status === 'draft')
        await run(
          row,
          () => submitCardMonths([row.month_id!]),
          t('opsHubSubmitted').replace('{units}', rentalUnitsWords(1, lang)),
        )
      return
    }
    if (action === 'approve' && row.month_id)
      return run(
        row,
        () => approveCardMonths([row.month_id!]),
        t('opsHubApproved').replace('{units}', rentalUnitsWords(1, lang)),
      )
    if (action === 'release')
      return run(
        row,
        () => releaseCardMonthHold({ cardId: row.card_id, month }),
        t('opsHubReleased').replace('{code}', code(row)),
      )
    if (action === 'return') {
      setReturnRow(row)
      return
    }
    if (action === 'return_foreman') {
      setForemanReturnError(null)
      setForemanReturnRow(row)
      return
    }
    if (action === 'hold') {
      setHoldError(null)
      setHoldRow(row)
      if (reasonsState !== 'ready') loadReasons()
    }
  }

  const confirmHold = async (input: {
    reasonId: string
    note: string | null
  }) => {
    if (!holdRow) return
    setHoldSaving(true)
    setHoldError(null)
    const result = await holdCardMonth({
      cardId: holdRow.card_id,
      month,
      reasonId: input.reasonId,
      note: input.note,
    })
    setHoldSaving(false)
    if (result.error) {
      setHoldError(hoursHubErrorMessage(result.error))
      return
    }
    toast({
      title: t('opsHubHeld').replace('{code}', code(holdRow)),
      tone: 'success',
    })
    setHoldRow(null)
    refresh()
  }
  // 0251: «ارجاع للفورمان» with its reason.
  const [foremanReturnRow, setForemanReturnRow] = useState<HoursSlotRow | null>(null)
  const [foremanReturnSaving, setForemanReturnSaving] = useState(false)
  const [foremanReturnError, setForemanReturnError] = useState<string | null>(null)
  const confirmForemanReturn = async (reason: string) => {
    const row = foremanReturnRow
    if (!row?.month_id) return
    setForemanReturnSaving(true)
    setForemanReturnError(null)
    const result = await returnCardMonthsToForeman([row.month_id], reason)
    setForemanReturnSaving(false)
    if (result.error) {
      setForemanReturnError(
        t(
          result.error.message?.includes('card_month_not_from_foreman')
            ? 'foremanReturnNotFromForeman'
            : 'foremanReturnError',
        ),
      )
      return
    }
    toast({
      title: t('foremanReturnDone').replace('{code}', code(row)),
      tone: 'success',
    })
    setForemanReturnRow(null)
    refresh()
  }
  const confirmReturn = async () => {
    const bulk = returnBulk
    const ids = bulk ?? (returnRow?.month_id ? [returnRow.month_id] : [])
    if (!ids.length) return
    setReturnSaving(true)
    if (bulk) setBulkBusy(true)
    const result = await returnCardMonths(ids)
    setReturnSaving(false)
    setBulkBusy(false)
    setReturnRow(null)
    setReturnBulk(null)
    if (result.error) {
      fail(result.error)
      return
    }
    toast({
      title: t('opsHubReturned').replace(
        '{units}',
        rentalUnitsWords(ids.length, lang, 'nominative'),
      ),
      tone: 'success',
    })
    if (bulk) setSelection(new Set())
    refresh()
  }

  // --- «تصدير» (owner 2026-12-16, «تصدير اكسل للساعات»): the approved
  // export dialog, Excel only, one row per unit. On = the chosen project's
  // units under the state chip; off («كل السجلات») = every project of the
  // month, read project by project with the page's own reader; «المحدد
  // فقط» with ticked units. Every read throws on failure: no short file.
  const [exportOpen, setExportOpen] = useState(false)
  const exportColumnsWith = useCallback(
    (
      found: ReadonlyMap<string, HoursMonthInvoice>,
      allowanceMap: ReadonlyMap<string, MonthAllowance[]>,
    ) =>
      operationsHoursExportColumns(t, lang, {
        monthText: (key) => monthLabel(key as MonthKey, lang),
        ownerOf: (row) =>
          row.equipment_lessor_name?.trim() ||
          (row.equipment_ownership_status
            ? t(ownershipBadge(row.equipment_ownership_status).key)
            : ''),
        rateUnitText: (unit) => t(SALE_RATE_UNIT_LABEL_KEYS[unit]),
        invoiceNumberOf: (row) =>
          row.month_id ? (found.get(row.month_id)?.number ?? null) : null,
        // 0296: «البدل» and its details, only when a month of the file has
        // one (the file stays as it was otherwise, and before 0296).
        allowancesOf: allowanceMap.size
          ? (row) =>
              allowanceMap.get(allowanceKey(row.card_id, row.month)) ?? null
          : undefined,
      }),
    [t, lang],
  )
  const exportColumns = useMemo(
    () => exportColumnsWith(invoices, allowances),
    [exportColumnsWith, invoices, allowances],
  )
  const visibleRows = useMemo(
    () => rows.filter((row) => slotMatchesState(row, stateChoice)),
    [rows, stateChoice],
  )
  const countExportRows = useCallback(
    async (scope: ExportScope) =>
      scope === 'current'
        ? visibleRows.length
        : hub.reduce((sum, row) => sum + toNumber(row.units), 0),
    [visibleRows, hub],
  )
  const collectExportRows = useCallback(
    async (
      scope: ExportScope,
      maxRows: number,
    ): Promise<ExportCollected<HoursExportRow>> => {
      if (scope === 'current') {
        const written = visibleRows.slice(0, maxRows)
        return {
          rows: written,
          columns: exportColumns,
          total: visibleRows.length,
          capped: visibleRows.length > maxRows,
        }
      }
      const all: HoursSlotRow[] = []
      const projects = orderHubRows(hub)
      for (let i = 0; i < projects.length; i += EXPORT_PROJECTS_AT_ONCE) {
        const batch = await Promise.all(
          projects
            .slice(i, i + EXPORT_PROJECTS_AT_ONCE)
            .map((project) =>
              fetchHoursSlots({
                companyId: project.company_id,
                projectId: project.project_id,
                month,
                sort,
                direction,
              }),
            ),
        )
        for (const slots of batch) all.push(...slots)
      }
      const written = all.slice(0, maxRows)
      const ids = written
        .filter((row) => row.display_status === 'invoiced' && row.month_id)
        .map((row) => row.month_id!)
      const found = new Map<string, HoursMonthInvoice>()
      for (let i = 0; i < ids.length; i += EXPORT_INVOICES_CHUNK)
        for (const [id, invoice] of await fetchHoursMonthInvoices(
          ids.slice(i, i + EXPORT_INVOICES_CHUNK),
        ))
          found.set(id, invoice)
      // 0296: every month's allowances, read like the page's (none before 0296).
      const allowanceRead = await fetchMonthAllowances(
        written.map((row) => row.card_id),
        [monthStartOf(month)],
      )
      return {
        rows: written,
        columns: exportColumnsWith(found, groupAllowances(allowanceRead.rows)),
        total: all.length,
        capped: all.length > maxRows,
      }
    },
    [visibleRows, exportColumns, exportColumnsWith, hub, month, sort, direction],
  )
  const exportProjectName = selectedRow
    ? localizedName(lang, selectedRow.project_name_ar, selectedRow.project_name_en)
    : ''
  // 40 px on a phone like the chips and «فرز» beside it, 28 px from md.
  const exportButton = (
    <Button
      size="sm"
      variant="outline"
      className="max-md:h-10"
      icon={<Download size={14} aria-hidden="true" />}
      onClick={() => setExportOpen(true)}
    >
      {t('exportButton')}
    </Button>
  )

  const figures = hubState === 'ready' ? hubFigures(hub) : null
  const companyName = selectedRow
    ? localizedName(
        lang,
        selectedRow.company_name_ar,
        selectedRow.company_name_en,
      )
    : localizedName(lang, rows[0]?.company_name_ar, rows[0]?.company_name_en)
  const projectName = selectedRow
    ? localizedName(
        lang,
        selectedRow.project_name_ar,
        selectedRow.project_name_en,
      )
    : localizedName(lang, rows[0]?.project_name_ar, rows[0]?.project_name_en)
  const projectNameEn =
    (selectedRow ? selectedRow.project_name_en : rows[0]?.project_name_en) ??
    null

  const panel = !selected ? (
    hubState === 'loading' ? (
      <HoursProjectPanelSkeleton />
    ) : (
      <EmptyState
        icon={<CalendarDays size={24} aria-hidden="true" />}
        title={t('opsHubPickProject')}
        description={t('opsHubPickProjectDesc')}
        className="rounded-xl border p-8"
      />
    )
  ) : rowsState === 'error' ? (
    <ErrorState
      description={t('opsHubRowsLoadError')}
      onRetry={() => loadRows()}
    />
  ) : (
    <HoursProjectPanel
      companyName={companyName}
      projectName={projectName}
      projectNameEn={projectNameEn}
      month={month}
      rows={rows}
      loading={rowsState === 'loading' || rowsState === 'idle'}
      standardHours={standardText}
      onStandardHours={(value) => {
        setSaveError(null)
        setStandardDraft(value)
      }}
      standardInvalid={standardInvalid}
      standardValue={standardValue}
      canManage={canManage}
      canApprove={canApprove}
      draftOf={draftOf}
      onDraft={setDraft}
      isDirty={rowChanged}
      isInvalid={(row) =>
        Boolean(drafts[row.slot_id]) &&
        slotDraftInvalid(row, drafts[row.slot_id])
      }
      busyCardId={busyCardId}
      onAction={onAction}
      changedCount={changed.length}
      canSave={dirty && invalidRows.length === 0}
      saving={saving}
      onSave={() => save()}
      onSaveNext={ordered.length > 1 ? saveNext : null}
      writtenDue={writtenDue}
      highlightCardId={highlight}
      exportAction={exportButton}
      stateFilter={{
        value: stateChoice,
        onChange: (value: HoursStateFilter | null) =>
          setParams({ [PARAM_STATE]: value }),
      }}
      sortControl={{
        sort,
        direction,
        onSort: (next: HoursSort, nextDirection: HoursSortDirection) => {
          const values = hoursSortParams(sort, next, nextDirection)
          setParams({ [PARAM_SORT]: values.sort, [PARAM_DIR]: values.dir })
        },
        loading: sorting,
        // While the page saves the sort waits (the save re-reads the units).
        disabled: saving || bulkBusy,
      }}
      invoiceOf={(row) =>
        row.month_id ? (invoices.get(row.month_id) ?? null) : null
      }
      foremanOf={(row) =>
        row.month_id ? (foremanMarks.get(row.month_id) ?? null) : null
      }
      allowancesOf={allowancesOf}
      onAllowance={canManage ? openAllowance : null}
      onLinkContract={
        canInvoice
          ? (row) => {
              const card = linkableOf(row)
              if (!card) return
              linkingBulk.current = false
              setLinking([card])
            }
          : null
      }
      invoiceHrefOf={(row) =>
        slotInvoiceable(row, canInvoice) ? invoiceHrefFor([row.month_id!]) : null
      }
      selection={
        canManage || canApprove || canInvoice
          ? {
              selected: selection,
              onToggle: toggleUnit,
              onToggleAll: toggleAll,
              onClear: () => setSelection(new Set()),
              submitCount: canManage ? submitIds.length : null,
              approveCount: canApprove ? approveIds.length : null,
              returnCount: canApprove ? returnIds.length : null,
              onSubmit: bulkSubmit,
              onApprove: bulkApprove,
              onReturn: () => {
                if (returnIds.length) setReturnBulk(returnIds)
              },
              invoiceCount: canInvoice ? invoiceIds.length : null,
              invoiceHref: invoiceHrefFor(invoiceIds),
              linkCount: canInvoice ? linkIds.length : null,
              onLink: bulkLink,
              busy: bulkBusy,
            }
          : null
      }
      notices={
        <>
          {sortFailed && (
            <Notice
              tone="danger"
              size="compact"
              action={
                <Button
                  size="sm"
                  variant="outline"
                  className="max-md:h-10"
                  icon={<RefreshCw size={14} aria-hidden="true" />}
                  onClick={() => {
                    const again = hoursSortParams(
                      sortFailed.sort,
                      sortFailed.sort,
                      sortFailed.direction,
                    )
                    setParams({ [PARAM_SORT]: again.sort, [PARAM_DIR]: again.dir })
                  }}
                >
                  {t('retry')}
                </Button>
              }
            >
              {t('opsHubRowsLoadError')}
            </Notice>
          )}
          {saveError && (
            <Notice tone="danger" size="compact">
              {saveError}
            </Notice>
          )}
          {invalidRows.length > 0 && (
            <Notice tone="warning" size="compact">
              {t('cardMonthInvalidRows').replace(
                '{units}',
                invalidRows.map((row) => row.equipment_code ?? '—').join('، '),
              )}
            </Notice>
          )}
        </>
      }
    />
  )

  return (
    // From `lg` the page itself never scrolls (owner 2026-12-08, «ما ابغى
    // يكون لها scroll، فقط scroll لقائمة الشركات والمشاريع و scroll
    // للمعدات»): the hub is as tall as the window under the app header
    // (h-16) inside the shell's `lg:p-8`, so 100dvh − 4rem − 2 × 2rem, and
    // only the projects list and the units scroll, each inside its card. A
    // very short window falls back to the page scroll (the minimum height).
    // Below `lg` (phones, tablets) the page scrolls as before.
    <div className="flex flex-col gap-3 lg:h-[calc(100dvh-8rem)] lg:min-h-[30rem]">
      {/* No description line, the month tabs and line on the title's row
          and one compact strip of figures: the two sections start high
          (owner 2026-12-07, «فضي مساحة فوق»). */}
      <PageHeader
        title={t('operationsTabHours')}
        actions={
          canView ? (
            <HoursMonthBar
              month={month}
              onMonth={selectMonth}
              earliestMonth={earliestMonth}
              units={figures?.units ?? null}
              projects={figures?.projects ?? null}
            />
          ) : undefined
        }
      />
      {!canView ? null : (
        <>
          {hubState === 'error' ? (
            <ErrorState
              description={t('opsHubLoadError')}
              onRetry={() => loadHub()}
            />
          ) : (
            <>
              <HoursFigures figures={figures} />
              {hubState === 'ready' && hub.length === 0 ? (
                <EmptyState
                  icon={<Truck size={24} aria-hidden="true" />}
                  title={t('opsHubNoProjects').replace(
                    '{month}',
                    monthLabel(month, lang),
                  )}
                  description={t('opsHubNoProjectsDesc')}
                  className="rounded-xl border p-8"
                />
              ) : (
                <>
                  <div className="min-[1380px]:hidden">
                    <HoursProjectPicker
                      rows={ordered}
                      loading={hubState !== 'ready'}
                      selectedKey={selectedKey}
                      onSelect={selectProject}
                      {...searchProps}
                    />
                  </div>
                  {/* The two cards take the height left under the figures;
                      each is at most that tall and scrolls inside (the
                      projects' groups, the panel's units). CSS only. */}
                  <div className="flex min-h-0 flex-1 flex-col gap-4 min-[1380px]:flex-row">
                    <div className="hidden w-[340px] shrink-0 min-[1380px]:flex min-[1380px]:min-h-0 min-[1380px]:flex-col">
                      <HoursProjectsList
                        rows={ordered}
                        loading={hubState === 'loading'}
                        selectedKey={selectedKey}
                        onSelect={selectProject}
                        {...searchProps}
                      />
                    </div>
                    <div className="min-h-0 min-w-0 flex-1">{panel}</div>
                  </div>
                </>
              )}
            </>
          )}
        </>
      )}

      {canView && selected && (
        <ExportDialog<HoursExportRow>
          open={exportOpen}
          onOpenChange={setExportOpen}
          listId="operations-hours"
          title={t('operationsTabHours')}
          fileName={`${OPERATIONS_HOURS_EXPORT_FILE_NAME} ${month}${
            exportProjectName ? ` ${exportProjectName}` : ''
          }`}
          columns={exportColumns}
          // The dialog's scope switch: on = the chosen project (named as
          // the narrowing term) under the chip, off = «كل السجلات», every
          // project of the month.
          contextLabel={t('opsHoursExportContext').replace(
            '{month}',
            monthLabel(month, lang),
          )}
          search={exportProjectName}
          activeFilters={stateChoice ? 1 : 0}
          countRows={countExportRows}
          collectRows={collectExportRows}
          fileTypes={EXCEL_ONLY}
          selectedOnly={
            selection.size > 0
              ? {
                  count: selection.size,
                  collectRows: async (maxRows) => {
                    const chosen = rows.filter((row) =>
                      selection.has(row.card_id),
                    )
                    return {
                      rows: chosen.slice(0, maxRows),
                      columns: exportColumns,
                      total: chosen.length,
                      capped: chosen.length > maxRows,
                    }
                  },
                }
              : undefined
          }
        />
      )}
      {canInvoice && linking && linking.length > 0 && (
        <LinkCardsToContractDialog
          open
          onOpenChange={(next) => {
            if (!next) setLinking(null)
          }}
          cards={linking}
          onLinked={onLinked}
        />
      )}
      <HoursHoldDialog
        open={holdRow !== null}
        onOpenChange={(open) => {
          if (!open) setHoldRow(null)
        }}
        code={holdRow ? code(holdRow) : ''}
        reasons={reasons}
        reasonsState={reasonsState}
        onRetryReasons={loadReasons}
        saving={holdSaving}
        error={holdError}
        onConfirm={confirmHold}
      />
      <HoursAllowanceDialog
        open={allowanceEdit !== null}
        onOpenChange={(open) => {
          if (!open) setAllowanceEdit(null)
        }}
        code={allowanceEdit ? code(allowanceEdit.row) : ''}
        monthText={monthLabel(month, lang)}
        allowance={allowanceEdit?.allowance ?? null}
        saving={allowanceSaving}
        error={allowanceError}
        onSave={saveAllowance}
        onDelete={allowanceEdit?.allowance ? removeAllowance : null}
      />
      <ForemanReturnDialog
        open={foremanReturnRow !== null}
        onOpenChange={(open) => {
          if (!open) setForemanReturnRow(null)
        }}
        code={foremanReturnRow ? code(foremanReturnRow) : ''}
        saving={foremanReturnSaving}
        error={foremanReturnError}
        onConfirm={confirmForemanReturn}
      />
      <ConfirmDialog
        open={returnRow !== null || returnBulk !== null}
        onOpenChange={(open) => {
          if (!open) {
            setReturnRow(null)
            setReturnBulk(null)
          }
        }}
        title={
          returnBulk
            ? t('opsHubReturnManyTitle').replace(
                '{units}',
                rentalUnitsWords(returnBulk.length, lang),
              )
            : t('opsHubReturnTitle').replace(
                '{code}',
                returnRow ? code(returnRow) : '',
              )
        }
        description={t('opsHubReturnDesc')}
        confirmLabel={t('opsHubActReturn')}
        loading={returnSaving}
        onConfirm={confirmReturn}
      />
      {confirmDialog}
    </div>
  )
}
