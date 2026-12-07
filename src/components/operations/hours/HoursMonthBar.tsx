import {
  olderMonthKeys,
  presetMonthKeys,
} from '@/components/sales/CardMonthPicker'
import {
  PRIMARY_ACTIVE_TRIGGER,
  Select,
  Tabs,
  TabsList,
  TabsTrigger,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import { projectsWords } from '@/lib/operationsHours'
import { rentalUnitsWords } from '@/lib/rentalContracts'
import {
  currentSaudiMonthKey,
  monthLabel,
  monthShortLabel,
  type MonthKey,
} from '@/lib/sales'
import { PageBar } from './HoursSkeletons'
import { withLtr } from './HoursUnitRow'

/**
 * The month tabs of the frame («سبتمبر (9) · اكتوبر (10) · نوفمبر (11) ·
 * شهر اقدم», the month's name in the UI language with its number; the
 * chosen one a primary button; «شهر اقدم» opens a select of the older card
 * months) and the month's line «سبتمبر 2026 · 537 معدة في 26 مشروعا» as
 * small muted text beside them. It sits in the page header's actions, on
 * the title's row (owner 2026-12-07, «فضي مساحة فوق»); on a phone it is one
 * compact row that scrolls sideways when it is too wide, without the line.
 */
export function HoursMonthBar({
  month,
  onMonth,
  earliestMonth,
  units,
  projects,
  today,
}: {
  month: MonthKey
  onMonth: (month: MonthKey) => void
  earliestMonth: MonthKey | null
  /** Null while the hub loads. */
  units: number | null
  projects: number | null
  today?: string
}) {
  const { t, lang } = useI18n()
  const currentMonth = currentSaudiMonthKey(today)
  const presets = presetMonthKeys(currentMonth)
  const older = olderMonthKeys(earliestMonth, currentMonth)
  const tab = presets.includes(month) ? month : 'older'
  return (
    <div className="flex w-full min-w-0 items-center gap-3 sm:w-auto">
      {units !== null && projects !== null ? (
        <p className="hidden whitespace-nowrap text-xs text-muted md:block">
          {withLtr(
            t('opsHubSummary')
              .replace('{units}', rentalUnitsWords(units, lang))
              .replace('{projects}', projectsWords(projects, lang)),
            '{month}',
            monthLabel(month, lang),
          )}
        </p>
      ) : (
        <PageBar className="hidden h-3.5 w-48 md:block" />
      )}
      <div className="flex min-w-0 max-w-full items-center gap-2 overflow-x-auto">
        <Tabs
          value={tab}
          onValueChange={(next) =>
            onMonth(next === 'older' ? (older[0] ?? month) : next)
          }
          className="shrink-0"
        >
          <TabsList variant="segmented" aria-label={t('cardMonthsMonth')}>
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
            {(older.length > 0 || tab === 'older') && (
              <TabsTrigger value="older" className={PRIMARY_ACTIVE_TRIGGER}>
                <span className="whitespace-nowrap">{t('cardMonthOlder')}</span>
              </TabsTrigger>
            )}
          </TabsList>
        </Tabs>
        {tab === 'older' && (
          <Select
            aria-label={t('cardMonthOlder')}
            className="w-[170px] shrink-0"
            value={month}
            onValueChange={onMonth}
            options={(older.includes(month) ? older : [month, ...older]).map(
              (key) => ({ value: key, label: monthLabel(key, lang) }),
            )}
          />
        )}
      </div>
    </div>
  )
}
