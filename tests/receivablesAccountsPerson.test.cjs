const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// «مسؤول الحسابات» on the client + project page of «المديونيات» (owner
// 2026-12-23, «ايوه»): the client's accounts persons (0285) in «بيانات
// الحساب», read through the company's persons reader, gated by the read
// policy of company_contacts (0204), with «اضافة مسؤول حسابات» for whom may
// manage the persons.

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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

const PART = read('src', 'components', 'receivables', 'ReceivableAccountsPerson.tsx')
const SCREEN = read('src', 'screens', 'receivables', 'ReceivableAccountScreen.tsx')

const person = (id, department, projects = []) => ({
  id,
  name: id,
  contact_number: null,
  email: null,
  department,
  projects: projects.map((p) => ({ id: p })),
})

test('accountsPersonsFor: the accounts department, for every project or this one', () => {
  const persons = [
    person('all', 'accounts'),
    person('here', 'accounts', ['p1']),
    person('there', 'accounts', ['p2']),
    person('buyer', 'purchasing'),
    person('none', null),
  ]
  const ids = (rows) => rows.map((row) => row.id)
  assert.deepEqual(ids(lib.accountsPersonsFor(persons, 'p1')), ['all', 'here'])
  assert.deepEqual(ids(lib.accountsPersonsFor(persons, 'p2')), ['all', 'there'])
  // The client's «بدون مشروع» page: every accounts person.
  assert.deepEqual(ids(lib.accountsPersonsFor(persons, null)), ['all', 'here', 'there'])
  assert.deepEqual(lib.accountsPersonsFor([], 'p1'), [])
})

test('telHref: digits and a leading + only', () => {
  assert.equal(lib.telHref('0555 123 456'), 'tel:0555123456')
  assert.equal(lib.telHref(' +966 55-512-3456 '), 'tel:+966555123456')
  assert.equal(lib.telHref('٠٥٥٥١٢٣٤٥٦'), 'tel:0555123456')
  assert.equal(lib.telHref('—'), null)
})

test('the part: the existing reader and dialog, the read and manage gates', () => {
  // The company's persons reader and dialog, not a copy.
  assert.match(PART, /import \{ fetchCompanyContacts \} from '@\/lib\/companyContactsData'/)
  assert.match(PART, /import \{ CompanyContactFormDialog \} from '@\/components\/companies\/CompanyContactFormDialog'/)
  assert.doesNotMatch(PART, /\.from\('company_contacts'\)/)
  // The read gate = 0204's select policy; no read without it.
  assert.match(
    PART,
    /const canRead =\n\s+can\('sales\.view'\) \|\|\n\s+can\('companies_projects\.read'\) \|\|\n\s+can\('companies_projects\.edit'\)/,
  )
  assert.match(PART, /if \(canRead\) void load\(\)/)
  assert.match(PART, /if \(!canRead\) return null/)
  const policy = read('supabase', 'migrations', '20261119100000_0204_company_contacts_quotation_hours.sql')
  const select = policy.slice(policy.indexOf('CREATE POLICY select_company_contacts'), policy.indexOf('CREATE POLICY select_company_contact_projects'))
  for (const key of ['sales.view', 'companies_projects.read', 'companies_projects.edit'])
    assert.ok(select.includes(`has_permission('${key}')`), key)
  // The manage gate = save_company_contact's.
  assert.match(PART, /const canManage = can\('sales\.manage'\) \|\| can\('companies_projects\.edit'\)/)
  // No person: hidden for a reader, the add button for a manager.
  assert.match(PART, /if \(state === 'ready' && persons\.length === 0 && !canManage\) return null/)
  assert.match(PART, /\{t\('rcvAddAccountsPerson'\)\}/)
  assert.match(PART, /department="accounts"/)
  assert.match(PART, /onSaved=\{\(\) => \{\n\s+setAdding\(false\)\n\s+void load\(true\)/)
  // A failed read is an error line with a retry, never an empty part.
  assert.match(PART, /state === 'error' \? \(/)
  assert.match(PART, /\{t\('rcvAccountsPersonLoadError'\)\}/)
  // Real links.
  assert.match(PART, /href=\{tel\}/)
  assert.match(PART, /href=\{`mailto:\$\{email\}`\}/)
  assert.match(PART, /label: t\('companyContactDeptAccountsTitle'\)/)
})

test('the page: the part in «بيانات الحساب», under its facts', () => {
  const facts = SCREEN.slice(SCREEN.indexOf("{t('rcvAccountFacts')}"))
  const card = facts.slice(0, facts.indexOf('</Card>'))
  assert.match(card, /<ReceivableAccountsPerson\n\s+companyId=\{line\.company_id\}\n\s+projectId=\{line\.project_id\}\n\s+\/>/)
  assert.ok(card.indexOf('<ReceivableAccountsPerson') > card.indexOf("key: 'last'"))
})

test('the keys, Arabic and English, no hamza', () => {
  const translations = read('src', 'i18n', 'translations.ts')
  assert.match(translations, /rcvAddAccountsPerson: 'اضافة مسؤول حسابات'/)
  assert.match(translations, /rcvAccountsPersonLoadError: 'تعذر تحميل مسؤول الحسابات\.'/)
  assert.match(translations, /rcvAddAccountsPerson: 'Add an accounts contact'/)
  assert.match(translations, /rcvAccountsPersonLoadError: 'Could not load the accounts contact\.'/)
  for (const text of ['اضافة مسؤول حسابات', 'تعذر تحميل مسؤول الحسابات.']) assert.doesNotMatch(text, /[أإآ]/)
})
