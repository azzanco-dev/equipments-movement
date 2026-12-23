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

// --- Migration 0287 ---------------------------------------------------------------

test('0287: the mark lives on the schedule row, false for every existing one', () => {
  assert.match(
    CODE,
    /ALTER TABLE public\.installment_schedule\s+ADD COLUMN amount_fixed boolean NOT NULL DEFAULT false,\s+ADD COLUMN amount_edited_at timestamptz,\s+ADD COLUMN amount_edited_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL,\s+ADD COLUMN amount_edited_by_name text,\s+ADD CONSTRAINT installment_schedule_amount_fixed_check\s+CHECK \(NOT amount_fixed OR \(kind = 'installment' AND NOT is_balloon\)\);/,
  )
  // The contract, its save and its edit key are untouched.
  assert.ok(!/ALTER TABLE public\.installment_contracts/.test(CODE))
  assert.ok(!/save_installment_contract|installment_contract_edit_key|redivide_installment_rows/.test(CODE))
  // No data written outside the functions.
  const outside = CODE.replace(/CREATE (OR REPLACE )?FUNCTION[\s\S]*?\n\$\$;/g, '')
  assert.ok(!/^\s*(UPDATE|INSERT|DELETE)\b/m.test(outside))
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

test('0287: a rebuild is 0210 word for word, refused while a row is typed', () => {
  const gen = fn(SQL, 'generate_installment_schedule')
  assert.match(gen, /^CREATE OR REPLACE FUNCTION public\.generate_installment_schedule\(p_contract_id uuid\)/)
  const guard =
    "  -- 0287: a typed amount is never dropped silently.\n" +
    '  IF EXISTS (\n' +
    '    SELECT 1 FROM public.installment_schedule s\n' +
    "    WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.amount_fixed\n" +
    '  ) THEN\n' +
    "    RAISE EXCEPTION 'installment_amounts_fixed' USING ERRCODE = '55000';\n" +
    '  END IF;\n'
  assert.ok(gen.includes(guard), 'the refusal')
  assert.equal(gen.replace(guard, ''), fn(SQL_0210, 'generate_installment_schedule'))
  // It comes after the payments guard, before the delete.
  assert.ok(gen.indexOf('contract_has_payments') < gen.indexOf('installment_amounts_fixed'))
  assert.ok(gen.indexOf('installment_amounts_fixed') < gen.indexOf('DELETE FROM'))
  assert.equal(installments.INSTALLMENT_ERROR_TOKENS.includes('installment_amounts_fixed'), true)
})

test('0287: set_installment_amount locks like set_installment_due_date and divides with the helper', () => {
  const body = fn(CODE, 'set_installment_amount')
  assert.match(body, /^CREATE FUNCTION public\.set_installment_amount\(p_schedule_id uuid, p_amount numeric\)\s+RETURNS void\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  // The assert first, then the contract lock before the rows.
  assert.match(body, /BEGIN\s+PERFORM public\.assert_installments_manage\(\);/)
  assert.ok(body.indexOf('PERFORM public.assert_installments_manage();') < body.indexOf('FOR UPDATE'))
  assert.match(body, /FROM public\.installment_contracts WHERE id = v_row\.contract_id FOR UPDATE;\s+PERFORM 1 FROM public\.installment_schedule s\s+WHERE s\.contract_id = c\.id AND s\.kind = 'installment'\s+ORDER BY s\.seq\s+FOR UPDATE;/)
  for (const [token, code] of [
    ['invalid_fixed_installment', '22023'],
    ['invalid_schedule_row', '22023'],
    ['contract_not_active', '55000'],
    ['installments_not_scheduled', '55000'],
    ['installment_amount_locked', '55000'],
  ]) {
    assert.match(body, new RegExp(`RAISE EXCEPTION '${token}' USING ERRCODE = '${code}'`))
  }
  assert.match(body, /IF v_row\.paid_amount > 0 THEN\s+RAISE EXCEPTION 'installment_amount_locked'/)
  assert.match(body, /IF v_row\.is_balloon THEN\s+RAISE EXCEPTION 'invalid_fixed_installment'/)
  assert.match(body, /installment_division_amounts\(\s+c\.installments_amount, c\.balloon_amount, c\.installment_count, v_fixed, v_locked\s+\)/)
  // Rows with money keep their amount; the final payment keeps its own.
  assert.match(body, /SET amount = v_amounts\[s\.seq\]\s+WHERE s\.contract_id = c\.id AND s\.kind = 'installment' AND s\.paid_amount = 0\s+AND NOT s\.is_balloon/)
  assert.match(body, /SET amount_fixed = \(p_amount IS NOT NULL\),\s+amount_edited_at = now\(\),\s+amount_edited_by = auth\.uid\(\),/)
  assert.match(body, /UPDATE public\.installment_contracts SET updated_at = now\(\) WHERE id = c\.id;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.set_installment_amount\(uuid, numeric\)\s+FROM PUBLIC, anon, authenticated;\s+GRANT EXECUTE ON FUNCTION public\.set_installment_amount\(uuid, numeric\)\s+TO authenticated;/)
})

test('the screens: «تعديل المبلغ» on the contract page only, the form unchanged', () => {
  const data = read('src', 'lib', 'installmentsData.ts')
  assert.match(data, /supabase\.rpc\('set_installment_amount', \{\s+p_schedule_id: scheduleId,\s+p_amount: amount,/)
  // Read apart, so the page works before the apply.
  assert.match(data, /\.eq\('amount_fixed', true\)/)
  assert.match(data, /code === '42703'\) return new Set\(\)/)
  assert.ok(!/amount_fixed/.test(data.match(/export const INSTALLMENT_SCHEDULE_SELECT =[^\n]*\n[^\n]*/)[0]))
  const table = read('src', 'components', 'installments', 'ContractPaymentTable.tsx')
  assert.match(table, /amountOf\(row\.paid_amount\) === 0 &&\s+!!contract\.first_due_date/)
  assert.match(table, /row\.amount_fixed && \(/)
  const dialog = read('src', 'components', 'installments', 'InstallmentAmountDialog.tsx')
  assert.match(dialog, /divideInstallments\(/)
  assert.match(dialog, /instFixedPreviewLast/)
  assert.match(dialog, /setInstallmentAmount\(row\.id, value\)/)
  const detail = read('src', 'screens', 'installments', 'InstallmentContractDetail.tsx')
  assert.match(detail, /onEditAmount=\{\(row\) => open\(\{ kind: 'amount', row \}\)\}/)
  const form = read('src', 'screens', 'installments', 'InstallmentContractFormScreen.tsx')
  assert.ok(!/fixed|InstallmentAmountDialog/.test(form))
})
