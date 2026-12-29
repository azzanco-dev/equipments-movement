// «مصادقة حساب»: the balance date may be a coming day (migration 0306, owner
// 2026-12-29). The writer and the table's check no longer stop at today; the
// dialog's picker runs a year ahead.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261229110000_0306_confirmation_future_balance_date.sql'
const OLD = '20261226110000_0297_receivable_account_confirmations.sql'
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const strip = (text) =>
  text
    .split('\n')
    .filter((line) => !line.trimStart().startsWith('--'))
    .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function writer(text, start) {
  const code = strip(text)
  const at = code.indexOf(start)
  assert.ok(at >= 0, start)
  const rest = code.slice(at)
  return rest.slice(0, rest.indexOf('\n$$;') + 4)
}

test('the file: after 0305, LF only, forward only, ends with its guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261229100000_0305_second_card_company_number.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(!/^\s*(BEGIN|COMMIT)\s*;/im.test(CODE))
  assert.match(SQL.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.ok(!/\$[a-z_]+\$/i.test(CODE.replace(/\$\$/g, '')))
})

test('the dates check keeps the year rule only', () => {
  const body = flat(CODE)
  assert.match(body, /DROP CONSTRAINT receivable_account_confirmations_dates_check;/)
  assert.match(
    body,
    /ADD CONSTRAINT receivable_account_confirmations_dates_check CHECK \(year = extract\(year FROM issued_on\)::integer\);/,
  )
  assert.ok(!body.includes('balance_date <= issued_on'))
  // No stored row is rewritten.
  assert.ok(!/\b(UPDATE|DELETE FROM|INSERT INTO)\s+public\.receivable_account_confirmations\b(?![^;]*RETURNING \* INTO v_row)/.test(
    CODE.replace(/INSERT INTO public\.receivable_account_confirmations \([\s\S]*?RETURNING \* INTO v_row;/, ''),
  ))
})

test('the writer is 0297 verbatim but the date rule', () => {
  const before = writer(
    fs.readFileSync(path.join(DIR, OLD), 'utf8'),
    'CREATE FUNCTION public.issue_receivable_confirmation(',
  )
  const after = writer(SQL, 'CREATE OR REPLACE FUNCTION public.issue_receivable_confirmation(')
  const oldRule =
    "IF p_balance_date IS NULL OR p_balance_date > v_today THEN RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023', HINT = 'The balance date is a day up to today (Saudi time).'; END IF;"
  const newRule =
    "IF p_balance_date IS NULL OR p_balance_date > v_today + 366 THEN RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023', HINT = 'The balance date is a day up to a year after today (Saudi time).'; END IF;"
  assert.ok(flat(before).includes(oldRule))
  assert.ok(flat(after).includes(newRule))
  assert.equal(
    flat(after).replace(newRule, oldRule),
    flat(before).replace('CREATE FUNCTION', 'CREATE OR REPLACE FUNCTION'),
  )
  assert.match(flat(after), /SECURITY DEFINER SET search_path = public, pg_temp/)
  // The grants are 0297's: no new grant or revoke, and the guard checks them.
  assert.ok(!/\b(GRANT|REVOKE)\b/.test(CODE))
  assert.match(CODE, /RAISE EXCEPTION '0306: the grants of issue_receivable_confirmation changed'/)
})

test('the dialog offers a year ahead and the message says so', () => {
  const lib = read('src', 'lib', 'accountConfirmation.ts')
  assert.match(lib, /export const CONFIRMATION_FUTURE_DAYS = 366/)
  assert.match(lib, /export function confirmationLatestDate\(today: string\): string/)
  const dialog = read('src', 'components', 'receivables', 'AccountConfirmationDialog.tsx')
  assert.match(dialog, /const latest = confirmationLatestDate\(today\)/)
  assert.match(dialog, /max=\{latest\}/)
  assert.match(dialog, /if \(!date \|\| date > latest\)/)
  assert.ok(!dialog.includes('max={today}'))
  const tr = read('src', 'i18n', 'translations.ts')
  assert.match(tr, /rcvConfirmDateInvalid: 'اختر تاريخ رصيد لا يتجاوز سنة من اليوم'/)
  assert.match(tr, /rcvConfirmDateInvalid: 'Choose a balance date within a year from today'/)
})
