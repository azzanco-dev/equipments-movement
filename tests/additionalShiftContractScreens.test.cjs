// «ايجار الدوام الاضافي» on the rental contract (owner 2026-12-09, migration
// 0235): the way «نسبة» / «مبلغ ثابت», the payloads of create_client_po and
// update_client_po against the 0235 signatures, the form values, the Zod
// schema (only the figure of the chosen way), the token rules, the selects
// and the screens (the shared fields, the link dialog, the contract page).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')

/** Loads a src/lib module with its `@/lib/...` imports and the real Zod. */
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
      Date,
      Math,
      Number,
      Intl,
      URLSearchParams,
      parseInt,
      require(request) {
        const match = /^@\/lib\/(.+)$/.exec(request)
        if (match) return loadLibModule(match[1], cache)
        if (request === 'zod') return require('zod')
        return new Proxy({}, { get: () => () => null })
      },
    },
    { filename: file },
  )
  return exports
}

const plain = (value) => JSON.parse(JSON.stringify(value ?? null))

const lib = loadLibModule('rentalContracts')
const sales = loadLibModule('sales')
const v = loadLibModule('formValidation')

const M0235 = read(
  'supabase',
  'migrations',
  '20261209120000_0235_additional_shift_amount.sql',
)
const SALES_DATA = read('src', 'lib', 'salesData.ts')
const TRANSLATIONS = read('src', 'i18n', 'translations.ts')
const FIELDS = read('src', 'components', 'sales', 'RentalContractFields.tsx')
const DIALOG = read('src', 'components', 'sales', 'LinkCardsToContractDialog.tsx')
const EDIT = read('src', 'components', 'sales', 'EditClientPoDialog.tsx')
const PAGE = read('src', 'screens', 'sales', 'ClientPoDetail.tsx')

/** The parameter names of a 0235 function. */
function paramsOf(name) {
  const start = M0235.search(new RegExp(`CREATE FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, name)
  const head = M0235.slice(start, M0235.indexOf('RETURNS', start))
  return [...head.matchAll(/\b(p_[a-z_]+)\s/g)].map((m) => m[1])
}

const BASE = {
  reference_type: 'po',
  reference_number: 'PO-77',
  start_date: '2026-12-01',
  additional_shift_mode: 'pct',
  additional_shift_pct: '',
  additional_shift_amount: '',
  notes: '',
}

test('the form: the way defaults to pct; a stored contract opens on its own way and figure', () => {
  assert.equal(lib.EMPTY_RENTAL_CONTRACT_FORM.additional_shift_mode, 'pct')
  assert.equal(lib.EMPTY_RENTAL_CONTRACT_FORM.additional_shift_amount, '')
  assert.deepEqual(plain(lib.RENTAL_SHIFT_MODES), ['pct', 'amount'])
  assert.equal(lib.rentalShiftModeOf(null), 'pct')
  assert.equal(lib.rentalShiftModeOf('amount'), 'amount')
  assert.equal(lib.rentalShiftModeOf('other'), 'pct')
  const amount = plain(
    lib.rentalContractFormValuesOf({
      reference_type: null,
      po_number: null,
      issue_date: '2026-12-01',
      additional_shift_pct: null,
      additional_shift_mode: 'amount',
      additional_shift_amount: '150.50',
      notes: null,
    }),
  )
  assert.equal(amount.additional_shift_mode, 'amount')
  assert.equal(amount.additional_shift_amount, '150.5')
  assert.equal(amount.additional_shift_pct, '')
  const pct = plain(
    lib.rentalContractFormValuesOf({
      reference_type: null,
      po_number: null,
      issue_date: '2026-12-01',
      additional_shift_pct: 20,
      notes: null,
    }),
  )
  assert.equal(pct.additional_shift_mode, 'pct')
  assert.equal(pct.additional_shift_pct, '20')
  assert.equal(pct.additional_shift_amount, '')
  // The field order reaches the way and both figures.
  for (const key of [
    'additional_shift_mode',
    'additional_shift_pct',
    'additional_shift_amount',
  ])
    assert.ok(lib.RENTAL_CONTRACT_FIELD_ORDER.includes(key), key)
})

test('create_client_po: the way always, the figure of that way only', () => {
  const params = paramsOf('create_client_po')
  const pct = plain(
    lib.rentalContractCreateParams({
      companyId: 'c',
      projectId: 'p',
      values: { ...BASE, additional_shift_pct: '25', additional_shift_amount: '9' },
    }),
  )
  assert.equal(pct.p_additional_shift_mode, 'pct')
  assert.equal(pct.p_additional_shift_pct, 25)
  assert.ok(!('p_additional_shift_amount' in pct))
  const amount = plain(
    lib.rentalContractCreateParams({
      companyId: 'c',
      projectId: 'p',
      values: {
        ...BASE,
        additional_shift_mode: 'amount',
        additional_shift_pct: '25',
        additional_shift_amount: ' 300 ',
      },
      cards: [{ cardId: 'k1', price: 10, quantity: null, note: '' }],
    }),
  )
  assert.equal(amount.p_additional_shift_mode, 'amount')
  assert.equal(amount.p_additional_shift_amount, 300)
  assert.ok(!('p_additional_shift_pct' in amount))
  const blank = plain(
    lib.rentalContractCreateParams({
      companyId: 'c',
      projectId: 'p',
      values: { ...BASE, additional_shift_mode: 'amount' },
    }),
  )
  assert.equal(blank.p_additional_shift_amount, null)
  for (const sent of [pct, amount, blank])
    for (const key of Object.keys(sent)) assert.ok(params.includes(key), key)
})

test('update_client_po: the way only when it changed, never the other figure, never the clear flag with a figure', () => {
  const params = paramsOf('update_client_po')
  const storedPct = {
    id: 'c1',
    issue_date: '2026-12-01',
    expiry_date: null,
    additional_shift_pct: 20,
    additional_shift_mode: 'pct',
    additional_shift_amount: null,
  }
  const storedAmount = {
    ...storedPct,
    additional_shift_pct: null,
    additional_shift_mode: 'amount',
    additional_shift_amount: 150,
  }
  const cases = {
    // Same way, figure kept.
    keptPct: lib.rentalContractUpdateParams(storedPct, {
      ...BASE,
      additional_shift_pct: '20',
    }),
    // pct → amount with an amount typed.
    toAmount: lib.rentalContractUpdateParams(storedPct, {
      ...BASE,
      additional_shift_mode: 'amount',
      additional_shift_amount: '200',
    }),
    // amount → pct with no percentage typed.
    toPctBlank: lib.rentalContractUpdateParams(storedAmount, {
      ...BASE,
      additional_shift_mode: 'pct',
    }),
    // Same way (amount), the stored amount emptied.
    clearAmount: lib.rentalContractUpdateParams(storedAmount, {
      ...BASE,
      additional_shift_mode: 'amount',
    }),
    // Same way (amount), a new amount.
    newAmount: lib.rentalContractUpdateParams(storedAmount, {
      ...BASE,
      additional_shift_mode: 'amount',
      additional_shift_amount: '175.25',
    }),
  }
  const p = Object.fromEntries(
    Object.entries(cases).map(([name, value]) => [name, plain(value)]),
  )
  assert.ok(!('p_additional_shift_mode' in p.keptPct))
  assert.equal(p.keptPct.p_additional_shift_pct, 20)
  assert.ok(!('p_additional_shift_amount' in p.keptPct))
  assert.equal(p.keptPct.p_clear_additional_shift, false)

  assert.equal(p.toAmount.p_additional_shift_mode, 'amount')
  assert.equal(p.toAmount.p_additional_shift_amount, 200)
  assert.ok(!('p_additional_shift_pct' in p.toAmount))
  assert.equal(p.toAmount.p_clear_additional_shift, false)

  assert.equal(p.toPctBlank.p_additional_shift_mode, 'pct')
  assert.equal(p.toPctBlank.p_additional_shift_pct, null)
  assert.ok(!('p_additional_shift_amount' in p.toPctBlank))
  assert.equal(p.toPctBlank.p_clear_additional_shift, false)

  assert.ok(!('p_additional_shift_mode' in p.clearAmount))
  assert.equal(p.clearAmount.p_additional_shift_amount, null)
  assert.equal(p.clearAmount.p_clear_additional_shift, true)
  assert.ok(!('p_additional_shift_pct' in p.clearAmount))

  assert.ok(!('p_additional_shift_mode' in p.newAmount))
  assert.equal(p.newAmount.p_additional_shift_amount, 175.25)
  assert.equal(p.newAmount.p_clear_additional_shift, false)

  for (const [name, sent] of Object.entries(p)) {
    for (const key of Object.keys(sent)) assert.ok(params.includes(key), `${name} ${key}`)
    // The database refuses the clear flag together with an amount.
    if (sent.p_clear_additional_shift)
      assert.ok(
        sent.p_additional_shift_amount === null ||
          sent.p_additional_shift_amount === undefined,
        name,
      )
  }
  // The edit dialog hands the stored way and amount to the wrapper.
  assert.match(EDIT, /additional_shift_mode: po\.additional_shift_mode,/)
  assert.match(EDIT, /additional_shift_amount: po\.additional_shift_amount,/)
})

test('the schema checks only the figure of the chosen way', () => {
  const check = (values) =>
    plain(v.validateWithSchema(v.rentalContractFormSchema, values))
  assert.deepEqual(check(BASE), {})
  // pct: the amount is not read.
  assert.deepEqual(check({ ...BASE, additional_shift_amount: 'abc' }), {})
  assert.deepEqual(check({ ...BASE, additional_shift_pct: '101' }), {
    additional_shift_pct: 'rentalErrorShiftPct',
  })
  // amount: the percentage is not read.
  const amount = { ...BASE, additional_shift_mode: 'amount' }
  for (const value of ['', '0', '150', '150.5', '9999999999.99'])
    assert.deepEqual(
      check({ ...amount, additional_shift_pct: '500', additional_shift_amount: value }),
      {},
      value,
    )
  for (const value of ['-1', 'abc', '1.234', '99999999999'])
    assert.deepEqual(
      check({ ...amount, additional_shift_amount: value }),
      { additional_shift_amount: 'rentalErrorShiftAmount' },
      value,
    )
  assert.deepEqual(check({ ...BASE, additional_shift_mode: 'other' }), {
    additional_shift_mode: 'rentalErrorShiftMode',
  })
  // A form of an older caller (no way, no amount) is read as pct.
  const { additional_shift_mode, additional_shift_amount, ...older } = BASE
  void additional_shift_mode
  void additional_shift_amount
  assert.deepEqual(check(older), {})
  assert.equal(v.rentalContractEditFormSchema, v.rentalContractFormSchema)
})

test('the 0235 tokens map to the way or the amount', () => {
  const map = (message) =>
    plain(
      v.mapDatabaseErrorToField(
        { code: '22023', message },
        sales.RENTAL_CONTRACT_FIELD_RULES,
      ),
    )
  assert.deepEqual(map('invalid_additional_shift_amount'), {
    additional_shift_amount: 'rentalErrorShiftAmount',
  })
  assert.deepEqual(map('invalid_additional_shift_mode'), {
    additional_shift_mode: 'rentalErrorShiftMode',
  })
  assert.deepEqual(map('additional_shift_amount_not_allowed'), {
    additional_shift_mode: 'rentalErrorAmountNotAllowed',
  })
  assert.deepEqual(map('additional_shift_pct_not_allowed'), {
    additional_shift_mode: 'rentalErrorPctNotAllowed',
  })
  assert.deepEqual(map('invalid_additional_shift_pct'), {
    additional_shift_pct: 'rentalErrorShiftPct',
  })
  for (const token of [
    'invalid_additional_shift_amount',
    'invalid_additional_shift_mode',
    'additional_shift_amount_not_allowed',
    'additional_shift_pct_not_allowed',
  ]) {
    assert.ok(sales.RENTAL_CONTRACT_ERROR_TOKENS.includes(token), token)
    assert.ok(token in sales.CLIENT_PO_FORM_MESSAGES, token)
    assert.match(M0235, new RegExp(`RAISE EXCEPTION '${token}'`), token)
  }
})

test('the selects read the way and the amount', () => {
  assert.match(
    SALES_DATA,
    /export const RENTAL_CONTRACT_SELECT = `\$\{CLIENT_PO_SELECT\},reference_type,additional_shift_pct,additional_shift_mode,additional_shift_amount`/,
  )
  assert.match(
    SALES_DATA,
    /'id,po_number,contract_number,issue_date,additional_shift_pct,additional_shift_mode,additional_shift_amount'/,
  )
  assert.match(SALES_DATA, /additionalShiftMode: rentalShiftModeOf\(row\.additional_shift_mode\)/)
  assert.match(SALES_DATA, /additional_shift_mode: RentalShiftMode\n/)
  assert.match(SALES_DATA, /additional_shift_amount: number \| null\n/)
  for (const column of ['additional_shift_mode', 'additional_shift_amount'])
    assert.match(M0235, new RegExp(`ADD COLUMN[^;]*\\b${column}\\b`), column)
})

test('the shared fields: one «ايجار الدوام الاضافي» with a segmented way and one small input', () => {
  assert.doesNotMatch(FIELDS, /t\('rentalShiftPct'\)|t\('rentalShiftPctHint'\)/)
  for (const key of [
    'rentalShift',
    'rentalShiftModePct',
    'rentalShiftModeAmount',
    'rentalShiftPctLabel',
    'rentalShiftAmountLabel',
    'rentalShiftPctOneHint',
    'rentalShiftAmountOneHint',
    'rentalShiftSwitchClearsPct',
    'rentalShiftSwitchClearsAmount',
  ])
    assert.match(FIELDS, new RegExp(`t\\('${key}'\\)`), key)
  assert.match(FIELDS, /<TabsList variant="segmented"/)
  assert.match(FIELDS, /flex flex-wrap items-end gap-3/)
  assert.match(FIELDS, /'w-32 text-end' : 'w-24 text-end'/)
  assert.match(FIELDS, /className="mb-1 block text-xs text-muted"/)
  assert.match(FIELDS, /inputMode="decimal"/)
  assert.match(FIELDS, /<Notice tone="warning" size="compact"/)
  assert.match(FIELDS, /data-field="additional_shift_mode"/)
  // The warning reads the saved contract too (the edit dialog passes it).
  assert.match(FIELDS, /saved\?\.mode === 'pct' && saved\.pct !== null/)
  assert.match(FIELDS, /saved\?\.mode === 'amount' && saved\.amount !== null/)
  assert.match(EDIT, /saved=\{\{\s+mode: rentalShiftModeOf\(po\.additional_shift_mode\),/)
  assert.doesNotMatch(FIELDS, /[أإآ]/)
  assert.doesNotMatch(FIELDS, /\b(ml|mr|pl|pr|left|right)-\d|tracking-|uppercase/)
})

test('the link dialog notice follows the way; the contract page shows the way and its figure', () => {
  assert.match(DIALOG, /t\('rentalLinkInfoAmount'\)/)
  assert.match(DIALOG, /t\('rentalLinkInfo'\)/)
  assert.match(
    DIALOG,
    /\(mode === 'new' \? form\.additional_shift_mode : contractMode\) ===\s+'amount'/,
  )
  assert.match(PAGE, /label: t\('rentalShift'\),/)
  assert.match(PAGE, /t\('rentalFactShiftAmount'\)/)
  assert.match(PAGE, /t\('rentalFactShiftPct'\)\.split\('\{pct\}'\)/)
  assert.match(PAGE, /unit=\{sharedRateUnit\}/)
  assert.match(PAGE, /lineUnits\.size === 1/)
  assert.match(PAGE, /icon: <Percent size=\{16\} \/>,\s+label: t\('rentalShift'\)/)
})

test('every key the screens use exists once per language', () => {
  for (const key of [
    'rentalShift',
    'rentalShiftModePct',
    'rentalShiftModeAmount',
    'rentalShiftPctLabel',
    'rentalShiftAmountLabel',
    'rentalShiftPctOneHint',
    'rentalShiftAmountOneHint',
    'rentalShiftSwitchClearsPct',
    'rentalShiftSwitchClearsAmount',
    'rentalFactShiftPct',
    'rentalFactShiftAmount',
    'rentalErrorShiftAmount',
    'rentalErrorShiftMode',
    'rentalErrorAmountNotAllowed',
    'rentalErrorPctNotAllowed',
    'rentalLinkInfoAmount',
  ])
    assert.equal(
      (TRANSLATIONS.match(new RegExp(`^ {4}${key}:`, 'gm')) ?? []).length,
      2,
      key,
    )
})
