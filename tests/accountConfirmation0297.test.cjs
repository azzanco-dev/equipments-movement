// «مصادقة حساب» (migration 0297, owner 2026-12-26: the sheet 630:6523 «اعتمد»,
// then «ابنه على اللوكل»): one numbered request per print, BC-<year>-<3 digits>,
// the amount read on the server from the statements, receivables.view.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261226110000_0297_receivable_account_confirmations.sql'
const RAW = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = RAW.replace(/^\s*--.*$/gm, '')
const flat = (text) => text.replace(/\s+/g, ' ')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

function loadLib(name) {
  const out = ts.transpileModule(read(`src/lib/${name}.ts`), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(out, {
    exports,
    require(request) {
      throw new Error(`Unexpected runtime import: ${request}`)
    },
  })
  return exports
}

// --- The migration -----------------------------------------------------------

test('0297 sorts after 0296, LF only, forward only, ends with its guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  // Only 0298 (the hours hub figure, no receivables code) and 0299 (the
  // status column of receivable_client_list) sort after it.
  assert.deepEqual(files.slice(files.indexOf(FILE) + 1), [
    // 0299: the client's status in receivable_client_list (the «الحالة» filter).
    '20261226130000_0299_receivable_client_status.sql',
    // 0301: a ninth named photo slot on a unit («صورة الهيكل (الشاصي)»).
    '20261227120000_0301_equipment_photo_chassis_frame.sql',
    // 0302: a client payment over several projects (the shares decide the line).
    '20261227130000_0302_receivable_client_payment.sql',

    '20261228100000_0303_company_stamp_bucket.sql',
    '20261228110000_0304_company_signatures.sql',
    '20261229100000_0305_second_card_company_number.sql',
    '20261229110000_0306_confirmation_future_balance_date.sql',
    '20261229120000_0307_home_document_completeness.sql',
    '20261229130000_0308_sales_additional_without_contract.sql',
    '20261229140000_0309_driver_documents.sql',
    '20261229150000_0310_supplier_price_on_rental_contracts.sql',
    '20261229160000_0311_workshop_link_outbox.sql',
    '20261231100000_0312_receivables_tab_permissions.sql',
    '20261231110000_0313_document_file_limits.sql',
    '20261231120000_0314_receivable_court_companies.sql',
    '20261231130000_0315_company_customer_number.sql',
  ])
  assert.equal(files[files.indexOf(FILE) - 1], '20261226100000_0296_card_month_allowances.sql')
  assert.ok(!RAW.includes('\r'))
  assert.match(RAW.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /RAISE EXCEPTION '0297: apply 0290 and 0293 first'/)
  // No new permission key: the statement's own receivables.view.
  assert.doesNotMatch(CODE, /INSERT INTO public\.permissions/)
  assert.doesNotMatch(CODE, /role_permissions/)
  // Nothing existing is changed or dropped.
  assert.doesNotMatch(CODE, /\b(DROP|ALTER FUNCTION|CREATE OR REPLACE)\b/)
})

test('the requests table: append-only, RLS read by receivables.view, no client write', () => {
  const table = CODE.slice(CODE.indexOf('CREATE TABLE public.receivable_account_confirmations'))
  const body = flat(table.slice(0, table.indexOf(');\n') + 2))
  for (const column of [
    'confirmation_number text NOT NULL',
    'year integer NOT NULL',
    'serial integer NOT NULL',
    'company_id uuid NOT NULL REFERENCES public.companies(id)',
    'project_id uuid REFERENCES public.projects(id)',
    'whole_company boolean NOT NULL',
    'issued_on date NOT NULL',
    'balance_date date NOT NULL',
    'amount numeric(14, 2) NOT NULL',
    'created_by uuid REFERENCES public.profiles(id)',
    'created_at timestamptz NOT NULL DEFAULT now()',
  ])
    assert.ok(body.includes(column), column)
  assert.doesNotMatch(body, /updated_at/)
  assert.match(body, /CHECK \(amount > 0\)/)
  assert.match(body, /UNIQUE \(year, serial\)/)
  assert.match(body, /receivable_account_confirmations_number_key UNIQUE/)
  assert.match(body, /CHECK \(NOT \(whole_company AND project_id IS NOT NULL\)\)/)
  const all = flat(CODE)
  assert.match(all, /ALTER TABLE public\.receivable_account_confirmations ENABLE ROW LEVEL SECURITY/)
  assert.match(
    all,
    /CREATE POLICY receivable_account_confirmations_select ON public\.receivable_account_confirmations FOR SELECT TO authenticated USING \(\(SELECT public\.has_permission\('receivables\.view'\)\)\)/,
  )
  assert.match(all, /REVOKE ALL ON public\.receivable_account_confirmations FROM PUBLIC, anon, authenticated/)
  assert.match(all, /GRANT SELECT ON public\.receivable_account_confirmations TO authenticated/)
  assert.doesNotMatch(all, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*receivable_account_confirmations/)
  // The counter: no client reads or writes it.
  assert.match(all, /ALTER TABLE public\.receivable_confirmation_counters ENABLE ROW LEVEL SECURITY/)
  assert.match(all, /REVOKE ALL ON public\.receivable_confirmation_counters FROM PUBLIC, anon, authenticated/)
  assert.doesNotMatch(all, /GRANT [^;]*receivable_confirmation_counters/)
})

test('the one writer: definer, fixed search_path, granted to authenticated only', () => {
  const start = CODE.indexOf('CREATE FUNCTION public.issue_receivable_confirmation(')
  const fn = CODE.slice(start, CODE.indexOf('\n$$;', start))
  const head = flat(fn.slice(0, fn.indexOf('AS $$')))
  assert.match(
    head,
    /issue_receivable_confirmation\( p_company_id uuid, p_project_id uuid, p_whole_company boolean, p_balance_date date \) RETURNS public\.receivable_account_confirmations LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/,
  )
  // The amount is never a parameter: it is read here.
  assert.doesNotMatch(head, /p_amount/)
  const all = flat(CODE)
  assert.match(
    all,
    /REVOKE ALL ON FUNCTION public\.issue_receivable_confirmation\(uuid, uuid, boolean, date\) FROM PUBLIC, anon;/,
  )
  assert.match(
    all,
    /GRANT EXECUTE ON FUNCTION public\.issue_receivable_confirmation\(uuid, uuid, boolean, date\) TO authenticated;/,
  )
  const body = flat(fn)
  // Signed in and receivables.view, before anything else.
  assert.match(
    body,
    /BEGIN IF auth\.uid\(\) IS NULL OR NOT public\.has_permission\('receivables\.view'\) THEN RAISE EXCEPTION 'receivables_view_required' USING ERRCODE = '42501'/,
  )
  for (const token of [
    "'invalid_balance_date'",
    "'invalid_confirmation_scope'",
    "'receivable_company_not_found'",
    "'confirmation_balance_not_due'",
  ])
    assert.ok(body.includes(`RAISE EXCEPTION ${token}`), token)
  assert.match(body, /p_balance_date IS NULL OR p_balance_date > v_today/)
  // The statements' own balance on the date.
  assert.match(
    body,
    /SELECT COALESCE\(sum\(s\.debit - s\.credit\), 0\) INTO v_amount FROM public\.receivable_company_statement\(p_company_id, NULL, p_balance_date\) s;/,
  )
  assert.match(
    body,
    /SELECT COALESCE\(sum\(s\.debit - s\.credit\), 0\) INTO v_amount FROM public\.receivable_statement\(p_company_id, p_project_id, NULL, p_balance_date\) s;/,
  )
  assert.match(body, /IF v_amount <= 0 THEN RAISE EXCEPTION 'confirmation_balance_not_due'/)
  // One series per year of the Saudi today; the counter row serialises.
  assert.match(body, /v_year integer := extract\(year FROM public\.saudi_today\(\)\)::integer;/)
  assert.match(
    body,
    /INSERT INTO public\.receivable_confirmation_counters AS c \(year, last_number\) VALUES \(v_year, 1\) ON CONFLICT \(year\) DO UPDATE SET last_number = c\.last_number \+ 1 RETURNING c\.last_number INTO v_serial;/,
  )
  assert.match(
    body,
    /'BC-' \|\| v_year::text \|\| '-' \|\| CASE WHEN v_serial < 1000 THEN lpad\(v_serial::text, 3, '0'\) ELSE v_serial::text END/,
  )
  assert.match(body, /CASE WHEN p_whole_company THEN NULL ELSE p_project_id END/)
  assert.match(body, /p_whole_company, v_today, p_balance_date, v_amount, auth\.uid\(\)/)
  // The number is taken only after every refusal.
  assert.ok(body.indexOf('confirmation_balance_not_due') < body.indexOf('receivable_confirmation_counters'))
})

// --- The client ----------------------------------------------------------------

const { accountConfirmationErrorKey, accountConfirmationFileName } = loadLib('accountConfirmation')

test('the refusals and the missing function map to their messages', () => {
  const key = (code, message) => accountConfirmationErrorKey({ code, message })
  assert.equal(key('22023', 'confirmation_balance_not_due'), 'rcvConfirmNotDue')
  assert.equal(key('22023', 'invalid_balance_date'), 'rcvConfirmDateInvalid')
  assert.equal(key('42501', 'receivables_view_required'), 'rcvConfirmDenied')
  // 0297 not applied: PostgREST does not know the function.
  assert.equal(
    key(
      'PGRST202',
      'Could not find the function public.issue_receivable_confirmation(p_balance_date, p_company_id, p_project_id, p_whole_company) in the schema cache',
    ),
    'rcvConfirmUnavailable',
  )
  assert.equal(key('42883', 'function does not exist'), 'rcvConfirmUnavailable')
  assert.equal(key('08006', 'network'), 'rcvConfirmFailed')
  assert.equal(accountConfirmationErrorKey(null), 'rcvConfirmFailed')
})

test('the suggested PDF name', () => {
  assert.equal(
    accountConfirmationFileName('مصادقة حساب', 'شركة الافق', 'كل المشاريع', 'BC-2026-001'),
    'مصادقة حساب - شركة الافق - كل المشاريع - BC-2026-001',
  )
  assert.equal(accountConfirmationFileName('مصادقة حساب', 'A/B', '', 'BC-2026-0002'), 'مصادقة حساب - A B - BC-2026-0002')
})

test('the company page offers it beside «كشف حساب», for the company and for a line', () => {
  const screen = read('src/screens/receivables/ReceivableAccountScreen.tsx')
  assert.match(screen, /import \{ AccountConfirmationDialog \} from '@\/components\/receivables\/AccountConfirmationDialog'/)
  // The company card: «كشف حساب الشركة» then «مصادقة حساب».
  const card = screen.slice(screen.indexOf('export function CompanyCard('))
  assert.ok(card.indexOf("t('rcvCompanyStatement')") < card.indexOf("t('rcvConfirmButton')"))
  assert.match(screen, /onConfirm=\{\(\) => setConfirmOpen\(true\)\}/)
  assert.match(flat(screen), /<AccountConfirmationDialog open=\{confirmOpen\} [^>]*wholeCompany \/>/)
  // The project box: «كشف حساب المشروع» then «مصادقة حساب».
  const box = screen.slice(screen.indexOf("onClick={() => onAction({ kind: 'statement' })}"))
  assert.match(flat(box.slice(0, 600)), /t\('rcvProjectStatement'\)[\s\S]*onAction\(\{ kind: 'confirm' \}\)[\s\S]*t\('rcvConfirmButton'\)/)
  assert.match(flat(screen), /<AccountConfirmationDialog open=\{dialog\?\.kind === 'confirm'\}/)
})

test('the page loads as before 0297: nothing new is read until «طباعة»', () => {
  const dialog = read('src/components/receivables/AccountConfirmationDialog.tsx')
  // The balance comes from the statements (0277 / 0293, applied).
  assert.match(dialog, /fetchReceivableCompanyStatement\(companyId, null, date\)/)
  assert.match(dialog, /fetchReceivableStatement\(companyId, projectId, null, date\)/)
  // The new function is called only from print().
  const print = dialog.slice(dialog.indexOf('const print = async'))
  assert.match(
    print.slice(0, print.indexOf('setSheet(')),
    /issueAccountConfirmation\(companyId, projectId, wholeCompany, date\)/,
  )
  assert.equal((dialog.match(/issueAccountConfirmation\(/g) || []).length, 1)
  assert.match(dialog, /accountConfirmationErrorKey\(/)
  // A balance of zero or less disables «طباعة» and says why.
  assert.match(dialog, /balance\.amount <= 0/)
  assert.match(dialog, /disabled=\{notDue\}/)
  assert.doesNotMatch(read('src/lib/receivablesData.ts'), /from\('receivable_account_confirmations'\)/)
  const data = read('src/lib/receivablesData.ts')
  assert.match(data, /supabase\.rpc\('issue_receivable_confirmation', \{/)
  assert.match(data, /p_project_id: wholeCompany \? null : projectId/)
})

test('the sheet follows the approved frame and prints alone', () => {
  const sheet = read('src/components/receivables/AccountConfirmationSheet.tsx')
  // Figma 668:23843 «مصادقة حساب / بالقالب» (approved 2026-12-27): the
  // letterhead first, the body in the drawn order, the letterhead's foot last.
  const order = [
    "title={{ ar: title, en: en('rcvConfirmSheetTitle') }}",
    "'rcvConfirmRequestNumber'",
    "'rcvConfirmRequestDate'",
    "{ar('rcvConfirmMessrs')}",
    '{nameAr}',
    '{nameEn}',
    "{en('rcvConfirmMessrs')}",
    "ar('rcvConfirmRequestText')",
    'label="rcvConfirmBalanceDate"',
    'label="rcvConfirmBalanceAmount"',
    '<WordsRows words={words} wordsEn={wordsEn} />',
    'stamp={stamp}',
    'border-dashed',
    "ar('rcvConfirmResponseBar')",
    "{ar('rcvConfirmMessrs')}: {LETTERHEAD.nameAr}",
    "{en('rcvConfirmMessrs')}: {LETTERHEAD.nameEn}",
    'text="rcvConfirmAgrees"',
    'text="rcvConfirmDisagrees"',
    'label="rcvConfirmAmount"',
    'label="rcvConfirmAmountWords"',
    "ar('rcvConfirmOnly')",
    "ar('rcvConfirmNothingElse')",
    "ar('rcvConfirmDifferences')",
    'label="rcvConfirmAuthorized"',
    'label="rcvConfirmResponseDate"',
    '<LetterheadFooter />',
  ]
  let at = 0
  for (const part of order) {
    const next = sheet.indexOf(part, at)
    assert.ok(next > 0, `in order: ${part}`)
    at = next
  }
  // The values of the date and amount boxes sit in their middle.
  const row = sheet.slice(sheet.indexOf('function Row('), sheet.indexOf('function WordsRows('))
  assert.match(row, /flex items-center justify-center text-center/)
  // The balance in words (owner 2026-12-28, «في نفس المستوى»): one Row like
  // the amount over it, the Arabic words then the English ones in the SAME
  // middle box, the labels beside the first line.
  const wordsRows = sheet.slice(
    sheet.indexOf('function WordsRows('),
    sheet.indexOf('function SignatureBoxes('),
  )
  assert.match(wordsRows, /<Row label="rcvConfirmBalanceWords" top wide>/)
  // The box stretches into the labels' room and stays centred («مده زيادة»).
  assert.match(sheet, /const WIDE_BOX = `mx-3 min-w-0 flex-1 \$\{BOX_LOOK\}`/)
  assert.match(row, /const labelWidth = wide \? 'w-\[96px\]' : 'w-\[196px\]'/)
  // Each language of the words keeps to ONE line («العربي سطر الانقليزي سطر»):
  // no wrap, and a size reckoned from the length for a very long amount.
  assert.equal((wordsRows.match(/whitespace-nowrap/g) || []).length, 2)
  assert.match(wordsRows, /fontSize: fitSize\(words, WORDS_ROOM, 11, 0\.47, 7\.5\)/)
  assert.match(wordsRows, /fontSize: fitSize\(wordsEn, WORDS_ROOM, 10\.5, 0\.53, 7\)/)
  // The request number and date sit in ONE row with the short Latin labels.
  assert.match(flat(sheet), /<dl dir="ltr" className="m-0 flex items-center gap-6">/)
  assert.match(read('src/i18n/translations.ts'), /rcvConfirmRequestDate: 'Date:',\n\s+rcvConfirmRequestNumber: 'Ref:',/)
  // Our signature and stamp have no boxes; theirs keep them.
  assert.match(flat(sheet), /<SignatureBoxes boxed=\{false\} stamp=\{stamp\}/)
  assert.match(sheet, /boxed \? `rounded-\[4px\] border \$\{SOFT\}` : ''/)
  assert.ok(
    wordsRows.indexOf('{words}') > 0 &&
      wordsRows.indexOf('{words}') < wordsRows.indexOf('{wordsEn}'),
    'the Arabic words first',
  )
  assert.match(row, /top \? 'items-start' : 'items-center'/)
  // Lighter (owner «لا تستخدم bold او medium كثير»): no bold or medium left,
  // semibold only on the client's name, the amount and the dark bar.
  assert.doesNotMatch(sheet, /font-bold|font-medium/)
  assert.equal((sheet.match(/font-semibold/g) || []).length, 3)
  const dialog = read('src/components/receivables/AccountConfirmationDialog.tsx')
  assert.match(dialog, /wordsEn: amountInWordsEn\(Number\(confirmation\.amount\)\)/)
  assert.match(dialog, /wordsEn=\{sheet\.wordsEn\}/)
  // «الرصيد» in place of «المبلغ» (owner 2026-12-28, «استبدل كلمة المبلغ بالرصيد»).
  const labels = read('src/i18n/translations.ts')
  assert.match(labels, /rcvConfirmBalanceAmount: 'الرصيد',\n\s+rcvConfirmBalanceWords: 'الرصيد كتابة',/)
  assert.match(labels, /rcvConfirmAmount: 'الرصيد',\n\s+rcvConfirmAmountWords: 'الرصيد كتابة',/)
  assert.match(labels, /rcvConfirmBalanceWords: 'Balance in words',/)
  assert.doesNotMatch(labels, /rcvConfirm\w+: '[^']*مبلغ/)
  // One soft look for every box, theirs included («الحدود كثيرة … خليها نفس
  // اللي فوق»): no darker border is left on the sheet.
  assert.doesNotMatch(sheet, /\bEMPTY\b/)
  // (the dashed line between the two parts keeps the one darker stroke)
  assert.equal((sheet.match(/border-placeholder/g) || []).length, 1)
  assert.match(sheet, /const SOFT = 'bg-surface'/)
  // Their amount and words fields stretch like our words box.
  assert.match(sheet, /<Row label="rcvConfirmAmount" wide \/>/)
  assert.match(sheet, /<Row label="rcvConfirmAmountWords" tall=\{42\} wide>/)
  // The client's unified national number was printed under its name for a
  // few hours of 2026-12-28 and taken off the same night («شيل الرقم الوطني
  // الموحد خلاص»): the letter reads nothing about the client but its names.
  assert.doesNotMatch(sheet, /commercialRegister|clientRegister/)
  assert.doesNotMatch(read('src/components/receivables/AccountConfirmationDialog.tsx'), /fetchCompanyRegister|clientRegister/)
  assert.doesNotMatch(read('src/lib/receivablesData.ts'), /fetchCompanyRegister/)
  // The client's English name prints only when it has one.
  assert.match(sheet, /const nameEn = clientNames\.en\?\.trim\(\) \|\| ''/)
  assert.match(flat(sheet), /\{nameEn && nameEn !== nameAr && \(/)
  // The square comes first on each side, with no bold lead word.
  const choice = sheet.slice(sheet.indexOf('function Choice('))
  assert.match(flat(choice), /<span className="flex items-center gap-1\.5"> \{square\} <span>\{ar\(text\)\}<\/span>/)
  assert.doesNotMatch(choice.slice(0, choice.indexOf('export interface')), /font-bold|font-semibold/)
  // Gone with the old footer: the company facts, the issue time, the page number.
  assert.doesNotMatch(sheet, /companyProfileFacts|COMPANY_PROFILE|quotationPageCss|printIssuedAtLabel/)
  assert.match(sheet, /<style>\{LETTERHEAD_PAGE_CSS\}<\/style>/)
  const css = read('src/index.css')
  assert.match(css, /html:has\(\.account-confirmation-sheet\) body > :not\(\.account-confirmation-sheet\)/)
  // No hamza on an alif in the new Arabic copy (the amount in words is the
  // library's, on the owner's word, and is not a translation key).
  const tr = read('src/i18n/translations.ts')
  const keys = tr.match(/^\s+rcvConfirm\w+:[\s\S]*?',$/gm) || []
  assert.ok(keys.length >= 60, 'both languages')
  for (const line of keys) assert.doesNotMatch(line, /[أإآ]/, line)
})
