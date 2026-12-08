import { useState } from 'react'
import { Button, SearchInput, Select, cn } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  HOURS_STAGES,
  HOURS_STAGE_LABEL,
  hubRowKey,
  hubRowMatches,
  hubStageLine,
  matchedCompanyNumber,
  otherProjectsWords,
  type HoursHubRow,
  type HoursStage,
  type HoursUnitMatch,
} from '@/lib/operationsHours'
import { CompanyNumberChip } from '@/components/sales/UnitIdentityCell'
import { HoursProgressBar } from './HoursProgressBar'
import {
  HoursProjectPickerSkeleton,
  HoursProjectsListSkeleton,
} from './HoursSkeletons'
import { withLtr } from './HoursUnitRow'
import type { HoursUnitSearchState } from './useHoursUnitSearch'

/** The section heads of the list (owner 2026-12-08, «ابغاك توضح الاقسام …
 *  بحيث تكون بارزة, ممكن تكون في مستطيل بلون مميز»): each a rectangle in the
 *  soft tone of its status badge, with the tone's own colour for the text —
 *  grey «تحتاج ادخال» like «بانتظار الساعات», blue «تحتاج مراجعة», amber
 *  «جاهزة للفوترة», green «مكتملة» (the colours of the progress bars too). */
export const HOURS_STAGE_HEAD: Readonly<Record<HoursStage, string>> = {
  entry: 'bg-surface-hover text-fg',
  review: 'bg-info-soft text-info',
  billing: 'bg-warning-soft text-warning',
  done: 'bg-success-soft text-success',
}

/** At most this many projects per group before «عرض الكل». */
export const HUB_GROUP_PREVIEW = 4

/** The search of the hub (project, company or equipment), shared by the
 *  side list and the phone's results. */
export interface HoursSearchProps {
  query: string
  onQuery: (query: string) => void
  /** The units of the month that match the text, by project (hub key). */
  unitMatches: ReadonlyMap<string, readonly HoursUnitMatch[]>
  unitSearchState: HoursUnitSearchState
}

export interface HoursProjectsListProps extends HoursSearchProps {
  rows: readonly HoursHubRow[]
  loading?: boolean
  selectedKey: string | null
  /** `cardId`: the unit the search by equipment found in that project. */
  onSelect: (row: HoursHubRow, cardId?: string) => void
}

/** The projects a text finds: by name (in memory over the hub rows) or by
 *  one of their units (the server's matches). */
export function searchedRows(
  rows: readonly HoursHubRow[],
  query: string,
  unitMatches: ReadonlyMap<string, readonly HoursUnitMatch[]>,
): HoursHubRow[] {
  return rows.filter(
    (row) => hubRowMatches(row, query) || unitMatches.has(hubRowKey(row)),
  )
}

/** The search field of the hub, with its «searching» state. */
function HubSearchInput({
  query,
  onQuery,
  unitSearchState,
}: Pick<HoursSearchProps, 'query' | 'onQuery' | 'unitSearchState'>) {
  const { t } = useI18n()
  return (
    <SearchInput
      value={query}
      onValueChange={onQuery}
      placeholder={t('opsHubSearch')}
      aria-label={t('opsHubSearch')}
      aria-busy={unitSearchState === 'loading'}
    />
  )
}

/**
 * The projects of the month (the frame's side list): a search over the
 * project and company names, the groups «تحتاج ادخال / تحتاج مراجعة /
 * جاهزة للفوترة» (and «مكتملة» once everything shows) with their counts,
 * each project with its line («مقيّد 12 من 30») and its progress bar, and
 * «N مشروعا اخر · عرض الكل» under them.
 */
export function HoursProjectsList({
  rows,
  loading = false,
  selectedKey,
  onSelect,
  query,
  onQuery,
  unitMatches,
  unitSearchState,
}: HoursProjectsListProps) {
  const { t, lang } = useI18n()
  const [all, setAll] = useState(false)
  const matching = searchedRows(rows, query, unitMatches)
  const searching = query.trim() !== ''
  const expanded = all || searching
  const groups = HOURS_STAGES.filter(
    (stage) => expanded || stage !== 'done',
  ).map((stage) => {
    const items = matching.filter((row) => row.stage === stage)
    return {
      stage,
      count: items.length,
      shown: expanded ? items : items.slice(0, HUB_GROUP_PREVIEW),
    }
  })
  const shownCount = groups.reduce((sum, group) => sum + group.shown.length, 0)
  const hidden = matching.length - shownCount

  return (
    <div className="flex max-h-full min-h-0 flex-col gap-3 rounded-xl border bg-bg p-4">
      <HubSearchInput
        query={query}
        onQuery={onQuery}
        unitSearchState={unitSearchState}
      />
      {/* The groups scroll inside the card when it is taller than the
          visible area (the card is sticky from 1380 px). */}
      <div className="-mx-1 flex min-h-0 flex-col gap-3 overflow-y-auto px-1">
        {loading ? (
          <HoursProjectsListSkeleton />
        ) : matching.length === 0 ? (
          <SearchEmpty searching={searching} state={unitSearchState} />
        ) : (
          groups
            .filter((group) => group.count > 0)
            .map((group) => (
              <section key={group.stage} className="flex flex-col gap-1">
                <h3
                  className={cn(
                    'flex items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-[13px] font-bold',
                    HOURS_STAGE_HEAD[group.stage],
                  )}
                >
                  {t(HOURS_STAGE_LABEL[group.stage])}
                  <bdi dir="ltr" className="tabular-nums">
                    {group.count}
                  </bdi>
                </h3>
                {group.shown.map((row) => (
                  <ProjectItem
                    key={hubRowKey(row)}
                    row={row}
                    selected={hubRowKey(row) === selectedKey}
                    onSelect={onSelect}
                    units={
                      searching ? unitMatches.get(hubRowKey(row)) : undefined
                    }
                    query={query}
                  />
                ))}
              </section>
            ))
        )}
      </div>
      {!loading && !searching && (hidden > 0 || all) && (
        <div className="flex items-center justify-between gap-2 border-t pt-3">
          {hidden > 0 ? (
            <span className="text-xs text-muted">
              {otherProjectsWords(hidden, lang)}
            </span>
          ) : (
            <span />
          )}
          <Button variant="ghost" size="sm" onClick={() => setAll(!all)}>
            {t(all ? 'opsHubShowLess' : 'viewAll')}
          </Button>
        </div>
      )}
    </div>
  )
}

/** What the list shows when the text finds nothing: while the search by
 *  equipment still asks, a skeleton row, never «no match» too early. */
function SearchEmpty({
  searching,
  state,
}: {
  searching: boolean
  state: HoursUnitSearchState
}) {
  const { t } = useI18n()
  if (searching && state === 'loading')
    return <HoursProjectsListSkeleton rows={1} />
  return (
    <p className="py-4 text-center text-sm text-muted">
      {t(
        searching && state === 'error'
          ? 'opsHubUnitSearchError'
          : 'opsHubNoMatch',
      )}
    </p>
  )
}

/** The codes the search by equipment found in a project, small; the line
 *  reads left to right (A101 A103) at the start of the RTL row. A unit
 *  found by its «ترقيم الشركة» (0227) shows that number beside its code,
 *  so the user sees why it matched. */
function MatchedCodes({
  units,
  query,
}: {
  units: readonly HoursUnitMatch[]
  query: string
}) {
  return (
    <span
      dir="ltr"
      className="inline-flex flex-wrap gap-x-2 gap-y-0.5 self-start text-xs text-info"
    >
      {units.map((unit) => (
        <span
          key={unit.card_id}
          className="inline-flex items-center gap-1 font-medium"
        >
          {unit.equipment_code ?? '—'}
          <CompanyNumberChip value={matchedCompanyNumber(unit, query)} />
        </span>
      ))}
    </span>
  )
}

function ProjectItem({
  row,
  selected,
  onSelect: select,
  units,
  query = '',
}: {
  row: HoursHubRow
  selected: boolean
  onSelect: (row: HoursHubRow, cardId?: string) => void
  /** The units of this project the search by equipment found. */
  units?: readonly HoursUnitMatch[]
  /** The search text (to show a matched «ترقيم الشركة»). */
  query?: string
}) {
  const { t, lang } = useI18n()
  const line = hubStageLine(row)
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => select(row, units?.[0]?.card_id)}
      className={cn(
        'flex w-full flex-col gap-2 rounded-lg p-2.5 text-start transition-colors hover:bg-surface-hover',
        selected && 'bg-surface-hover',
      )}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="text-[13px] font-bold text-fg">
            {localizedName(lang, row.project_name_ar, row.project_name_en)}
          </span>
          <span className="text-xs text-muted">
            {localizedName(lang, row.company_name_ar, row.company_name_en)}
          </span>
          {units && units.length > 0 && (
            <MatchedCodes units={units} query={query} />
          )}
        </span>
        <span
          className={cn(
            'shrink-0 whitespace-nowrap text-xs',
            selected ? 'text-fg' : 'text-muted',
          )}
        >
          {withLtr(
            withLtrText(t(line.key), '{units}', String(line.units)),
            '{count}',
            String(line.count),
          )}
        </span>
      </span>
      <HoursProgressBar
        size="sm"
        units={row.units}
        written={row.written}
        approved={row.approved}
        invoiced={row.invoiced}
      />
    </button>
  )
}

/** The second number of a line: a plain replacement (the digits sit
 *  between Arabic words, an isolated run, so they keep their order). */
function withLtrText(template: string, token: string, value: string) {
  return template.replace(token, `⁦${value}⁩`)
}

/**
 * The phone's project picker (the frame «الجوال»): the hub's search (by
 * project, company or equipment) and, while it holds text, the projects it
 * finds as a short list; otherwise a select «المشروع» of «project · company»
 * and, under it, the counts of the groups.
 */
export function HoursProjectPicker({
  rows,
  loading = false,
  selectedKey,
  onSelect,
  query,
  onQuery,
  unitMatches,
  unitSearchState,
}: HoursProjectsListProps) {
  const { t, lang } = useI18n()
  const searching = query.trim() !== ''
  const found = searching ? searchedRows(rows, query, unitMatches) : []
  const counts = HOURS_STAGES.filter((stage) => stage !== 'done')
    .map((stage) => ({
      stage,
      count: rows.filter((row) => row.stage === stage).length,
    }))
    .filter((item) => item.count > 0)
  return (
    <div className="flex flex-col gap-3">
      <HubSearchInput
        query={query}
        onQuery={onQuery}
        unitSearchState={unitSearchState}
      />
      {loading ? (
        <HoursProjectPickerSkeleton />
      ) : searching ? (
        <div className="flex flex-col gap-1 rounded-xl border bg-bg p-2">
          {found.length === 0 ? (
            <SearchEmpty searching state={unitSearchState} />
          ) : (
            found.map((row) => (
              <ProjectItem
                key={hubRowKey(row)}
                row={row}
                selected={hubRowKey(row) === selectedKey}
                onSelect={(item, cardId) => {
                  onQuery('')
                  onSelect(item, cardId)
                }}
                units={unitMatches.get(hubRowKey(row))}
                query={query}
              />
            ))
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-1.5">
          <label
            className="text-sm font-semibold text-fg"
            htmlFor="hours-project"
          >
            {t('project')}
          </label>
          <Select
            id="hours-project"
            value={selectedKey ?? ''}
            placeholder={t('opsHubPickProject')}
            onValueChange={(key) => {
              const row = rows.find((item) => hubRowKey(item) === key)
              if (row) onSelect(row)
            }}
            options={rows.map((row) => ({
              value: hubRowKey(row),
              // The project alone in the field (one line on a phone); the
              // company is the option's second line, and the panel's head
              // names it under the field.
              label: localizedName(
                lang,
                row.project_name_ar,
                row.project_name_en,
              ),
              description: localizedName(
                lang,
                row.company_name_ar,
                row.company_name_en,
              ),
            }))}
          />
          {counts.length > 0 && (
            <p className="text-xs text-muted">
              {counts.map((item, index) => (
                <span key={item.stage}>
                  {index > 0 && ' · '}
                  <bdi dir="ltr">{item.count}</bdi>{' '}
                  {t(HOURS_STAGE_LABEL[item.stage])}
                </span>
              ))}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
