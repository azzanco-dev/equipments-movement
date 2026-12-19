import { useCallback, useEffect, useMemo, useState, type KeyboardEvent } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { Check, Info, MessageSquareText, Pencil, Send, Truck } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { HoursMonthBar } from '@/components/operations/hours/HoursMonthBar'
import { presetMonthKeys } from '@/components/sales/CardMonthPicker'
import { CompanyNumberChip, PlateOrChassis } from '@/components/sales/UnitIdentityCell'
import { DataListPagination } from '@/components/data-list/DataListPagination'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Popover,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
  SearchInput,
  Select,
  Skeleton,
  Tabs,
  TabsList,
  TabsTrigger,
  Textarea,
  ToastProvider,
  cn,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import {
  FOREMAN_HOURS_PAGE_SIZE,
  FOREMAN_STATUSES,
  FOREMAN_STATUS_LABEL,
  FOREMAN_STATUS_TONE,
  foremanDraftProblem,
  foremanFilterLists,
  foremanHoursErrorMessage,
  foremanInitialDraft,
  foremanRowDirty,
  foremanRowLocked,
  foremanSalesChangedFrom,
  foremanSaveItem,
  foremanTakesDays,
  type ForemanDraft,
  type ForemanHoursCounts,
  type ForemanHoursOption,
  type ForemanHoursRow,
  type ForemanSaveItem,
  type ForemanStatus,
} from '@/lib/foremanHours'
import {
  fetchForemanHoursCounts,
  fetchForemanHoursOptions,
  fetchForemanHoursUnits,
  saveForemanHours,
} from '@/lib/foremanHoursData'
import { displayCompanyNumber } from '@/lib/companyNumber'
import { caretAtEdge, caretEdgeFor, gridMove, isGridKey } from '@/lib/hoursGridNav'
import { localizedName } from '@/lib/localizedName'
import { HOURS_NOTE_MAX, slotVisitMarks } from '@/lib/operationsHours'
import { currentSaudiMonthKey, shiftMonth, type MonthKey } from '@/lib/sales'
import { saudiDateKey } from '@/lib/saudiTime'

const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/
const ALL = 'all'

/**
 * Arrows between the figure fields (owner 2026-12-19, «خلي التنقل بين الحقول
 * بالاسهم, يمين يسار فوق تحت»). One handler on the list that holds the
 * fields (the cards of a phone, the table), reading the cells from the
 * `data-hours-row` / `data-hours-col` of the inputs: Up / Down go to the same
 * figure of the previous / next open row, Right / Left to the neighbour on
 * that side in the same row (the page's direction decides which column that
 * is). A horizontal arrow keeps moving the caret until it is at the edge of
 * the text, and a vertical one never changes the number. A locked or busy
 * field is passed over; the note (a popover, not a field) is not in the grid.
 */
function onHoursGridKeyDown(event: KeyboardEvent<HTMLElement>) {
  const input = event.target
  if (!(input instanceof HTMLInputElement) || input.dataset.hoursRow === undefined) return
  if (!isGridKey(event.key)) return
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
  const grid = event.currentTarget
  const cells = new Map<string, HTMLInputElement>()
  let rowCount = 0
  let colCount = 0
  grid.querySelectorAll<HTMLInputElement>('input[data-hours-row]').forEach((el) => {
    const row = Number(el.dataset.hoursRow)
    const col = Number(el.dataset.hoursCol)
    cells.set(`${row}:${col}`, el)
    rowCount = Math.max(rowCount, row + 1)
    colCount = Math.max(colCount, col + 1)
  })
  const key = event.key
  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const edge = caretEdgeFor(key, getComputedStyle(input).direction === 'rtl')
    const caret = { start: input.selectionStart, end: input.selectionEnd, length: input.value.length }
    if (!caretAtEdge(caret, edge)) return
  }
  const target = gridMove({
    from: { row: Number(input.dataset.hoursRow), col: Number(input.dataset.hoursCol) },
    key,
    rowCount,
    colCount,
    rtl: getComputedStyle(grid).direction === 'rtl',
    isEnabled: ({ row, col }) => {
      const el = cells.get(`${row}:${col}`)
      return Boolean(el && !el.disabled && !el.readOnly)
    },
  })
  // Up / Down never reach the number, even at the first or last row.
  if (key === 'ArrowUp' || key === 'ArrowDown' || target) event.preventDefault()
  const next = target && cells.get(`${target.row}:${target.col}`)
  if (!next) return
  next.focus()
  next.select()
}

/**
 * «ساعات التشغيل» of the foreman (migration 0251; the approved Figma section
 * «2ب · ساعات التشغيل للفورمان», owner «معتمد» 2026-12-16): every unit of the
 * projects assigned to him in ONE list — the month, a search, the company and
 * project filters (his assigned ones only), the state chips with their
 * counts, the basic and the additional figure of each unit (always open,
 * hours or days by its price unit), a note, and one «ارسال للمراجعة» that
 * saves and sends. Cards on a phone, a table from `md`. No price and no due.
 * A month sales returned shows its reason (a «!» before the badge on the
 * table, inside the card on a phone); an approved month is closed. Gated by
 * hours.foreman_entry (fail closed); the database checks every rule again.
 */
export function ForemanHoursScreen() {
  return (
    <ToastProvider>
      <ForemanHours />
    </ToastProvider>
  )
}

function ForemanHours() {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const allowed = can('hours.foreman_entry')
  const toast = useToast()
  const pathname = usePathname()
  const params = useSearchParams()

  const currentMonth = currentSaudiMonthKey()
  const presets = useMemo(() => presetMonthKeys(currentMonth), [currentMonth])
  const monthParam = params.get('month') ?? ''
  // The previous month by default, as the sales hours page: the month whose
  // hours arrive now.
  const month: MonthKey = MONTH_KEY.test(monthParam) ? monthParam : presets[1]
  const companyId = params.get('company') || null
  const projectId = params.get('project') || null
  const statusParam = params.get('status')
  const status: ForemanStatus | null = FOREMAN_STATUSES.includes(statusParam as ForemanStatus)
    ? (statusParam as ForemanStatus)
    : null
  const page = Math.max(1, Number(params.get('page')) || 1)
  const pageSizeParam = Number(params.get('size'))
  const pageSize = pageSizeParam > 0 ? pageSizeParam : FOREMAN_HOURS_PAGE_SIZE
  const [query, setQuery] = useState(params.get('q') ?? '')
  const [search, setSearch] = useState(query)

  const setParams = useCallback(
    (values: Record<string, string | null>) => {
      const next = new URLSearchParams(
        [...params.entries()].filter(([key]) => !(key in values)),
      )
      for (const [key, value] of Object.entries(values))
        if (value !== null && value !== '') next.set(key, value)
      const q = next.toString()
      if (q !== params.toString())
        window.history.replaceState(null, '', q ? `${pathname}?${q}` : pathname)
    },
    [params, pathname],
  )

  // The search waits 300 ms, then returns to the first page.
  useEffect(() => {
    const id = window.setTimeout(() => {
      setSearch(query)
      setParams({ q: query.trim() || null, page: null })
    }, 300)
    return () => window.clearTimeout(id)
  }, [query, setParams])

  // --- The filters' options: his assigned pairs with units in the month.
  const [options, setOptions] = useState<ForemanHoursOption[]>([])
  const startOptions = useListRequest()
  useEffect(() => {
    const signal = startOptions()
    if (!allowed) return
    fetchForemanHoursOptions(month, signal)
      .then((rows) => {
        if (!signal.aborted) setOptions(rows)
      })
      .catch(() => {
        if (!signal.aborted) setOptions([])
      })
  }, [allowed, month, startOptions])
  const lists = useMemo(() => foremanFilterLists(options, companyId), [options, companyId])

  // --- The page of units and the chips' counts.
  const [rows, setRows] = useState<ForemanHoursRow[]>([])
  const [total, setTotal] = useState(0)
  const [counts, setCounts] = useState<ForemanHoursCounts | null>(null)
  const [state, setState] = useState<'loading' | 'error' | 'ready'>('loading')
  const [drafts, setDrafts] = useState<Record<string, ForemanDraft>>({})
  const startRows = useListRequest()
  const load = useCallback(
    async (quiet = false) => {
      const signal = startRows()
      if (!allowed) return
      if (!quiet) setState('loading')
      try {
        const filter = { month, companyId, projectId, search }
        const [pageRows, chipCounts] = await Promise.all([
          fetchForemanHoursUnits({ ...filter, status, page, pageSize }, signal),
          fetchForemanHoursCounts(filter, signal),
        ])
        if (signal.aborted) return
        setRows(pageRows.rows)
        setTotal(pageRows.total)
        setCounts(chipCounts)
        setDrafts(Object.fromEntries(pageRows.rows.map((row) => [row.card_id, foremanInitialDraft(row)])))
        setState('ready')
      } catch {
        if (signal.aborted) return
        setState('error')
      }
    },
    [allowed, month, companyId, projectId, search, status, page, pageSize, startRows],
  )
  useEffect(() => {
    load()
  }, [load])

  const setDraft = (cardId: string, patch: Partial<ForemanDraft>) =>
    setDrafts((current) => ({ ...current, [cardId]: { ...current[cardId], ...patch } }))

  const items = useMemo(
    () =>
      rows
        .map((row) => (drafts[row.card_id] ? foremanSaveItem(row, drafts[row.card_id]) : null))
        .filter((item): item is ForemanSaveItem => item !== null),
    [rows, drafts],
  )
  const invalid = rows.some(
    (row) =>
      drafts[row.card_id] &&
      foremanRowDirty(row, drafts[row.card_id]) &&
      foremanDraftProblem(row, drafts[row.card_id]) !== null &&
      foremanDraftProblem(row, drafts[row.card_id]) !== 'basic_required',
  )

  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<string | null>(null)
  const send = async () => {
    if (!items.length || saving) return
    setSaving(true)
    setSaveError(null)
    const result = await saveForemanHours(month, items)
    setSaving(false)
    if (result.error) {
      const { key, code } = foremanHoursErrorMessage(result.error)
      setSaveError(t(key).replace('{code}', code ?? ''))
      return
    }
    toast({ tone: 'success', title: t('foremanHoursSent').replace('{count}', String(result.data ?? items.length)) })
    load(true)
  }

  const selectMonth = (next: MonthKey) =>
    setParams({ month: next, company: null, project: null, page: null })
  const chips: (ForemanStatus | typeof ALL)[] = [ALL, 'pending', 'returned', 'review', 'approved']
  const chipCount = (key: ForemanStatus | typeof ALL) =>
    counts ? (key === ALL ? counts.total : counts[key]) : null

  if (!allowed)
    return (
      <div className="flex flex-col gap-4">
        <PageHeader title={t('operationsTabHours')} />
        <EmptyState title={t('foremanHoursNotAllowed')} />
      </div>
    )

  const noUnitsAtAll = state === 'ready' && counts?.total === 0 && !search && !companyId && !projectId

  return (
    <div className="flex flex-col gap-4 pb-28 md:pb-0">
      <PageHeader title={t('operationsTabHours')} description={t('foremanHoursDescription')} />
      <HoursMonthBar
        month={month}
        onMonth={selectMonth}
        earliestMonth={shiftMonth(currentMonth, -12)}
        units={null}
        projects={null}
      />
      <div className="flex flex-col gap-2 md:flex-row md:items-center">
        <SearchInput
          value={query}
          onValueChange={setQuery}
          placeholder={t('foremanHoursSearch')}
          aria-label={t('foremanHoursSearch')}
          className="md:w-[380px]"
        />
        <div className="grid grid-cols-2 gap-2 md:flex">
          <Select
            aria-label={t('companies')}
            className="md:w-[220px]"
            value={companyId ?? ALL}
            onValueChange={(next) =>
              setParams({ company: next === ALL ? null : next, project: null, page: null })
            }
            options={[
              { value: ALL, label: t('foremanHoursAllCompanies') },
              ...lists.companies.map((c) => ({ value: c.id, label: localizedName(lang, c.nameAr, c.nameEn) })),
            ]}
          />
          <Select
            aria-label={t('projects')}
            className="md:w-[220px]"
            value={projectId ?? ALL}
            onValueChange={(next) => setParams({ project: next === ALL ? null : next, page: null })}
            options={[
              { value: ALL, label: t('foremanHoursAllProjects') },
              ...lists.projects.map((p) => ({ value: p.id, label: localizedName(lang, p.nameAr, p.nameEn) })),
            ]}
          />
        </div>
      </div>
      <Tabs
        value={status ?? ALL}
        onValueChange={(next) => setParams({ status: next === ALL ? null : next, page: null })}
        className="max-w-full"
      >
        <TabsList variant="chips" aria-label={t('foremanHoursStatusFilter')} className="flex-wrap">
          {chips.map((key) => {
            const tone = key === ALL ? 'neutral' : FOREMAN_STATUS_TONE[key]
            const active = (status ?? ALL) === key
            return (
              <TabsTrigger
                key={key}
                value={key}
                className={cn(
                  'bg-bg text-fg hover:bg-surface-hover data-[state=active]:font-semibold max-md:group-data-[variant=chips]/tabs:h-10',
                  CHIP_ACTIVE[tone],
                )}
              >
                {active ? (
                  <Check size={14} aria-hidden="true" />
                ) : (
                  <span aria-hidden="true" className={cn('size-2 rounded-full', CHIP_DOT[tone])} />
                )}
                {key === ALL ? t('all') : t(FOREMAN_STATUS_LABEL[key])}
                {chipCount(key) !== null && (
                  <span className="text-xs tabular-nums opacity-70">{chipCount(key)}</span>
                )}
              </TabsTrigger>
            )
          })}
        </TabsList>
      </Tabs>

      {state === 'error' ? (
        <ErrorState description={t('foremanHoursLoadError')} onRetry={() => load()} />
      ) : state === 'loading' ? (
        <div className="flex flex-col gap-2">
          {[0, 1, 2, 3].map((k) => (
            <Skeleton key={k} className="h-24 w-full" />
          ))}
        </div>
      ) : noUnitsAtAll ? (
        <EmptyState
          icon={<Truck size={28} />}
          title={t('foremanHoursNoUnits')}
          description={t('foremanHoursNoUnitsHint')}
        />
      ) : rows.length === 0 ? (
        <EmptyState title={t('noResults')} />
      ) : (
        <>
          {/* Phone: one card per unit. */}
          <div className="flex flex-col gap-3 xl:hidden" onKeyDown={onHoursGridKeyDown}>
            {rows.map((row, index) => (
              <ForemanUnitCard
                key={row.card_id}
                row={row}
                index={index}
                month={month}
                draft={drafts[row.card_id] ?? foremanInitialDraft(row)}
                onDraft={(patch) => setDraft(row.card_id, patch)}
                busy={saving}
              />
            ))}
          </div>
          {/* From md: the table. */}
          <Card padded={false} className="hidden overflow-hidden xl:block">
            <ForemanUnitsTable
              rows={rows}
              month={month}
              drafts={drafts}
              onDraft={setDraft}
              busy={saving}
            />
          </Card>
          <DataListPagination
            page={page}
            pageSize={pageSize}
            total={total}
            onPage={(next) => setParams({ page: next > 1 ? String(next) : null })}
            onPageSize={(size) =>
              setParams({ size: size === FOREMAN_HOURS_PAGE_SIZE ? null : String(size), page: null })
            }
          />
        </>
      )}

      {/* The send bar floats (owner 2026-12-19, «خلي زر الحفظ يكون float مو
          شرط تحت اخر شي»): fixed to the bottom of a phone, a card sticking to
          the bottom of the window from md, in view while the page scrolls and
          resting under the last row at the end (nothing is covered). */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-border bg-bg p-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] md:sticky md:bottom-3 md:rounded-xl md:border md:p-4 md:shadow-card">
        {saveError && <p role="alert" className="mb-2 text-sm text-danger">{saveError}</p>}
        <div className="flex flex-col gap-2 md:flex-row md:items-center md:justify-between">
          <p className="text-sm text-muted">
            {t('foremanHoursReadyToSend')}{' '}
            <span className="font-semibold tabular-nums text-fg">{items.length}</span>
          </p>
          <Button
            variant="primary"
            className="h-11 w-full md:h-9 md:w-auto"
            disabled={!items.length || invalid || saving}
            loading={saving}
            onClick={send}
          >
            <Send size={15} aria-hidden="true" />
            {t('foremanHoursSend').replace('{count}', String(items.length))}
          </Button>
        </div>
        {invalid && <p className="mt-2 text-xs text-danger">{t('foremanHoursFixFigures')}</p>}
      </div>
    </div>
  )
}

const CHIP_ACTIVE: Record<string, string> = {
  neutral: 'data-[state=active]:border-fg data-[state=active]:bg-surface-hover data-[state=active]:text-fg',
  warning: 'data-[state=active]:border-warning data-[state=active]:bg-warning-soft data-[state=active]:text-warning',
  info: 'data-[state=active]:border-info data-[state=active]:bg-info-soft data-[state=active]:text-info',
  success: 'data-[state=active]:border-success data-[state=active]:bg-success-soft data-[state=active]:text-success',
  danger: 'data-[state=active]:border-danger data-[state=active]:bg-danger-soft data-[state=active]:text-danger',
}
const CHIP_DOT: Record<string, string> = {
  neutral: 'bg-muted',
  warning: 'bg-warning',
  info: 'bg-info',
  success: 'bg-success',
  danger: 'bg-danger',
}

// --- Pieces of a row -------------------------------------------------------------

function useRowFacts(row: ForemanHoursRow, month: MonthKey) {
  const { t, lang } = useI18n()
  const marks = slotVisitMarks(
    row.entry_at ? saudiDateKey(row.entry_at) : null,
    row.exit_at ? saudiDateKey(row.exit_at) : null,
    month,
  )
  return {
    project: localizedName(lang, row.project_name_ar, row.project_name_en),
    company: localizedName(lang, row.company_name_ar, row.company_name_en),
    entered: marks.entered ? t('opsHubEntered').replace('{date}', marks.entered) : null,
    exited: marks.exited ? t('opsHubExited').replace('{date}', marks.exited.date) : null,
    unitWord: t(foremanTakesDays(row) ? 'foremanHoursUnitDays' : 'foremanHoursUnitHours'),
  }
}

function StatusBadge({ row }: { row: ForemanHoursRow }) {
  const { t } = useI18n()
  return (
    <Badge tone={FOREMAN_STATUS_TONE[row.foreman_status]} size="sm">
      {t(FOREMAN_STATUS_LABEL[row.foreman_status])}
    </Badge>
  )
}

/** The «!» before «راجعة للتعديل»: a press shows the reason (owner
 *  2026-12-16, «راجعة للتعديل قبلها علامة تعجب, يضغط عليها ويطلع له السبب»). */
function ReturnReasonMark({ reason, code }: { reason: string; code: string }) {
  const { t } = useI18n()
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label={t('foremanHoursReturnReasonOf').replace('{code}', code)}
          className="inline-flex size-5 shrink-0 items-center justify-center rounded-full border border-warning bg-warning-soft text-[11px] font-bold leading-none text-warning focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        >
          !
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 max-w-[calc(100vw-1rem)] p-3 text-sm">
        <p className="text-xs font-medium text-muted">{t('foremanHoursReturnReason')}</p>
        <p className="mt-1 text-fg">{reason}</p>
      </PopoverContent>
    </Popover>
  )
}

function FigureInput({
  value,
  onChange,
  label,
  disabled,
  invalid,
  row,
  col,
}: {
  value: string
  onChange: (value: string) => void
  label: string
  disabled: boolean
  invalid: boolean
  /** The cell in the arrow-key grid: the unit's index, 0 basic / 1 extra. */
  row: number
  col: number
}) {
  return (
    <Input
      data-hours-row={row}
      data-hours-col={col}
      inputMode="decimal"
      dir="ltr"
      aria-label={label}
      value={value}
      placeholder="0"
      disabled={disabled}
      invalid={invalid}
      onChange={(event) => onChange(event.target.value)}
      className="text-start tabular-nums"
    />
  )
}

function NoteControl({
  row,
  draft,
  onDraft,
  disabled,
}: {
  row: ForemanHoursRow
  draft: ForemanDraft
  onDraft: (patch: Partial<ForemanDraft>) => void
  disabled: boolean
}) {
  const { t } = useI18n()
  const note = draft.note.trim()
  // The editor types into its own text (owner 2026-12-17, «لما اكتب الملاحظة
  // لاتخليها تنكتب real time في العمود, لين اسوي حفظ او تم»): the row keeps
  // its note until «تم»; «الغاء», Escape or a press outside drop the typing.
  const [open, setOpen] = useState(false)
  const [text, setText] = useState(draft.note)
  if (disabled)
    return note ? <span className="text-sm text-fg">{note}</span> : <span className="text-sm text-muted">—</span>
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        if (next) setText(draft.note)
        setOpen(next)
      }}
    >
      <PopoverTrigger asChild>
        {note ? (
          <button
            type="button"
            className="inline-flex max-w-full items-start gap-2 text-start text-sm text-fg hover:underline"
            aria-label={t('opsHubNoteButton').replace('{code}', row.equipment_code)}
          >
            <span className="min-w-0 break-words">{note}</span>
            <Pencil size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden="true" />
          </button>
        ) : (
          <Button variant="ghost" size="sm">
            <MessageSquareText size={14} aria-hidden="true" />
            {t('opsHubNoteAdd')}
          </Button>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 max-w-[calc(100vw-1rem)] flex-col gap-2 p-3">
        <label className="text-xs font-medium text-fg">
          {t('opsHubNoteLabel').replace('{code}', row.equipment_code)}
        </label>
        <Textarea
          rows={3}
          maxLength={HOURS_NOTE_MAX}
          value={text}
          onChange={(event) => setText(event.target.value)}
        />
        <div className="flex justify-end gap-2">
          <PopoverClose asChild>
            <Button size="sm" variant="outline">
              {t('cancel')}
            </Button>
          </PopoverClose>
          <Button
            size="sm"
            variant="primary"
            onClick={() => {
              onDraft({ note: text })
              setOpen(false)
            }}
          >
            {t('opsHubNoteDone')}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
}

function SalesChangedLine({ row }: { row: ForemanHoursRow }) {
  const { t } = useI18n()
  const from = foremanSalesChangedFrom(row)
  if (from === null) return null
  return (
    <p className="flex items-center gap-1.5 text-xs text-info">
      <Info size={13} aria-hidden="true" />
      {t('foremanHoursSalesChanged').replace('{from}', String(from))}
    </p>
  )
}

function rowInvalid(row: ForemanHoursRow, draft: ForemanDraft): { basic: boolean; extra: boolean } {
  const problem = foremanRowDirty(row, draft) ? foremanDraftProblem(row, draft) : null
  return {
    basic: problem === 'invalid_figure' || (problem === 'basic_required' && draft.extra.trim() !== ''),
    extra: problem === 'invalid_figure',
  }
}

// --- The phone card ------------------------------------------------------------

function ForemanUnitCard({
  row,
  index,
  month,
  draft,
  onDraft,
  busy,
}: {
  row: ForemanHoursRow
  index: number
  month: MonthKey
  draft: ForemanDraft
  onDraft: (patch: Partial<ForemanDraft>) => void
  busy: boolean
}) {
  const { t } = useI18n()
  const facts = useRowFacts(row, month)
  const locked = foremanRowLocked(row)
  const bad = rowInvalid(row, draft)
  return (
    <Card className="flex flex-col gap-3 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold" dir="ltr">{row.equipment_code}</span>
            {/* «ترقيم الشركة» and the plate or chassis (owner 2026-12-17,
                «في ساعات الفورمين نبغى تضيف ترقيم الشركة واللوحة او الشاصي»). */}
            <CompanyNumberChip value={row.contractor_equipment_code} />
            <PlateOrChassis
              plate={row.equipment_plate_number}
              chassis={row.equipment_chassis_number}
              className="text-xs text-muted"
            />
          </div>
          {row.equipment_type && <p className="text-xs text-muted">{row.equipment_type}</p>}
          <p className="text-xs text-muted">{facts.project} · {facts.company}</p>
          <p className="text-xs text-muted">{[facts.entered, facts.exited].filter(Boolean).join(' · ')}</p>
        </div>
        <StatusBadge row={row} />
      </div>
      {row.foreman_status === 'returned' && row.return_reason && (
        <p className="rounded-lg border border-warning bg-warning-soft px-3 py-2 text-xs text-warning">
          {t('foremanHoursReturnReasonLine').replace('{reason}', row.return_reason)}
        </p>
      )}
      <div className="grid grid-cols-2 gap-2.5">
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('opsHubHeadBasic')}</span>
          <FigureInput
            value={draft.basic}
            onChange={(basic) => onDraft({ basic })}
            label={`${t('opsHubHeadBasic')} ${row.equipment_code}`}
            disabled={locked || busy}
            invalid={bad.basic}
            row={index}
            col={0}
          />
          <span className="text-xs text-muted">{facts.unitWord}</span>
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">{t('opsHubHeadExtra')}</span>
          <FigureInput
            value={draft.extra}
            onChange={(extra) => onDraft({ extra })}
            label={`${t('opsHubHeadExtra')} ${row.equipment_code}`}
            disabled={locked || busy}
            invalid={bad.extra}
            row={index}
            col={1}
          />
          <span className="text-xs text-muted">{facts.unitWord}</span>
        </label>
      </div>
      <NoteControl row={row} draft={draft} onDraft={onDraft} disabled={locked || busy} />
      <SalesChangedLine row={row} />
    </Card>
  )
}

// --- The table (from md) ---------------------------------------------------------------

function ForemanUnitsTable({
  rows,
  month,
  drafts,
  onDraft,
  busy,
}: {
  rows: ForemanHoursRow[]
  month: MonthKey
  drafts: Record<string, ForemanDraft>
  onDraft: (cardId: string, patch: Partial<ForemanDraft>) => void
  busy: boolean
}) {
  const { t } = useI18n()
  const head = 'px-2 py-2 text-start align-bottom text-xs font-medium text-muted'
  return (
    <table className="w-full table-fixed text-[13px]" onKeyDown={onHoursGridKeyDown}>
      {/* From xl. The columns share the table's width by percentages that
          sum to 100 (owner 2026-12-17, «فيه مساحة بعد عمود الملاحظة مساحة
          زايدة»: a fixed-width table gave all the spare room to the note):
          at 1280 (content 976 px) and 1440 (1136 px) no sideways scroll and
          no empty column. Below xl the page shows the cards. */}
      <colgroup>
        <col className="w-[13%]" />
        <col className="w-[9%]" />
        <col className="w-[11%]" />
        <col className="w-[17%]" />
        <col className="w-[11%]" />
        <col className="w-[8%]" />
        <col className="w-[8%]" />
        <col className="w-[11%]" />
        <col className="w-[12%]" />
      </colgroup>
      <thead className="bg-surface">
        <tr className="border-b border-border">
          <th className={head}>{t('foremanHoursColUnit')}</th>
          {/* Owner 2026-12-17: «اضف عمود لترقيم الشركة», «وعمود للوحة او الشاصي». */}
          <th className={head}>{t('contractorEquipmentCode')}</th>
          <th className={head}>{t('eqListColPlate')}</th>
          <th className={head}>{t('foremanHoursColProject')}</th>
          <th className={head}>{t('foremanHoursColDates')}</th>
          <th className={head}>{t('opsHubHeadBasic')}</th>
          <th className={head}>{t('opsHubHeadExtra')}</th>
          <th className={head}>{t('foremanHoursColNote')}</th>
          <th className={head}>{t('foremanHoursColStatus')}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, index) => (
          <ForemanUnitRow
            key={row.card_id}
            row={row}
            index={index}
            month={month}
            draft={drafts[row.card_id] ?? foremanInitialDraft(row)}
            onDraft={(patch) => onDraft(row.card_id, patch)}
            busy={busy}
          />
        ))}
      </tbody>
    </table>
  )
}

function ForemanUnitRow({
  row,
  index,
  month,
  draft,
  onDraft,
  busy,
}: {
  row: ForemanHoursRow
  index: number
  month: MonthKey
  draft: ForemanDraft
  onDraft: (patch: Partial<ForemanDraft>) => void
  busy: boolean
}) {
  const { t } = useI18n()
  const facts = useRowFacts(row, month)
  const locked = foremanRowLocked(row)
  const bad = rowInvalid(row, draft)
  // One rule for every cell (owner 2026-12-17, the ragged rows): top-aligned
  // and on its header's edge, as the main tables.
  const cell = 'px-2 py-2 text-start align-top'
  const companyNumber = displayCompanyNumber(row.contractor_equipment_code)
  const hasPlate = Boolean(row.equipment_plate_number?.trim() || row.equipment_chassis_number?.trim())
  // The input, the unit word under it (the column stays 90 px).
  const figure = (key: 'basic' | 'extra', label: TranslationKey, col: number) => (
    <div className="flex flex-col items-start gap-0.5">
      <div className="w-[60px]">
        <FigureInput
          value={draft[key]}
          onChange={(value) => onDraft({ [key]: value })}
          label={`${t(label)} ${row.equipment_code}`}
          disabled={locked || busy}
          invalid={bad[key]}
          row={index}
          col={col}
        />
      </div>
      <span className="text-xs text-muted">{facts.unitWord}</span>
    </div>
  )
  return (
    <tr className="border-b border-border last:border-b-0">
      <td className={cell}>
        {/* The LTR codes sit in a block of the page's direction, so they
            start under their header (a `text-start` on the LTR element
            itself pushed them to the far side: «المحاذاة خربت»). */}
        <div className="truncate font-bold">
          <bdi dir="ltr">{row.equipment_code}</bdi>
        </div>
        {row.equipment_type && <p className="break-words text-xs text-muted">{row.equipment_type}</p>}
      </td>
      <td className={cell}>
        {companyNumber ? (
          <div dir="ltr" className="truncate text-right" title={companyNumber}>
            {companyNumber}
          </div>
        ) : (
          <div className="text-muted">—</div>
        )}
      </td>
      <td className={cell}>
        {hasPlate ? (
          // LTR and right-aligned: under its header, and a long chassis is
          // cut at its END, not its start.
          <div dir="ltr" className="min-w-0 truncate text-right">
            <PlateOrChassis plate={row.equipment_plate_number} chassis={row.equipment_chassis_number} />
          </div>
        ) : (
          <div className="text-muted">—</div>
        )}
      </td>
      <td className={cell}>
        <p className="font-medium">{facts.project}</p>
        <p className="text-xs text-muted">{facts.company}</p>
      </td>
      <td className={cn(cell, 'text-xs text-muted')}>
        {facts.entered && <p>{facts.entered}</p>}
        {facts.exited && <p>{facts.exited}</p>}
      </td>
      <td className={cell}>{figure('basic', 'opsHubHeadBasic', 0)}</td>
      <td className={cell}>{figure('extra', 'opsHubHeadExtra', 1)}</td>
      <td className={cell}>
        <NoteControl row={row} draft={draft} onDraft={onDraft} disabled={locked || busy} />
      </td>
      <td className={cell}>
        <div className="flex flex-wrap items-center gap-1.5">
          {row.foreman_status === 'returned' && row.return_reason && (
            <ReturnReasonMark reason={row.return_reason} code={row.equipment_code} />
          )}
          <StatusBadge row={row} />
        </div>
        <div className="mt-1">
          <SalesChangedLine row={row} />
        </div>
      </td>
    </tr>
  )
}
