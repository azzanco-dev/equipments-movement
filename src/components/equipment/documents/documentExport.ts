import type { TranslationKey } from '@/i18n/translations'
import { formatDate } from '@/lib/dateFormat'
import type { EquipmentDocumentListRow } from '@/lib/equipmentDocumentList'
import { DOCUMENT_STATE_KEYS } from '@/lib/equipmentDocuments'
import type { ExcelColumn } from '@/lib/excelSheet'
import { documentRowName } from './DocumentRows'
import { DOCUMENT_OWNER_LABEL } from './DocumentsFilters'

const date = (value: string | null) => (value ? formatDate(value) : null)

/** The columns of the Excel file of «قائمة المستندات». A missing document has
 *  no dates, no file, so its file holds the first five only. */
export function documentExportColumns(
  t: (key: TranslationKey) => string,
  missing: boolean,
): ExcelColumn<EquipmentDocumentListRow>[] {
  const columns: ExcelColumn<EquipmentDocumentListRow>[] = [
    {
      key: 'code',
      header: t('equipmentCode'),
      width: 14,
      value: (row) => row.equipment_code,
    },
    {
      key: 'type',
      header: t('equipmentType'),
      width: 30,
      value: (row) => row.equipment_type,
    },
    {
      key: 'owner',
      header: t('eqListColOwner'),
      width: 16,
      value: (row) => t(DOCUMENT_OWNER_LABEL[row.ownership_status]),
    },
    {
      key: 'document',
      header: t('eqDocsListColDocument'),
      width: 32,
      value: (row) => documentRowName(t, row),
    },
    {
      key: 'state',
      header: t('eqListColState'),
      width: 14,
      value: (row) => t(DOCUMENT_STATE_KEYS[row.state]),
    },
  ]
  if (missing) return columns
  return [
    ...columns,
    {
      key: 'issued',
      header: t('eqDocUpIssued'),
      width: 16,
      value: (row) => date(row.issued_on),
    },
    {
      key: 'expires',
      header: t('eqDocsListColExpiry'),
      width: 16,
      value: (row) => date(row.expires_on),
    },
    {
      // Negative = days since it expired, so the column sorts in Excel.
      key: 'days',
      header: t('eqDocsListColDays'),
      width: 14,
      value: (row) => row.days_left,
    },
    {
      key: 'file',
      header: t('eqDocsListColFile'),
      width: 32,
      value: (row) => row.file_name,
    },
  ]
}
