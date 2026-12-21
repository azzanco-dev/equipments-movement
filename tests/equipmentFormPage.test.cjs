const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// The equipment ADD and EDIT pages (/equipment/new, /equipment/:id/edit,
// approved in Figma 2026-11-28). They replaced EquipmentFormDialog and keep
// its rules; the add page lists the documents the unit will need and
// uploads the picked files right after the unit is saved; the edit page
// marks the changed fields and shows «المعدة الان».

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const HAMZA_ALIF = /[أإآ]/

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020,
    },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(code, {
    exports,
    Date,
    Math,
    require(request) {
      const match = /^@\/lib\/(.+)$/.exec(request)
      if (match) return loadLibModule(match[1], cache)
      throw new Error(`Unexpected module: ${request}`)
    },
  })
  return exports
}

const docs = loadLibModule('equipmentFormDocuments')

const TYPES = [
  { id: 'reg', key: 'registration', name: 'الاستمارة', requirement: 'all', condition: null, expiry: 'required', position: 1, category_ids: [], category_names: [] },
  { id: 'ins', key: 'insurance', name: 'التامين', requirement: 'all', condition: null, expiry: 'required', position: 2, category_ids: [], category_names: [] },
  { id: 'fah', key: 'periodic_inspection', name: 'الفحص الدوري', requirement: 'condition', condition: 'registration_istimara', expiry: 'optional', position: 3, category_ids: [], category_names: [] },
  { id: 'op', key: 'operating_card', name: 'بطاقة التشغيل', requirement: 'condition', condition: 'public_transport', expiry: 'required', position: 4, category_ids: [], category_names: [] },
  { id: 'saso', key: 'saso', name: 'ساسو', requirement: 'all_except_categories', condition: null, expiry: 'none', position: 5, category_ids: ['cranes'], category_names: ['رافعات'] },
  { id: 'tuv', key: 'tuv_chains', name: 'TUV الجنازير', requirement: 'categories', condition: null, expiry: 'required', position: 6, category_ids: ['cranes'], category_names: ['رافعات'] },
  { id: 'opt', key: null, name: 'اختياري', requirement: 'optional', condition: null, expiry: 'none', position: 7, category_ids: [], category_names: [] },
]
const ids = (rows) => Array.from(rows, (row) => row.type.id)
const unit = (over = {}) => ({
  ownership_status: 'alazani',
  category_id: null,
  registration_type: '',
  ...over,
})

test('the add page lists the documents the unit will need, live', () => {
  assert.deepEqual(ids(docs.addPageDocumentRows(TYPES, unit(), new Map())), [
    'reg',
    'ins',
    'fah',
    'saso',
  ])
  // A crane: its category's documents, not the «ما عدا» one.
  assert.deepEqual(
    ids(docs.addPageDocumentRows(TYPES, unit({ category_id: 'cranes' }), new Map())),
    ['reg', 'ins', 'fah', 'tuv'],
  )
  // Public transport asks for the operating card.
  assert.deepEqual(
    ids(
      docs.addPageDocumentRows(
        TYPES,
        unit({ registration_type: 'public_transport' }),
        new Map(),
      ),
    ),
    ['reg', 'ins', 'fah', 'op', 'saso'],
  )
  // A customs card as the registration drops the periodic inspection; a file
  // already picked for it stays listed (not required) and is still sent.
  const drafts = new Map([
    ['reg', { key: 'a', documentTypeId: 'reg', variant: 'customs_card', file: { name: 'r.pdf' } }],
    ['fah', { key: 'b', documentTypeId: 'fah', file: { name: 'f.pdf' } }],
  ])
  const rows = docs.addPageDocumentRows(TYPES, unit(), drafts)
  assert.deepEqual(ids(rows), ['reg', 'ins', 'saso', 'fah'])
  assert.equal(rows.at(-1).required, false)
  assert.equal(rows[0].draft.key, 'a')
  // «مالك اخر» needs none, and nothing of it is uploaded.
  assert.deepEqual(
    docs.addPageDocumentRows(TYPES, unit({ ownership_status: 'external_supplier' }), drafts).length,
    0,
  )
  const other = { key: 'o', documentTypeId: null, title: 'عقد', file: { name: 'o.pdf' } }
  assert.deepEqual(
    Array.from(docs.draftsToUpload(rows, [other], 'alazani'), (draft) => draft.key),
    ['a', 'b', 'o'],
  )
  assert.equal(docs.draftsToUpload(rows, [other], 'external_supplier').length, 0)
  assert.equal(docs.draftDocumentName(other, TYPES), 'عقد')
  assert.equal(docs.draftDocumentName(drafts.get('fah'), TYPES), 'الفحص الدوري')
})

test('each row says what it asks for and why', () => {
  assert.equal(docs.documentHintKey({ expiry: 'required' }), 'eqFormDocHintExpiry')
  assert.equal(docs.documentHintKey({ expiry: 'optional' }), 'eqFormDocHintOptionalExpiry')
  assert.equal(docs.documentHintKey({ expiry: 'none' }), 'eqFormDocHintNoExpiry')
  assert.equal(docs.documentReason(TYPES[0]), null)
  assert.deepEqual(
    { ...docs.documentReason(TYPES[5]) },
    { tone: 'info', key: 'eqDocCategoryLabel', names: 'رافعات' },
  )
  assert.deepEqual(
    { ...docs.documentReason(TYPES[2]) },
    { tone: 'warning', key: 'eqDocConditionShortIstimara', names: null },
  )
  assert.equal(docs.documentReason(TYPES[4]).key, 'eqDocExceptLabel')
})

test('the dialog is gone and the pages keep its save rules', () => {
  assert.ok(
    !fs.existsSync(path.join(ROOT, 'src', 'screens', 'equipment', 'EquipmentFormDialog.tsx')),
  )
  const data = read('src', 'lib', 'equipmentFormData.ts')
  // The code change goes first, with its reason, then the row.
  const rpc = data.indexOf("supabase.rpc('admin_change_equipment_code'")
  const update = data.indexOf(".from('equipment')\n        .update(payload)")
  assert.ok(rpc > 0 && update > rpc)
  assert.match(data, /p_reason: input\.codeChange\.reason\.trim\(\) \|\| null/)
  // An update that matched no row is a refusal, never a silent success.
  assert.match(data, /if \(!data\?\.length\) throw \{ code: EQUIPMENT_NOT_UPDATED \}/)
  // A new unit carries its own id: no read-back after the insert.
  assert.match(data, /const id = crypto\.randomUUID\(\)/)
  assert.match(data, /insert\(\{ \.\.\.payload, id \}\)/)
  assert.match(data, /isPreviousCodeError\(error\)/)
  assert.match(data, /equipmentSaveFieldErrors\(error\)/)

  // The project and the three dates are not shown; an edit never sends them.
  const form = read('src', 'lib', 'equipmentForm.ts')
  assert.match(
    form,
    /EQUIPMENT_PAGE_HIDDEN_FIELDS = \[\s+'project_id',\s+'last_maintenance_date',\s+'registration_expiry',\s+'insurance_expiry',\s+\]/,
  )
  assert.match(form, /if \(!isNew\)\s+for \(const field of EQUIPMENT_PAGE_HIDDEN_FIELDS\) delete payload\[field\]/)

  const cards = read('src', 'components', 'equipment', 'form', 'EquipmentFormCards.tsx')
  for (const hidden of ['project_id', 'last_maintenance_date', 'registration_expiry', 'insurance_expiry'])
    assert.doesNotMatch(cards, new RegExp(`name="${hidden}"`))
  assert.match(cards, /applyEquipmentCode\(current, code\)/)
  assert.match(cards, /\{usesExternalSupplier\(form\.ownership_status\) && \(/)
  assert.match(cards, /\{form\.numbering_status === 'numbered' && \(/)
  assert.match(cards, /\{codeChanged && \(/)
})

test('the add page uploads the picked files after the unit, the edit page marks changes', () => {
  const page = read('src', 'screens', 'equipment', 'EquipmentFormPage.tsx')
  // Files are picked in draft mode and go up only after the save.
  const card = read('src', 'components', 'equipment', 'form', 'AddDocumentsCard.tsx')
  assert.match(card, /mode="draft"/)
  assert.match(card, /unit=\{\{ id: null,/)
  const save = page.indexOf('savedId = await saveEquipmentRecord(')
  const upload = page.indexOf('await uploadDraftEquipmentDocuments(')
  assert.ok(save > 0 && upload > save)
  assert.match(page, /!equipment && canManageDocs\s+\? draftsToUpload\(/)
  assert.match(page, /'partyDocUploadingProgress'/)
  // A failed file never undoes the unit: the unit opens after the notice.
  assert.match(page, /setSavedWithFailures\(\{/)
  assert.match(page, /onSaved\(savedWithFailures\.id\)/)
  // No leaving while saving; an edit asks when changed, an add when files
  // were picked.
  assert.match(page, /if \(busy\) return false/)
  assert.match(page, /const dirty = equipment \? changed\.size > 0 : draftCount > 0/)
  assert.match(page, /disabled=\{!!equipment && !dirty\}/)
  assert.match(page, /changedFields\(initial, form\)/)
  assert.match(page, /'unsavedFieldsCount'/)
  // «المعدة الان» on the edit page; its documents for their readers only.
  assert.match(page, /<UnitNowCard/)
  assert.match(page, /showDocuments=\{canViewDocs\}/)
  const now = read('src', 'components', 'equipment', 'form', 'UnitNowCard.tsx')
  assert.match(now, /const docs = showDocuments && !isSupplierUnit\(ownership\)/)
  assert.match(now, /\?tab=documents/)
  assert.match(now, /'get_equipment_presence'/)
})

test('the page copy exists in both languages, Arabic without hamza alif', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const blocks = [
    ...source.matchAll(
      /\/\/ equipment-form-page \(2026-11-28\)\n([\s\S]*?)\/\/ equipment-form-page — end/g,
    ),
  ].map((match) => match[1])
  assert.equal(blocks.length, 2)
  const keys = (block) =>
    [...block.matchAll(/^\s*(\w+):/gm)].map((match) => match[1]).sort()
  assert.deepEqual(keys(blocks[0]), keys(blocks[1]))
  assert.doesNotMatch(blocks[0], HAMZA_ALIF)
  // 2026-12-20 (owner): «التعريف» is «رقم لوحة» / «رقم الهيكل», the card
  // «التسجيل والتتبع» is «التتبع», and the field descriptions are gone.
  assert.match(blocks[0], /eqFormIdentification: 'التعريف'/)
  assert.match(blocks[0], /eqFormHasPlate: 'رقم لوحة'/)
  assert.match(blocks[0], /eqFormNoPlate: 'رقم الهيكل'/)
  assert.match(blocks[0], /eqFormBrand: 'الشركة المصنعة'/)
  assert.match(blocks[0], /eqFormTrackingTitle: 'التتبع'/)
  for (const gone of [
    'eqFormTypeHint',
    'eqFormCodeHint',
    'eqFormIdentityDesc',
    'eqFormRegistrationHint',
    'eqFormRegistrationTitle',
  ])
    assert.doesNotMatch(source, new RegExp(`\\b${gone}\\b`), gone)
})

test('the form of 2026-12-20: no «اختياري», no descriptions, QR hidden, «التتبع» only with its gate', () => {
  const cards = read('src', 'components', 'equipment', 'form', 'EquipmentFormCards.tsx')
  // «شيل كلمة اختياري من الحقول, الي لها * يعني الزامي»
  assert.doesNotMatch(cards, /t\('optional'\)/)
  assert.doesNotMatch(cards, /<Optional/)
  // «شيل الاوصاف اللي تحت الحقول»: only the locked code, the status and an
  // Afaqy link that is not set up keep a line under the field.
  // (The two «التعريف» cards of 2026-12-21 carry their one line as a card
  // hint, not a field description.)
  const hints = [...cards.matchAll(/hint=\{([^}]*(?:\}[^}]*)?)\}/g)]
    .map((m) => m[1])
    .filter((h) => !/eqForm(?:Has|No)PlateHint/.test(h))
  assert.equal(hints.length, 3, hints.join(' | '))
  assert.match(cards, /hint=\{codeLocked \? t\('equipmentCodeChangeNotAllowed'\) : undefined\}/)
  assert.match(cards, /hint=\{statusHint\}/)
  assert.doesNotMatch(cards, /description=\{t\(/)
  assert.match(cards, /<PlateNumberInput\s+\{\.\.\.control\}\s+hideHint/)
  // «مبدئيا شيل حقل QR»: no field; the column keeps its value.
  assert.doesNotMatch(cards, /name="qr_value"/)
  assert.doesNotMatch(cards, /'qr_value'/)
  // «رقم الهيكل»: the chassis is required, the plate only for «رقم لوحة».
  assert.match(cards, /required=\{form\.numbering_status === 'unnumbered'\}/)
  // «التسجيل خليه في المواصفات»: the registration type and the two numbers
  // of 0264 are in the specs card, before the ownership card.
  const specs = cards.indexOf("t('eqFormSpecsTitle')")
  const ownership = cards.indexOf("t('eqFormOwnershipTitle')")
  for (const name of ['registration_type', 'serial_number', 'saso_registration_number']) {
    const at = cards.indexOf(`name="${name}"`)
    assert.ok(at > specs && at < ownership, name)
  }
  // «التتبع»: the Afaqy unit only, and no card without its gate.
  assert.match(cards, /\{tracker && \(\s+<Card className=\{SECTION\}>\s+<SectionHeader as="h2" title=\{t\('eqFormTrackingTitle'\)\} \/>/)
})

test('the form of 2026-12-21: «التعريف» as two cards, the plate like the real one beside the chassis', () => {
  const cards = read('src', 'components', 'equipment', 'form', 'EquipmentFormCards.tsx')
  // Option «ا» drawn in Figma: the two selectable cards (icon + one line)
  // on their own row, the plate (look="real") then the chassis.
  assert.match(cards, /<RadioCardGroup[\s\S]*?value="numbered"[\s\S]*?eqFormHasPlateHint[\s\S]*?value="unnumbered"[\s\S]*?eqFormNoPlateHint[\s\S]*?<\/RadioCardGroup>/)
  assert.match(cards, /RectangleEllipsis/)
  assert.match(cards, /ScanBarcode/)
  // the older radio list of «التعريف» is gone (the yes / no question of 0269
  // further down is a RadioGroup of its own)
  assert.doesNotMatch(
    cards.slice(cards.indexOf("t('eqFormIdentification')"), cards.indexOf("t('eqFormSpecsTitle')")),
    /RadioGroupItem/,
  )
  assert.match(cards, /<PlateNumberInput\s+\{\.\.\.control\}\s+hideHint\s+look="real"/)
  const plate = cards.indexOf('name="plate_number"')
  const chassis = cards.indexOf('name="chassis_number"')
  assert.ok(plate > cards.indexOf('<RadioCardGroup') && plate < chassis)

  // The shared plate input: the real look is opt-in, so the quick
  // «معدة جديدة» of the movement form keeps the older look for now.
  const input = read('src', 'components', 'PlateNumberInput.tsx')
  assert.match(input, /look = 'classic'/)
  assert.match(input, /if \(look === 'real'\)/)
  // «حط letter spacing في الارقام العربية»: the digits only (they never
  // join), on both lines so they sit over each other; the Arabic letters
  // are already apart (spaces), never tracked.
  assert.equal((input.match(/ps-\[0\.3em\] tracking-\[0\.3em\]/g) || []).length, 2)
  assert.match(input, /spaced \? \(\s*\/\/[\s\S]*?<span dir="ltr" className="inline-flex gap-\[0\.3em\]">/)
  const quick = read('src', 'components', 'movement', 'QuickEquipmentForm.tsx')
  assert.match(quick, /<PlateNumberInput/)
  assert.doesNotMatch(quick, /look="real"/)

  const source = read('src', 'i18n', 'translations.ts')
  assert.match(source, /eqFormHasPlateHint: 'المعدة لها لوحة مرورية'/)
  assert.match(source, /eqFormNoPlateHint: 'بدون لوحة، تتعرف برقم الهيكل'/)
})

test('the LTR fields keep their direction and align right in the Arabic page (owner 2026-12-21)', () => {
  // «خلي الحقول من يمين ليسار, لانها اغلبها ارقام او حروف انقليزية»: the
  // value stays dir="ltr" (no bidi reordering of «123-ABC/45»), only the
  // alignment follows the page through the rtl: variant.
  const helper = read('src', 'components', 'equipment', 'form', 'ltrValue.ts')
  assert.match(helper, /export const LTR_VALUE_ALIGN = 'rtl:text-right'/)
  const cards = read('src', 'components', 'equipment', 'form', 'EquipmentFormCards.tsx')
  for (const field of ['code', 'chassis_number', 'serial_number', 'saso_registration_number']) {
    assert.match(
      cards,
      new RegExp(`dir="ltr"\\s+className=\\{cn\\(tint\\('${field}'\\), LTR_VALUE_ALIGN\\)\\}`),
      field,
    )
  }
  assert.equal((cards.match(/dir="ltr"/g) ?? []).length, 4)
  assert.equal((cards.match(/LTR_VALUE_ALIGN\)/g) ?? []).length, 4)
  const dialog = read('src', 'components', 'equipment', 'form', 'AddBrandDialog.tsx')
  assert.match(dialog, /dir="ltr"[\s\S]{0,200}?className=\{LTR_VALUE_ALIGN\}/)
})
