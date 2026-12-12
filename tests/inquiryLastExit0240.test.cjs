const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The inquiry names the last exit of a unit the reader cannot open (owner
// 2026-12-12, «خل الايجنت الثاني يشتغل على الـ Migration حق اخر حركة»): a
// unit that is outside read «لا توجد حركات بعد» to a foreman who had no
// movement on it. Migration 0240 adds one narrow function; the card shows the
// project and foreman of a project exit, who is responsible for a workshop
// exit, and the date, and nothing more. Made-up rows, no network.
const root = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')

function load(name) {
  const file = path.join(root, 'src', 'lib', `${name}.ts`)
  const output = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInContext(
    `(function (exports, require) {${output}\n})`,
    vm.createContext({}),
    { filename: file },
  )(exports, (requested) => {
    throw new Error(`Unexpected module: ${requested}`)
  })
  return exports
}

const hidden = load('inquiryHiddenVisit')
const plain = (value) => JSON.parse(JSON.stringify(value))

const AT = '2026-12-07T11:04:00+00:00'
// The presence row of a unit that is outside, as a reader who cannot read
// its last exit gets it: the id masked, the type, context and time given.
const outside = {
  siteOpen: false,
  workshopOpen: false,
  lastMovementId: null,
  lastMovementType: 'exit',
  lastMovementContext: 'site',
  lastMovementAt: AT,
}
const exitRow = {
  exit_context: 'site',
  // PostgREST may print the same instant in another form.
  exit_at: '2026-12-07T11:04:00.000Z',
  project_name_ar: 'مشروع ا',
  project_name_en: 'Project A',
  foreman_name: 'Foreman A',
}

const migration = read(
  'supabase',
  'migrations',
  '20261212140000_0240_inquiry_last_exit.sql',
)

test('hidden: the unit is outside and the latest exit carries no id', () => {
  assert.equal(hidden.inquiryLastExitIsHidden(outside), true)
  // A reader who may read the exit has its id: the visits show it.
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, lastMovementId: 'm1' }), false)
  // A unit inside a project or the workshop is the open visit's case.
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, siteOpen: true }), false)
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, workshopOpen: true }), false)
  // Never moved, a latest entry, an unknown context, no time, no row.
  assert.equal(
    hidden.inquiryLastExitIsHidden({ ...outside, lastMovementType: null, lastMovementAt: null }),
    false,
  )
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, lastMovementType: 'entry' }), false)
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, lastMovementContext: 'other' }), false)
  assert.equal(hidden.inquiryLastExitIsHidden({ ...outside, lastMovementAt: null }), false)
  assert.equal(hidden.inquiryLastExitIsHidden(null), false)
  assert.equal(hidden.inquiryLastExitIsHidden(undefined), false)
})

test('a project exit: the project, the foreman and the date', () => {
  const expected = {
    context: 'site',
    at: AT,
    projectNameAr: 'مشروع ا',
    projectNameEn: 'Project A',
    personName: 'Foreman A',
  }
  assert.deepEqual(plain(hidden.inquiryHiddenLastExit(outside, [exitRow])), expected)
  // One row or an array holding it.
  assert.deepEqual(plain(hidden.inquiryHiddenLastExit(outside, exitRow)), expected)
})

test('a workshop exit: who is responsible and the date, never a project', () => {
  const workshop = { ...outside, lastMovementContext: 'workshop' }
  assert.deepEqual(
    plain(
      hidden.inquiryHiddenLastExit(workshop, [
        { ...exitRow, exit_context: 'workshop', foreman_name: 'Workshop B' },
      ]),
    ),
    {
      context: 'workshop',
      at: AT,
      projectNameAr: null,
      projectNameEn: null,
      personName: 'Workshop B',
    },
  )
})

test('before 0240 is applied, or a failed read: the place and the date alone', () => {
  const bare = {
    context: 'site',
    at: AT,
    projectNameAr: null,
    projectNameEn: null,
    personName: null,
  }
  // The screen passes null for an error (a missing function included).
  assert.deepEqual(plain(hidden.inquiryHiddenLastExit(outside, null)), bare)
  assert.deepEqual(plain(hidden.inquiryHiddenLastExit(outside, [])), bare)
  assert.deepEqual(plain(hidden.inquiryHiddenLastExit(outside, 'nonsense')), bare)
  // Names the database masks (a reader with no create key) stay empty.
  assert.deepEqual(
    plain(
      hidden.inquiryHiddenLastExit(outside, [
        { ...exitRow, project_name_ar: null, project_name_en: null, foreman_name: '  ' },
      ]),
    ),
    bare,
  )
})

test('a movement recorded between the two reads never lends its names', () => {
  const bare = {
    context: 'site',
    at: AT,
    projectNameAr: null,
    projectNameEn: null,
    personName: null,
  }
  assert.deepEqual(
    plain(hidden.inquiryHiddenLastExit(outside, [{ ...exitRow, exit_at: '2026-12-08T09:00:00.000Z' }])),
    bare,
  )
  assert.deepEqual(
    plain(hidden.inquiryHiddenLastExit(outside, [{ ...exitRow, exit_context: 'workshop' }])),
    bare,
  )
})

test('nothing for a reader who can read the exit, or a unit that is inside', () => {
  assert.equal(hidden.inquiryHiddenLastExit({ ...outside, lastMovementId: 'm1' }, [exitRow]), null)
  assert.equal(hidden.inquiryHiddenLastExit({ ...outside, siteOpen: true }, [exitRow]), null)
  assert.equal(hidden.inquiryHiddenLastExit(null, [exitRow]), null)
})

test('the helper returns the five facts and nothing else of the row', () => {
  const answer = hidden.inquiryHiddenLastExit(outside, [
    { ...exitRow, company_name_ar: 'شركة', driver_name: 'Driver', id: 'm9' },
  ])
  assert.deepEqual(Object.keys(answer).sort(), [
    'at',
    'context',
    'personName',
    'projectNameAr',
    'projectNameEn',
  ])
})

test('«الوضع الحالي»: the hidden exit before the reader\'s own older exit', () => {
  const now = read('src', 'components', 'inquiry', 'InquiryNow.tsx')
  assert.match(now, /hiddenExit\?: InquiryHiddenLastExit \| null/)
  // The place: the workshop, the named project, else «مشروع».
  assert.match(
    now,
    /const hiddenExitPlace = !hiddenExit\s+\? null\s+: hiddenExit\.context === 'workshop'\s+\? t\('workshopLocation'\)\s+: hiddenExit\.projectNameAr \|\| hiddenExit\.projectNameEn\s+\? localizedName\(lang, hiddenExit\.projectNameAr, hiddenExit\.projectNameEn\)\s+: t\('inquiryStateSite'\)/,
  )
  // The person: «الفورمان» of a project exit, «مسؤول الحركة» of a workshop one.
  assert.match(
    now,
    /label: t\(hiddenExit\.context === 'workshop' \? 'inquiryMovementOwner' : 'inquiryForeman'\),\s+value: hiddenExit\.personName,/,
  )
  // «بدون تسجيل» with the existing line, ahead of `last` and of «لا توجد
  // حركات بعد».
  assert.match(
    now,
    /\} else if \(hiddenExit && hiddenExitPlace\) \{\s+title = <span className="font-bold">\{t\('inquiryStateUnrecorded'\)\}<\/span>\s+since = hiddenExit\.at\s+place = t\('inquiryLastRecordedExit'\)\.replace\('\{place\}', hiddenExitPlace\)\s+if \(hiddenExitPerson\) people\.push\(hiddenExitPerson\)\s+\} else if \(last\) \{/,
  )
  // A sold unit names the same exit under «مباعة».
  assert.match(
    now,
    /if \(sold\) \{\s+key = 'sold'[\s\S]*?if \(hiddenExit && hiddenExitPlace\) \{\s+since = hiddenExit\.at\s+place = t\('inquiryLastRecordedExit'\)\.replace\('\{place\}', hiddenExitPlace\)\s+if \(hiddenExitPerson\) people\.push\(hiddenExitPerson\)\s+\} else if \(last\?\.endedAt\) \{/,
  )
  // No link and no new copy: the card has no anchor and no new key.
  assert.doesNotMatch(now, /AppLink|href=|\/movements\//)
})

test('the screen asks for the exit only when it is hidden, and never fails on it', () => {
  const screen = read('src', 'screens', 'inquiry', 'EquipmentInquiryScreen.tsx')
  assert.match(
    screen,
    /let lastExit: InquiryHiddenLastExit \| null = null\s+if \(presence && inquiryLastExitIsHidden\(presence\)\) \{\s+const lastExitResult = await supabase\s+\.rpc\('get_equipment_last_exit', \{ p_equipment_id: id \}\)\s+\.abortSignal\(signal\)\s+if \(signal\.aborted\) return\s+lastExit = inquiryHiddenLastExit\(\s+presence,\s+lastExitResult\.error \? null : lastExitResult\.data,\s+\)\s+\}/,
  )
  // One call site: no other read of the function.
  assert.equal(screen.split("'get_equipment_last_exit'").length - 1, 1)
  assert.match(screen, /lastMovementAt: Number\.isFinite\(lastAt\) \? lastAt : null,\s+presence,\s+lastExit,/)
  assert.match(
    screen,
    /const hiddenExit =\s+inquiryState && inquiryState !== 'error' \? inquiryState\.lastExit : null/,
  )
  assert.match(screen, /sold=\{sold\}\s+hiddenExit=\{hiddenExit\}\s+\/>/)
})

test('0240: one new function, nothing existing touched', () => {
  const code = migration.replace(/--[^\n]*/g, '')
  assert.equal((code.match(/\bCREATE\b/g) ?? []).length, 1)
  assert.match(code, /CREATE FUNCTION public\.get_equipment_last_exit\(p_equipment_id uuid\)/)
  assert.doesNotMatch(code, /\b(?:DROP|ALTER|POLICY|TRIGGER|INSERT|UPDATE|DELETE|TRUNCATE)\b/)
  assert.doesNotMatch(code, /CREATE OR REPLACE/)
  // LF only, and PostgREST is told about the new RPC.
  assert.ok(!migration.includes('\r'))
  assert.match(migration.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // Independent of 0239 and after it.
  assert.doesNotMatch(code, /supplier_invoice/)
  const files = fs.readdirSync(path.join(root, 'supabase', 'migrations')).sort()
  const mine = files.indexOf('20261212140000_0240_inquiry_last_exit.sql')
  assert.ok(mine > files.indexOf('20261212120000_0239_supplier_invoices.sql'))
})

test('0240: definer with a fixed search_path, anon refused, the presence gate', () => {
  assert.match(
    migration,
    /LANGUAGE plpgsql\s+STABLE\s+SECURITY DEFINER\s+SET search_path = public, pg_temp\s+AS \$\$/,
  )
  assert.match(
    migration,
    /REVOKE ALL ON FUNCTION public\.get_equipment_last_exit\(uuid\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.get_equipment_last_exit\(uuid\) TO authenticated;/,
  )
  assert.match(
    migration,
    /IF auth\.uid\(\) IS NULL OR NOT \(\s+public\.has_permission\('movements\.read'\)\s+OR public\.has_permission\('movements\.site\.create'\)\s+OR public\.has_permission\('movements\.workshop\.create'\)\s+\) THEN\s+RAISE EXCEPTION 'authenticated role required' USING ERRCODE = '42501';/,
  )
  // The same gate as get_equipment_presence (0195).
  const presence = read('supabase', 'migrations', '20261114120000_0195_nested_workshop_visits.sql')
  assert.match(
    presence,
    /public\.has_permission\('movements\.read'\)\s+OR public\.has_permission\('movements\.site\.create'\)\s+OR public\.has_permission\('movements\.workshop\.create'\)\s+\) THEN\s+RAISE EXCEPTION 'authenticated role required';/,
  )
})

test('0240: five allowed columns, the names masked like an open visit\'s', () => {
  assert.match(
    migration,
    /RETURNS TABLE\(\s+exit_context text,\s+exit_at timestamptz,\s+project_name_ar text,\s+project_name_en text,\s+foreman_name text\s+\)/,
  )
  const body = migration.slice(migration.indexOf('AS $$'), migration.indexOf('$$;'))
  // No company, driver, contractor code or photo is read at all, and no id
  // is selected for the answer.
  assert.doesNotMatch(body, /compan|driver|contractor|photo|mobile/i)
  assert.match(body, /SELECT\s+lm\.movement_context::text,\s+lm\.recorded_at,\s+CASE/)
  assert.match(
    body,
    /WHEN lm\.movement_context = 'site' AND \(acc\.can_read OR v_can_record\)\s+THEN pr\.name_ar::text/,
  )
  assert.match(
    body,
    /WHEN lm\.movement_context = 'site' AND \(acc\.can_read OR v_can_record\)\s+THEN pr\.name_en::text/,
  )
  assert.match(body, /CASE WHEN acc\.can_read OR v_can_record THEN sup\.full_name::text END/)
  assert.match(body, /SELECT public\.can_access_movement\(lm\.id\) AS can_read/)
  assert.match(
    body,
    /v_can_record := public\.has_permission\('movements\.site\.create'\)\s+OR public\.has_permission\('movements\.workshop\.create'\);/,
  )
})

test('0240: the latest movement by (recorded_at, id), an exit only, the entry\'s foreman', () => {
  const body = migration.slice(migration.indexOf('AS $$'), migration.indexOf('$$;'))
  assert.match(
    body,
    /WHERE l\.equipment_id = p_equipment_id\s+ORDER BY l\.recorded_at DESC, l\.id DESC\s+LIMIT 1\s+\) lm/,
  )
  assert.match(body, /WHERE lm\.movement_type = 'exit';/)
  // The entry the exit closes: the movement just before it in its context.
  assert.match(
    body,
    /AND b\.movement_context = lm\.movement_context\s+AND \(b\.recorded_at, b\.id\) < \(lm\.recorded_at, lm\.id\)\s+ORDER BY b\.recorded_at DESC, b\.id DESC\s+LIMIT 1\s+\) pe ON pe\.movement_type = 'entry'/,
  )
  assert.match(body, /ON sup\.id = COALESCE\(pe\.supervisor_id, lm\.supervisor_id\)/)
  assert.match(body, /ON pr\.id = COALESCE\(lm\.project_id, pe\.project_id\)/)
  // Every ORDER BY ends with the id.
  for (const order of body.match(/ORDER BY[^\n]*/g) ?? []) assert.match(order, /\.id DESC$/)
})
