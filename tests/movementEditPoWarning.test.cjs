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
  movementEditHitsPoLock,
  movementPoEntryId,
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

test('the read selects only the two numbers of the visit cards and keeps them distinct', async () => {
  const calls = []
  const query = {
    select(columns) {
      calls.push(['select', columns])
      return query
    },
    eq(column, value) {
      calls.push(['eq', column, value])
      return query
    },
    limit(count) {
      calls.push(['limit', count])
      return Promise.resolve({
        data: [
          { supplier_po_number: 'PO-2026110012', client_po_number: 'RC260004' },
          { supplier_po_number: 'PO-2026110012', client_po_number: null },
          { supplier_po_number: 'DRAFT-0558', client_po_number: ' ' },
        ],
        error: null,
      })
    },
  }
  const client = {
    from(table) {
      calls.push(['from', table])
      return query
    },
  }
  const numbers = await loadMovementPoNumbers(client, 'e-1')
  assert.deepEqual(plain(numbers), {
    supplier: ['PO-2026110012', 'DRAFT-0558'],
    client: ['RC260004'],
  })
  assert.deepEqual(calls.slice(0, 3), [
    ['from', 'sales_equipment_cards'],
    ['select', 'supplier_po_number,client_po_number'],
    ['eq', 'entry_log_id', 'e-1'],
  ])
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
    { kind: 'linked', supplier: ['DRAFT-0558'], client: ['RC260004'] },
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
    { kind: 'linked', supplier: ['PO-2026110012'], client: [] },
  )
})

test('an edit the 0193 lock refuses gets no «are you sure» in front of the refusal', () => {
  const linked = { supplier: ['PO-2026110012'], client: [] }
  for (const patch of [
    { equipment_id: 'eq-2' },
    { company_id: 'co-2' },
    { project_id: 'pr-2' },
    { movement_date: '2026-12-02' },
  ]) {
    const edit = { values: { ...VALUES, ...patch }, initial: VALUES, isEntry: true }
    assert.equal(movementPoWarningFor(linked, edit), null, JSON.stringify(patch))
  }
  // 0194: a card only on a rental contract lets the day change, so it warns.
  assert.equal(
    movementEditHitsPoLock({ ...VALUES, movement_date: '2026-12-02' }, VALUES, {
      isEntry: true,
      hasSupplierPo: false,
    }),
    false,
  )
  assert.equal(
    movementPoWarningFor(
      { supplier: [], client: ['RC260004'] },
      { values: { ...VALUES, movement_date: '2026-12-02' }, initial: VALUES, isEntry: true },
    ).kind,
    'linked',
  )
})

test('the edit dialog asks through the shared ConfirmDialog before storing', () => {
  const dialog = read('src', 'components', 'movement', 'MovementEditDialog.tsx')
  assert.match(dialog, /poEntryId: string \| null/)
  assert.match(dialog, /<ConfirmDialog/)
  assert.match(dialog, /loadMovementPoNumbers\(supabase, poEntryId\)/)
  assert.match(dialog, /movementPoWarningFor\(numbers,/)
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
    /onConfirm=\{async \(\) => \{\s*setPoWarning\(null\)\s*await store\(\)/,
  )
  assert.match(dialog, /if \(!next\) setPoWarning\(null\)/)
  assert.match(dialog, /<bdi dir="ltr"/)

  const detail = read('src', 'screens', 'MovementDetail.tsx')
  assert.match(detail, /poEntryId=\{movementPoEntryId\(\{/)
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
