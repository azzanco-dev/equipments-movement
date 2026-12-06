import { cn } from '@/components/ui'
import { progressParts } from '@/lib/operationsHours'

/**
 * The three-colour progress of a project-month (the frame): invoiced
 * (green), approved and not invoiced (amber), written and not approved
 * (blue), filled from the START edge on a soft track.
 */
export function HoursProgressBar({
  units,
  written,
  approved,
  invoiced,
  size = 'md',
  className,
}: {
  units: number
  written: number
  approved: number
  invoiced: number
  size?: 'sm' | 'md'
  className?: string
}) {
  const parts = progressParts({ units, written, approved, invoiced })
  return (
    <div
      aria-hidden="true"
      className={cn(
        'flex w-full overflow-hidden bg-surface-hover',
        size === 'sm' ? 'h-1 rounded-sm' : 'h-1.5 rounded',
        className,
      )}
    >
      <span className="bg-success" style={{ width: `${parts.invoiced}%` }} />
      <span className="bg-warning" style={{ width: `${parts.approved}%` }} />
      <span className="bg-info" style={{ width: `${parts.written}%` }} />
    </div>
  )
}
