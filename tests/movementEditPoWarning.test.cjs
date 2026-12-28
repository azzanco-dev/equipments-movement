const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// Owner 2026-12-10: «في حال بعدل حركة عليها امر شراء, عطني dialog تحذير انه
// عليها امر شراء برقمه وهل انت متاكد». The admin edit of a movement whose
// project visit has an equipment card on a supplier PO or a rental contract
// asks first, with the numbers; a movement with no PO saves as before.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

function loadLibModule(name, cache = new Map()) {
  if (cache.has(name)) return cache.get(name)
  const file = path.join(ROOT, 'src', 'lib', `${name}.ts`)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS },
  }).outputText
  const exports = {}
  cache.set(name, exports)
  vm.runInNewContext(
    code,
    {
      exports,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        throw new Error(`Unexpected module: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const {
  loadMovementPoNumbers,
  movementPoEntryId,
  movementPoFollowLines,
  movementPoWarningFor,
} = loadLibModule('movementPoWarning')

const plain = (value) => JSON.parse(JSON.stringify(value))

const VALUES = {
  equipment_id: 'eq-1',
  supervisor_id: 'sup-1',
  movement_date: '2026-12-01',
  company_id: 'co-1',
  project_id: 'pr-1',
  contractor_code: '',
  driver_id: 'dr-1',
  notes: '',
  exit_purpose: '',
}

test('the entry of the visit: the row itself, the entry an exit closes, none for the workshop', () => {
  const base = { movementId: 'm-1', linkedEntryId: 'e-0' }
  assert.equal(
    movementPoEntryId({ ...base, movementType: 'entry', movementContext: 'site' }),
    'm-1',
  )
  assert.equal(
    movementPoEntryId({ ...base, movementType: 'exit', movementContext: 'site' }),
    'e-0',
  )
  assert.equal(
    movementPoEntryId({
      ...base,
      movementType: 'exit',
      movementContext: 'site',
      linkedEntryId: null,
    }),
    null,
  )
  assert.equal(
    movementPoEntryId({ ...base, movementType: 'entry', movementContext: 'workshop' }),
    null,
  )
})

test('the read selects the numbers and what decides the follow lines, distinct, then counts each PO', async () => {
  const calls = []
  const counts = { 'spo-1': 1, 'spo-2': 3, 'cpo-1': 2 }
  const cards = {
    select(columns) {
      calls.push(['select', columns])
      return cards
    },
    eq(column, value) {
      calls.push(['eq', column, value])
      return cards
    },
    limit(count) {
      calls.push(['limit', count])
      return Promise.resolve({
        data: [
          {
            supplier_po_number: 'PO-2026110012',
            client_po_number: 'RC260004',
            supplier_po_id: 'spo-1',
            supplier_po_approval_status: 'approved',
            supplier_po_start_date: '2026-12-01',
            client_po_id: 'cpo-1',
          },
          { supplier_po_number: 'PO-2026110012', client_po_number: null, supplier_po_id: 'spo-1' },
          {
            supplier_po_number: 'DRAFT-0558',
            client_po_number: ' ',
            supplier_po_id: 'spo-2',
            supplier_po_approval_status: 'draft',
            supplier_po_start_date: '2026-11-30',
          },
        ],
        error: null,
      })
    },
  }
  const head = (table) => {
    const q = {
      select(columns, options) {
        calls.push(['count', table, columns, options.head])
        return q
      },
      eq(column, value) {
        return Promise.resolve({ count: counts[value], error: null })
      },
    }
    return q
  }
  const client = {
    from(table) {
      calls.push(['from', table])
      return table === 'sales_equipment_cards' ? cards : head(table)
    },
  }
  const numbers = await loadMovementPoNumbers(client, 'e-1')
  assert.deepEqual(plain(numbers), {
    supplier: ['PO-2026110012', 'DRAFT-0558'],
    client: ['RC260004'],
    supplierPos: [
      { number: 'PO-2026110012', approved: true, startDate: '2026-12-01', lineCount: 1 },
      { number: 'DRAFT-0558', approved: false, startDate: '2026-11-30', lineCount: 3 },
    ],
    clientPos: [{ number: 'RC260004', lineCount: 2 }],
  })
  assert.deepEqual(calls.slice(0, 3), [
    ['from', 'sales_equipment_cards'],
    [
      'select',
      'supplier_po_number,client_po_number,supplier_po_id,supplier_po_approval_status,supplier_po_start_date,client_po_id',
    ],
    ['eq', 'entry_log_id', 'e-1'],
  ])
  assert.ok(calls.some((c) => c[0] === 'count' && c[1] === 'supplier_po_equipment' && c[3] === true))
  assert.ok(calls.some((c) => c[0] === 'count' && c[1] === 'client_po_equipment' && c[3] === true))
})

test('a failed read throws, so the dialog warns instead of treating it as no PO', async () => {
  const query = {
    select: () => query,
    eq: () => query,
    limit: () => Promise.resolve({ data: null, error: { message: 'boom' } }),
  }
  await assert.rejects(loadMovementPoNumbers({ from: () => query }, 'e-1'))
  assert.deepEqual(
    plain(movementPoWarningFor(null, { values: VALUES, initial: VALUES, isEntry: true })),
    { kind: 'unknown' },
  )
})

test('no PO saves without a warning; a PO warns with its numbers', () => {
  const edit = { values: { ...VALUES, notes: 'x' }, initial: VALUES, isEntry: true }
  assert.equal(movementPoWarningFor({ supplier: [], client: [] }, edit), null)
  assert.deepEqual(
    plain(movementPoWarningFor({ supplier: ['DRAFT-0558'], client: ['RC260004'] }, edit)),
    { kind: 'linked', supplier: ['DRAFT-0558'], client: ['RC260004'], follow: [] },
  )
  // The exit of the visit is not locked: it warns on any change, the day too.
  assert.deepEqual(
    plain(
      movementPoWarningFor(
        { supplier: ['PO-2026110012'], client: [] },
        {
          values: { ...VALUES, movement_date: '2026-12-02' },
          initial: VALUES,
          isEntry: false,
        },
      ),
    ),
    { kind: 'linked', supplier: ['PO-2026110012'], client: [], follow: [] },
  )
})

test('0238: every save of an entry with a PO asks, and says what follows', () => {
  const numbers = {
    supplier: ['DRAFT-0126'],
    client: ['RC260004'],
    supplierPos: [{ number: 'DRAFT-0126', approved: false, startDate: '2026-12-01', lineCount: 1 }],
    clientPos: [{ number: 'RC260004', lineCount: 1 }],
  }
  const labels = { company: 'شركة ب', project: 'مشروع ب', equipmentCode: 'A102' }
  for (const patch of [
    { equipment_id: 'eq-2' },
    { company_id: 'co-2' },
    { project_id: 'pr-2' },
    { movement_date: '2026-12-02' },
  ]) {
    const edit = { values: { ...VALUES, ...patch }, initial: VALUES, isEntry: true }
    const warning = movementPoWarningFor(numbers, edit, labels)
    assert.equal(warning.kind, 'linked', JSON.stringify(patch))
    assert.ok(warning.follow.length > 0, JSON.stringify(patch))
  }
  const keys = (patch, n = numbers, isEntry = true) =>
    plain(
      movementPoFollowLines(n, { values: { ...VALUES, ...patch }, initial: VALUES, isEntry }, labels).map(
        (line) => `${line.key}=${line.value}/${line.kind}`,
      ),
    )
  assert.deepEqual(keys({ project_id: 'pr-2' }), [
    'movementEditPoFollowProject=مشروع ب/name',
    'movementEditContractFollowProject=مشروع ب/name',
  ])
  assert.deepEqual(keys({ company_id: 'co-2' }), [
    'movementEditPoFollowCompany=شركة ب/name',
    'movementEditContractFollowCompany=شركة ب/name',
  ])
  assert.deepEqual(keys({ equipment_id: 'eq-2' }), [
    'movementEditPoFollowUnit=A102/code',
    'movementEditContractFollowUnit=A102/code',
  ])
  assert.deepEqual(keys({ movement_date: '2026-12-02' }), ['movementEditPoFollowStart=2026-12-02/date'])
  // Only the facts that changed: a note alone moves nothing.
  assert.deepEqual(keys({ notes: 'x' }), [])
  // A PO with another unit keeps its project (the database refuses that
  // edit with its own message); the start date follows only a PO with one
  // line that started on the old entry day.
  const shared = {
    ...numbers,
    supplierPos: [{ number: 'DRAFT-0006', approved: false, startDate: '2026-12-01', lineCount: 2 }],
    clientPos: [{ number: 'RC260001', lineCount: 2 }],
  }
  assert.deepEqual(keys({ project_id: 'pr-2' }, shared), [])
  assert.deepEqual(keys({ movement_date: '2026-12-02' }, shared), [])
  const otherStart = {
    ...numbers,
    supplierPos: [{ number: 'DRAFT-0126', approved: false, startDate: '2026-11-20', lineCount: 1 }],
  }
  assert.deepEqual(keys({ movement_date: '2026-12-02' }, otherStart), [])
  // An exit moves no document: it asks without follow lines.
  assert.deepEqual(keys({ movement_date: '2026-12-02' }, numbers, false), [])
})

test('the edit dialog asks through the shared ConfirmDialog before storing', () => {
  const dialog = read('src', 'components', 'movement', 'MovementEditDialog.tsx')
  assert.match(dialog, /poEntryId: string \| null/)
  assert.match(dialog, /<ConfirmDialog/)
  assert.match(dialog, /loadMovementPoNumbers\(supabase, poEntryId\)/)
  assert.match(dialog, /movementPoWarningFor\(\s*numbers,/)
  // The save press reads and asks; only `store` sends the PATCH.
  const save = dialog.slice(dialog.indexOf('const save = async'), dialog.indexOf('const store = async'))
  assert.ok(save.includes('setPoWarning(warning)'))
  assert.ok(!save.includes('fetch('), 'the save press never stores by itself')
  const store = dialog.slice(dialog.indexOf('const store = async'))
  assert.ok(store.includes("fetch(`/api/movements/${movement.id}`"))
  // «تعديل» stores; closing the warning stores nothing.
  assert.match(dialog, /confirmLabel=\{t\('edit'\)\}/)
  assert.match(
    dialog,
    /onConfirm=\{async \(\) => \{\s*const followed = movementFollowedDocuments\(poWarning\)\s*setPoWarning\(null\)\s*await store\(followed\)/,
  )
  assert.match(dialog, /if \(!next\) setPoWarning\(null\)/)
  assert.match(dialog, /<bdi dir="ltr"/)

  const detail = read('src', 'screens', 'MovementDetail.tsx')
  // A site that hides purchasing and sales asks nothing (tests/siteSections.test.cjs).
  assert.match(detail, /poEntryId=\{seesVisitOrders \? movementPoEntryId\(\{/)
  assert.match(detail, /linkedLog\?\.movement_type === 'entry' \? linkedLog\.id : null/)
})

test('Arabic and English keys together, no hamza in the new Arabic copy', () => {
  const source = read('src', 'i18n', 'translations.ts')
  const keys = [
    'movementEditPoWarningTitle',
    'movementEditPoWarningSupplier',
    'movementEditPoWarningClient',
    'movementEditPoWarningBody',
    'movementEditPoWarningUnknownTitle',
    'movementEditPoWarningUnknownBody',
  ]
  for (const key of keys) {
    const lines = source.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, `${key} in both languages`)
    assert.ok(!/[أإآ]/.test(lines[0]), `${key}: no hamza`)
    assert.ok(!/يرجى|بنجاح|تم /.test(lines[0]), `${key}: plain wording`)
  }
})

// Owner 2026-12-10: «اضف alert باتمام عملية التعديل, بس ركز على سكيل العربية».
test('a saved edit confirms itself with an alert that names what moved', () => {
  const { movementFollowedDocuments } = loadLibModule('movementPoWarning')
  const plain = (value) => JSON.parse(JSON.stringify(value))
  const linked = (follow) => ({
    kind: 'linked',
    supplier: ['DRAFT-0126'],
    client: ['RC260004'],
    follow,
  })
  // Nothing followed: no second line.
  assert.equal(movementFollowedDocuments(null), null)
  assert.equal(movementFollowedDocuments({ kind: 'unknown' }), null)
  assert.equal(movementFollowedDocuments(linked([])), null)
  // Only the document a shown line was about is named.
  assert.deepEqual(
    plain(
      movementFollowedDocuments(
        linked([{ key: 'movementEditPoFollowStart', value: '2025-08-06', kind: 'date' }]),
      ),
    ),
    { supplier: ['DRAFT-0126'], client: [] },
  )
  assert.deepEqual(
    plain(
      movementFollowedDocuments(
        linked([
          { key: 'movementEditPoFollowProject', value: 'x', kind: 'name' },
          { key: 'movementEditContractFollowProject', value: 'x', kind: 'name' },
        ]),
      ),
    ),
    { supplier: ['DRAFT-0126'], client: ['RC260004'] },
  )

  // The dialog hands the page what followed; the page shows the alert only
  // for a whole save (a partial one keeps its warning notice).
  const dialog = read('src', 'components', 'movement', 'MovementEditDialog.tsx')
  assert.match(dialog, /const followed = movementFollowedDocuments\(poWarning\)\s+setPoWarning\(null\)\s+await store\(followed\)/)
  assert.match(dialog, /await onSaved\(failure \?\? undefined, followed\)/)
  const page = read('src', 'screens', 'MovementDetail.tsx')
  assert.match(page, /<ToastProvider>\s+<MovementDetailInner \{\.\.\.props\} \/>\s+<\/ToastProvider>/)
  assert.match(page, /if \(!warning\)\s+toast\(\{\s+tone: 'success',\s+title: t\('movementEditSaved'\),/)
  assert.match(page, /<LtrValue>\{number\}<\/LtrValue>/)

  // The copy: a light passive, no «تم», no «بنجاح», no hamza forms.
  const translations = read('src', 'i18n', 'translations.ts')
  const arabic = [
    "movementEditSaved: 'حُفظ تعديل الحركة',",
    "movementEditSavedPo: 'تغير معها امر الشراء {po}.',",
    "movementEditSavedContract: 'تغير معها عقد التاجير {contract}.',",
    "movementEditSavedBoth: 'تغير معها امر الشراء {po} وعقد التاجير {contract}.',",
  ]
  for (const line of arabic) {
    assert.ok(translations.includes(line), line)
    assert.doesNotMatch(line, /تم |بنجاح|[أإآ]/)
  }
  for (const key of ['movementEditSaved', 'movementEditSavedPo', 'movementEditSavedContract', 'movementEditSavedBoth'])
    assert.equal(translations.split(`    ${key}: `).length - 1, 2, key)
})
