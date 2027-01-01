import type { ExcelColumn } from '@/lib/excelSheet'
import type { TranslationKey } from '@/i18n/translations'

/**
 * «مطابقة الارصدة» (owner 2026-12-31): the client balances the accounting
 * program exports, compared with what the receivables hold, over the whole
 * file, whatever account a client sits under. Matching is by «رقم العميل»
 * first (0315), and by the company NAME («المهم اسم الشركة») for a client
 * without a number. Pure rules; the workbook is opened by
 * `@/lib/receivableMatchWorkbook`, and nothing is stored anywhere.
 */

/** A difference under one riyal is no difference (leftovers of halalas). */
export const MATCH_TOLERANCE = 1

export type SheetCell = string | number | boolean | Date | null | undefined
export type SheetRow = readonly SheetCell[]

/** One company of the file under one number; its rows under several
 *  accounts are added. */
export interface FileBalance {
  /** The normalised name. */
  key: string
  /** The normalised client number; null when the row carries none. */
  number: string | null
  /** The name as the file first spells it. */
  name: string
  /** Debit minus credit: positive = the client owes. */
  balance: number
}

const round3 = (value: number) => Math.round(value * 1000) / 1000 || 0

/** Direction marks and other invisible characters exports leave in cells. */
const INVISIBLE = /[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g
/** Diacritics (every combining mark), and the tatweel. */
const DIACRITICS = /[\p{Mn}\u0640]/gu

/** The form two spellings of one name share; nothing fuzzy beyond it. */
export function normalizeCompanyName(name: string | null | undefined): string {
  return (name ?? '')
    .replace(INVISIBLE, '')
    .replace(DIACRITICS, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase()
}

const latinDigits = (text: string) =>
  text.replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660))

/** The form two spellings of one client number share: no spaces around it,
 *  one letter case, no leading zeros. Null when there is none. */
export function normalizeCustomerNumber(
  value: string | number | null | undefined,
): string | null {
  return (
    latinDigits(String(value ?? ''))
      .replace(INVISIBLE, '')
      .trim()
      .toUpperCase()
      .replace(/^0+(?=.)/, '') || null
  )
}

const textOf = (cell: SheetCell) =>
  typeof cell === 'string' ? cell.replace(INVISIBLE, '').trim() : ''

/** The number of a cell, written as a number or as text («24,000.00»,
 *  «(500)», Arabic digits); null when it holds none. */
export function cellNumber(cell: SheetCell): number | null {
  if (typeof cell === 'number') return Number.isFinite(cell) ? cell : null
  const text = latinDigits(textOf(cell))
    .replace(/٫/g, '.')
    .replace(/[,٬\s]/g, '')
  const bracketed = /^\((.+)\)$/.exec(text)
  const digits = bracketed ? bracketed[1] : text
  if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(digits)) return null
  return bracketed ? -Number(digits) : Number(digits)
}

const CURRENCY_CODE = /^[A-Z]{3}$/
const TOTAL_LABEL = /^((ال)?(اجمالي|مجموع)|(grand )?total)/

interface SheetColumns {
  currency: number | null
  debit: number | null
  credit: number | null
}

/** The first text (not a number) of a row, before `end`. */
function nameIndex(row: SheetRow, end: number): number {
  for (let index = 0; index < Math.min(row.length, end); index += 1)
    if (textOf(row[index]) && cellNumber(row[index]) === null) return index
  return -1
}

/**
 * The companies of one sheet. The header (repeated or not) gives the
 * «العملة», «مدين» and «دائن» columns; without it the balances are the two
 * cells after the currency code. A client row has a name and a currency or
 * an amount; the account row under it has neither and is skipped, as are
 * blank rows and totals.
 */
export function parseBalanceRows(rows: readonly SheetRow[]): FileBalance[] {
  const columns: SheetColumns = { currency: null, debit: null, credit: null }
  const found = new Map<string, FileBalance>()

  for (const row of rows) {
    const labels = Array.from(row, (cell) => normalizeCompanyName(textOf(cell)))
    const debitAt = labels.indexOf('مدين')
    const creditAt = labels.indexOf('دائن')
    const currencyAt = labels.indexOf('العمله')
    if (currencyAt >= 0) columns.currency = currencyAt
    if (debitAt >= 0 && creditAt >= 0) {
      columns.debit = debitAt
      columns.credit = creditAt
    }
    if (currencyAt >= 0 || (debitAt >= 0 && creditAt >= 0)) continue

    const nameEnd = Math.min(
      columns.currency ?? Infinity,
      columns.debit ?? Infinity,
      columns.credit ?? Infinity,
    )
    const nameAt = nameIndex(row, nameEnd)
    if (nameAt < 0) continue
    const currency =
      columns.currency ??
      row.findIndex(
        (cell, index) => index > nameAt && CURRENCY_CODE.test(textOf(cell)),
      )
    const hasCurrency =
      currency >= 0 &&
      textOf(row[currency]) !== '' &&
      cellNumber(row[currency]) === null
    const debitColumn = columns.debit ?? (hasCurrency ? currency + 1 : null)
    const creditColumn = columns.credit ?? (hasCurrency ? currency + 2 : null)
    const debit = debitColumn === null ? null : cellNumber(row[debitColumn])
    const credit = creditColumn === null ? null : cellNumber(row[creditColumn])
    if (!hasCurrency && debit === null && credit === null) continue

    const key = labels[nameAt]
    if (!key) continue
    // A client carries its number before its name; a total has none, so a
    // company whose name merely starts with «Total» is kept.
    const numberCell = row
      .slice(0, nameAt)
      .find((cell) => cellNumber(cell) !== null)
    if (numberCell === undefined && TOTAL_LABEL.test(key)) continue
    const number = normalizeCustomerNumber(
      typeof numberCell === 'number' ? numberCell : textOf(numberCell),
    )

    const amount = (debit ?? 0) - (credit ?? 0)
    const entryKey = `${number ?? ''}:${key}`
    const before = found.get(entryKey)
    if (before) before.balance += amount
    else
      found.set(entryKey, {
        key,
        number,
        name: textOf(row[nameAt]).replace(/\s+/g, ' '),
        balance: amount,
      })
  }
  return Array.from(found.values(), (entry) => ({
    ...entry,
    balance: round3(entry.balance),
  }))
}

/** What the comparison needs of a row of `receivable_client_list`. */
export interface MatchClient {
  company_id: string
  company_name_ar: string | null
  company_name_en: string | null
  remaining: number | string
  /** «رقم العميل» (0315); absent for a client without one. */
  customer_number?: string | null
}

export type MatchState = 'different' | 'same' | 'missing' | 'file_only'

export interface MatchRow {
  key: string
  state: MatchState
  /** Our client; null for a company of the file alone. */
  client: MatchClient | null
  /** The file's spelling; null when the file does not name the client. */
  fileName: string | null
  accounting: number | null
  ours: number | null
  /** The accounting balance minus ours, a missing side counting as zero. */
  difference: number
}

export const isDifferent = (difference: number) =>
  Math.abs(round3(difference)) >= MATCH_TOLERANCE

/** Finds a client by a normalised name: the Arabic names, then the English. */
function clientsByName(clients: readonly MatchClient[]) {
  const byArabic = new Map<string, MatchClient>()
  const byEnglish = new Map<string, MatchClient>()
  for (const client of clients) {
    const arabic = normalizeCompanyName(client.company_name_ar)
    const english = normalizeCompanyName(client.company_name_en)
    if (arabic && !byArabic.has(arabic)) byArabic.set(arabic, client)
    if (english && !byEnglish.has(english)) byEnglish.set(english, client)
  }
  return (key: string) => byArabic.get(key) ?? byEnglish.get(key)
}

/**
 * Every client of ours, then the companies of the file alone. A row of the
 * file goes to ONE client: the one with its number, else the one with its
 * Arabic name, else the one with its English name. A client with a number
 * never takes, by the name, a row with another number. A company of the file
 * alone (its rows added by the number and by the name) is listed only with a
 * balance of a riyal or more. The largest difference comes first.
 */
export function matchBalances(
  file: readonly FileBalance[],
  clients: readonly MatchClient[],
): MatchRow[] {
  const byNumber = new Map<string, MatchClient>()
  for (const client of clients) {
    const number = normalizeCustomerNumber(client.customer_number)
    if (number && !byNumber.has(number)) byNumber.set(number, client)
  }
  const everyName = clientsByName(clients)
  const nameWithoutNumber = clientsByName(
    clients.filter((client) => !normalizeCustomerNumber(client.customer_number)),
  )

  const inFile = new Map<string, { name: string; balance: number }>()
  const others: { key: string; name: string; balance: number }[] = []
  const otherOf = new Map<string, (typeof others)[number]>()
  for (const entry of file) {
    const client = entry.number
      ? (byNumber.get(entry.number) ?? nameWithoutNumber(entry.key))
      : everyName(entry.key)
    if (client) {
      const before = inFile.get(client.company_id)
      inFile.set(client.company_id, {
        name: before?.name ?? entry.name,
        balance: round3((before?.balance ?? 0) + entry.balance),
      })
      continue
    }
    const keys = [`name:${entry.key}`]
    if (entry.number) keys.unshift(`number:${entry.number}`)
    let other = keys.map((key) => otherOf.get(key)).find(Boolean)
    if (!other) {
      other = { key: entry.key, name: entry.name, balance: 0 }
      others.push(other)
    }
    other.balance = round3(other.balance + entry.balance)
    for (const key of keys) if (!otherOf.has(key)) otherOf.set(key, other)
  }
  const fileOnly = others
    .filter((other) => isDifferent(other.balance))
    .map(
      (other): MatchRow => ({
        key: `file:${other.key}`,
        state: 'file_only',
        client: null,
        fileName: other.name,
        accounting: other.balance,
        ours: null,
        difference: other.balance,
      }),
    )

  const ours = clients.map((client): MatchRow => {
    const entry = inFile.get(client.company_id)
    const remaining = Number(client.remaining) || 0
    const difference = round3((entry?.balance ?? 0) - remaining)
    return {
      key: client.company_id,
      state: !entry ? 'missing' : isDifferent(difference) ? 'different' : 'same',
      client,
      fileName: entry?.name ?? null,
      accounting: entry?.balance ?? null,
      ours: remaining,
      difference,
    }
  })
  const largestFirst = (a: MatchRow, b: MatchRow) =>
    Math.abs(b.difference) - Math.abs(a.difference)
  return [...ours.sort(largestFirst), ...fileOnly.sort(largestFirst)]
}

export type MatchChip = 'all' | MatchState
export const MATCH_CHIPS: readonly MatchChip[] = [
  'all',
  'different',
  'same',
  'missing',
  'file_only',
]

export const MATCH_CHIP_LABEL: Readonly<Record<MatchChip, TranslationKey>> = {
  all: 'rcvMatchAll',
  different: 'rcvMatchDifferent',
  same: 'rcvMatchSame',
  missing: 'rcvMatchMissing',
  file_only: 'rcvMatchFileOnly',
}

/** «الكل» is our clients: the file's other companies (other branches) show
 *  under their own chip alone. */
export function rowsOfChip(
  rows: readonly MatchRow[],
  chip: MatchChip,
): MatchRow[] {
  return rows.filter((row) =>
    chip === 'all' ? row.state !== 'file_only' : row.state === chip,
  )
}

export function matchChipCounts(
  rows: readonly MatchRow[],
): Record<MatchChip, number> {
  const counts = { all: 0, different: 0, same: 0, missing: 0, file_only: 0 }
  for (const row of rows) {
    counts[row.state] += 1
    if (row.state !== 'file_only') counts.all += 1
  }
  return counts
}

/** «فيه فرق» when there is any, else «الكل». */
export const defaultMatchChip = (rows: readonly MatchRow[]): MatchChip =>
  rows.some((row) => row.state === 'different') ? 'different' : 'all'

export interface MatchTotals {
  accounting: number
  ours: number
  difference: number
  different: number
}

/** The figures on top: the sums of «الكل». The companies of the file alone
 *  are other branches' clients, so they are in none of them. */
export function matchTotals(rows: readonly MatchRow[]): MatchTotals {
  const own = rowsOfChip(rows, 'all')
  const accounting = round3(
    own.reduce((sum, row) => sum + (row.accounting ?? 0), 0),
  )
  const ours = round3(own.reduce((sum, row) => sum + (row.ours ?? 0), 0))
  return {
    accounting,
    ours,
    difference: round3(accounting - ours),
    different: own.filter((row) => row.state === 'different').length,
  }
}

/** The table's columns in the exported sheet; an absent side stays empty. */
export function matchExcelColumns(
  t: (key: TranslationKey) => string,
  nameOf: (row: MatchRow) => string,
): ExcelColumn<MatchRow>[] {
  const amount = (value: number | null) =>
    value === null ? null : Math.round(value * 100) / 100 || 0
  return [
    { header: t('rcvMatchClient'), width: 44, value: nameOf },
    {
      header: t('rcvMatchAccounting'),
      width: 18,
      value: (row) => amount(row.accounting),
    },
    { header: t('rcvMatchOurs'), width: 18, value: (row) => amount(row.ours) },
    {
      header: t('rcvMatchDifference'),
      width: 18,
      value: (row) => amount(row.difference),
    },
  ]
}
