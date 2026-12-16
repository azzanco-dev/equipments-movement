import type { KeyboardEvent, MouseEvent } from 'react'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
  Tooltip,
} from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  cleanMovementNote,
  type MovementVisitNotes,
} from '@/lib/movementNotes'

export interface MovementNoteMarkProps {
  /** The notes of the visit (`useMovementNotes`); null = none. */
  notes: MovementVisitNotes | null | undefined
  /** Which of them this mark holds: a row that shows both dates draws one
   *  mark after each date; a row with no date one mark with both. */
  show?: 'both' | 'entry' | 'exit'
}

/** The row's own click (a clickable card or table row) never sees a press
 *  on the mark or inside its popover. */
const stop = (event: MouseEvent | KeyboardEvent) => event.stopPropagation()

/**
 * The grey «!» of a movement note (owner 2026-12-16, «ابغى تظهر علامة تعجب
 * رمادية في حال فيه ملاحظة في الدخولية او الخروجية, ويظهر بالhover»), on the
 * rental contracts, the equipment cards and the supplier POs. The size and
 * behaviour of «علامة ساعات معدلة» (`AdjustedHoursMark`), drawn at 16 px with
 * its ring in the grey of its «!» (owner the same day, «علامة التعجب حق
 * الملاحظة مو واضحة»: the ring was the faint border colour): a circle, the
 * shared tooltip on hover and keyboard focus, a popover on press so a tap
 * opens it on a phone, and a spoken label — but NEUTRAL (tokens only). One
 * line per note, «ملاحظة الدخولية: …» / «ملاحظة الخروجية: …», the note as
 * typed. Nothing renders when the notes it holds are empty.
 */
export function MovementNoteMark({ notes, show = 'both' }: MovementNoteMarkProps) {
  const { t } = useI18n()
  const entry = show === 'exit' ? null : cleanMovementNote(notes?.entry)
  const exit = show === 'entry' ? null : cleanMovementNote(notes?.exit)
  if (!entry && !exit) return null

  const lines = [
    entry ? { key: 'entry', label: t('movementNoteEntry'), text: entry } : null,
    exit ? { key: 'exit', label: t('movementNoteExit'), text: exit } : null,
  ].filter((line): line is { key: string; label: string; text: string } =>
    Boolean(line),
  )
  const spoken = [
    t('movementNoteMarkLabel'),
    ...lines.map((line) => `${line.label}: ${line.text}`),
  ].join('. ')

  const content = (
    <span className="flex flex-col gap-0.5 text-start">
      {lines.map((line) => (
        <span
          key={line.key}
          className="whitespace-pre-line break-words"
        >
          <span className="font-semibold">{line.label}:</span> {line.text}
        </span>
      ))}
    </span>
  )

  return (
    <Popover>
      <Tooltip content={content}>
        <PopoverTrigger asChild>
          <button
            type="button"
            aria-label={spoken}
            data-movement-note-mark=""
            onClick={stop}
            onKeyDown={stop}
            className="-my-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full align-middle focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 14 14"
              aria-hidden="true"
              className="text-muted"
            >
              <circle
                cx="7"
                cy="7"
                r="6.5"
                className="fill-surface-hover"
                stroke="currentColor"
                strokeWidth="1.25"
              />
              <line
                x1="7"
                y1="3.75"
                x2="7"
                y2="7.5"
                stroke="currentColor"
                strokeWidth="1.5"
                strokeLinecap="round"
              />
              <circle cx="7" cy="10.175" r="0.875" fill="currentColor" />
            </svg>
          </button>
        </PopoverTrigger>
      </Tooltip>
      <PopoverContent
        onClick={stop}
        className="max-w-64 px-2.5 py-1.5 text-xs leading-relaxed"
      >
        {content}
      </PopoverContent>
    </Popover>
  )
}
