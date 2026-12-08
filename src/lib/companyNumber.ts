/**
 * «ترقيم الشركة» (`contractor_equipment_code`): the client's own number for a
 * unit, typed on the project entry. Every place a person READS it — screens,
 * chips, tooltips, the activity log and the Excel exports — shows it through
 * this one helper, in capitals (owner 2026-12-08, «خلي عرض ترقيم الشركة في
 * جميع انحاء الموقع toUpperCase()»). The stored value is never changed: the
 * forms, the edit dialogs and the import keep what was typed, and searching
 * stays case-insensitive.
 *
 * Trims, gives `null` for a blank value, otherwise `toUpperCase()` (not the
 * locale version; Arabic letters and digits pass through unchanged).
 */
export function displayCompanyNumber(
  value: string | null | undefined,
): string | null {
  const text = typeof value === 'string' ? value.trim() : ''
  return text ? text.toUpperCase() : null
}
