const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0284: a client payment edited and deleted (owner 2026-12-23,
// «حذف سداد وتعديل سداد»). Source checks only: the two writers take
// receivables.payments, lock the payment then its items in id order, check
// everything before they write, log one event each, and leave 0276 alone.

const ROOT = path.join(__dirname, '..')
const MIGRATIONS = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261223180000_0284_receivable_payment_edit_delete.sql'
const SQL = fs.readFileSync(path.join(MIGRATIONS, FILE), 'utf8').replace(/\r\n/g, '\n')
const CODE = SQL.replace(/--[^\n]*/g, '')
const FLAT = CODE.replace(/\s+/g, ' ')
const body = (name) =>
  FLAT.slice(
    FLAT.indexOf(`CREATE FUNCTION public.${name}(`),
    FLAT.indexOf(`COMMENT ON FUNCTION public.${name}(`),
  )
const UPDATE = body('update_receivable_payment')
const DELETE = body('delete_receivable_payment')

test('0284 sorts after 0283, quotes the owner, only adds', () => {
  const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.sql')).sort()
  assert.equal(files[files.indexOf(FILE) - 1], '20261223170000_0283_equipment_document_rows.sql')
  assert.ok(!SQL.includes('\r'))
  assert.ok(SQL.includes('«حذف\n-- سداد وتعديل سداد»'))
  assert.ok(!/CREATE OR REPLACE FUNCTION/.test(CODE))
  // The only change to a 0276 object: the log's event types grow by two.
  assert.ok(FLAT.includes('ALTER TABLE public.receivable_events DROP CONSTRAINT receivable_events_type_check;'))
  assert.ok(FLAT.includes("'payment_recorded', 'payment_voided', 'payment_updated', 'payment_deleted'"))
  for (const old of ['invoice_added', 'invoice_updated', 'invoice_deleted', 'balance_added', 'balance_updated', 'balance_deleted'])
    assert.ok(FLAT.includes(`'${old}'`), old)
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('0284 grants: authenticated only, the payments key inside', () => {
  for (const [name, args, fn] of [
    ['update_receivable_payment', 'uuid, numeric, date, text, text, text, jsonb', UPDATE],
    ['delete_receivable_payment', 'uuid', DELETE],
  ]) {
    assert.ok(fn.includes('LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp'), name)
    assert.ok(fn.indexOf('PERFORM public.assert_receivables_payments();') > 0, name)
    assert.ok(FLAT.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon;`), name)
    assert.ok(FLAT.includes(`GRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`), name)
  }
})

test('0284 update: a posted payment, checked first, own shares given back, one event or none', () => {
  assert.ok(UPDATE.includes('RETURNS boolean'))
  // The payment row first, then the old and new items in id order.
  const lockPayment = UPDATE.indexOf('WHERE p.id = p_payment_id FOR UPDATE;')
  const lockItems = UPDATE.indexOf('ORDER BY r.id FOR UPDATE;')
  assert.ok(lockPayment > 0 && lockPayment < lockItems)
  assert.ok(UPDATE.includes("WHERE r.id = ANY (v_ids) OR r.id IN (SELECT a.item_id FROM public.receivable_payment_allocations a WHERE a.payment_id = p_payment_id)"))
  assert.ok(UPDATE.indexOf("'payment_already_voided'") < UPDATE.indexOf("'invalid_amount'"))
  for (const token of ['receivable_payment_not_found', 'payment_already_voided', 'invalid_amount', 'invalid_payment_date', 'invalid_method', 'invalid_reference', 'invalid_allocations', 'allocation_item_mismatch', 'allocation_exceeds_remaining', 'allocations_not_equal'])
    assert.ok(UPDATE.includes(`'${token}'`), token)
  // The client + project stay the payment's own.
  assert.ok(UPDATE.includes('v_item.company_id <> v_old.company_id OR v_item.project_id IS DISTINCT FROM v_old.project_id'))
  // Its own share counts back; the item at fault is named.
  assert.ok(UPDATE.includes('v_share > v_item.total - public.receivable_item_paid(v_item.id) + v_own'))
  assert.equal((UPDATE.match(/DETAIL = 'item=' \|\| v_item\.id/g) || []).length, 2)
  assert.ok(UPDATE.includes('EXCEPTION WHEN invalid_text_representation OR numeric_value_out_of_range THEN'))
  assert.ok(UPDATE.includes('v_sum numeric := 0;'))
  // Nothing changed: no write, no event.
  const same = UPDATE.indexOf('RETURN false;')
  const write = UPDATE.indexOf('UPDATE public.receivable_payments')
  assert.ok(same > 0 && same < write)
  for (const check of ['v_same_shares', 'v_amount = v_old.amount', 'p_paid_on = v_old.paid_on', 'p_method = v_old.method', 'v_reference IS NOT DISTINCT FROM v_old.reference', 'v_note IS NOT DISTINCT FROM v_old.note'])
    assert.ok(UPDATE.slice(UPDATE.indexOf('IF v_same_shares'), same).includes(check), check)
  // Every check before the first write.
  assert.ok(UPDATE.indexOf("'allocations_not_equal'") < write)
  assert.ok(write < UPDATE.indexOf('DELETE FROM public.receivable_payment_allocations'))
  assert.equal((UPDATE.match(/INSERT INTO public\.receivable_events/g) || []).length, 1)
  assert.ok(UPDATE.includes("'payment_updated'"))
  assert.ok(UPDATE.includes("'amount', v_amount, 'old_amount', v_old.amount"))
  assert.ok(UPDATE.includes('RETURN true;'))
  // The file is left to 0276's writer.
  assert.ok(!UPDATE.includes('file_path'))
})

test('0284 delete: posted or voided, its items locked, one event, the file path back', () => {
  assert.ok(DELETE.includes('RETURNS text'))
  assert.ok(DELETE.includes("'receivable_payment_not_found'"))
  assert.ok(!DELETE.includes("'payment_already_voided'"))
  const lockPayment = DELETE.indexOf('WHERE p.id = p_payment_id FOR UPDATE;')
  const lockItems = DELETE.indexOf('ORDER BY r.id FOR UPDATE;')
  const event = DELETE.indexOf('INSERT INTO public.receivable_events')
  const removeShares = DELETE.indexOf('DELETE FROM public.receivable_payment_allocations')
  const removePayment = DELETE.indexOf('DELETE FROM public.receivable_payments')
  assert.ok(lockPayment < lockItems && lockItems < event && event < removeShares && removeShares < removePayment)
  assert.ok(DELETE.includes("'payment_deleted'"))
  for (const key of ["'amount', v_old.amount", "'status', v_old.status", "'void_reason', v_old.void_reason", "'items', v_items"])
    assert.ok(DELETE.includes(key), key)
  assert.ok(DELETE.includes('RETURN v_old.file_path;'))
})
