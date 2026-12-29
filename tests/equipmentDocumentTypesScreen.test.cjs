const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Owner 2026-11-28, approved in Figma: Settings › «انواع المستندات»
// (/settings/document-types, migration 0216) — opened by link only, no card on
// the hub («لاتسوي لها زر في الاعدادات, بس خليه كرابط»); a table of the types
// with why each is required, its expiry rule and the units missing it, and one
// dialog to add or edit a type.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const page = read('src', 'components', 'equipmentDocuments', 'DocumentTypesSettings.tsx')
const dialog = read('src', 'components', 'equipmentDocuments', 'DocumentTypeFormDialog.tsx')
const settings = read('src', 'screens', 'AdminSettings.tsx')
const validation = read('src', 'lib', 'formValidation.ts')
const translations = read('src', 'i18n', 'translations.ts')

function block(lang) {
  const start = '// equipment-document-types (2026-11-28)'
  const end = '// equipment-document-types — end'
  const enAt = translations.indexOf('\n  en: {')
  const from = lang === 'ar' ? translations.indexOf(start) : translations.indexOf(start, enAt)
  assert.ok(from > 0, `the ${lang} block exists`)
  if (lang === 'ar') assert.ok(from < enAt, 'the Arabic block sits in ar')
  const to = translations.indexOf(end, from)
  assert.ok(to > from)
  return translations.slice(from, to)
}
const keysOf = (text) => [...text.matchAll(/^\s+([A-Za-z0-9_]+):/gm)].map((m) => m[1]).sort()

test('the page is rendered by AdminSettings by its path, with no hub card', () => {
  assert.match(settings, /const showDocumentTypes = pathname === '\/settings\/document-types'/)
  assert.match(settings, /if \(showDocumentTypes\)[\s\S]*?<DocumentTypesSettings/)
  assert.doesNotMatch(settings, /router\.push\('\/settings\/document-types'\)/)
  assert.doesNotMatch(settings, /opens\('settings\/document-types'\)/)
})

test('the page reads the types and the categories, and a failure is an error with retry', () => {
  assert.match(page, /fetchDocumentTypes\(signal\)/)
  assert.match(page, /fetchEquipmentCategories\(signal\)/)
  assert.match(page, /<ErrorState[\s\S]*?onRetry=\{\(\) => void load\(\)\}/)
  assert.match(page, /t\('docTypesSupplierNoticeTakween'\)/)
  assert.match(page, /can\(EQUIPMENT_DOCUMENTS_MANAGE\)/)
})

test('the reason badges follow the requirement', () => {
  assert.match(page, /case 'all':[\s\S]*?tone="success"/)
  assert.match(page, /case 'all_except_categories':[\s\S]*?docTypesExceptPrefix/)
  assert.match(page, /case 'categories':[\s\S]*?categoryBadges\('info'\)/)
  assert.match(page, /case 'condition':[\s\S]*?tone="warning"/)
  assert.match(page, /row\.key === 'registration'[\s\S]*?docTypesRegistrationAlt/)
  // an optional type has no missing units
  assert.match(page, /row\.requirement === 'optional' \? \([\s\S]*?—/)
})

test('a seeded type or a type with files cannot be deleted', () => {
  assert.match(page, /if \(type\.key\) return 'eqDocTypeErrSystem'/)
  assert.match(page, /if \(type\.file_count > 0\) return 'eqDocTypeErrInUse'/)
  assert.match(page, /disabled=\{!!blocker\}/)
  assert.match(page, /await confirm\(\{[\s\S]*?await deleteDocumentType\(type\.id\)/)
})

test('the dialog saves in one call and maps the refusals to their fields', () => {
  assert.match(dialog, /validateWithSchema<DocumentTypeFormValues>\(\s*documentTypeFormSchema/)
  assert.equal((dialog.match(/await saveDocumentType\(/g) || []).length, 1)
  assert.match(dialog, /case 'eqDocTypeErrDuplicate':[\s\S]*?return 'name'/)
  assert.match(dialog, /case 'eqDocTypeErrCategories':[\s\S]*?return 'categoryIds'/)
  assert.match(dialog, /case 'eqDocTypeErrCondition':[\s\S]*?return 'condition'/)
  assert.match(dialog, /DOCUMENT_REQUIREMENTS\.map/)
  assert.match(dialog, /DOCUMENT_REQUIREMENT_HINT_KEYS\[requirement\]/)
  assert.match(dialog, /<MultiSelect/)
  assert.match(dialog, /docTypeExpiryOptionalHint/)
  // an edit keeps its order
  assert.match(dialog, /position: type\?\.position \?\? null/)
})

test('the schema asks for categories and a condition where they count', () => {
  assert.match(validation, /export const documentTypeFormSchema = z/)
  assert.match(validation, /path: \['categoryIds'\],\s*message: 'eqDocTypeErrCategories'/)
  assert.match(validation, /path: \['condition'\],\s*message: 'eqDocTypeErrCondition'/)
  assert.match(validation, /max: DOCUMENT_TYPE_NAME_MAX/)
})

test('the translation blocks hold the same keys, the Arabic without hamza', () => {
  const ar = block('ar')
  const en = block('en')
  assert.deepEqual(keysOf(ar), keysOf(en))
  assert.doesNotMatch(ar, /[أإآ]/)
  // Main's notice stays in the file for clean merges, unused on this branch.
  for (const key of keysOf(ar).filter((k) => k !== 'docTypesSupplierNotice'))
    assert.ok(
      [page, dialog, validation].some((file) => file.includes(`'${key}'`)),
      `${key} is used`,
    )
})
