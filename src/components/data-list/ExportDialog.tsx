import { useEffect, useId, useMemo, useState } from 'react'
import { Download, FileSpreadsheet, FileText, List } from 'lucide-react'
import {
  Button,
  Checkbox,
  Dialog,
  Notice,
  Select,
  Spinner,
  Switch,
} from '@/components/ui'
import { RadioCard, RadioCardGroup } from './ExportFileTypeCards'
import { useI18n } from '@/i18n/I18nContext'
import {
  sheetSpec,
  type ExcelColumn,
  type ExportSheetSpec,
} from '@/lib/excelSheet'
import {
  allColumnKeys,
  exportedRowCount,
  groupExportColumns,
  exportRowCap,
  isMandatoryColumn,
  mandatoryColumnKeys,
  normalizeColumnSelection,
  readColumnSelection,
  selectExportColumns,
  toggleColumnKey,
  writeColumnSelection,
  type ExportFileType,
  type ExportScope,
} from '@/lib/exportOptions'
import {
  buildPrintPayload,
  newPrintExportId,
  printExportUrl,
  storePrintPayload,
} from '@/lib/printExport'

/** The rows an export walked, with the columns that describe them. */
export interface ExportCollected<T> {
  rows: T[]
  /**
   * The columns to write. A view whose cells need lookups made at export
   * time (`@/lib/exportFields`: the supplier, the chassis, a driver's mobile,
   * the exit supervisor) builds them with the looked-up values; the keys must
   * match the dialog's `columns`.
   */
  columns: ExcelColumn<T>[]
  /** The size of the whole set, as the database counted it. */
  total: number
  /** True when the cap stopped the walk before the end of the set. */
  capped: boolean
  /**
   * Excel only: columns written after the chosen ones and never listed in
   * the checklist (the counts and the day columns of the visits export).
   */
  trailingColumns?: ExcelColumn<T>[]
  /** Excel only: more sheets after the rows' own (the units, the legend). */
  extraSheets?: ExportSheetSpec[]
}

/** What the dialog asks for beyond the scope and the cap. */
export interface ExportExtras {
  /** The month (`YYYY-MM`) of the day columns, or `null` without them. */
  dayMonth: string | null
}

/** The day-columns option of the visits export (owner 2026-11-16). */
export interface ExportDayColumnsOption {
  /** The month the dialog opens on (`YYYY-MM`). */
  defaultMonth: string
  /** The months offered, newest first. */
  months: ReadonlyArray<{ value: string; label: string }>
}

/**
 * «المحدد فقط ({count})» (owner 2026-12-14, the proposal `510:68934` of the
 * supplier page, which alone passes it): a switch above the scope, on at each
 * opening while rows are ticked; while on, the file holds the ticked rows
 * only, the scope switch is off and the count is the ticked rows'.
 */
export interface ExportSelectedOnlyOption<T> {
  /** How many rows are ticked; the switch shows only above 0. */
  count: number
  /** Reads the ticked rows up to `maxRows`; throws on a failed read. */
  collectRows: (maxRows: number) => Promise<ExportCollected<T>>
}

export interface ExportResult {
  fileType: ExportFileType
  /** Rows written. */
  count: number
  total: number
  capped: boolean
}

export interface ExportDialogProps<T> {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The list id the column choice is remembered under (per file type). */
  listId: string
  /** The sheet name and the print page title. */
  title: string
  /** The Excel file name. */
  fileName: string
  /** Describes the export columns for the checklist (key, header, mandatory). */
  columns: ExcelColumn<T>[]
  /** What the view lists whatever the scope, e.g. «المشاريع · الزيارات». */
  contextLabel: string
  /** The applied search term (not the unsent input). */
  search: string
  /** Filters that actually narrow the list (`countActiveFilters`). */
  activeFilters: number
  /** `head: true, count: 'exact'` over the same query builder as the list. */
  countRows: (scope: ExportScope, signal: AbortSignal) => Promise<number>
  /** Walks the set server-side up to `maxRows`, like the list's own query. */
  collectRows: (
    scope: ExportScope,
    maxRows: number,
    extras: ExportExtras,
  ) => Promise<ExportCollected<T>>
  /** The file types offered; both by default. One type hides the choice. */
  fileTypes?: readonly ExportFileType[]
  /**
   * Offers «اعمدة ايام الشهر والمستخلص» for the Excel file: a switch (on by
   * default) and the month. The chosen month reaches `collectRows`.
   */
  dayColumns?: ExportDayColumnsOption
  /** Called after a successful export, so the screen can note a cap. */
  onExported?: (result: ExportResult) => void
  /** Offers «المحدد فقط»; absent on every list but the supplier page. */
  selectedOnly?: ExportSelectedOnlyOption<T>
}

/** A session storage (this tab's by default), or `null` where it throws. */
function sessionStore(
  read: () => Storage = () => window.sessionStorage,
): Storage | null {
  try {
    return read()
  } catch {
    return null
  }
}

const BOTH_FILE_TYPES: readonly ExportFileType[] = ['xlsx', 'pdf']

type CountState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'ready'; value: number }

/** `localStorage`, or `null` where the accessor throws (blocked site data). */
function localStore(): Storage | null {
  try {
    return window.localStorage
  } catch {
    return null
  }
}

/**
 * wave-15-export: the export dialog of the `/logs` views.
 *
 * File type (Excel or the PDF print page), scope (the current search +
 * filters, or every record of the view's context), the record count of that
 * scope and the columns to write. The count runs the list's own builder with
 * `head: true`, so the number is the one the export will walk; a count above
 * the type's cap is announced before exporting. Mandatory columns are always
 * written; the rest of the choice is remembered per list and file type.
 *
 * Excel is written in place; PDF stores display strings for the print page
 * (`@/lib/printExport`) and opens it in a new tab. That tab is opened at the
 * press itself, before the rows are fetched, so a popup blocker does not
 * swallow it; once the rows are ready the payload is written into the new
 * tab's session storage and this tab's (the print page reads either through
 * `window.opener`), and the tab is pointed at the print page.
 */
export function ExportDialog<T>({
  open,
  onOpenChange,
  listId,
  title,
  fileName,
  columns,
  contextLabel,
  search,
  activeFilters,
  countRows,
  collectRows,
  onExported,
  fileTypes = BOTH_FILE_TYPES,
  dayColumns,
  selectedOnly,
}: ExportDialogProps<T>) {
  const { t, lang } = useI18n()
  const [fileType, setFileType] = useState<ExportFileType>(
    fileTypes[0] ?? 'xlsx',
  )
  const [daysOn, setDaysOn] = useState(true)
  const [dayMonth, setDayMonth] = useState(dayColumns?.defaultMonth ?? '')
  const defaultDayMonth = dayColumns?.defaultMonth ?? ''
  const [scope, setScope] = useState<ExportScope>('current')
  const selectedCount = selectedOnly?.count ?? 0
  const [onlySelected, setOnlySelected] = useState(selectedCount > 0)
  const useSelected = onlySelected && selectedCount > 0
  const [selection, setSelection] = useState<string[]>(() =>
    allColumnKeys(columns),
  )
  const [count, setCount] = useState<CountState>({ status: 'loading' })
  const [countAttempt, setCountAttempt] = useState(0)
  const [exporting, setExporting] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const columnKeys = allColumnKeys(columns).join('|')

  // Each opening starts from the screen's current filter and a clean slate.
  useEffect(() => {
    if (!open) return
    setScope('current')
    setError(null)
    setDaysOn(true)
    setDayMonth(defaultDayMonth)
    setOnlySelected(selectedCount > 0)
    // The ticked rows are counted at the opening; a tick made with the
    // dialog open is not possible.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, defaultDayMonth])

  // The remembered column choice of this list and file type.
  useEffect(() => {
    if (!open) return
    setSelection(readColumnSelection(localStore(), listId, fileType, columns))
    // `columns` is rebuilt on each render of the screen; its keys are what
    // the selection depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, listId, fileType, columnKeys])

  useEffect(() => {
    if (!open) return
    const controller = new AbortController()
    setCount({ status: 'loading' })
    countRows(scope, controller.signal).then(
      (value) => {
        if (!controller.signal.aborted) setCount({ status: 'ready', value })
      },
      (countError: unknown) => {
        if (controller.signal.aborted) return
        // The raw PostgREST message never reaches the user.
        console.error('export count failed', countError)
        setCount({ status: 'error' })
      },
    )
    return () => controller.abort()
  }, [open, scope, countRows, countAttempt])

  const updateSelection = (next: string[]) => {
    const normalized = normalizeColumnSelection(columns, next)
    setSelection(normalized)
    writeColumnSelection(localStore(), listId, fileType, normalized, columns)
  }

  // The day columns exist in the Excel file only.
  const withDays =
    Boolean(dayColumns) && fileType === 'xlsx' && daysOn && Boolean(dayMonth)
  const cap = exportRowCap(fileType)
  const total = useSelected
    ? selectedCount
    : count.status === 'ready'
      ? count.value
      : 0
  const exportCount = exportedRowCount(total, cap)
  const canExport =
    (useSelected || count.status === 'ready') && exportCount > 0 && !exporting

  const summary = useMemo(() => {
    if (scope === 'all') return `${contextLabel} · ${t('exportScopeAll')}`
    const parts = [contextLabel]
    const term = search.trim()
    if (term) parts.push(t('exportSummarySearch').replace('{term}', term))
    if (activeFilters > 0)
      parts.push(
        t('exportSummaryFilters').replace('{count}', String(activeFilters)),
      )
    if (!term && activeFilters === 0) parts.push(t('exportSummaryNone'))
    return parts.join(' · ')
  }, [activeFilters, contextLabel, scope, search, t])

  // The switch's second line: the applied search and filters, without the
  // context label the description already carries.
  const scopeNote = useMemo(() => {
    if (scope === 'all') return t('exportScopeAll')
    const parts: string[] = []
    const term = search.trim()
    if (term) parts.push(t('exportSummarySearch').replace('{term}', term))
    if (activeFilters > 0)
      parts.push(
        t('exportSummaryFilters').replace('{count}', String(activeFilters)),
      )
    if (!term && activeFilters === 0) return t('exportSummaryNone')
    if (!term) parts.push(t('exportSummaryNoSearch'))
    return parts.join(' · ')
  }, [activeFilters, scope, search, t])

  const runExport = async () => {
    setError(null)
    // The print tab is opened now, inside the press, so it is not blocked as
    // a popup; it is pointed at the print page once the rows are ready.
    let printWindow: Window | null = null
    if (fileType === 'pdf') {
      printWindow = window.open('', '_blank')
      if (!printWindow) {
        setError(t('exportPopupBlocked'))
        return
      }
      try {
        printWindow.document.title = t('printPreparing')
        printWindow.document.body.textContent = t('printPreparing')
      } catch {
        // Only a courtesy message; the page itself replaces it.
      }
    }
    setExporting(true)
    try {
      const collected =
        useSelected && selectedOnly
          ? await selectedOnly.collectRows(cap)
          : await collectRows(scope, cap, {
              dayMonth: withDays ? dayMonth : null,
            })
      const chosen = selectExportColumns(collected.columns, selection)
      // The user closed the print tab while the rows were loading: nothing
      // to show, and nothing failed.
      if (printWindow?.closed) return
      if (fileType === 'xlsx') {
        const { exportRowsToExcel, exportSheetsToExcel } =
          await import('@/lib/excelExport')
        const written = [...chosen, ...(collected.trailingColumns ?? [])]
        const options = { fileName, rtl: lang === 'ar' }
        if (collected.extraSheets?.length)
          exportSheetsToExcel(
            [
              sheetSpec(title, written, collected.rows),
              ...collected.extraSheets,
            ],
            options,
          )
        else exportRowsToExcel(title, written, collected.rows, options)
      } else if (printWindow) {
        const payload = buildPrintPayload({
          title,
          lang,
          summary,
          columns: chosen,
          rows: collected.rows,
          total: collected.total,
          capped: collected.capped,
        })
        const id = newPrintExportId()
        const popup = printWindow
        storePrintPayload(
          [sessionStore(() => popup.sessionStorage), sessionStore()],
          id,
          payload,
        )
        printWindow.location.replace(
          new URL(printExportUrl(id), window.location.origin).toString(),
        )
      }
      onExported?.({
        fileType,
        count: collected.rows.length,
        total: collected.total,
        capped: collected.capped,
      })
      onOpenChange(false)
    } catch (exportError) {
      // The raw PostgREST message never reaches the user.
      console.error('export failed', exportError)
      try {
        printWindow?.close()
      } catch {
        // Already closed by the user.
      }
      setError(t('logsExportFailed'))
    } finally {
      setExporting(false)
    }
  }

  const columnsLabelId = useId()
  const fileTypeLabelId = useId()
  const scopeLabelId = useId()
  const scopeNoteId = useId()
  const daysLabelId = useId()
  const daysNoteId = useId()
  const chosen = new Set(selection)
  const basicKeys = mandatoryColumnKeys(columns)
  const columnGroups = groupExportColumns(columns)
  const countText = (value: number) => value.toLocaleString('en-US')
  const shownCount: CountState = useSelected
    ? { status: 'ready', value: selectedCount }
    : count
  const description =
    shownCount.status === 'ready'
      ? t('exportContextCount')
          .replace('{context}', contextLabel)
          .replace('{count}', countText(shownCount.value))
      : contextLabel
  const onlyLabelId = useId()
  const onlyNoteId = useId()

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!exporting) onOpenChange(next)
      }}
      size="lg"
      title={t('exportDialogTitle')}
      description={description}
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div
            className="flex items-center gap-1.5 text-xs text-muted"
            aria-live="polite"
          >
            {shownCount.status === 'loading' ? (
              <>
                <Spinner size="sm" label={t('exportCountLoading')} />
                {t('exportCountLoading')}
              </>
            ) : shownCount.status === 'ready' ? (
              <>
                <List className="h-3.5 w-3.5" aria-hidden="true" />
                {t('exportFooterCount').replace(
                  '{count}',
                  countText(shownCount.value),
                )}
              </>
            ) : null}
          </div>
          <div className="ms-auto flex items-center gap-2">
            <Button
              variant="outline"
              disabled={exporting}
              onClick={() => onOpenChange(false)}
            >
              {t('cancel')}
            </Button>
            <Button
              variant="primary"
              loading={exporting}
              disabled={!canExport}
              icon={<Download className="h-4 w-4" aria-hidden="true" />}
              onClick={() => void runExport()}
            >
              {t(fileType === 'xlsx' ? 'exportSubmitExcel' : 'exportSubmitPdf')}
            </Button>
          </div>
        </div>
      }
    >
      <div className="space-y-5">
        {fileTypes.length > 1 && (
          <div className="space-y-2">
            <p id={fileTypeLabelId} className="text-sm font-medium">
              {t('exportFileType')}
            </p>
            <RadioCardGroup
              aria-labelledby={fileTypeLabelId}
              value={fileType}
              onValueChange={(value) => setFileType(value as ExportFileType)}
              disabled={exporting}
            >
              <RadioCard
                value="xlsx"
                icon={<FileSpreadsheet className="h-4 w-4" />}
                title={t('exportFileExcel')}
                hint={t('exportFileExcelHint')}
              />
              <RadioCard
                value="pdf"
                icon={<FileText className="h-4 w-4" />}
                title={t('exportFilePdf')}
                hint={t('exportFilePdfHint')}
              />
            </RadioCardGroup>
          </div>
        )}

        <div
          role="group"
          aria-labelledby={columnsLabelId}
          className="space-y-2"
        >
          <div className="flex flex-wrap items-center gap-1">
            <span id={columnsLabelId} className="text-sm font-medium">
              {t('exportColumns')}
            </span>
            <span className="ms-1 text-xs text-muted">
              {t('exportColumnsCount')
                .replace('{selected}', String(selection.length))
                .replace('{total}', String(allColumnKeys(columns).length))}
            </span>
            <span className="ms-auto inline-flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                disabled={exporting}
                onClick={() => updateSelection(allColumnKeys(columns))}
              >
                {t('exportSelectAll')}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                disabled={exporting}
                onClick={() => updateSelection(basicKeys)}
              >
                {t('exportBasicOnly')}
              </Button>
            </span>
          </div>
          {/* wave-15-export-fields: every field, so the list is dense — 12 px
              labels, small boxes, two columns on a phone and three from
              `sm` up, under one heading per group. */}
          <div className="space-y-2 rounded-lg bg-surface-hover px-3 py-2.5">
            {columnGroups.map((group, groupIndex) => (
              <div
                key={`${groupIndex}-${group.label}`}
                role={group.label ? 'group' : undefined}
                aria-label={group.label || undefined}
              >
                {group.label && (
                  <p className="text-xs font-semibold text-muted">
                    {group.label}
                  </p>
                )}
                <div className="grid grid-cols-2 gap-x-3 sm:grid-cols-3">
                  {group.columns.map((column) =>
                    column.key ? (
                      <Checkbox
                        key={column.key}
                        size="sm"
                        label={column.header}
                        checked={chosen.has(column.key)}
                        disabled={exporting || isMandatoryColumn(column)}
                        onCheckedChange={(checked) =>
                          updateSelection(
                            toggleColumnKey(
                              columns,
                              selection,
                              column.key as string,
                              checked === true,
                            ),
                          )
                        }
                      />
                    ) : null,
                  )}
                </div>
              </div>
            ))}
          </div>
          <p className="text-xs text-muted">{t('exportMandatoryHint')}</p>
        </div>

        {selectedCount > 0 && (
          <div className="flex items-start gap-3">
            <Switch
              aria-labelledby={onlyLabelId}
              aria-describedby={onlyNoteId}
              checked={onlySelected}
              onCheckedChange={setOnlySelected}
              disabled={exporting}
              className="mt-0.5"
            />
            <div className="min-w-0">
              <p id={onlyLabelId} className="text-sm font-medium">
                {t('exportSelectedOnly').replace(
                  '{count}',
                  countText(selectedCount),
                )}
              </p>
              <p id={onlyNoteId} className="text-xs text-muted">
                {t('exportSelectedOnlyHint')}
              </p>
            </div>
          </div>
        )}

        <div className="flex items-start gap-3">
          <Switch
            aria-labelledby={scopeLabelId}
            aria-describedby={scopeNoteId}
            checked={scope === 'current'}
            onCheckedChange={(checked) => setScope(checked ? 'current' : 'all')}
            disabled={exporting || useSelected}
            className="mt-0.5"
          />
          <div className="min-w-0">
            <p id={scopeLabelId} className="text-sm font-medium">
              {t('exportScopeCurrent')}
            </p>
            <p id={scopeNoteId} className="text-xs text-muted">
              {useSelected ? t('exportScopeOffSelected') : scopeNote}
            </p>
          </div>
        </div>

        {dayColumns && fileType === 'xlsx' && (
          <div className="flex items-start gap-3">
            <Switch
              aria-labelledby={daysLabelId}
              aria-describedby={daysNoteId}
              checked={daysOn}
              onCheckedChange={setDaysOn}
              disabled={exporting}
              className="mt-0.5"
            />
            <div className="min-w-0 flex-1 space-y-2">
              <div>
                <p id={daysLabelId} className="text-sm font-medium">
                  {t('exportDaysSwitch')}
                </p>
                <p id={daysNoteId} className="text-xs text-muted">
                  {t('exportDaysSwitchHint')}
                </p>
              </div>
              {daysOn && (
                <div className="flex items-center gap-2">
                  <span className="text-xs text-muted">
                    {t('exportDaysMonth')}
                  </span>
                  <Select
                    size="sm"
                    aria-label={t('exportDaysMonth')}
                    className="w-44"
                    value={dayMonth}
                    onValueChange={setDayMonth}
                    disabled={exporting}
                    options={dayColumns.months.map((month) => ({
                      value: month.value,
                      label: month.label,
                    }))}
                  />
                </div>
              )}
            </div>
          </div>
        )}

        {!useSelected && count.status === 'error' && (
          <Notice
            tone="danger"
            size="compact"
            action={
              <Button
                size="sm"
                variant="outline"
                onClick={() => setCountAttempt((value) => value + 1)}
              >
                {t('retry')}
              </Button>
            }
          >
            {t('exportCountError')}
          </Notice>
        )}
        {shownCount.status === 'ready' && shownCount.value > cap && (
          <Notice tone="warning" size="compact">
            {t('exportCappedBefore')
              .replace('{count}', countText(exportCount))
              .replace('{total}', countText(shownCount.value))}
          </Notice>
        )}
        {error && (
          <Notice tone="danger" size="compact" onDismiss={() => setError(null)}>
            {error}
          </Notice>
        )}
      </div>
    </Dialog>
  )
}
