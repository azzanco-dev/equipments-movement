import * as XLSX from 'xlsx'
import {
  parseBalanceRows,
  type FileBalance,
  type SheetRow,
} from '@/lib/receivableMatch'
import { readWorkbookSafely } from '@/lib/safeWorkbook'

/**
 * The client balances of an accounting-program workbook («مطابقة الارصدة»),
 * read in the browser: the first sheet that holds a client row; an empty
 * list when none does. Throws when the file cannot be read.
 */
export function readBalancesWorkbook(data: ArrayBuffer): FileBalance[] {
  const workbook = readWorkbookSafely(XLSX, data)
  for (const name of workbook.SheetNames) {
    const rows = XLSX.utils.sheet_to_json<SheetRow>(workbook.Sheets[name], {
      header: 1,
      raw: true,
      defval: null,
      blankrows: false,
    })
    const balances = parseBalanceRows(rows)
    if (balances.length > 0) return balances
  }
  return []
}
