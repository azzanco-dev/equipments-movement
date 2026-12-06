import { useCallback, useEffect, useMemo, useState } from 'react'
import { usePathname, useSearchParams } from 'next/navigation'
import { CalendarDays, Truck } from 'lucide-react'
import { usePermissions } from '@/auth/PermissionsContext'
import { AsyncSearchSelect } from '@/components/AsyncSearchSelect'
import { useListRequest } from '@/components/data-list/useListRequest'
import {
  HoursUnitsList,
  hoursRowTakesDays,
  type HoursDraft,
} from '@/components/operations/HoursUnitsList'
import {
  CardMonthPicker,
  presetMonthKeys,
} from '@/components/sales/CardMonthPicker'
import {
  EmptyState,
  ErrorState,
  Field,
  Notice,
  PageHeader,
  Select,
  Skeleton,
  ToastProvider,
  useToast,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import type { TranslationKey } from '@/i18n/translations'
import { localizedName } from '@/lib/localizedName'
import { rentalUnitsWords } from '@/lib/rentalContracts'
import {
  cardMonthFormMessage,
  currentSaudiMonthKey,
  isValidCardMonthDays,
  isValidCardMonthHours,
  monthKeyOf,
  monthLabel,
  monthStartOf,
  parseCardMonthDays,
  type CardMonthBatchItem,
  type MonthKey,
} from '@/lib/sales'
import {
  fetchCardMonthSlots,
  fetchCardPlaces,
  fetchEarliestCardDay,
  recordEquipmentCardMonths,
  type CardMonthSlotRow,
  type CardPlaceRow,
} from '@/lib/salesData'

/** The URL parameters of the selection (Back restores it). */
const PARAM_COMPANY = 'company'
const PARAM_PROJECT = 'project'
const PARAM_MONTH = 'month'
const MONTH_KEY = /^\d{4}-(0[1-9]|1[0-2])$/

const numberText = (value: number | string | null | undefined) =>
  value === null || value === undefined ? '' : String(value)

/**
 * «ساعات التشغيل» (/operations/hours, owner 2026-12-06), first version: the
 * client's monthly hours of one project typed at once, with the rules of the
 * hidden «كروت التشغيل» page (`CardMonthsBatchScreen`): company → project →
 * month, the units whose visit touches the month, the hours and the days
 * (prefilled from the unit's presence), a note; ONE `record_equipment_card_months`
 * call saves only the new or changed rows. Reads with `sales.view` (the
 * router gates it), types and saves with `sales.manage` (the database checks
 * it again). No money is shown here.
 */
export function OperationsHoursScreen() {
  return (
    <ToastProvider>
      <HoursScreen />
    </ToastProvider>
  )
}

function HoursScreen() {
  const { t, lang } = useI18n()
  const { can } = usePermissions()
  const canView = can('sales.view')
  const canManage = can('sales.manage')
  const toast = useToast()
  const pathname = usePathname()
  const params = useSearchParams()

  const currentMonth = currentSaudiMonthKey()
  const presets = useMemo(() => presetMonthKeys(currentMonth), [currentMonth])
  const companyId = params.get(PARAM_COMPANY) ?? ''
  const projectId = params.get(PARAM_PROJECT) ?? ''
  const monthParam = params.get(PARAM_MONTH) ?? ''
  // The previous month by default: the month whose hours arrive now.
  const month: MonthKey = MONTH_KEY.test(monthParam) ? monthParam : presets[1]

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

  // --- The pickers: the companies and projects with cards, the earliest month.
  const [places, setPlaces] = useState<CardPlaceRow[]>([])
  const [earliestMonth, setEarliestMonth] = useState<MonthKey | null>(null)
  const [placesState, setPlacesState] = useState<'loading' | 'error' | 'ready'>(
    'loading',
  )
  const startPlacesRequest = useListRequest()
  const loadPlaces = useCallback(async () => {
    const signal = startPlacesRequest()
    setPlacesState('loading')
    try {
      const [rows, earliestDay] = await Promise.all([
        fetchCardPlaces(monthStartOf(presets[0]), signal),
        fetchEarliestCardDay(signal),
      ])
      if (signal.aborted) return
      setPlaces(rows)
      setEarliestMonth(earliestDay ? monthKeyOf(earliestDay) : null)
      setPlacesState('ready')
    } catch {
      if (signal.aborted) return
      setPlacesState('error')
    }
  }, [presets, startPlacesRequest])

  useEffect(() => {
    if (canView) loadPlaces()
  }, [canView, loadPlaces])

  const optionsOf = (
    pick: (place: CardPlaceRow) => [string, string] | null,
  ) => {
    const seen = new Map<string, string>()
    for (const place of places) {
      const entry = pick(place)
      if (entry && !seen.has(entry[0])) seen.set(entry[0], entry[1])
    }
    return [...seen.entries()]
      .map(([value, label]) => ({ value, label }))
      .sort((a, b) => a.label.localeCompare(b.label, lang))
  }
  const companyOptions = optionsOf((place) => [
    place.company_id,
    localizedName(lang, place.company_name_ar, place.company_name_en),
  ])
  const projectOptions = optionsOf((place) =>
    place.company_id === companyId
      ? [
          place.project_id,
          localizedName(lang, place.project_name_ar, place.project_name_en),
        ]
      : null,
  )
  const companyName =
    companyOptions.find((option) => option.value === companyId)?.label ?? ''
  // The company search: over the companies that have cards (already read
  // with the places), by the Arabic or the English name, first 20.
  const loadCompanyOptions = async (query: string) => {
    const needle = query.trim().toLowerCase()
    if (!needle) return companyOptions.slice(0, 20)
    const names = new Map<string, string>()
    for (const place of places)
      names.set(
        place.company_id,
        [place.company_name_ar, place.company_name_en]
          .filter(Boolean)
          .join(' ')
          .toLowerCase(),
      )
    return companyOptions
      .filter((option) => (names.get(option.value) ?? '').includes(needle))
      .slice(0, 20)
  }
  const projectName =
    projectOptions.find((option) => option.value === projectId)?.label ?? ''

  // --- The rows of the chosen company, project and month.
  const selected = companyId !== '' && projectId !== ''
  const [rows, setRows] = useState<CardMonthSlotRow[]>([])
  const [rowsState, setRowsState] = useState<
    'idle' | 'loading' | 'error' | 'ready'
  >('idle')
  const [drafts, setDrafts] = useState<Record<string, HoursDraft>>({})
  const [saving, setSaving] = useState(false)
  const [saveError, setSaveError] = useState<TranslationKey | null>(null)
  const startRowsRequest = useListRequest()
  const loadRows = useCallback(async () => {
    const signal = startRowsRequest()
    if (!canView || !selected) {
      setRows([])
      setRowsState('idle')
      return
    }
    setRowsState('loading')
    try {
      const slots = await fetchCardMonthSlots(
        { companyId, projectId, month },
        signal,
      )
      if (signal.aborted) return
      setRows(slots)
      setDrafts({})
      setRowsState('ready')
    } catch {
      if (signal.aborted) return
      setRows([])
      setRowsState('error')
    }
  }, [canView, selected, companyId, projectId, month, startRowsRequest])

  useEffect(() => {
    loadRows()
  }, [loadRows])

  const draftOf = useCallback(
    (row: CardMonthSlotRow): HoursDraft =>
      drafts[row.slot_id] ?? {
        hours: row.recorded && row.hours !== null ? String(row.hours) : '',
        // A recorded month keeps its days; a new one starts empty (the
        // unit's presence days show as the placeholder and the hint).
        days: row.recorded ? numberText(row.days) : '',
        note: row.note ?? '',
      },
    [drafts],
  )
  const setDraft = (row: CardMonthSlotRow, patch: Partial<HoursDraft>) => {
    setSaveError(null)
    setDrafts((current) => ({
      ...current,
      [row.slot_id]: { ...draftOf(row), ...patch },
    }))
  }

  // The rows with hours typed; among them the invalid ones, and the ones the
  // save writes: a new record or a changed one. An empty row is never saved.
  // A unit takes ONE figure by its price unit (owner 2026-12-06, «حط على حسب
  // الوحدة»): days for a unit priced per day or week, hours for the others.
  // The other figure keeps what is stored (hours are required by the
  // database: 0 for a days unit never recorded).
  const filled = rows
    .map((row) => ({ row, draft: draftOf(row) }))
    .filter(({ row, draft }) =>
      hoursRowTakesDays(row)
        ? draft.days.trim() !== ''
        : draft.hours.trim() !== '',
    )
  const figureValid = ({
    row,
    draft,
  }: {
    row: CardMonthSlotRow
    draft: HoursDraft
  }) =>
    hoursRowTakesDays(row)
      ? isValidCardMonthDays(draft.days)
      : isValidCardMonthHours(draft.hours)
  const invalid = filled.filter((item) => !figureValid(item))
  const changed = filled
    .filter(figureValid)
    .map((item) => {
      const takesDays = hoursRowTakesDays(item.row)
      const storedHours =
        item.row.recorded && item.row.hours !== null
          ? Number(item.row.hours)
          : 0
      const storedDays =
        item.row.recorded && item.row.days !== null
          ? Number(item.row.days)
          : null
      return {
        ...item,
        hours: takesDays ? storedHours : Number(item.draft.hours.trim()),
        days: takesDays ? parseCardMonthDays(item.draft.days) : storedDays,
      }
    })
    .filter(
      ({ row, draft, hours, days }) =>
        !row.recorded ||
        Number(row.hours) !== hours ||
        (row.days === null ? null : Number(row.days)) !== days ||
        (row.note ?? '') !== draft.note.trim(),
    )

  // The unsaved-changes guard: leaving the site with typed values asks first.
  const dirty = changed.length > 0
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const save = async () => {
    if (!canManage || !changed.length || invalid.length) return
    setSaving(true)
    setSaveError(null)
    const items: CardMonthBatchItem[] = changed.map(
      ({ row, draft, hours, days }) => ({
        card_id: row.card_id,
        hours,
        days,
        note: draft.note.trim() || null,
      }),
    )
    const result = await recordEquipmentCardMonths(month, items)
    setSaving(false)
    if (result.error) {
      setSaveError(cardMonthFormMessage(result.error))
      return
    }
    toast({
      title: t('opsHoursSaved').replace(
        '{units}',
        rentalUnitsWords(result.data, lang),
      ),
      description: t('cardMonthsSavedDesc')
        .replace('{month}', monthLabel(month, lang))
        .replace('{project}', projectName),
      tone: 'success',
    })
    loadRows()
  }
  const clear = () => {
    setSaveError(null)
    setDrafts(
      Object.fromEntries(
        rows.map((row) => [row.slot_id, { hours: '', days: '', note: '' }]),
      ),
    )
  }

  const recordedCount = rows.filter((row) => row.recorded).length

  return (
    <div className="space-y-4">
      <PageHeader
        title={t('operationsTabHours')}
        description={t('opsHoursPageDesc')}
      />

      {!canView ? null : (
        <>
          {/* The three selections: company → its projects → the month. */}
          {placesState === 'error' ? (
            <ErrorState
              description={t('cardMonthPlacesLoadError')}
              onRetry={loadPlaces}
            />
          ) : (
            <div className="grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end">
              <Field label={t('company')} required>
                {(control) =>
                  placesState === 'loading' ? (
                    <Skeleton className="h-10 w-full md:h-9" />
                  ) : (
                    <AsyncSearchSelect
                      {...control}
                      size="md"
                      value={companyId}
                      selectedOption={
                        companyId
                          ? { value: companyId, label: companyName }
                          : null
                      }
                      onChange={(next) =>
                        setParams({
                          [PARAM_COMPANY]: next || null,
                          [PARAM_PROJECT]: null,
                        })
                      }
                      placeholder={t('cardMonthCompanyPlaceholder')}
                      loadOptions={loadCompanyOptions}
                    />
                  )
                }
              </Field>
              <Field
                label={t('project')}
                required
                hint={
                  companyId &&
                  placesState === 'ready' &&
                  projectOptions.length === 0
                    ? t('cardMonthNoProjects')
                    : undefined
                }
              >
                {(control) =>
                  placesState === 'loading' ? (
                    <Skeleton className="h-10 w-full md:h-9" />
                  ) : (
                    <Select
                      {...control}
                      value={projectId}
                      onValueChange={(next) =>
                        setParams({ [PARAM_PROJECT]: next })
                      }
                      disabled={!companyId || projectOptions.length === 0}
                      placeholder={t('cardMonthProjectPlaceholder')}
                      options={projectOptions}
                    />
                  )
                }
              </Field>
              <Field label={t('cardMonthsMonth')} required>
                {() => (
                  <CardMonthPicker
                    value={month}
                    onChange={(next) => setParams({ [PARAM_MONTH]: next })}
                    earliestMonth={earliestMonth}
                  />
                )}
              </Field>
            </div>
          )}

          {!selected ? (
            <EmptyState
              icon={<CalendarDays size={24} aria-hidden="true" />}
              title={t('cardMonthPickPlace')}
              description={t('cardMonthPickPlaceDesc')}
              className="p-8"
            />
          ) : rowsState === 'error' ? (
            <ErrorState
              description={t('cardMonthBatchLoadError')}
              onRetry={loadRows}
            />
          ) : rowsState === 'ready' && rows.length === 0 ? (
            <EmptyState
              icon={<Truck size={24} aria-hidden="true" />}
              title={t('cardMonthNoCards')
                .replace('{project}', projectName)
                .replace('{month}', monthLabel(month, lang))}
              description={t('cardMonthNoCardsDesc').replace(
                '{company}',
                companyName,
              )}
              className="p-8"
            />
          ) : (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm">
                  <span className="font-semibold">{companyName}</span>
                  <span className="text-muted"> · {projectName} · </span>
                  <span className="font-semibold">
                    {monthLabel(month, lang)}
                  </span>
                </p>
                {rowsState === 'ready' && (
                  <p className="text-xs text-muted">
                    {t('cardMonthCounts')
                      .replace('{cards}', String(rows.length))
                      .replace('{recorded}', String(recordedCount))
                      .replace(
                        '{pending}',
                        String(rows.length - recordedCount),
                      )}
                  </p>
                )}
              </div>
              <HoursUnitsList
                rows={rows}
                loading={rowsState === 'loading'}
                month={month}
                currentMonth={currentMonth}
                canManage={canManage}
                draftOf={draftOf}
                onDraft={setDraft}
                changedCount={changed.length}
                hasInvalid={invalid.length > 0}
                saving={saving}
                onSave={save}
                onClear={clear}
                hasTyped={Object.keys(drafts).length > 0}
                notices={
                  <>
                    {saveError && (
                      <Notice tone="danger" size="compact">
                        {t(saveError)}
                      </Notice>
                    )}
                    {invalid.length > 0 && (
                      <Notice tone="warning" size="compact">
                        {t('cardMonthInvalidRows').replace(
                          '{units}',
                          invalid
                            .map(({ row }) => row.equipment_code ?? '—')
                            .join('، '),
                        )}
                      </Notice>
                    )}
                  </>
                }
              />
              <p className="text-xs text-muted">{t('opsHoursNote')}</p>
            </>
          )}
        </>
      )}
    </div>
  )
}
