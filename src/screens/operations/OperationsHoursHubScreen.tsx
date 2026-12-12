import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { CalendarDays, Truck } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { HoursFigures } from '@/components/operations/hours/HoursFigures'
import { HoursHoldDialog } from '@/components/operations/hours/HoursHoldDialog'
import { HoursMonthBar } from '@/components/operations/hours/HoursMonthBar'
import { HoursProjectPanel } from '@/components/operations/hours/HoursProjectPanel'
import {
  HoursProjectPicker,
  HoursProjectsList,
} from '@/components/operations/hours/HoursProjectsList'
import { HoursProjectPanelSkeleton } from '@/components/operations/hours/HoursSkeletons'
import { useHoursUnitSearch } from '@/components/operations/hours/useHoursUnitSearch'
import { presetMonthKeys } from '@/components/sales/CardMonthPicker'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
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
  bulkReturnIds,
  bulkSubmitIds,
  hoursHubErrorMessage,
  hubFigures,
  hubRowKey,
  initialDraft,
  isValidStandardHours,
  nextHubRow,
  orderHubRows,
  slotDraftInvalid,
  slotSaveItem,
  slotInvoiceable,
  slotSelectable,
  toNumber,
  unitMatchesByProject,
  type HoldReasonRow,
  type HoursAction,
  type HoursHubDraft,
  type HoursHubRow,
  type HoursSaveItem,
  type HoursSlotRow,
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
import type { PostgresLikeError } from '@/lib/formValidation'
import { rentalUnitsWords } from '@/lib/rentalContracts'
import {
  currentSaudiMonthKey,
  monthKeyOf,
  monthLabel,
  type MonthKey,
} from '@/lib/sales'
import { fetchEarliestCardDay } from '@/lib/salesData'
import { newSalesInvoiceHref } from '@/lib/salesInvoices'

/** The URL parameters of the selection (Back restores it). */
const PARAM_MONTH = 'month'
const PARAM_COMPANY = 'company'
const PARAM_PROJECT = 'project'
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
/** How long a unit found by the search stays marked. */
const HIGHLIGHT_MS = 2500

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
  const canManage = can('sales.manage')
  const canApprove = can('sales.approve')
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
  const [saveError, setSaveError] = useState<TranslationKey | null>(null)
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
  const loadRows = useCallback(
    async (quiet = false) => {
      const signal = startRowsRequest()
      if (!canView || !selected) {
        setRows([])
        setRowsState('idle')
        return
      }
      if (!quiet) setRowsState('loading')
      try {
        const slots = await fetchHoursSlots(
          { companyId, projectId, month },
          signal,
        )
        if (signal.aborted) return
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
        setDrafts({})
        setStandardDraft(null)
        setRowsState('ready')
      } catch {
        if (signal.aborted) return
        setRows([])
        setRowsState('error')
      }
    },
    [canView, selected, companyId, projectId, month, startRowsRequest],
  )
  useEffect(() => {
    setSaveError(null)
    loadRows()
  }, [loadRows])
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

  const itemOf = (row: HoursSlotRow): HoursSaveItem | null =>
    drafts[row.slot_id] ? slotSaveItem(row, drafts[row.slot_id]) : null
  const changed = rows
    .map((row) => ({ row, item: itemOf(row) }))
    .filter(
      (entry): entry is { row: HoursSlotRow; item: HoursSaveItem } =>
        entry.item !== null,
    )
  const invalidRows = rows.filter(
    (row) => drafts[row.slot_id] && slotDraftInvalid(row, drafts[row.slot_id]),
  )
  const changedCardIds = new Set(changed.map(({ row }) => row.card_id))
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
    })
  }
  const selectMonth = async (next: MonthKey) => {
    if (next === month) return
    if (!(await leaveOk())) return
    setParams({ [PARAM_MONTH]: next })
  }

  const fail = (error: PostgresLikeError | null) => {
    setSaveError(hoursHubErrorMessage(error))
  }

  /** «حفظ N»: the changed rows and the standard hours in ONE call. Since
   *  0229 what sales saves is ready for invoicing at once. */
  const save = async (): Promise<boolean> => {
    if (!canManage || !selected || standardInvalid || invalidRows.length)
      return false
    const items = changed.map(({ item }) => item)
    if (!items.length && !standardChanged) return true
    setSaving(true)
    setSaveError(null)
    const result = await saveHoursMonth({
      month,
      items,
      companyId,
      projectId,
      standardHours: standardChanged ? standardValue : null,
    })
    setSaving(false)
    if (result.error) {
      fail(result.error)
      return false
    }
    toast({
      title: items.length
        ? t('opsHoursSaved').replace(
            '{units}',
            rentalUnitsWords(result.data, lang),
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
      })
  }

  // --- The bulk actions of the selection.
  const bulkCan = { manage: canManage, approve: canApprove }
  const submitIds = bulkSubmitIds(rows, selection, changedCardIds, bulkCan)
  const approveIds = bulkApproveIds(rows, selection, changedCardIds, bulkCan)
  const returnIds = bulkReturnIds(rows, selection, bulkCan)
  const invoiceIds = bulkInvoiceIds(rows, selection, canManage)
  const toggleUnit = (row: HoursSlotRow, checked: boolean) =>
    setSelection((current) => {
      const next = new Set(current)
      if (checked && slotSelectable(row)) next.add(row.card_id)
      else next.delete(row.card_id)
      return next
    })
  const toggleAll = (checked: boolean) =>
    setSelection(
      checked
        ? new Set(rows.filter(slotSelectable).map((row) => row.card_id))
        : new Set(),
    )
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
      isDirty={(row) => itemOf(row) !== null}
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
      invoiceOf={(row) =>
        row.month_id ? (invoices.get(row.month_id) ?? null) : null
      }
      invoiceHrefOf={(row) =>
        slotInvoiceable(row, canManage) ? invoiceHrefFor([row.month_id!]) : null
      }
      selection={
        canManage || canApprove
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
              invoiceCount: canManage ? invoiceIds.length : null,
              invoiceHref: invoiceHrefFor(invoiceIds),
              busy: bulkBusy,
            }
          : null
      }
      notices={
        <>
          {saveError && (
            <Notice tone="danger" size="compact">
              {t(saveError)}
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
