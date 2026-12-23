const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0282: ONE «رصيد افتتاحي» dialog per company (owner 2026-12-23,
// «سوي النافذة اللي فيها الشركة وتحتها اسطر المشاريع», then «لا خليه واحد
// ليش نموذجين»). Source checks only: the reader is invoker; the writer
// checks the whole first, then removes through 0276's delete and saves
// every line (amount + listed invoices) through 0276's writer in one call,
// tags a refusal with its line or removal, and leaves 0276 alone.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223160000_0282_receivable_company_balances.sql'
const SQL = fs
  .readFileSync(path.join(MIGRATIONS, FILE), 'utf8')
  .replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')
const WRITER = FLAT.slice(
  FLAT.indexOf('CREATE FUNCTION public.save_receivable_company_balances'),
  FLAT.indexOf('COMMENT ON FUNCTION public.save_receivable_company_balances'),
)

test('0282 sorts after 0281, writes no data, quotes the owner, leaves 0276 alone', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261223150000_0281_equipment_state_row.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(!/^\s*(INSERT INTO|UPDATE|DELETE FROM|ALTER|DROP)\b/m.test(CODE))
  assert.ok(!/CREATE OR REPLACE FUNCTION/.test(CODE))
  assert.ok(SQL.includes('سوي النافذة اللي فيها الشركة وتحتها اسطر'))
  assert.ok(SQL.includes('لا خليه واحد'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('0282 reader: invoker, the note and file, what is listed and paid', () => {
  const reader = FLAT.slice(
    FLAT.indexOf('CREATE FUNCTION public.receivable_company_balances'),
    FLAT.indexOf('COMMENT ON FUNCTION public.receivable_company_balances'),
  )
  assert.ok(reader.includes('LANGUAGE sql STABLE SECURITY INVOKER SET search_path = public, pg_temp'))
  for (const column of ['b.note', 'b.file_path', 'b.file_name', 'b.file_size', 'AS listed', 'AS paid', 'AS balance_paid', 'AS invoices'])
    assert.ok(reader.includes(column), column)
  assert.ok(reader.includes("sum(pa.paid) FILTER (WHERE r.kind = 'balance') AS balance_paid"))
  assert.ok(reader.includes("AND p.status = 'posted'"))
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.receivable_company_balances(uuid) FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.receivable_company_balances(uuid) TO authenticated;'))
})

test('0282 writer: one call for the whole dialog, checked first, 0276 does the rest', () => {
  assert.ok(WRITER.includes('p_company_id uuid, p_total numeric, p_lines jsonb, p_remove uuid[] ) RETURNS jsonb'))
  assert.ok(WRITER.includes('LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp'))
  assert.ok(WRITER.indexOf('PERFORM public.assert_receivables_manage();') < WRITER.indexOf("'invalid_company'"))
  for (const token of ['invalid_company', 'invalid_amount', 'invalid_balance_date', 'invalid_lines', 'duplicate_project', 'split_total_mismatch'])
    assert.ok(WRITER.includes(`'${token}'`), token)
  // Everything refused before the first write and the lock.
  const lock = WRITER.indexOf('FOR UPDATE;')
  const firstWrite = WRITER.indexOf('public.delete_receivable_opening_balance(')
  assert.ok(WRITER.indexOf("'split_total_mismatch'") < lock && lock < firstWrite)
  assert.ok(firstWrite < WRITER.indexOf('public.save_receivable_opening_balance('))
  // The total is optional (a single line), the lines capped, a huge amount
  // or a bad date the line's own token, the sum unbounded.
  assert.ok(WRITER.includes('IF v_total IS NOT NULL AND v_sum <> v_total THEN'))
  assert.ok(WRITER.includes('jsonb_array_length(p_lines) > 200'))
  assert.ok(WRITER.includes("WHEN numeric_value_out_of_range THEN RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;"))
  assert.ok(WRITER.includes("RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;"))
  assert.ok(WRITER.includes('IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 999999999999 THEN'))
  assert.ok(WRITER.includes('v_sum numeric := 0;'))
  // A line id must be a balance of the company, once, not also removed;
  // its project stays its own.
  assert.ok(WRITER.includes('IF v_id = ANY (v_ids) OR v_id = ANY (v_remove) THEN'))
  assert.ok(WRITER.includes('WHERE b.id = v_id AND b.company_id = p_company_id;'))
  assert.ok(WRITER.includes('WHERE b.id = v_remove[v_index] AND b.company_id = p_company_id'))
  // A new line: its project, date, note and invoices (none = none).
  assert.ok(WRITER.includes("NULL, p_company_id, NULLIF(v_line ->> 'project_id', '')::uuid, NULLIF(v_line ->> 'balance_date', '')::date, v_amount, v_line ->> 'note', COALESCE(NULLIF(v_line -> 'invoices', 'null'::jsonb), '[]'::jsonb)"))
  // An existing one: a left-out date, note or invoices keeps its own.
  assert.ok(WRITER.includes('ELSE v_old.balance_date END;'))
  assert.ok(WRITER.includes("v_note := CASE WHEN v_line ? 'note' THEN v_line ->> 'note' ELSE v_old.note END;"))
  assert.ok(WRITER.includes("WHERE r.opening_balance_id = v_id AND r.kind = 'old';"))
  assert.ok(WRITER.includes('v_id, p_company_id, v_old.project_id, v_date, v_amount, v_note, v_invoices'))
  // Refusals keep their token and state, tagged with their line or removal.
  assert.equal((WRITER.match(/GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;/g) || []).length, 2)
  assert.ok(WRITER.includes("DETAIL = 'remove=' || (v_index - 1);"))
  assert.ok(WRITER.includes("HINT = COALESCE(v_hint, ''), DETAIL = 'line=' || v_index;"))
  assert.ok(WRITER.includes("RETURN jsonb_build_object('ids', to_jsonb(v_saved), 'removed_files', to_jsonb(v_files));"))
  assert.ok(FLAT.includes('REVOKE ALL ON FUNCTION public.save_receivable_company_balances(uuid, numeric, jsonb, uuid[]) FROM PUBLIC, anon;'))
  assert.ok(FLAT.includes('GRANT EXECUTE ON FUNCTION public.save_receivable_company_balances(uuid, numeric, jsonb, uuid[]) TO authenticated;'))
})
