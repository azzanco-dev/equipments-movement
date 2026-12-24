import { useState } from 'react'
import { Button, Dialog } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  FilterBar,
  countActiveFilters,
  type FilterBarAsyncField,
} from './FilterBar'
import { sameListFilters } from './listFilterState'
import type { FilterField, ListFilter } from './types'

export interface FilterDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The config's allowlisted filter fields. */
  fields: FilterField[]
  /** The applied filters (URL state in the list system). */
  filters: ListFilter[]
  /** Receives the whole draft, once, when «تم» applies it. */
  onChange: (filters: ListFilter[]) => void
  asyncFields?: Record<string, FilterBarAsyncField>
}

/**
 * The list filters, behind the toolbar's "Filters" button (owner review,
 * 2026-09-29): a shared `Dialog` whose body is `FilterBar`.
 *
 * The dialog applies on its own «تم» (owner 2026-12-24, «مرات يكون فيه
 * nested تم, خلي الفلتر على اخر تم»): while it is open every change inside
 * it (multi-selects, selects, dates, text) goes to a draft and reloads
 * nothing; «تم» gives the whole draft to the caller in ONE change, so the
 * list loads once and its page goes back to 1 once; closing it any other way
 * (X, a press outside, Escape) drops the draft. «مسح الكل» empties the draft
 * and is applied by «تم» like the rest. «تم» has the primary look while the
 * draft differs from the applied filters. The fields depending on another
 * (`visibleWhen`) follow the draft, because `FilterBar` reads it.
 */
export function FilterDialog({
  open,
  onOpenChange,
  fields,
  filters,
  onChange,
  asyncFields,
}: FilterDialogProps) {
  const { t } = useI18n()
  // The draft, started from the applied filters each time the dialog opens.
  const [draft, setDraft] = useState<ListFilter[] | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  if (open !== wasOpen) {
    setWasOpen(open)
    setDraft(open ? filters : null)
  }
  const shown = draft ?? filters
  const dirty = !sameListFilters(shown, filters)
  const active = countActiveFilters(shown)
  const apply = () => {
    if (dirty) onChange(shown)
    setDraft(null)
    onOpenChange(false)
  }
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        // closed without «تم»: the draft is dropped
        if (!next) setDraft(null)
        onOpenChange(next)
      }}
      title={t('filters')}
      description={t('filterDialogDesc')}
      footer={
        <>
          <Button
            variant="ghost"
            size="sm"
            disabled={active === 0}
            onClick={() => setDraft([])}
          >
            {t('clearAll')}
          </Button>
          <Button
            variant={dirty ? 'primary' : 'outline'}
            size="sm"
            onClick={apply}
          >
            {t('filterDialogDone')}
          </Button>
        </>
      }
    >
      <FilterBar
        fields={fields}
        filters={shown}
        onChange={setDraft}
        asyncFields={asyncFields}
      />
    </Dialog>
  )
}
