// «مديونيات العملاء» — one payment of the CLIENT over several projects
// (owner 2026-12-27, «سوي السداد على مستوى العميل», after «مرات تجي حوالة
// مقسمة على اكثر من فاتورة, والفواتير موزعة على اكثر من مشروع كيف بنسوي
// السداد؟»). The migration 0302, the data layer, the dialog and the readers
// are read as source; the error map runs.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261227130000_0302_receivable_client_payment.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = RAW.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const flat = (text) => text.replace(/\s+/g, ' ').trim()

/** The body of the function or view created under `head`. */
function block(head) {
  const at = CODE.indexOf(head)
  assert.ok(at >= 0, head)
  const dollar = CODE.indexOf('$$;', at)
  const semi = CODE.indexOf(';\n', at)
  return CODE.slice(at, head.startsWith('CREATE OR REPLACE VIEW') ? semi : dollar + 3)
}

function load(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(`(function (exports, require) {${output}\n})`, vm.createContext({}), {
    filename: file,
  })(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const RECORD = block('CREATE OR REPLACE FUNCTION public.record_receivable_payment(')
const UPDATE = block('CREATE OR REPLACE FUNCTION public.update_receivable_payment(')
const VOID = block('CREATE OR REPLACE FUNCTION public.void_receivable_payment(')
const STATEMENT = block('CREATE OR REPLACE FUNCTION public.receivable_statement(')
const COMPANY = block('CREATE FUNCTION public.receivable_company_statement(')
const LIST = block('CREATE OR REPLACE VIEW public.receivable_payment_list')

// --- the file ------------------------------------------------------------------

test('0302 sorts after 0301, LF only, ends with its checks and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261227120000_0301_equipment_photo_chassis_frame.sql')
  assert.match(files[files.indexOf(FILE) + 1], /_0303_company_stamp_bucket\.sql$/)
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /RAISE EXCEPTION '0302: a stored share sits off its payment''s line'/)
  assert.match(CODE, /RAISE EXCEPTION '0302: receivable_payment_list reads a stored payment off its line'/)
  // No stored row is rewritten: outside the function bodies nothing writes.
  const top = CODE.replace(/AS \$\$[\s\S]*?\$\$;/g, '').replace(/DO \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(top, /\b(UPDATE|INSERT|DELETE|ALTER)\b/)
  // The header lists the readers changed and left, the live screens and
  // the rehearsal.
  for (const words of [
    'Readers checked and left',
    'The live screens after 0302',
    'Rehearsal (the lead runs it',
    'ROLLBACK;',
    'receivable_project_list and receivable_client_list',
  ])
    assert.ok(RAW.includes(words), words)
  // 0299 (not applied) is the only one to replace receivable_client_list.
  assert.doesNotMatch(CODE, /VIEW public\.receivable_client_list/)
})

// --- the writers ---------------------------------------------------------------

test('the writers keep their arguments and grants', () => {
  assert.ok(RECORD.startsWith(
    'CREATE OR REPLACE FUNCTION public.record_receivable_payment(\n  p_company_id uuid,\n  p_project_id uuid,\n  p_amount numeric,\n  p_paid_on date,\n  p_method text,\n  p_reference text,\n  p_note text,\n  p_allocations jsonb\n)',
  ))
  assert.ok(UPDATE.startsWith(
    'CREATE OR REPLACE FUNCTION public.update_receivable_payment(\n  p_payment_id uuid,\n  p_amount numeric,\n  p_paid_on date,\n  p_method text,\n  p_reference text,\n  p_note text,\n  p_allocations jsonb\n)',
  ))
  assert.ok(VOID.startsWith('CREATE OR REPLACE FUNCTION public.void_receivable_payment(p_payment_id uuid, p_reason text)'))
  for (const signature of [
    'record_receivable_payment(uuid, uuid, numeric, date, text, text, text, jsonb)',
    'update_receivable_payment(uuid, numeric, date, text, text, text, jsonb)',
    'void_receivable_payment(uuid, text)',
    'receivable_statement(uuid, uuid, date, date)',
    'receivable_company_statement(uuid, date, date)',
  ]) {
    assert.ok(CODE.includes(`REVOKE ALL ON FUNCTION public.${signature} FROM PUBLIC, anon;`), signature)
    assert.ok(CODE.includes(`GRANT EXECUTE ON FUNCTION public.${signature} TO authenticated;`), signature)
  }
  for (const body of [RECORD, UPDATE, VOID]) {
    assert.match(body, /SECURITY DEFINER\nSET search_path = public, pg_temp/)
    assert.match(body, /PERFORM public\.assert_receivables_payments\(\);/)
  }
})

test('a share may sit on any line of the client, never on another client', () => {
  for (const body of [RECORD, UPDATE]) {
    assert.match(body, /RAISE EXCEPTION 'allocation_item_mismatch'/)
    assert.match(body, /DETAIL = 'item=' \|\| v_item\.id/)
    // The project no longer refuses a share.
    assert.doesNotMatch(body, /v_item\.project_id IS DISTINCT FROM/)
  }
  assert.match(RECORD, /IF v_item\.company_id <> p_company_id THEN\s+RAISE EXCEPTION 'allocation_item_mismatch'/)
  assert.match(UPDATE, /IF v_item\.company_id <> v_old\.company_id THEN\s+RAISE EXCEPTION 'allocation_item_mismatch'/)
  // p_project_id is still checked to exist.
  assert.match(RECORD, /IF p_project_id IS NOT NULL AND NOT EXISTS \(SELECT 1 FROM public\.projects p WHERE p\.id = p_project_id\) THEN\s+RAISE EXCEPTION 'invalid_project'/)
  // The other tokens stay.
  for (const token of ['invalid_allocations', 'allocation_exceeds_remaining', 'allocations_not_equal', 'invalid_amount', 'invalid_payment_date', 'invalid_method', 'invalid_reference'])
    assert.ok(RECORD.includes(`'${token}'`) && UPDATE.includes(`'${token}'`), token)
})

test('the stored line is the oldest share\'s, and the locks keep their order', () => {
  const oldest = /SELECT r\.project_id INTO v_project\s+FROM public\.receivable_items r\s+WHERE r\.id = ANY \(v_ids\)\s+ORDER BY r\.issue_date, r\.id\s+LIMIT 1;/
  assert.match(RECORD, oldest)
  assert.match(UPDATE, oldest)
  assert.match(RECORD, /p_company_id, v_project, v_amount, p_paid_on, p_method, v_reference, v_note, auth\.uid\(\)/)
  assert.match(UPDATE, /note = v_note,\s+project_id = v_project\s+WHERE id = p_payment_id;/)
  // Items locked in id order; the update and the void lock the payment first.
  assert.match(RECORD, /WHERE r\.id = ANY \(v_ids\)\s+ORDER BY r\.id\s+FOR UPDATE/)
  for (const body of [UPDATE, VOID])
    assert.ok(
      body.indexOf('FROM public.receivable_payments p WHERE p.id = p_payment_id FOR UPDATE') <
        body.indexOf('UPDATE public.receivable_payments'),
    )
  assert.match(UPDATE, /ORDER BY r\.id\s+FOR UPDATE;/)
})

test('the log: one event on one line as before, else one per line with its share', () => {
  // Record: the one event of before, payload keys unchanged.
  assert.match(
    flat(RECORD),
    /IF v_lines = 1 THEN .*VALUES \(p_company_id, v_project, 'payment_recorded', v_id, jsonb_build_object\('amount', v_amount, 'method', p_method, 'paid_on', p_paid_on, 'reference', v_reference, 'items', v_numbers\), auth\.uid\(\)\);/,
  )
  assert.match(flat(RECORD), /'items', l\.items, 'line_amount', l\.line_amount, 'lines', v_lines\)/)
  assert.match(flat(RECORD), /GROUP BY r\.project_id \) l ORDER BY l\.first_day, l\.project_id NULLS LAST;/)
  // Update: the old and new lines together.
  assert.match(flat(UPDATE), /IF v_lines = 1 THEN .*'items', v_items, 'old_items', v_old_items\), auth\.uid\(\)\);/)
  for (const key of ["'line_amount', COALESCE(n.line_amount, 0)", "'old_line_amount', COALESCE(o.line_amount, 0)", "'lines', v_lines"])
    assert.ok(UPDATE.includes(key), key)
  // Void.
  assert.match(flat(VOID), /IF v_lines <= 1 THEN .*VALUES \(v_old\.company_id, v_old\.project_id, 'payment_voided', p_payment_id, jsonb_build_object\('amount', v_old\.amount, 'reason', v_reason, 'paid_on', v_old\.paid_on\), auth\.uid\(\)\);/)
  assert.match(flat(VOID), /'line_amount', l\.line_amount, 'lines', v_lines\)/)
})

// --- the readers ---------------------------------------------------------------

test('a project\'s statement reads a payment through its share\'s item', () => {
  const payment = STATEMENT.slice(STATEMENT.indexOf("SELECT 'payment'"), STATEMENT.indexOf("SELECT 'credit_note'"))
  assert.match(payment, /WHERE r\.company_id = p_company_id\s+AND r\.project_id IS NOT DISTINCT FROM p_project_id\s+AND p\.status = 'posted'/)
  assert.doesNotMatch(payment, /p\.project_id|p\.company_id/)
  // Same columns as 0290 (CREATE OR REPLACE keeps the return type).
  assert.match(STATEMENT, /credit_note_id uuid,\n  credit_note_number text\n\)/)
})

test('the company statement: one row per payment, payment_lines appended', () => {
  assert.match(CODE, /DROP FUNCTION public\.receivable_company_statement\(uuid, date, date\);\n\nCREATE FUNCTION public\.receivable_company_statement\(/)
  assert.match(COMPANY, /credit_note_number text,\n  project_id uuid,\n  payment_lines integer\n\)/)
  const payment = COMPANY.slice(COMPANY.indexOf("SELECT 'payment'"), COMPANY.indexOf("SELECT 'credit_note'"))
  assert.match(payment, /0::numeric, sum\(a\.amount\), \(array_agg\(a\.id ORDER BY a\.id\)\)\[1\]/)
  assert.match(payment, /WHERE r\.company_id = p_company_id\s+AND p\.status = 'posted'\s+GROUP BY p\.id/)
  assert.match(payment, /string_agg\(r\.invoice_number, '، ' ORDER BY r\.issue_date, r\.id\)/)
  assert.match(payment, /count\(DISTINCT COALESCE\(r\.project_id::text, ''\)\)::integer/)
  // The order and the running balance as before.
  assert.match(COMPANY, /WINDOW w AS \(ORDER BY i\.row_date, i\.ord, i\.created_at, i\.tie\)/)
})

test('«السدادات»: the columns of 0277 kept, four appended', () => {
  const columns = (text) =>
    text
      .slice(text.indexOf('AS\nSELECT') + 9, text.indexOf('\nFROM public.receivable_payments p'))
      .split(',\n')
      .map((column) => column.trim().split(/\s+AS\s+/).pop().split('.').pop())
  const old = read('supabase', 'migrations', '20261223110000_0277_receivables_readers.sql')
  const before = columns(old.slice(old.indexOf('CREATE VIEW public.receivable_payment_list')))
  const after = columns(LIST)
  assert.deepEqual(after.slice(0, before.length), before)
  assert.deepEqual(after.slice(before.length), ['lines', 'line_count', 'project_ids', 'lines_search'])
  assert.match(LIST, /WITH \(security_invoker = true\)/)
  assert.match(LIST, /'issue_date', r\.issue_date, 'amount', a\.amount,\s+'project_id', r\.project_id\)/)
  assert.ok(CODE.includes('REVOKE ALL ON public.receivable_payment_list FROM PUBLIC, anon;'))
  assert.ok(CODE.includes('GRANT SELECT ON public.receivable_payment_list TO authenticated;'))
})

// --- the screens ---------------------------------------------------------------

const DATA = read('src', 'lib', 'receivablesData.ts')
const DIALOG = read('src', 'components', 'receivables', 'ReceivablePaymentDialog.tsx')
const PARTS = read('src', 'components', 'receivables', 'parts.tsx')
const TAB = read('src', 'components', 'receivables', 'ReceivablesPaymentsTab.tsx')
const ACCOUNT = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')

test('the data layer: every line of the client, the lines of a payment, the project filter', () => {
  const open = DATA.slice(DATA.indexOf('export async function fetchReceivableClientOpenItems'))
  assert.match(open.slice(0, 900), /\.eq\('company_id', companyId\)/)
  assert.doesNotMatch(open.slice(0, open.indexOf('\n}\n')), /project_id/)
  assert.match(DATA, /const PAYMENT_PAGE_SELECT = `\$\{PAYMENT_SELECT\},lines,line_count`/)
  const page = DATA.slice(DATA.indexOf('export async function fetchReceivablePaymentPage'))
  assert.match(page, /request = request\.overlaps\('project_ids', ids\)/)
  assert.match(page, /if \(result\.error && paymentLinesMissing\(result\.error\)\) result = await read\(false\)/)
  assert.match(page, /\[\.\.\.kept, 'lines_search'\]/)
  // The single read of «تعديل السداد» needs no 0302 column.
  const single = DATA.slice(DATA.indexOf('export async function fetchReceivablePayment('))
  assert.match(single.slice(0, 400), /\.select\(`\$\{PAYMENT_SELECT\},file_size`\)/)
})

test('the dialog: one client, all his lines, the page\'s project first', () => {
  assert.doesNotMatch(DIALOG, /fetchReceivableProjects|fetchReceivableOpenItems\b|setAccount|rcvErrPickAccount/)
  assert.match(DIALOG, /await fetchReceivableClientOpenItems\(companyId\)/)
  assert.match(DIALOG, /fetchReceivableClientOpenItems\(\s*payment\.company_id,\s*own\.map\(\(share\) => share\.item_id\),\s*\)/)
  assert.match(DIALOG, /void loadItems\(fixed\.client\.value, \{ projectId: fixed\.projectId \}, preselect \?\? null\)/)
  assert.match(DIALOG, /\.filter\(\(row\) => !line \|\| row\.project_id === line\.projectId\)/)
  assert.match(DIALOG, /\.\.\.rows\.filter\(\(item\) => item\.project_id === fixed\.projectId\),\s*\.\.\.rows\.filter\(\(item\) => item\.project_id !== fixed\.projectId\),/)
  // The shares follow the amount oldest first over the picked items.
  assert.match(DIALOG, /distributePayment\(\s*amountValue,\s*pickedItems\.map/)
  assert.match(DIALOG, /projectId: fixed \? fixed\.projectId : \(firstShare\?\.project_id \?\? null\)/)
  // Each item names its project when the client has several lines.
  assert.match(DIALOG, /severalLines \? projectName\(lang, t, item\) : null/)
  assert.match(DIALOG, /\{severalLines && \(\s*<th className="px-3 py-2 text-start font-medium">\{t\('rcvProject'\)\}<\/th>/)
})

test('the lists and the log show the lines and each line\'s share', () => {
  assert.match(PARTS, /export function paymentLinesName\(/)
  assert.match(PARTS, /return lines\.map\(\(line\) => projectName\(lang, t, line\)\)\.join\('، '\)/)
  assert.equal((TAB.match(/paymentLinesName\(lang, t, row\)/g) ?? []).length, 2)
  assert.match(ACCOUNT, /const part = event\.event_type\.startsWith\('payment'\) && payload\.line_amount != null/)
  assert.match(ACCOUNT, /payloadAmount\(part \? payload\.line_amount : payload\.amount\)/)
  assert.match(ACCOUNT, /t\('rcvPartOfPayment'\)\.replace\('\{amount\}', payloadAmount\(payload\.amount\)\)/)
})

test('the refusal of another client\'s invoice has its own message', () => {
  const lib = load('receivables')
  const map = new Map(lib.RECEIVABLE_ERROR_MESSAGES)
  assert.equal(map.get('allocation_item_mismatch'), 'rcvErrOtherClient')
  const translations = read('src', 'i18n', 'translations.ts')
  const ar = translations.slice(0, translations.indexOf('\n  en: {'))
  const en = translations.slice(translations.indexOf('\n  en: {'))
  for (const [key, arabic] of [
    ['rcvErrOtherClient', 'فاتورة من عميل اخر، اختر فواتير العميل نفسه'],
    ['rcvSeveralProjects', 'عدة مشاريع'],
    ['rcvPartOfPayment', 'من سداد {amount}'],
  ]) {
    assert.ok(ar.includes(`\n    ${key}: '${arabic}',`), key)
    assert.match(en, new RegExp(`\\n    ${key}: '[^']+',`), key)
    assert.doesNotMatch(arabic, /[أإآ]/)
  }
})

// --- the amount a little over or under its invoices (owner 2026-12-27) ---------
// «مرات يكون مبلغ الحوالة زايد ومايكون حق اي فاتورة … حاليا البرنامج يرفض يكون
// زايد او ناقص», then «لا مو شرط يطلع المهم انها تمشي, بس يوضح لي قبل ارفع
// انها زايدة او ناقصة»: a difference up to the limit passes, said before the save.

test('the limit is defined once in SQL and mirrored once in the lib', () => {
  const limit = block('CREATE FUNCTION public.receivable_payment_tolerance(')
  assert.match(limit, /RETURNS numeric\s+LANGUAGE sql\s+IMMUTABLE\s+SET search_path = public, pg_temp/)
  assert.match(limit, /SELECT 10\.00::numeric\(14, 2\);/)
  assert.ok(CODE.includes('REVOKE ALL ON FUNCTION public.receivable_payment_tolerance() FROM PUBLIC, anon, authenticated;'))
  assert.ok(!/GRANT [^;]*receivable_payment_tolerance/.test(CODE))
  assert.ok(CODE.indexOf('CREATE FUNCTION public.receivable_payment_tolerance(') < CODE.indexOf('CREATE OR REPLACE FUNCTION public.record_receivable_payment('))
  assert.match(CODE, /IF public\.receivable_payment_tolerance\(\) <> 10\.00/)
  const lib = read('src', 'lib', 'receivables.ts')
  assert.match(lib, /export const RECEIVABLE_PAYMENT_TOLERANCE = 10\n/)
})

test('the writers refuse only a difference beyond the limit', () => {
  for (const body of [RECORD, UPDATE]) {
    assert.ok(!body.includes('v_sum <> v_amount'))
    const at = body.indexOf('IF abs(v_amount - v_sum) > public.receivable_payment_tolerance() THEN')
    assert.ok(at > 0)
    assert.match(body.slice(at, at + 200), /RAISE EXCEPTION 'allocations_not_equal'/)
    // every share still fits its item; the amount stays above zero
    assert.ok(body.includes("'allocation_exceeds_remaining'"))
    assert.ok(body.includes("'invalid_amount'"))
  }
  // no column: the payment keeps its amount, the client gets its shares
  assert.ok(!/ALTER TABLE/.test(CODE))
  assert.match(flat(COMPANY), /sum\(a\.amount\)/)
})

test('paymentFit: matched, over, under, short and beyond the limit', () => {
  const lib = load('receivables')
  const fit = (amount, rows) => ({ ...lib.paymentFit(amount, rows) })
  assert.deepEqual(fit(100, [{ remaining: 100, share: 100 }]), { fit: 'matched', by: 0, canCloseAll: false })
  // over: the shares are the full remainders, the amount above them
  assert.deepEqual(fit(100.75, [{ remaining: 60, share: 60 }, { remaining: 40, share: 40 }]), { fit: 'over', by: 0.75, canCloseAll: false })
  // short: the spread oldest first leaves 0.60 on the last invoice
  assert.deepEqual(fit(99.4, [{ remaining: 60, share: 60 }, { remaining: 40, share: 39.4 }]), { fit: 'short', by: 0.6, canCloseAll: true })
  // under: closed in full, the shares above the amount
  assert.deepEqual(fit(99.4, [{ remaining: 60, share: 60 }, { remaining: 40, share: 40 }]), { fit: 'under', by: 0.6, canCloseAll: false })
  // beyond, either way
  assert.equal(fit(100, [{ remaining: 110.01, share: 110.01 }]).fit, 'beyond')
  assert.equal(fit(120.5, [{ remaining: 100, share: 100 }]).fit, 'beyond')
  // a rest above the limit is a plain partial payment, no notice
  assert.deepEqual(fit(50, [{ remaining: 100, share: 50 }]), { fit: 'matched', by: 0, canCloseAll: false })
  // exactly the limit passes
  assert.equal(fit(110, [{ remaining: 100, share: 100 }]).fit, 'over')
})

test('the dialog: a notice before the save, «اقفل الفواتير كاملة», the limit named', () => {
  const dialog = read('src', 'components', 'receivables', 'ReceivablePaymentDialog.tsx')
  assert.match(dialog, /const fit = paymentFit\(/)
  assert.match(dialog, /if \(fit\.fit === 'beyond'\) \{\s+setMessage\('rcvErrDifferenceAboveLimit'\)/)
  assert.ok(!dialog.includes("setMessage('rcvErrSharesNotEqual')"))
  assert.match(dialog, /\(fit\.fit === 'over' \|\| fit\.fit === 'under' \|\| fit\.fit === 'short'\) && \(\s+<Notice\s+tone="warning"/)
  assert.match(dialog, /fit\.canCloseAll && fit\.fit !== 'over' \? \(\s+<Button variant="outline" size="sm" disabled=\{busy\} onClick=\{closeAll\}>\s+\{t\('rcvCloseInvoicesInFull'\)\}/)
  assert.match(dialog, /fit\.fit === 'over' \? 'rcvAmountOverInvoices' : 'rcvAmountUnderInvoices'/)
  assert.match(dialog, /values=\{\{ limit: formatAmount\(RECEIVABLE_PAYMENT_TOLERANCE\) \}\}/)
  // «مطابق» only at zero; a difference within the limit is amber, beyond it red
  assert.match(dialog, /fit\.fit === 'beyond'\s+\? 'text-danger'\s+: totals\.difference !== 0 && 'text-warning'/)
  const closeAll = dialog.slice(dialog.indexOf('const closeAll = () => {'), dialog.indexOf('const closeAll = () => {') + 400)
  assert.match(closeAll, /setSharesTouched\(true\)/)
  assert.match(closeAll, /amountText\(amountOf\(item\.remaining\)\)/)

  const lib = load('receivables')
  assert.equal(new Map(lib.RECEIVABLE_ERROR_MESSAGES).get('allocations_not_equal'), 'rcvErrDifferenceAboveLimit')
  const translations = read('src', 'i18n', 'translations.ts')
  const ar = translations.slice(0, translations.indexOf('\n  en: {'))
  const en = translations.slice(translations.indexOf('\n  en: {'))
  for (const [key, arabic] of [
    ['rcvErrDifferenceAboveLimit', 'الفرق بين المبلغ والفواتير اكبر من {limit}، راجع المبلغ او الفواتير'],
    ['rcvAmountOverInvoices', 'المبلغ زايد عن الفواتير بـ {amount}'],
    ['rcvAmountUnderInvoices', 'المبلغ ناقص عن الفواتير بـ {amount}'],
    ['rcvCloseInvoicesInFull', 'اقفل الفواتير كاملة'],
  ]) {
    assert.ok(ar.includes(`\n    ${key}: '${arabic}',`), key)
    assert.match(en, new RegExp(`\\n    ${key}: '[^']+',`), key)
    assert.doesNotMatch(arabic, /[أإآ]/)
  }
})
