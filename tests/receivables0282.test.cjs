const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0282: one company's opening balance split by project (owner
// 2026-12-23, «سوي النافذة اللي فيها الشركة وتحتها اسطر المشاريع»). Source
// checks only: the reader is invoker; the writer checks the whole first,
// then runs 0276's writer per line in one call (all or nothing), keeps an
// existing balance's date, note and listed invoices, and tags a line's
// refusal with its index; 0276 is not changed.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223160000_0282_receivable_company_balances.sql'
const SQL = fs
  .readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
  .replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')

test('0282 sorts after 0281, writes no data, quotes the owner, leaves 0276 alone', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261223150000_0281_equipment_state_row.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(!/^\s*(INSERT INTO|UPDATE|DELETE FROM|ALTER|DROP)\b/m.test(CODE))
  assert.ok(!/CREATE OR REPLACE FUNCTION public\.save_receivable_opening_balance\b/.test(CODE))
  assert.ok(SQL.includes('سوي النافذة اللي فيها الشركة وتحتها اسطر'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('0282 reader: invoker, the least amount = listed + paid on the unlisted part', () => {
  assert.ok(FLAT.includes('CREATE FUNCTION public.receivable_company_balances(p_company_id uuid)'))
  const reader = FLAT.slice(FLAT.indexOf('CREATE FUNCTION public.receivable_company_balances'), FLAT.indexOf('COMMENT ON FUNCTION public.receivable_company_balances'))
  assert.ok(reader.includes('LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp'))
  assert.ok(reader.includes("(COALESCE(s.listed, 0) + COALESCE(s.balance_paid, 0))::numeric(14, 2) AS min_amount"))
  assert.ok(reader.includes("sum(pa.paid) FILTER (WHERE r.kind = 'balance') AS balance_paid"))
  assert.ok(reader.includes("AND p.status = 'posted'"))
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.receivable_company_balances(uuid) FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.receivable_company_balances(uuid) TO authenticated;'))
})

test('0282 writer: manage key, the whole checked first, then 0276 per line, tagged refusals', () => {
  const start = FLAT.indexOf('CREATE FUNCTION public.save_receivable_company_balances')
  const writer = FLAT.slice(start, FLAT.indexOf('COMMENT ON FUNCTION public.save_receivable_company_balances'))
  assert.ok(writer.includes('LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp'))
  assert.ok(writer.indexOf('PERFORM public.assert_receivables_manage();') < writer.indexOf('invalid_company'))
  for (const token of ['invalid_company', 'invalid_balance_date', 'invalid_amount', 'invalid_lines', 'duplicate_project', 'split_total_mismatch'])
    assert.ok(writer.includes(`'${token}'`), token)
  // The total and the duplicates are refused before the first write.
  const firstWrite = writer.indexOf('PERFORM public.save_receivable_opening_balance(')
  assert.ok(writer.indexOf("'split_total_mismatch'") < firstWrite)
  assert.ok(writer.indexOf('FOR UPDATE;') < firstWrite)
  assert.ok(writer.includes('IF v_sum <> v_total THEN'))
  assert.ok(writer.includes('jsonb_array_length(p_lines) > 200'))
  // A huge line amount («1e30») is the line's invalid_amount, not a raw
  // 22003; the sum is unbounded so 200 lines cannot overflow before the check.
  assert.ok(writer.includes("WHEN numeric_value_out_of_range THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;"))
  assert.ok(writer.includes('IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 999999999999 THEN'))
  assert.ok(writer.includes('v_sum numeric := 0;'))
  // A new line: a new balance on the dialog's date and note, no invoices.
  assert.ok(writer.includes("PERFORM public.save_receivable_opening_balance( NULL, p_company_id, v_project, p_balance_date, v_amount, v_note, '[]'::jsonb );"))
  // An existing one: its amount only, written only when it changed.
  assert.ok(writer.includes('ELSIF v_old.amount <> v_amount THEN'))
  assert.ok(writer.includes('PERFORM public.save_receivable_opening_balance( v_old.id, p_company_id, v_old.project_id, v_old.balance_date, v_amount, v_old.note, v_listed );'))
  assert.ok(writer.includes("WHERE r.opening_balance_id = v_old.id AND r.kind = 'old';"))
  // A line's refusal: its token and state kept, its place in DETAIL.
  assert.ok(writer.includes('GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;'))
  assert.ok(writer.includes("RAISE EXCEPTION USING MESSAGE = v_message, ERRCODE = v_state, HINT = COALESCE(v_hint, ''), DETAIL = 'line=' || v_index;"))
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.save_receivable_company_balances(uuid, date, numeric, text, jsonb) FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.save_receivable_company_balances(uuid, date, numeric, text, jsonb) TO authenticated;'))
})
