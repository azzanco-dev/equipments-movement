import { useState } from 'react'
import {
  Badge,
  Button,
  SearchInput,
  Select,
  Skeleton,
  cn,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { localizedName } from '@/lib/localizedName'
import {
  HOURS_STAGES,
  HOURS_STAGE_LABEL,
  hubRowKey,
  hubRowMatches,
  hubStageLine,
  otherProjectsWords,
  type HoursHubRow,
} from '@/lib/operationsHours'
import { HoursProgressBar } from './HoursProgressBar'
import { withLtr } from './HoursUnitRow'

/** At most this many projects per group before «عرض الكل». */
export const HUB_GROUP_PREVIEW = 4

export interface HoursProjectsListProps {
  rows: readonly HoursHubRow[]
  loading?: boolean
  selectedKey: string | null
  onSelect: (row: HoursHubRow) => void
}

/**
 * The projects of the month (the frame's side list): a search over the
 * project and company names, the groups «تحتاج ادخال / تحتاج مراجعة /
 * جاهزة للفوترة» (and «مكتملة» once everything shows) with their counts,
 * each project with its line («مكتوب 12 من 30») and its progress bar, and
 * «N مشروعا اخر · عرض الكل» under them.
 */
export function HoursProjectsList({
  rows,
  loading = false,
  selectedKey,
  onSelect,
}: HoursProjectsListProps) {
  const { t, lang } = useI18n()
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const matching = rows.filter((row) => hubRowMatches(row, query))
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
    <div className="flex flex-col gap-3 rounded-xl border bg-bg p-4">
      <SearchInput
        value={query}
        onValueChange={setQuery}
        placeholder={t('opsHubSearch')}
        aria-label={t('opsHubSearch')}
      />
      {loading ? (
        Array.from({ length: 5 }, (_, index) => (
          <Skeleton key={index} className="h-14 w-full" />
        ))
      ) : matching.length === 0 ? (
        <p className="py-4 text-center text-sm text-muted">
          {t('opsHubNoMatch')}
        </p>
      ) : (
        groups
          .filter((group) => group.count > 0)
          .map((group, index) => (
            <section
              key={group.stage}
              className={cn(
                'flex flex-col gap-1',
                index > 0 && 'border-t pt-3',
              )}
            >
              <h3 className="flex items-center gap-1.5 text-xs font-medium text-muted">
                {t(HOURS_STAGE_LABEL[group.stage])}
                <Badge size="sm">
                  <bdi dir="ltr">{group.count}</bdi>
                </Badge>
              </h3>
              {group.shown.map((row) => (
                <ProjectItem
                  key={hubRowKey(row)}
                  row={row}
                  selected={hubRowKey(row) === selectedKey}
                  onSelect={onSelect}
                />
              ))}
            </section>
          ))
      )}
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

function ProjectItem({
  row,
  selected,
  onSelect: select,
}: {
  row: HoursHubRow
  selected: boolean
  onSelect: (row: HoursHubRow) => void
}) {
  const { t, lang } = useI18n()
  const line = hubStageLine(row)
  return (
    <button
      type="button"
      aria-pressed={selected}
      onClick={() => select(row)}
      className={cn(
        'flex w-full flex-col gap-2 rounded-lg p-2.5 text-start transition-colors hover:bg-surface-hover',
        selected && 'bg-surface-hover',
      )}
    >
      <span className="flex w-full items-start justify-between gap-2">
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-[13px] font-bold text-fg">
            {localizedName(lang, row.project_name_ar, row.project_name_en)}
          </span>
          <span className="truncate text-xs text-muted">
            {localizedName(lang, row.company_name_ar, row.company_name_en)}
          </span>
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
 * The phone's project picker (the frame «الجوال»): a select «المشروع» of
 * «project · company» and, under it, the counts of the groups.
 */
export function HoursProjectPicker({
  rows,
  selectedKey,
  onSelect,
  disabled,
}: {
  rows: readonly HoursHubRow[]
  selectedKey: string | null
  onSelect: (row: HoursHubRow) => void
  disabled?: boolean
}) {
  const { t, lang } = useI18n()
  const counts = HOURS_STAGES.filter((stage) => stage !== 'done')
    .map((stage) => ({
      stage,
      count: rows.filter((row) => row.stage === stage).length,
    }))
    .filter((item) => item.count > 0)
  return (
    <div className="flex flex-col gap-1.5">
      <label className="text-sm font-semibold text-fg" htmlFor="hours-project">
        {t('project')}
      </label>
      <Select
        id="hours-project"
        value={selectedKey ?? ''}
        disabled={disabled}
        placeholder={t('opsHubPickProject')}
        onValueChange={(key) => {
          const row = rows.find((item) => hubRowKey(item) === key)
          if (row) onSelect(row)
        }}
        options={rows.map((row) => ({
          value: hubRowKey(row),
          label: `${localizedName(lang, row.project_name_ar, row.project_name_en)} · ${localizedName(lang, row.company_name_ar, row.company_name_en)}`,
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
  )
}
