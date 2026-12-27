import { Select } from '@/components/ui'
import { useI18n } from '@/i18n/I18nContext'
import {
  SALE_RATE_UNITS,
  SALE_RATE_UNIT_LABEL_KEYS,
  saleRateUnitOf,
  type SaleRateUnit,
} from '@/lib/sales'

/**
 * The price unit of an AL-AZANI card's rental contract line (migration 0252,
 * owner 2026-12-16): such a card has no supplier line, so its unit
 * («شهري» / «يومي» …) is chosen on the contract and written to the card. A
 * supplier card never shows it: its unit stays purchasing's, read only.
 * The same valid units as the client PO screens (month, week, day, hour).
 * Owner 2026-12-27 («على اي اساس افترض انها شهرية؟»): `value` null = not
 * chosen yet — the trigger shows `placeholder` and the caller asks for a
 * choice; the card's default unit is never offered as if it were decided.
 */
export function ContractRateUnitSelect({
  value,
  onValueChange,
  disabled,
  id,
  size = 'md',
  placeholder,
  className,
  'aria-label': ariaLabel,
  'aria-describedby': ariaDescribedBy,
  'aria-required': ariaRequired,
  invalid,
}: {
  /** null = no unit chosen yet (the placeholder shows). */
  value: SaleRateUnit | null
  onValueChange: (unit: SaleRateUnit) => void
  disabled?: boolean
  id?: string
  size?: 'sm' | 'md'
  placeholder?: string
  className?: string
  'aria-label'?: string
  'aria-describedby'?: string
  'aria-required'?: boolean
  invalid?: boolean
}) {
  const { t } = useI18n()
  return (
    <Select
      id={id}
      size={size}
      value={value ?? ''}
      placeholder={placeholder}
      className={className}
      disabled={disabled}
      invalid={invalid}
      aria-label={ariaLabel}
      aria-describedby={ariaDescribedBy}
      aria-required={ariaRequired}
      options={SALE_RATE_UNITS.map((unit) => ({
        value: unit,
        label: t(SALE_RATE_UNIT_LABEL_KEYS[unit]),
      }))}
      onValueChange={(next) => onValueChange(saleRateUnitOf(next))}
    />
  )
}
