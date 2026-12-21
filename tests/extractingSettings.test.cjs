// Owner 2026-12-10: «ابغى اضبط صفحة الاستخراج, ابغاها تكون في الاعدادات,
// وخليها بvalidation واضحة, وليش ممكن يرفض الحفظ». The extraction page is a
// Settings page (/settings/extracting, the old /extracting redirects), every
// field states its rule under itself, and every refusal of a save names its
// cause, its field and what to do.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')
const { loadExtractingModule } = require('./helpers/loadExtracting.cjs')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const plain = (value) => JSON.parse(JSON.stringify(value))

function loadLib(name) {
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      require(request) {
        throw new Error(`Unexpected runtime import: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const nav = loadLib('navPermissions')
const ready = (entries) => ({ status: 'ready', permissions: new Map(entries) })
const form = loadExtractingModule('form')
const publish = loadExtractingModule('publish')
const messages = loadExtractingModule('messages')

// --- 1. The page lives under Settings ---------------------------------------

test('the page is the Settings sub-page settings/extracting, gated on extracting.view', () => {
  assert.equal(
    nav.routePageOf(['settings', 'extracting']),
    'settings/extracting',
  )
  assert.equal(nav.routePageOf(['settings', 'extracting', 'x']), 'settings')
  assert.deepEqual(plain(nav.pageGate('settings/extracting')), [
    { key: 'extracting.view' },
  ])
  // The hub opens for its holders too; it is no sidebar entry of its own.
  const settings = nav.NAV_ENTRIES.find((entry) => entry.key === 'settings')
  assert.ok(settings.requires.some((gate) => gate.key === 'extracting.view'))
  // (`timesheet-extract`, 0266, is another page: «استخراج كروت الساعات».)
  assert.ok(!nav.NAV_ENTRIES.some((entry) => /extracting/.test(entry.key)))
  assert.equal(nav.navKeyOfPage('settings/extracting'), 'settings')
  // A user without the key never opens it.
  const none = nav.planShell(ready([['home.admin', 'all']]))
  assert.ok(!none.pages.has('settings/extracting'))
  const admin = nav.planShell(
    ready([
      ['home.admin', 'all'],
      ['extracting.view', 'all'],
    ]),
  )
  assert.ok(admin.pages.has('settings/extracting'))
  assert.equal(admin.landing, 'dashboard')
})

test('the landing: the page itself when it alone opens the hub', () => {
  const landing = (entries) => nav.planShell(ready(entries)).landing
  assert.equal(landing([['extracting.view', 'all']]), 'settings/extracting')
  // Another card of the hub: the hub, as before.
  assert.equal(
    landing([
      ['extracting.view', 'all'],
      ['users.manage', 'all'],
    ]),
    'settings',
  )
  // A listed section before the hub keeps the landing.
  assert.equal(
    landing([
      ['extracting.view', 'all'],
      ['drivers.read', 'all'],
    ]),
    'drivers',
  )
  // The old route outside the router is gone.
  assert.doesNotMatch(
    read('src', 'lib', 'navPermissions.ts'),
    /externalLanding/,
  )
  assert.doesNotMatch(read('src', 'App.tsx'), /externalLanding/)
})

test('App renders the page in the shell, the hub links it, /extracting redirects', () => {
  const app = read('src', 'App.tsx')
  assert.match(
    app,
    /import\('@\/screens\/Extracting'\)\.then\(\(module\) => module\.Extracting\)/,
  )
  assert.match(
    app,
    /\{page === 'settings\/extracting' && \(\s*<ExtractingScreen onBack=\{goBackTo\('\/settings'\)\} \/>\s*\)\}/,
  )
  const hub = read('src', 'screens', 'AdminSettings.tsx')
  assert.match(
    hub,
    /\{opens\('settings\/extracting'\) && \(\s*<AppLink\s+href="\/settings\/extracting"/,
  )
  assert.match(hub, /\{t\('extractingCardDesc'\)\}/)
  const old = read('app', 'extracting', 'page.tsx')
  assert.match(old, /redirect\('\/settings\/extracting'\)/)
  assert.doesNotMatch(old, /'use client'/)
  // The screen: the trail's back, no page-level <main> inside the shell, and
  // the permission still checked there (fail closed).
  const screen = read('src', 'screens', 'Extracting.tsx')
  assert.match(
    screen,
    /onBack=\{onBack\}\s+backLabel=\{t\('backToSettings'\)\}/,
  )
  assert.doesNotMatch(screen, /<main/)
  assert.match(screen, /permissions\.can\('extracting\.view'\)/)
})

test('the trail «الاعدادات › استخراج بيانات الاقامة» and the tab title', () => {
  assert.match(
    read('src', 'lib', 'pageTrail.ts'),
    /'settings\/extracting': \{ parents: \[SETTINGS\], name: 'extractingTitle' \}/,
  )
  assert.match(
    read('src', 'lib', 'pageTitle.ts'),
    /'settings\/extracting': \{\s+kind: 'sub',\s+name: 'extractingTitle',\s+section: 'settings',\s+\}/,
  )
})

// --- 2. The field rules -------------------------------------------------------

test('the nationality and employment lists are the ones the drivers table accepts', () => {
  const excel = read('src', 'lib', 'driverExcel.ts')
  const excelList =
    /export const DRIVER_NATIONALITIES = \[([\s\S]*?)\] as const/
      .exec(excel)[1]
      .match(/'[^']+'/g)
      .map((value) => value.slice(1, -1))
  assert.deepEqual([...form.DRIVER_NATIONALITIES], excelList)
  const m0033 = read(
    'supabase',
    'migrations',
    '20260822160000_0033_phase2_drivers_and_photo_security.sql',
  )
  const checkList =
    /nationality text NOT NULL CHECK \(nationality IN \(([\s\S]*?)\)\)/
      .exec(m0033)[1]
      .match(/'[^']+'/g)
      .map((value) => value.slice(1, -1))
  assert.deepEqual([...form.DRIVER_NATIONALITIES], checkList)
  const m0119 = read(
    'supabase',
    'migrations',
    '20261005110000_0119_external_driver_type.sql',
  )
  const employment =
    /ADD CONSTRAINT drivers_employment_type_check[\s\S]*?employment_type IN \(([\s\S]*?)\)/
      .exec(m0119)[1]
      .match(/'[^']+'/g)
      .map((value) => value.slice(1, -1))
  assert.deepEqual([...form.DRIVER_EMPLOYMENT_TYPES], employment)
})

test('a read nationality becomes the listed one', () => {
  const n = form.normalizeNationality
  assert.equal(n('يمني'), 'اليمن')
  assert.equal(n(' اليمن '), 'اليمن')
  assert.equal(n('YEMENI'), 'اليمن')
  assert.equal(n('مصرية'), 'مصر')
  assert.equal(n('بنغلاديشي'), 'بنجلاديش')
  assert.equal(n('Indian'), 'الهند')
  assert.equal(n('سودانى'), 'السودان')
  assert.equal(n('فلبيني'), 'فلبيني')
  assert.equal(n(''), '')
})

test('every field states its rule: names, lists, formats, required with ERPNext', () => {
  const base = form.createDefaultForm('10-12-2026')
  const valid = {
    ...base,
    full_name_ar: 'محمد علي',
    id_number: '2554398733',
    nationality: 'اليمن',
  }
  const only = { currentSystem: true, erpnext: false }
  const both = { currentSystem: true, erpnext: true }
  assert.deepEqual(plain(form.validateExtractionForm(valid, only)), {})
  const errors = (patch, targets = only) =>
    plain(form.validateExtractionForm({ ...valid, ...patch }, targets))
  assert.deepEqual(errors({ full_name_ar: 'م' }), {
    full_name_ar: 'invalid_name_length',
  })
  assert.deepEqual(errors({ full_name_en: 'x'.repeat(151) }), {
    full_name_en: 'invalid_name_length',
  })
  assert.deepEqual(errors({ nationality: 'فلبيني' }), {
    nationality: 'invalid_nationality',
  })
  assert.deepEqual(errors({ employment_type: 'دوام' }), {
    employment_type: 'invalid_employment_type',
  })
  assert.deepEqual(errors({ mobile_number: '05-123' }), {
    mobile_number: 'invalid_mobile',
  })
  assert.deepEqual(errors({ full_name_ar: '' }), { full_name_ar: 'required' })
  // ERPNext asks for its own fields.
  assert.deepEqual(Object.keys(errors({}, both)).sort(), [
    'date_of_birth',
    'email',
  ])
  // Each code has its message, and the list fields their choices.
  for (const code of [
    'invalid_name_length',
    'invalid_nationality',
    'invalid_employment_type',
  ])
    assert.ok(messages.FIELD_ERROR_MESSAGES[code], code)
  const card = read(
    'src',
    'components',
    'extracting',
    'ExtractionFieldsCard.tsx',
  )
  assert.match(card, /nationality: DRIVER_NATIONALITIES,/)
  assert.match(card, /employment_type: DRIVER_EMPLOYMENT_TYPES,/)
  assert.match(card, /onBlur=\{\(\) => onBlur\(key\)\}/)
  assert.match(card, /t\('extractingReadValue'\)/)
})

test('the hook checks a field when it is left and marks refused fields after a save', () => {
  const hook = read('src', 'components', 'extracting', 'useExtraction.ts')
  assert.match(hook, /const checkField = \(key: ExtractionFieldKey\) => \{/)
  assert.match(
    hook,
    /nationality: normalizeNationality\(fields\.nationality \?\? ''\)/,
  )
  assert.match(hook, /setNotice\(publishSummary\(published\)\)/)
  assert.match(hook, /const refused = publishFieldErrors\(published\)/)
  assert.match(hook, /focusFirstError\(refused, EXTRACTION_FIELDS\)/)
  assert.match(
    hook,
    /error instanceof ExtractingApiError \? error\.invalidField : undefined/,
  )
  assert.match(hook, /failureNotice\(error, 'publish_failed', mode\)/)
  const screen = read('src', 'screens', 'Extracting.tsx')
  assert.equal(
    (screen.match(/onBlur=\{extraction\.checkField\}/g) ?? []).length,
    2,
  )
})

// --- 3. Why a save is refused -------------------------------------------------

test('a refused request names its field', () => {
  const body = (patch) => ({
    targets: { currentSystem: true },
    data: {
      full_name_ar: 'محمد علي',
      id_number: '2554398733',
      nationality: 'اليمن',
      ...patch,
    },
  })
  assert.equal(publish.firstInvalidPublishField(body({})), null)
  assert.deepEqual(
    plain(publish.firstInvalidPublishField(body({ nationality: 'x' }))),
    {
      field: 'nationality',
      code: 'invalid_nationality',
    },
  )
  assert.deepEqual(
    plain(publish.firstInvalidPublishField(body({ id_number: '12' }))),
    {
      field: 'id_number',
      code: 'invalid_id_number',
    },
  )
  assert.equal(publish.firstInvalidPublishField(null), null)
  const route = read('app', 'api', 'extracting', 'publish', 'route.ts')
  assert.match(route, /const invalid = firstInvalidPublishField\(body\)/)
  assert.match(route, /apiError\('invalid_field', 400, invalid\)/)
  const client = read('src', 'lib', 'extracting', 'client.ts')
  assert.match(client, /code === 'invalid_field' &&/)
})

test('a refused driver save names its cause, never the database text', () => {
  const code = publish.driverWriteErrorCode
  const pg = (sqlState, message) => ({ code: sqlState, message })
  assert.equal(
    code(
      pg(
        '23505',
        'duplicate key value violates unique constraint "drivers_mobile_number_unique"',
      ),
      'local_create_failed',
    ),
    'local_mobile_taken',
  )
  assert.equal(
    code(
      pg(
        '23514',
        'new row for relation "drivers" violates check constraint "drivers_nationality_check"',
      ),
      'local_create_failed',
    ),
    'local_invalid_nationality',
  )
  assert.equal(
    code(
      pg('23514', 'violates check constraint "drivers_employment_type_check"'),
      'local_update_failed',
    ),
    'local_invalid_employment_type',
  )
  assert.equal(
    code(
      pg('23514', 'violates check constraint "drivers_full_name_check"'),
      'local_create_failed',
    ),
    'local_invalid_full_name',
  )
  assert.equal(
    code(
      pg('42501', 'new row violates row-level security policy'),
      'local_create_failed',
    ),
    'local_create_forbidden',
  )
  assert.equal(
    code(pg('42501', ''), 'local_update_failed'),
    'local_update_forbidden',
  )
  assert.equal(
    code(pg('XX000', 'boom'), 'local_create_failed'),
    'local_create_failed',
  )
  assert.equal(code(null, 'local_update_failed'), 'local_update_failed')

  const route = read('app', 'api', 'extracting', 'publish', 'route.ts')
  assert.match(
    route,
    /driverWriteErrorCode\(updateError, 'local_update_failed'\)/,
  )
  assert.match(
    route,
    /driverWriteErrorCode\(insertError, 'local_create_failed'\)/,
  )
  // An update RLS filtered out returns no row: refused, not «updated».
  assert.match(
    route,
    /\.eq\('id', existing\.id\)\s+\.select\('id'\)[\s\S]*?if \(!updatedRows\?\.length\)\s+return \{[\s\S]*?error: 'local_update_forbidden'/,
  )
})

test('ERPNext refusals with a known cause get their own message', () => {
  const c = publish.erpFailureCode
  assert.equal(
    c(
      'erp_user_create_failed',
      'Password is too weak. Better add a few more letters',
    ),
    'erp_password_rejected',
  )
  assert.equal(
    c('erp_user_password_failed', 'Invalid Password: Avoid sequences like abc'),
    'erp_password_rejected',
  )
  assert.equal(
    c('erp_user_create_failed', 'Mobile No 0500000000 already exists'),
    'erp_mobile_taken',
  )
  assert.equal(
    c('erp_user_create_failed', 'Username 2554398733 already exists'),
    'erp_username_taken',
  )
  assert.equal(
    c('erp_user_create_failed', 'User with email a@b.co already exists'),
    'erp_user_exists',
  )
  assert.equal(
    c('erp_user_create_failed', 'a@b is not a valid Email Address'),
    'erp_email_invalid',
  )
  assert.equal(
    c('erp_employee_create_failed', 'Duplicate entry for Employee Number E-1'),
    'erp_employee_number_taken',
  )
  assert.equal(
    c('erp_employee_create_failed', 'Mandatory field: Last Name'),
    'erp_field_missing',
  )
  assert.equal(
    c('erp_employee_create_failed', 'Something else'),
    'erp_employee_create_failed',
  )
  // Only the four write steps are refined.
  assert.equal(c('erp_connection_failed', 'password'), 'erp_connection_failed')
  assert.deepEqual(
    plain(
      publish.refineErpFailure({
        status: 'failed',
        error: 'erp_user_create_failed',
        details: 'weak password',
      }),
    ),
    {
      status: 'failed',
      error: 'erp_password_rejected',
      details: 'weak password',
    },
  )
  const route = read('app', 'api', 'extracting', 'publish', 'route.ts')
  assert.match(
    route,
    /publishErpNext\(data, mode, employmentEdited\)\.then\(refineErpFailure\)/,
  )
})

test('the ERPNext lists are checked before any ERPNext write', () => {
  const route = read('app', 'api', 'extracting', 'publish', 'route.ts')
  const handler = route.slice(route.indexOf('async function publishErpNext'))
  const check = handler.indexOf(
    'const invalidReference = await invalidErpReference(erp, data)',
  )
  const user = handler.indexOf(
    'const user = await ensureErpUser(erp, data, mode)',
  )
  assert.ok(check > -1 && user > check)
  // Called once, there only.
  assert.equal(
    (route.match(/invalidErpReference\(erp, data\)/g) ?? []).length,
    1,
  )
})

test('every refusal code has a message, a field where it has one, and both languages', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  const ar = translations.slice(0, translations.indexOf('\n  en: {'))
  const en = translations.slice(translations.indexOf('\n  en: {'))
  const codes = [
    'invalid_field',
    'local_create_forbidden',
    'local_update_forbidden',
    'local_mobile_taken',
    'local_invalid_mobile',
    'local_invalid_nationality',
    'local_invalid_employment_type',
    'local_invalid_full_name',
    'local_invalid_name_en',
    'local_invalid_id_number',
    'local_id_number_taken',
    'erp_password_rejected',
    'erp_mobile_taken',
    'erp_employee_number_taken',
    'erp_username_taken',
    'erp_email_invalid',
    'erp_field_missing',
  ]
  for (const code of codes)
    assert.notEqual(
      messages.errorMessageKey(code),
      'extractingErrUnknown',
      code,
    )
  assert.equal(messages.ERROR_FIELDS.local_mobile_taken, 'mobile_number')
  assert.equal(messages.ERROR_FIELDS.erp_user_exists, 'email')
  assert.equal(messages.ERROR_FIELDS.erp_designation_not_found, 'occupation')
  assert.equal(messages.ERROR_FIELDS.erp_password_rejected, 'password')
  // Update mode refused to a non-admin: said so, not «no permission».
  assert.equal(
    messages.requestErrorMessageKey('forbidden', 'update'),
    'extractingErrUpdateAdminOnly',
  )
  assert.equal(
    messages.requestErrorMessageKey('forbidden', 'create'),
    'extractingErrForbidden',
  )

  const keyOf = (section, key) =>
    new RegExp(`\\n    ${key}:\\s*'([^']*)'`).exec(section)?.[1]
  const keys = new Set([
    ...codes.map(messages.errorMessageKey),
    ...Object.values(messages.FIELD_ERROR_MESSAGES).filter((key) =>
      key.startsWith('extracting'),
    ),
    'extractingCardDesc',
    'extractingSelectNationality',
    'extractingSelectEmploymentType',
    'extractingReadValue',
    'extractingErrUpdateAdminOnly',
    'extractingDoneAll',
    'extractingDoneDriverOnly',
    'extractingDoneErpOnly',
    'extractingDoneNone',
    'extractingPartialUserOnly',
    'extractingErpDetails',
    'extractingErrLocalCreate',
    'extractingErrLocalUpdate',
    'extractingErrErpUserCreate',
    'extractingErrErpEmployeeCreate',
    'extractingErrErpConnection',
  ])
  for (const key of keys) {
    const arabic = keyOf(ar, key)
    assert.ok(arabic, `${key} (ar)`)
    assert.ok(keyOf(en, key), `${key} (en)`)
    assert.doesNotMatch(arabic, /[أإآ]/, key)
    assert.doesNotMatch(arabic, /يرجى|بنجاح|حدث خطا|^تم |لم يتم/, key)
  }
})

test('after a save the notice says what was saved and what was not', () => {
  const s = (current, erp) =>
    plain(
      messages.publishSummary({
        currentSystem: { status: current },
        erpnext: { status: erp },
      }),
    )
  assert.deepEqual(s('created', 'skipped'), {
    tone: 'success',
    message: 'extractingDoneAll',
  })
  assert.deepEqual(s('existing', 'updated'), {
    tone: 'success',
    message: 'extractingDoneAll',
  })
  assert.deepEqual(s('created', 'failed'), {
    tone: 'warning',
    message: 'extractingDoneDriverOnly',
  })
  assert.deepEqual(s('created', 'partial'), {
    tone: 'warning',
    message: 'extractingDoneDriverOnly',
  })
  assert.deepEqual(s('failed', 'created'), {
    tone: 'warning',
    message: 'extractingDoneErpOnly',
  })
  assert.deepEqual(s('failed', 'skipped'), {
    tone: 'danger',
    message: 'extractingDoneNone',
  })
  assert.deepEqual(
    plain(
      messages.publishFieldErrors({
        currentSystem: { status: 'failed', error: 'local_mobile_taken' },
        erpnext: { status: 'failed', error: 'erp_company_not_found' },
      }),
    ),
    {
      mobile_number: 'extractingErrLocalMobileTaken',
      company: 'extractingErrErpCompany',
    },
  )
  // ERPNext's own text is folded, never the message.
  const card = read('src', 'components', 'extracting', 'PublishResultCard.tsx')
  assert.match(card, /<details className="text-xs text-muted">/)
  assert.match(card, /t\('extractingErpDetails'\)/)
  assert.match(card, /result\.status === 'partial'/)
  assert.doesNotMatch(card, /border-danger bg-danger-soft/)
})
