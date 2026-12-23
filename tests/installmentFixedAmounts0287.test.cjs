const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

// «تعديل مبلغ القسط» (migration 0287, owner 2026-12-23, «عطني خيار التعديل
// على القسط, واذا عدلت عليه يقسم الباقي»): an installment typed by hand
// stays as typed and the others share the rest. The pure division in
// src/lib/installmentPlan.ts (`divideInstallments`) mirrors
// installment_division_amounts halala for halala.

const ROOT = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const FILE = '20261223210000_0287_installment_fixed_amounts.sql'
const SQL = read('supabase', 'migrations', FILE)
const CODE = SQL.replace(/--[^\n]*/g, '')
const SQL_0210 = read('supabase', 'migrations', '20261123100000_0210_installment_items_and_names.sql')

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
      Date,
      Math,
      Number,
      BigInt,
      Intl,
      URLSearchParams,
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

const lib = loadLibModule('installmentPlan')
const installments = loadLibModule('installments')
const plain = (value) => JSON.parse(JSON.stringify(value ?? null))
const halalas = (value) => Math.round(value * 100)
const divide = (input) => plain(lib.divideInstallments(input))
const amounts = (result) => result.rows.map((row) => row.amount)
const sumOf = (result) =>
  result.rows.reduce((sum, row) => sum + halalas(row.amount), 0)

/** A function's text, from its CREATE to the `$$;` that closes it. */
function fn(sql, name) {
  const start = sql.search(new RegExp(`CREATE (OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, `${name} is created`)
  const end = sql.indexOf('\n$$;', start)
  return sql.slice(start, end + 4)
}

// --- The division -------------------------------------------------------------------

test('his contract: 100,000 over 36, the first typed 2,805, the other 35 are 2,777', () => {
  const result = divide({ amount: 100000, balloon: 0, count: 36, fixed: { 1: 2805 } })
  assert.equal(result.error, null)
  assert.equal(result.rows[0].amount, 2805)
  assert.equal(result.rows[0].fixed, true)
  assert.ok(result.rows.slice(1).every((row) => row.amount === 2777 && !row.fixed))
  assert.equal(sumOf(result), halalas(100000))
  assert.deepEqual([result.regular, result.lastRegular], [2777, 2777])
})

test('nothing typed: the 0203 rule, equal amounts and the remainder on the last', () => {
  const result = divide({ amount: 100000, balloon: 0, count: 36 })
  assert.ok(result.rows.slice(0, 35).every((row) => row.amount === 2777.77))
  assert.equal(result.rows[35].amount, 2778.05)
  assert.equal(sumOf(result), halalas(100000))
  // The plan says the same as before 0287.
  const plan = plain(
    lib.buildInstallmentPlan({
      totalAmount: 1000000, prepaid: 0, vatMode: 'none', vatAmount: null,
      vatDue: 'undecided', vatDueDate: null, payments: [{ rate: 20, amount: null }],
      balloonAmount: 0, installmentCount: 24, frequencyMonths: 1, firstDueDate: null,
    }),
  ).plan
  assert.deepEqual([plan.regular, plan.lastRegular], [33333.33, 33333.41])
})

test('several typed installments each stay, the rest is divided again', () => {
  const result = divide({ amount: 100000, balloon: 0, count: 36, fixed: { 1: 2805, 12: 3000 } })
  assert.equal(result.rows[0].amount, 2805)
  assert.equal(result.rows[11].amount, 3000)
  // (100,000 - 5,805) / 34 = 2,770.44…: truncated, the leftover on the 36th.
  const free = result.rows.filter((row) => !row.fixed)
  assert.equal(free.length, 34)
  assert.ok(free.slice(0, 33).every((row) => row.amount === 2770.44))
  assert.equal(free[33].seq, 36)
  assert.equal(free[33].amount, 2770.48)
  assert.equal(sumOf(result), halalas(100000))
})

test('the leftover halalas go to the last installment that was not typed', () => {
  // 999.50 over three: 333.16, 333.16, then 333.18.
  const first = divide({ amount: 1000, balloon: 0, count: 4, fixed: { 1: 0.5 } })
  assert.deepEqual(amounts(first), [0.5, 333.16, 333.16, 333.18])
  // The last one typed: the leftover moves to the third.
  const last = divide({ amount: 1000, balloon: 0, count: 4, fixed: { 4: 0.5 } })
  assert.deepEqual(amounts(last), [333.16, 333.16, 333.18, 0.5])
  assert.equal(last.lastRegular, 333.18)
})

test('the final payment stays last and is never typed here', () => {
  const result = divide({ amount: 10000, balloon: 1000, count: 5, fixed: { 1: 2500 } })
  assert.deepEqual(amounts(result), [2500, 2166.66, 2166.66, 2166.68, 1000])
  assert.equal(result.rows[4].isBalloon, true)
  const refused = divide({ amount: 10000, balloon: 1000, count: 5, fixed: { 5: 1000 } })
  assert.deepEqual(refused.error, { code: 'invalid_fixed_installment', seq: 5 })
})

test('refused: zero or less, no amount, and a number past the count', () => {
  for (const value of [0, -5, Number.NaN])
    assert.deepEqual(
      divide({ amount: 1000, balloon: 0, count: 4, fixed: { 2: value } }).error,
      { code: 'invalid_fixed_installment', seq: 2 },
    )
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 4, fixed: { 7: 10 } }).error,
    { code: 'invalid_fixed_installment', seq: 7 },
  )
})

test('refused: typed amounts above what there is to divide, by how much', () => {
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 4, fixed: { 1: 1200 } }).error,
    { code: 'fixed_installments_exceed', difference: 200 },
  )
})

test('refused: every installment typed, over or short, by how much', () => {
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 2, fixed: { 1: 600, 2: 300 } }).error,
    { code: 'fixed_installments_mismatch', difference: -100 },
  )
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 2, fixed: { 1: 600, 2: 500 } }).error,
    { code: 'fixed_installments_mismatch', difference: 100 },
  )
  // Exactly the amount: accepted, nothing left to divide.
  const exact = divide({ amount: 1000, balloon: 0, count: 2, fixed: { 1: 600, 2: 400 } })
  assert.deepEqual(amounts(exact), [600, 400])
})

test('refused: what is left would make another installment zero', () => {
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 3, fixed: { 1: 500, 2: 500 } }).error,
    { code: 'fixed_installments_leave_none' },
  )
  // 0.01 over two: a halala each is not there.
  assert.deepEqual(
    divide({ amount: 1000, balloon: 0, count: 3, fixed: { 1: 999.99 } }).error,
    { code: 'fixed_installments_leave_none' },
  )
})

test('a paid installment is locked as it is; the rest goes over the unpaid ones', () => {
  const locked = { 1: 2777.77, 2: 2777.77 }
  const result = divide({ amount: 100000, balloon: 0, count: 36, fixed: { 3: 2805 }, locked })
  assert.equal(result.error, null)
  assert.deepEqual(amounts(result).slice(0, 3), [2777.77, 2777.77, 2805])
  assert.ok(result.rows[0].locked && !result.rows[0].fixed)
  // (100,000 - 5,555.54 - 2,805) / 33 = 2,776.95…, the leftover on the 36th.
  assert.ok(result.rows.slice(3, 35).every((row) => row.amount === 2776.95))
  assert.equal(result.rows[35].amount, 2777.06)
  assert.equal(sumOf(result), halalas(100000))
  // Its own amount typed again is accepted; another is refused.
  assert.equal(divide({ amount: 100000, balloon: 0, count: 36, fixed: { 1: 2777.77 }, locked }).error, null)
  assert.deepEqual(
    divide({ amount: 100000, balloon: 0, count: 36, fixed: { 1: 2805 }, locked }).error,
    { code: 'installment_amount_locked', seq: 1 },
  )
  // A paid final payment is the final payment's field, not a typed row.
  const balloon = divide({ amount: 10000, balloon: 1000, count: 5, locked: { 5: 1000 } })
  assert.deepEqual(amounts(balloon), [2250, 2250, 2250, 2250, 1000])
})

test('the plan carries the typed amounts, and a refusal with its row', () => {
  const base = {
    totalAmount: 100000, prepaid: 0, vatMode: 'none', vatAmount: null,
    vatDue: 'undecided', vatDueDate: null, payments: [], balloonAmount: 0,
    installmentCount: 36, frequencyMonths: 1, firstDueDate: '2027-01-31',
  }
  const { plan, error } = plain(lib.buildInstallmentPlan({ ...base, fixedAmounts: { 1: 2805 } }))
  assert.equal(error, null)
  assert.equal(plan.regular, 2777)
  assert.deepEqual(
    [plan.rows[0].amount, plan.rows[0].fixed, plan.rows[0].dueDate, plan.rows[1].dueDate],
    [2805, true, '2027-01-31', '2027-02-28'],
  )
  const refused = plain(lib.buildInstallmentPlan({ ...base, fixedAmounts: { 2: 0 } }))
  assert.equal(refused.error, 'invalid_fixed_installment')
  assert.deepEqual(refused.division, { code: 'invalid_fixed_installment', seq: 2 })
  // The form field every 0287 token belongs to.
  assert.equal(lib.INSTALLMENT_CONTRACT_TOKEN_FIELDS.fixed_installments_exceed, 'fixed_installments')
})

test('the form: typed text to amounts, and the save leaves the parameter out when nothing is typed', () => {
  assert.deepEqual(plain(lib.fixedAmountsOf({ 1: '2805', 3: '', 4: 'x' })), { 1: 2805, 3: 0, 4: 0 })
  assert.equal(lib.fixedInstallmentsPayload({ fixed_installments: {} }, {}), undefined)
  assert.equal(lib.fixedInstallmentsPayload({ fixed_installments: {} }, null), undefined)
  // Cleared on a contract that had some: {} is sent, so they go.
  assert.deepEqual(plain(lib.fixedInstallmentsPayload({ fixed_installments: {} }, { 1: 2805 })), {})
  assert.deepEqual(plain(lib.fixedInstallmentsPayload({ fixed_installments: { 1: '2,805' } }, null)), { 1: 2805 })
  const values = {
    ...lib.emptyContractForm(),
    total_amount: '100000', vat_mode: 'none', installment_count: '36',
    fixed_installments: { 1: '2805' },
  }
  const { plan } = plain(lib.buildInstallmentPlan(lib.planInputOf(values).input))
  assert.equal(plan.rows[35].amount, 2777)
})

test('a stored contract: its typed amounts and its paid installments', () => {
  const contract = {
    description: 'x', financier_id: 'f', total_amount: '100000.00', down_payment: '0.00',
    balloon_amount: '0.00', installment_count: 36, frequency_months: 1,
    first_due_date: '2027-01-01', notes: null, vat_mode: 'none', vat_due: null,
    vat_amount: '0.00', vat_due_date: null, contract_bank_name: null, contract_iban: null,
    fixed_installments: { 1: 2805 },
  }
  const row = (seq, paid) => ({
    id: `r${seq}`, seq, kind: 'installment', amount: seq === 1 ? '2805.00' : '2777.00',
    paid_amount: paid, due_date: '2027-01-01', title: null, note: null, rate: null, is_balloon: false,
  })
  const values = plain(lib.contractFormValues(contract, [row(1, '2805.00'), row(2, '100.00'), row(3, '0.00')], []))
  assert.deepEqual(values.fixed_installments, { 1: '2805' })
  assert.deepEqual(values.paid_installments, { 1: 2805, 2: 2777 })
  const { input } = lib.planInputOf(values)
  assert.deepEqual(plain(input.lockedAmounts), { 1: 2805, 2: 2777 })
  assert.equal(lib.buildInstallmentPlan(input).error, null)
})

test('the messages say the row or the difference', () => {
  const t = (key) => key
  assert.equal(lib.installmentDivisionMessage({ code: 'invalid_fixed_installment', seq: 2 }, t, 36), 'instErrFixedAmount')
  assert.equal(lib.installmentDivisionMessage({ code: 'invalid_fixed_installment', seq: 40 }, t, 36), 'instErrFixedOutOfRange')
  const words = { instErrFixedShort: 'short {amount}', instErrFixedOver: 'over {amount}', instErrFixedExceed: 'exceed {amount}' }
  const say = (key) => words[key] ?? key
  assert.equal(lib.installmentDivisionMessage({ code: 'fixed_installments_mismatch', difference: -100 }, say, 2), 'short 100.00')
  assert.equal(lib.installmentDivisionMessage({ code: 'fixed_installments_mismatch', difference: 1250.5 }, say, 2), 'over 1,250.50')
  assert.equal(lib.installmentDivisionMessage({ code: 'fixed_installments_exceed', difference: 200 }, say, 2), 'exceed 200.00')
})

// --- Migration 0287 ---------------------------------------------------------------

test('0287: the typed amounts live on the contract, {} for every existing one', () => {
  assert.match(
    CODE,
    /ALTER TABLE public\.installment_contracts\s+ADD COLUMN fixed_installments jsonb NOT NULL DEFAULT '\{\}'::jsonb\s+CONSTRAINT installment_contracts_fixed_installments_check\s+CHECK \(jsonb_typeof\(fixed_installments\) = 'object'\);/,
  )
  // No data written: no UPDATE of a contract or a row outside the writers.
  const outside = CODE.replace(/CREATE (OR REPLACE )?FUNCTION[\s\S]*?\n\$\$;/g, '')
  assert.ok(!/\bUPDATE\b|\bINSERT\b|\bDELETE\b/.test(outside))
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('0287: the division helper, its tokens, and nobody may call it', () => {
  const body = fn(CODE, 'installment_division_amounts')
  assert.match(body, /RETURNS numeric\[\]\s+LANGUAGE plpgsql\s+IMMUTABLE\s+SET search_path = public, pg_temp/)
  for (const [token, code] of [
    ['invalid_fixed_installment', '22023'],
    ['installment_amount_locked', '55000'],
    ['fixed_installments_exceed', '22023'],
    ['fixed_installments_mismatch', '22023'],
    ['fixed_installments_leave_none', '22023'],
  ]) {
    assert.match(body, new RegExp(`RAISE EXCEPTION '${token}' USING ERRCODE = '${code}'`))
    assert.ok(installments.INSTALLMENT_ERROR_TOKENS.includes(token), `${token} has a message`)
  }
  assert.match(body, /v_each := trunc\(\(v_regular_total - v_sum\) \/ v_free, 2\);/)
  assert.match(body, /v_last := v_regular_total - v_sum - v_each \* \(v_free - 1\);/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.installment_division_amounts\(numeric, numeric, integer, jsonb, jsonb\)\s+FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT[^;]*installment_division_amounts/.test(CODE))
})

test('0287: the schedule is built from the helper, re-divided in place without touching paid rows', () => {
  const gen = fn(CODE, 'generate_installment_schedule')
  assert.match(gen, /^CREATE OR REPLACE FUNCTION public\.generate_installment_schedule\(p_contract_id uuid\)/)
  assert.match(gen, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(gen, /installment_division_amounts\(\s+c\.installments_amount, v_final, c\.installment_count, c\.fixed_installments, '\{\}'::jsonb/)
  assert.ok(gen.includes("RAISE EXCEPTION 'contract_has_payments'"), 'the guard stays')
  assert.ok(gen.includes('v_notes->>v_i::text'), 'the names stay')
  assert.ok(!gen.includes('v_each'))

  const redo = fn(CODE, 'redivide_installment_rows')
  assert.match(redo, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(redo, /FILTER \(WHERE s\.paid_amount > 0\)/)
  assert.match(redo, /AND s\.paid_amount = 0\s+AND s\.amount IS DISTINCT FROM v_amounts\[s\.seq\];/)
  assert.ok(!/due_date|note\s*=/.test(redo.split('UPDATE')[1]), 'days and names untouched')
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.redivide_installment_rows\(uuid\)\s+FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT[^;]*redivide_installment_rows/.test(CODE))
})

test('0287: the save takes a trailing default, so the live sixteen-parameter call still resolves', () => {
  assert.match(
    CODE,
    /DROP FUNCTION public\.save_installment_contract\(\s+uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid\[\], jsonb, jsonb, jsonb, text, jsonb\s+\);/,
  )
  const save = fn(CODE, 'save_installment_contract')
  const params = save.slice(save.indexOf('(') + 1, save.indexOf('\n)\nRETURNS'))
  const names = [...params.matchAll(/^\s+(p_[a-z_]+) /gm)].map((m) => m[1])
  assert.equal(names.length, 17)
  assert.equal(names[16], 'p_fixed_installments')
  assert.match(params, /p_fixed_installments jsonb DEFAULT NULL$/)
  // Every parameter after the nine of 0203 has a default.
  for (const name of names.slice(9))
    assert.match(params, new RegExp(`${name} [a-z\\[\\]]+ DEFAULT `), `${name} has a default`)
  // The names the live screen sends are all there.
  const data = read('src', 'lib', 'installmentsData.ts')
  const call = data.slice(data.indexOf("supabase.rpc('save_installment_contract'"))
  const sent = [...call.slice(0, call.indexOf('}),')).matchAll(/\b(p_[a-z_]+):/g)].map((m) => m[1])
  assert.ok(sent.length >= 16)
  for (const name of sent) assert.ok(names.includes(name), `${name} resolves`)
  assert.match(save, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(save, /BEGIN\n  PERFORM public\.assert_installments_manage\(\);/)
  const sig = 'uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid[], jsonb, jsonb, jsonb, text, jsonb, jsonb'
  const esc = sig.replace(/[[\]()]/g, '\\$&')
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.save_installment_contract\\(${esc}\\)\\s+FROM PUBLIC, anon, authenticated;`))
  assert.match(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.save_installment_contract\\(${esc}\\)\\s+TO authenticated;`))
})

test('0287: the save is 0210 word for word, plus the typed amounts after the locks', () => {
  const norm = (text) =>
    text
      .replace(/--[^\n]*/g, '')
      .split('\n')
      .map((line) => line.trim().replace(/,$/, ''))
      .filter(Boolean)
  const before = norm(fn(SQL_0210, 'save_installment_contract'))
  const after = norm(fn(SQL, 'save_installment_contract'))
  let at = 0
  for (const line of before) {
    const found = after.indexOf(line, at)
    assert.ok(found >= 0, `0210 line kept in order: ${line}`)
    at = found + 1
  }
  const save = fn(CODE, 'save_installment_contract')
  const lastLock = save.lastIndexOf("RAISE EXCEPTION 'contract_has_payments'")
  assert.ok(save.indexOf('installment_division_amounts') > lastLock, 'checked after the existing locks')
  assert.match(save, /v_fixed := CASE WHEN v_new THEN '\{\}'::jsonb ELSE c\.fixed_installments END;/)
  assert.match(save, /ELSIF v_fixed IS DISTINCT FROM c\.fixed_installments THEN\s+PERFORM public\.redivide_installment_rows\(v_id\);/)
  assert.match(save, /fixed_installments = v_fixed,/)
  // A row with money keeps the mark it had.
  assert.match(save, /WHERE NOT \(v_locked \? \(e\.key::integer::text\)\);/)
})

test('0287: the edit key of a contract without typed amounts does not change', () => {
  const key = fn(CODE, 'installment_contract_edit_key')
  assert.match(key, /'contract', to_jsonb\(c\) - 'updated_at'\s+- CASE WHEN c\.fixed_installments = '\{\}'::jsonb THEN 'fixed_installments' ELSE '' END,/)
  assert.match(key, /SECURITY INVOKER/)
  // The rest of 0210's key, as it was.
  const norm = (text) =>
    text
      .replace(/--[^\n]*/g, '')
      .replace(/\s*- CASE WHEN c\.fixed_installments = '\{\}'::jsonb THEN 'fixed_installments' ELSE '' END/, '')
      .replace(/\s+/g, ' ')
      .trim()
  assert.equal(norm(fn(SQL, 'installment_contract_edit_key')), norm(fn(SQL_0210, 'installment_contract_edit_key')))
})

test('the screens: the amounts are typed in the schedule, the save sends them', () => {
  const data = read('src', 'lib', 'installmentsData.ts')
  assert.match(data, /p_fixed_installments: input\.fixedInstallments/)
  const screen = read('src', 'screens', 'installments', 'InstallmentContractFormScreen.tsx')
  assert.match(screen, /InstallmentScheduleAmounts/)
  assert.match(screen, /fixedInstallmentsPayload\(/)
  const list = read('src', 'components', 'installments', 'InstallmentScheduleAmounts.tsx')
  assert.match(list, /installmentDivisionMessage\(/)
  assert.match(list, /instFixedResetAll/)
  assert.match(list, /instFixedPaidBadge/)
})
