const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Migration 0290 and its screens: «اشعار دائن» (owner 2026-12-24, «رجع
// اشعار دائن»; the drawing kept since 2026-12-22, Figma `574:35468`). One
// note on ONE invoice lowers what remains on it; never above that remaining;
// never deleted, only cancelled with a reason; a «دائن» line of «كشف حساب».
// Source checks, plus the lib helpers run for real.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261224110000_0290_receivable_credit_notes.sql'
const SQL = read('supabase', 'migrations', FILE)
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')
const body = (name) => {
  const start = FLAT.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, name)
  return FLAT.slice(start, FLAT.indexOf(`COMMENT ON FUNCTION public.${name}(`, start))
}

function load(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports, require) {${output}\n})`, vm.createContext({ URLSearchParams }), {
    filename: file,
  })(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}
const lib = load('receivables')

const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const AR = TRANSLATIONS.slice(0, TRANSLATIONS.indexOf('\n  en: {'))
const EN = TRANSLATIONS.slice(TRANSLATIONS.indexOf('\n  en: {'))
function ar(key) {
  const match = AR.match(new RegExp(`\\n    ${key}: '([^']*)',`))
  assert.ok(match, key)
  return match[1]
}

const DIALOG = read('src', 'components', 'receivables', 'ReceivableCreditNoteDialog.tsx')
const ACCOUNT = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')
const DATA = read('src', 'lib', 'receivablesData.ts')

test('0290 sorts after 0289 and quotes the owner', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  const own = files.indexOf(FILE)
  assert.ok(own >= 0)
  const before = files.findIndex((f) => f.includes('_0289_'))
  assert.ok(before >= 0 && before < own)
  assert.match(SQL, /رجع\s*\n?--\s*اشعار دائن|رجع اشعار دائن/)
  assert.match(SQL, /574:35468/)
})

test('0290 table: one invoice, a typed number, updated_at, RLS by receivables.view, read-only to clients', () => {
  assert.match(FLAT, /CREATE TABLE public\.receivable_credit_notes \(/)
  assert.match(FLAT, /item_id uuid NOT NULL REFERENCES public\.receivable_items\(id\) ON DELETE CASCADE/)
  assert.match(FLAT, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(FLAT, /BEFORE UPDATE ON public\.receivable_credit_notes FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\)/)
  assert.match(FLAT, /ALTER TABLE public\.receivable_credit_notes ENABLE ROW LEVEL SECURITY/)
  assert.match(FLAT, /USING \(\(SELECT public\.has_permission\('receivables\.view'\)\)\)/)
  assert.match(FLAT, /REVOKE ALL ON public\.receivable_credit_notes FROM PUBLIC, anon, authenticated/)
  assert.match(FLAT, /GRANT SELECT ON public\.receivable_credit_notes TO authenticated/)
  assert.doesNotMatch(FLAT, /GRANT (?:INSERT|UPDATE|DELETE)[^;]*receivable_credit_notes/)
  // A cancelled note frees its number; the posted ones are unique per client.
  assert.match(
    FLAT,
    /CREATE UNIQUE INDEX receivable_credit_notes_number_unique ON public\.receivable_credit_notes \(company_id, upper\(btrim\(note_number\)\)\) WHERE status = 'posted'/,
  )
  assert.match(FLAT, /'credit_note_recorded', 'credit_note_voided'/)
})

test('0290 writers: the payments key, the item locked, never above the remaining, an event', () => {
  const record = body('record_receivable_credit_note')
  assert.match(record, /SECURITY DEFINER SET search_path = public, pg_temp/)
  assert.match(record, /PERFORM public\.assert_receivables_payments\(\)/)
  assert.match(record, /FROM public\.receivable_items r WHERE r\.id = p_item_id FOR UPDATE/)
  for (const token of [
    'credit_note_invalid_item',
    'invalid_credit_note_number',
    'invalid_credit_note_date',
    'invalid_amount',
    'reason_required',
    'credit_note_exceeds_remaining',
    'credit_note_number_taken',
  ])
    assert.match(record, new RegExp(`'${token}'`), token)
  assert.match(record, /'credit_note_recorded'/)
  // Checks come before the insert.
  assert.ok(record.indexOf("'credit_note_exceeds_remaining'") < record.indexOf('INSERT INTO public.receivable_credit_notes'))

  const voided = body('void_receivable_credit_note')
  assert.match(voided, /PERFORM public\.assert_receivables_payments\(\)/)
  assert.match(voided, /'credit_note_already_voided'/)
  assert.match(voided, /'credit_note_voided'/)
  assert.doesNotMatch(voided, /DELETE FROM public\.receivable_credit_notes/)

  for (const sig of [
    'record_receivable_credit_note(uuid, text, date, numeric, text)',
    'void_receivable_credit_note(uuid, text)',
    'set_receivable_credit_note_file(uuid, text, text, integer, text)',
  ]) {
    const escaped = sig.replace(/[()]/g, '\\$&')
    assert.match(FLAT, new RegExp(`REVOKE ALL ON FUNCTION public\\.${escaped} FROM PUBLIC, anon;`), sig)
    assert.match(FLAT, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${escaped} TO authenticated;`), sig)
  }
  assert.match(FLAT, /REVOKE ALL ON FUNCTION public\.receivable_item_credited\(uuid\) FROM PUBLIC, anon, authenticated/)
})

test('0290 keeps money and notes apart: a payment fits what remains after the notes', () => {
  for (const name of ['record_receivable_payment', 'update_receivable_payment'])
    assert.match(body(name), /public\.receivable_item_credited\(/, name)
  const guard = body('receivable_items_guard')
  assert.match(guard, /'receivable_item_has_credit_notes'/)
  assert.match(guard, /'receivable_below_paid'/)
  // The list: remaining after the notes, paid untouched, credited appended last.
  const view = FLAT.slice(FLAT.indexOf('CREATE OR REPLACE VIEW public.receivable_item_list'))
  const own = view.slice(0, view.indexOf('COMMENT ON VIEW'))
  assert.match(own, /\(r\.total - pa\.paid - cn\.credited\)::numeric\(14, 2\) AS remaining/)
  assert.match(own, /pa\.paid, \(r\.total/)
  assert.match(own, /AS search_text, cn\.credited FROM/)
  assert.match(own, /COALESCE\(sum\(n\.amount\), 0\)::numeric\(14, 2\) AS credited FROM public\.receivable_credit_notes n WHERE n\.item_id = r\.id AND n\.status = 'posted'/)
})

test('0290 statement: the notes are «دائن» lines, two columns appended', () => {
  assert.match(FLAT, /DROP FUNCTION public\.receivable_statement\(uuid, uuid, date, date\);/)
  assert.match(FLAT, /SELECT 'credit_note', n\.issued_on, 1,/)
  assert.match(FLAT, /x\.credit_note_id, x\.credit_note_number FROM/)
  assert.match(FLAT, /NOTIFY pgrst, 'reload schema';\s*$/)
})

test('lib: the remaining after a note, the statement label, the refusals', () => {
  assert.equal(lib.creditNoteRemainingAfter('98850.00', 15000), 83850)
  assert.equal(lib.creditNoteRemainingAfter(100, null), 100)
  assert.equal(lib.creditNoteRemainingAfter(100, Number.NaN), 100)
  assert.equal(lib.creditNoteRemainingAfter(0.3, 0.1), 0.2)
  assert.equal(
    lib.statementRowLabel({ row_kind: 'credit_note', credit_note_number: 'CN-014' }, ar),
    'اشعار دائن CN-014',
  )
  const message = (text) => lib.receivableErrorMessage({ message: text })
  assert.equal(message('credit_note_exceeds_remaining'), 'rcvErrCreditAbove')
  assert.equal(message('credit_note_number_taken'), 'rcvErrCreditNumberTaken')
  assert.equal(message('credit_note_invalid_item'), 'rcvErrCreditOnBalance')
  assert.equal(message('invalid_credit_note_date'), 'rcvErrCreditDate')
  assert.equal(message('receivable_item_has_credit_notes'), 'rcvErrHasCreditNotes')
  // The 0276 tokens keep their messages.
  assert.equal(message('invalid_items'), 'rcvErrSaveFailed')
  assert.equal(message('invalid_amount'), 'rcvErrAmount')
})

test('the dialog follows the drawing: its fields, no hints, «المتبقي بعد الاشعار»', () => {
  for (const key of [
    'rcvCreditNote',
    'rcvInvoice',
    'rcvInvoiceTotalLabel',
    'rcvRemaining',
    'rcvCreditNumber',
    'rcvCreditDate',
    'rcvAmount',
    'rcvCreditReason',
    'rcvCreditFile',
    'rcvCreditRemainingAfter',
    'rcvCreditSave',
  ])
    assert.match(DIALOG, new RegExp(`t\\('${key}'\\)`), key)
  assert.doesNotMatch(DIALOG, /\bhint=/)
  assert.doesNotMatch(DIALOG, /اختياري/)
  // Five required fields, the file without a star.
  // Five fields + the cancel reason, and since 2026-12-24 the client and
  // the project of the main page's «اشعار دائن» (picked in the dialog).
  assert.equal((DIALOG.match(/\brequired\b/g) ?? []).length, 8)
  assert.match(DIALOG, /name="rcv-credit-file"/)
  // Only open invoices, never the balance's unlisted part.
  assert.match(DIALOG, /item\.is_open && item\.kind !== 'balance'/)
  assert.match(DIALOG, /uploadReceivableFile\('credit', result\.data, file\)/)
  assert.match(DIALOG, /receivableCreditNoteSchema/)
  // The section's word since 2026-12-23: «المتبقي», never «الباقي».
  assert.equal(ar('rcvCreditRemainingAfter'), 'المتبقي بعد الاشعار')
  assert.doesNotMatch(ar('rcvErrCreditAbove'), /الباقي/)
  assert.equal(ar('rcvCreditSave'), 'حفظ الاشعار')
})

test('the account page works without 0290: the notes are a read of their own', () => {
  assert.match(DATA, /\.from\('receivable_credit_note_list'\)/)
  // The existing selects do not ask for the new column.
  assert.doesNotMatch(DATA, /select\([^)]*\bcredited\b/)
  assert.match(ACCOUNT, /fetchReceivableCreditNotes\(ids, signal\)\.then\(/)
  assert.match(ACCOUNT, /\(\) => \(\{ rows: \[\] as ReceivableCreditNoteRow\[\], failed: true \}\)/)
  assert.match(ACCOUNT, /const canCredit = canPay && !data\.creditsFailed/)
  assert.match(ACCOUNT, /t\('rcvCreditLoadError'\)/)
  // A note is cancelled, never deleted; the log names both events.
  assert.match(ACCOUNT, /kind: 'voidCredit', note/)
  assert.match(ACCOUNT, /credit_note_recorded: 'rcvEventCreditRecorded'/)
  assert.match(ACCOUNT, /credit_note_voided: 'rcvEventCreditVoided'/)
})

test('the credit note copy: no hamza, Arabic and English together', () => {
  const keys = [...AR.matchAll(/\n    (rcv(?:Credit|ErrCredit|EventCredit|StatementRowCredit)\w*|rcvErrPickInvoice|rcvErrHasCreditNotes|rcvInvoiceTotalLabel): '([^']*)',/g)]
  assert.ok(keys.length >= 25)
  for (const [, key, value] of keys) {
    assert.doesNotMatch(value, /[أإآ]/, key)
    assert.doesNotMatch(value, /يرجى|بنجاح|حدث خطا|لم يتم/, key)
    assert.match(EN, new RegExp(`\\n    ${key}: '[^']*',`), key)
  }
})
