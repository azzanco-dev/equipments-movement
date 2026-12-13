// 0239 on the OTHER screens: the guards of a month on a supplier invoice or
// in «تعويض معدة اخرى» (card_month_supplier_invoiced, card_month_transfer_target,
// card_month_transfer_source) when a card month is deleted (the hours dialog)
// or the admin movement edit / delete moves or removes one. Each has a clear
// message naming the invoice number or the units' codes of DETAIL; and the
// supplier-invoice refusal card_month_no_timesheet reads as the list's hold
// «لا يوجد كرت تحضير».
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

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
  vm.runInNewContext(
    code,
    {
      exports,
      Map,
      Set,
      Array,
      Object,
      JSON,
      Math,
      Number,
      String,
      Date,
      Intl,
      URLSearchParams,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        throw new Error(`Unexpected module: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const sales = loadLibModule('sales')
const errors = loadLibModule('movementErrors')
const admin = loadLibModule('movementAdmin')

const GUARDS = [
  'card_month_supplier_invoiced',
  'card_month_transfer_target',
  'card_month_transfer_source',
]

function translations() {
  const source = read('src', 'i18n', 'translations.ts')
  const en = source.indexOf('\n  en: {')
  assert.ok(en > 0)
  const entries = (part) => {
    const map = new Map()
    for (const match of part.matchAll(/^\s+(\w+): '((?:[^'\\]|\\.)*)',$/gm))
      if (!map.has(match[1])) map.set(match[1], match[2])
    return map
  }
  return { ar: entries(source.slice(0, en)), en: entries(source.slice(en)) }
}
const { ar, en } = translations()
const tAr = (key) => ar.get(key) ?? `[${key}]`

test('the three guards are the ones 0239 raises on a month record', () => {
  const migration = read(
    'supabase',
    'migrations',
    '20261212120000_0239_supplier_invoices.sql',
  )
  const raised = new Set()
  for (const name of [
    'guard_card_month_supplier_invoiced',
    'guard_card_month_supplier_transfer',
  ]) {
    const start = migration.indexOf(`CREATE FUNCTION public.${name}(`)
    const body = migration.slice(start, migration.indexOf('$$;', start))
    for (const match of body.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g))
      raised.add(match[1])
  }
  assert.deepEqual([...raised].sort(), [...GUARDS].sort())
})

test('the hours dialog: each guard has a message that names the invoice or the units', () => {
  for (const token of GUARDS) {
    assert.ok(token in sales.CARD_MONTH_FORM_MESSAGES, token)
    const key = sales.cardMonthFormMessage({ message: token })
    assert.notEqual(key, 'supplierPoSaveFailed', token)
    assert.ok(ar.has(key) && en.has(key), key)
    assert.match(ar.get(key), /\(\{detail\}\)/, key)
    assert.match(en.get(key), /\(\{detail\}\)/, key)
  }
  const text = (message, details) =>
    sales.cardMonthErrorText(tAr, { message, details })
  const invoiced = text('card_month_supplier_invoiced', 'INV 2026/12-1198')
  assert.match(invoiced, /INV 2026\/12-1198/)
  assert.match(invoiced, /شيله من فاتورة المورد اولا/)
  const target = text('card_month_transfer_target', 'U091, U096')
  assert.match(target, /U091.*U096/)
  assert.match(target, /الغ التعويض من ساعات المورد/)
  assert.match(text('card_month_transfer_source', 'U091'), /U091/)
  // Raw text that does not look like a number or a code is never shown; the
  // parenthesis goes with it.
  const raw = text('card_month_transfer_source', '<b>x</b> ; drop')
  assert.doesNotMatch(raw, /drop|<b>|\(\)/)
  // The other tokens keep their plain message.
  assert.equal(
    sales.cardMonthErrorText(tAr, { message: 'month_in_future' }),
    ar.get('cardMonthErrorInFuture'),
  )
  const dialog = read('src', 'components', 'sales', 'RecordCardMonthDialog.tsx')
  assert.match(dialog, /setMessage\(cardMonthErrorText\(t, result\.error\)\)/)
})

test('the movement edit and delete: each guard is its own code with the numbers of DETAIL', () => {
  for (const token of GUARDS) {
    assert.equal(errors.movementAdminErrorCode(`x ${token} y`, 'update'), token)
    assert.equal(errors.movementAdminErrorCode(token, 'delete'), token)
    assert.ok(errors.isMovementDocumentRefusal(token), token)
    assert.equal(errors.movementAdminErrorStatus(token), 409)
    const key = admin.movementAdminErrorKey(token, 'update')
    assert.ok(ar.has(key) && en.has(key), key)
    assert.match(ar.get(key), /\(\{numbers\}\)/, key)
  }
  // A supplier's number is free text: one value, letters / digits / . _ / -.
  assert.deepEqual(
    plain(
      errors.movementRefusalNumbers(
        'card_month_supplier_invoiced',
        'فاتورة 1198/12',
      ),
    ),
    ['فاتورة 1198/12'],
  )
  assert.deepEqual(
    plain(errors.movementRefusalNumbers('card_month_supplier_invoiced', '<x>')),
    [],
  )
  assert.deepEqual(
    plain(
      errors.movementRefusalNumbers(
        'card_month_transfer_target',
        'U091, U096, U091',
      ),
    ),
    ['U091', 'U096'],
  )
  const text = admin.movementAdminErrorText(
    tAr,
    'card_month_supplier_invoiced',
    'update',
    ['1198/A'],
  )
  assert.match(text, /1198\/A/)
  assert.match(text, /شيله من فاتورة المورد اولا/)
  assert.doesNotMatch(
    admin.movementAdminErrorText(
      tAr,
      'card_month_transfer_source',
      'delete',
      [],
    ),
    /\{numbers\}|\(\)/,
  )
  const route = read('app', 'api', 'movements', '[id]', 'route.ts')
  assert.equal(
    (route.match(/movementRefusalNumbers\(code, error\.details\)/g) ?? [])
      .length,
    2,
  )
})

test('card_month_no_timesheet reads as the hold «لا يوجد كرت تحضير», as the list says', () => {
  assert.equal(ar.get('supplierWaitStatusNoTimesheet'), 'لا يوجد كرت تحضير')
  assert.match(ar.get('supplierInvErrNoTimesheet'), /موقوفة: لا يوجد كرت تحضير/)
  assert.match(en.get('supplierInvErrNoTimesheet'), /held: no timesheet/)
})

test('the new copy has no hamza-alif and none of the banned wording', () => {
  for (const key of [
    'cardMonthErrSupplierInvoiced',
    'cardMonthErrTransferTarget',
    'cardMonthErrTransferSource',
    'movementEditSupplierInvoiced',
    'movementEditTransferTarget',
    'movementEditTransferSource',
    'supplierInvErrNoTimesheet',
  ]) {
    assert.ok(ar.has(key) && en.has(key), key)
    assert.doesNotMatch(ar.get(key), /[أإآ]/, key)
    assert.doesNotMatch(ar.get(key), /بنجاح|يرجى|حدث خطا|لم يتم|اضغط|انقر/, key)
  }
})
