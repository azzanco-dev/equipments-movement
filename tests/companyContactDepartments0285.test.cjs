const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const ts = require('typescript')

// Migration 0285 and its screens, «مسؤولو الاقسام» (owner 2026-12-23):
//   «نبغى نضيف بيانات المسؤولين عن الاقسام: المشاريع, المشتريات, الحسابات»,
//   then «ليش مايكون: مسؤول الحسابات / + اضافة شخص مسؤول / مسؤول المشتريات
//   وهكذا» — ONE list (0204's company_contacts) with a department per person,
//   shown as a section per department, each with its own add button.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const HAMZA_ALIF = /[أإآ]/
const FILE = '20261223190000_0285_company_contact_departments.sql'
const MIGRATION = read('supabase', 'migrations', FILE)

const cache = new Map()
function load(request) {
  const file = path.join(ROOT, 'src', ...request.split('/')) + '.ts'
  if (cache.has(file)) return cache.get(file).exports
  const mod = { exports: {} }
  cache.set(file, mod)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const localRequire = (name) =>
    name.startsWith('@/') ? load(name.slice(2)) : require(name)
  new Function('module', 'exports', 'require', code)(
    mod,
    mod.exports,
    localRequire,
  )
  return mod.exports
}

const SAVE_BODY = (() => {
  const start = MIGRATION.indexOf('CREATE FUNCTION public.save_company_contact(')
  assert.ok(start > 0)
  return MIGRATION.slice(start, MIGRATION.indexOf('\n$$;', start))
})()

// --- The migration -------------------------------------------------------------

test('0285: the last migration, LF only, closing with the schema reload', () => {
  const files = fs
    .readdirSync(path.join(ROOT, 'supabase', 'migrations'))
    .filter((f) => f.endsWith('.sql'))
    .sort()
  assert.ok(files.includes(FILE))
  assert.ok(files.indexOf(FILE) > files.indexOf('20261223180000_0284_receivable_payment_edit.sql'))
  assert.ok(!MIGRATION.includes('\r'))
  assert.match(MIGRATION.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
})

test('0285: a nullable department with a check of the three values; old rows stay NULL', () => {
  assert.match(
    MIGRATION,
    /ALTER TABLE public\.company_contacts\s+ADD COLUMN department text\s+CONSTRAINT company_contacts_department_check\s+CHECK \(department IS NULL OR department IN \('projects', 'purchasing', 'accounts'\)\);/,
  )
  // No default, no backfill, no UPDATE of the table outside the writer:
  // «اخر تعديل» of every person stays as it is.
  assert.doesNotMatch(MIGRATION, /ADD COLUMN department text[^;]*DEFAULT/)
  const outsideWriter = MIGRATION.replace(SAVE_BODY, '')
  assert.doesNotMatch(outsideWriter, /UPDATE public\.company_contacts/)
  assert.match(MIGRATION, /an existing person got a department/)
})

test('0285: save_company_contact is re-created with a trailing p_department DEFAULT NULL', () => {
  assert.match(
    MIGRATION,
    /DROP FUNCTION public\.save_company_contact\(uuid, uuid, text, text, text, uuid\[\]\);/,
  )
  assert.match(
    SAVE_BODY,
    /p_project_ids uuid\[\] DEFAULT NULL,\s+p_department text DEFAULT NULL\s+\)\s+RETURNS uuid\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/,
  )
  // The gate is 0204's and comes first.
  assert.match(
    SAVE_BODY,
    /BEGIN\s+PERFORM public\.assert_company_contacts_manage\(\);/,
  )
  // The closing guard refuses a leftover six-parameter overload.
  assert.match(MIGRATION, /the six-parameter save_company_contact is still there/)
})

test('0285: the grants — no PUBLIC / anon, authenticated only', () => {
  const sig = 'public\\.save_company_contact\\(uuid, uuid, text, text, text, uuid\\[\\], text\\)'
  assert.match(MIGRATION, new RegExp(`REVOKE ALL ON FUNCTION ${sig}\\s+FROM PUBLIC, anon;`))
  assert.match(MIGRATION, new RegExp(`GRANT EXECUTE ON FUNCTION ${sig}\\s+TO authenticated;`))
  assert.match(MIGRATION, new RegExp(`COMMENT ON FUNCTION ${sig} IS`))
  assert.doesNotMatch(MIGRATION, /GRANT [^;]*TO (anon|PUBLIC)/)
  assert.match(MIGRATION, /has_function_privilege\('anon', v_fn, 'EXECUTE'\)/)
})

test('0285: NULL keeps an edited person\'s department, blank clears, unknown is invalid_department', () => {
  assert.match(
    SAVE_BODY,
    /IF p_department IS NULL THEN\s+v_department := CASE WHEN p_id IS NULL THEN NULL ELSE v_c\.department END;/,
  )
  assert.match(SAVE_BODY, /v_department := NULLIF\(lower\(btrim\(p_department\)\), ''\);/)
  assert.match(
    SAVE_BODY,
    /v_department NOT IN \('projects', 'purchasing', 'accounts'\) THEN\s+RAISE EXCEPTION 'invalid_department' USING ERRCODE = '22023';/,
  )
  assert.match(SAVE_BODY, /department = v_department,/)
  assert.match(SAVE_BODY, /company_id, name, contact_number, email, department, created_by/)
})

// --- The pure side -------------------------------------------------------------

const c = load('lib/companyContacts')

const person = (id, department, name = id) => ({
  id,
  company_id: 'co',
  name,
  contact_number: null,
  email: null,
  department,
  projects: [],
})

test('the departments: the same three as the database, in the order of the sections', () => {
  assert.deepEqual([...c.COMPANY_CONTACT_DEPARTMENTS], ['projects', 'purchasing', 'accounts'])
  for (const key of c.COMPANY_CONTACT_DEPARTMENTS) {
    assert.ok(MIGRATION.includes(`'${key}'`), key)
    assert.ok(c.isCompanyContactDepartment(key))
  }
  assert.equal(c.isCompanyContactDepartment(''), false)
  assert.equal(c.isCompanyContactDepartment('sales'), false)
  assert.equal(c.isCompanyContactDepartment(null), false)
})

test('groupCompanyContacts: the three departments always, «اخرون» only when it holds a person', () => {
  const empty = c.groupCompanyContacts([])
  assert.deepEqual(
    empty.map((group) => [group.key, group.contacts.length]),
    [['projects', 0], ['purchasing', 0], ['accounts', 0]],
  )
  const groups = c.groupCompanyContacts([
    person('a1', 'accounts'),
    person('o1', null),
    person('p1', 'purchasing'),
    person('a2', 'accounts'),
    person('x1', 'sales'),
  ])
  assert.deepEqual(
    groups.map((group) => [group.key, group.contacts.map((item) => item.id)]),
    [
      ['projects', []],
      ['purchasing', ['p1']],
      // Several persons per department, in the list's own order.
      ['accounts', ['a1', 'a2']],
      // No department, or one this screen does not know.
      ['other', ['o1', 'x1']],
    ],
  )
})

test('the form: the department is a value, checked, mapped from its token', () => {
  assert.equal(c.EMPTY_COMPANY_CONTACT_FORM.department, '')
  assert.ok(c.COMPANY_CONTACT_FIELD_ORDER.includes('department'))
  assert.equal(c.companyContactFormValuesOf(person('a', 'accounts')).department, 'accounts')
  assert.equal(c.companyContactFormValuesOf(person('a', null)).department, '')
  const base = { ...c.EMPTY_COMPANY_CONTACT_FORM, name: 'سالم' }
  assert.deepEqual(c.companyContactFormErrors({ ...base, department: 'purchasing' }), {})
  assert.deepEqual(c.companyContactFormErrors(base), {})
  assert.equal(
    c.companyContactFormErrors({ ...base, department: 'sales' }).department,
    'companyContactErrDepartment',
  )
  assert.deepEqual(c.companyContactErrorOutcome({ message: 'invalid_department' }), {
    fieldErrors: { department: 'companyContactErrDepartment' },
  })
})

// --- The data side and the screens --------------------------------------------

test('the read selects the department and the save always sends it', () => {
  const data = read('src', 'lib', 'companyContactsData.ts')
  assert.match(data, /'id,company_id,name,contact_number,email,department,links:/)
  assert.match(data, /p_department: values\.department,/)
  assert.match(data, /department: isCompanyContactDepartment\(row\.department\)/)
})

test('the section: a group per department, each with its own add button set to it', () => {
  const section = read('src', 'components', 'companies', 'CompanyContactsSection.tsx')
  assert.match(section, /groupCompanyContacts\(contacts\)\.map\(\(group\) =>/)
  assert.match(section, /COMPANY_CONTACT_DEPARTMENT_TITLE_KEYS\[department\]/)
  assert.match(section, /t\('companyContactDeptOtherTitle'\)/)
  // The button belongs to a department (none under «اخرون») and opens the
  // dialog set to it.
  assert.match(
    section,
    /\{canEdit && department && \(\s+<Button[\s\S]*?setEditing\(\{ department \}\)[\s\S]*?\{t\('companyContactAdd'\)\}/,
  )
  assert.match(
    section,
    /department=\{\s+editing && !\('id' in editing\) \? editing\.department : undefined\s+\}/,
  )
  // No empty-state box any more; read-only shows «لا يوجد» under an empty one.
  assert.ok(!section.includes("t('companyContactsEmpty')"))
  assert.match(section, /!canEdit && \(\s+<p className="text-xs text-muted">\s+\{t\('companyContactDeptEmpty'\)\}/)
  // The name is bold; the old load-error and confirm paths stay.
  assert.match(section, /text-sm font-semibold">\{contact\.name\}/)
  assert.match(section, /state === 'error' \? \(\s+<ErrorState/)
})

test('the dialog: fixed department for a section\'s new person, a field on edit and from the quotation', () => {
  const dialog = read('src', 'components', 'companies', 'CompanyContactFormDialog.tsx')
  assert.match(dialog, /const fixedDepartment = !contact && department !== undefined/)
  assert.match(dialog, /department: department \?\? '',/)
  assert.match(dialog, /\{!fixedDepartment && \(\s+<Field\s+label=\{t\('companyContactDepartment'\)\}\s+name="department"/)
  assert.match(dialog, /value=\{form\.department \|\| NO_DEPARTMENT\}/)
  const form = read('src', 'components', 'sales', 'QuotationFormDialog.tsx')
  const opener = form.slice(form.indexOf('<CompanyContactFormDialog'))
  assert.doesNotMatch(opener.slice(0, opener.indexOf('/>')), /department=/)
})

test('the quotation form: «عناية» lists every person with the department as a badge', () => {
  const form = read('src', 'components', 'sales', 'QuotationFormDialog.tsx')
  assert.match(
    form,
    /badge: contact\.department\s+\? \{ label: departmentOf\(contact\), tone: 'neutral' as const \}\s+: undefined,/,
  )
  // Still the client's whole list, no filter by department.
  assert.doesNotMatch(form, /contacts\s*\.filter\(\(contact\) => contact\.department/)
})

test('the translations: both languages, plain alif, the owner\'s headings', () => {
  const { translations } = load('i18n/translations')
  const keys = [
    'companyContactDeptProjectsTitle',
    'companyContactDeptPurchasingTitle',
    'companyContactDeptAccountsTitle',
    'companyContactDeptOtherTitle',
    'companyContactDeptProjects',
    'companyContactDeptPurchasing',
    'companyContactDeptAccounts',
    'companyContactDepartment',
    'companyContactDeptNone',
    'companyContactDeptEmpty',
    'companyContactErrDepartment',
  ]
  for (const key of keys) {
    assert.equal(typeof translations.ar[key], 'string', `ar.${key}`)
    assert.equal(typeof translations.en[key], 'string', `en.${key}`)
    assert.doesNotMatch(translations.ar[key], HAMZA_ALIF, key)
  }
  assert.equal(translations.ar.companyContactDeptProjectsTitle, 'مسؤول المشاريع')
  assert.equal(translations.ar.companyContactDeptPurchasingTitle, 'مسؤول المشتريات')
  assert.equal(translations.ar.companyContactDeptAccountsTitle, 'مسؤول الحسابات')
  assert.equal(translations.ar.companyContactAdd, 'اضافة شخص مسؤول')
})
