const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0224 (owner 2026-12-05): «النسبة 70 للموردين افتراضي وقابل
// للتغيير» — the purchasing writers of «نسبة ايجار الدوام الاضافي %».

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261205120000_0224_supplier_po_additional_shift.sql'
const SQL = read(FILE)
const M0194 = read('20261114100000_0194_po_free_start_date.sql')

const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function fn(code, name) {
  const start = code.search(new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`))
  assert.ok(start >= 0, `${name} is there`)
  const open = code.indexOf('AS $$', start)
  return code.slice(start, code.indexOf('$$;', open) + 3)
}
function granted(sig) {
  const s = sig.replace(/[()]/g, (c) => `\\${c}`)
  assert.match(CODE, new RegExp(`COMMENT ON FUNCTION public\\.${s} IS`), `comment ${sig}`)
  assert.match(CODE, new RegExp(`REVOKE ALL ON FUNCTION public\\.${s}\\s+FROM PUBLIC, anon;`), `revoke ${sig}`)
  assert.match(CODE, new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${s}\\s+TO authenticated;`), `grant ${sig}`)
}

test('0224 is the single 0224 migration, after 0223, LF only', () => {
  const files = fs.readdirSync(DIR)
  assert.equal(files.filter((f) => /_0224_/.test(f)).length, 1)
  assert.ok(FILE > '20261205110000_0223_client_po_card_link.sql')
  assert.ok(!SQL.includes('\r'))
})

test('create_supplier_po: the 7-argument function dropped, one trailing default', () => {
  assert.match(CODE, /DROP FUNCTION public\.create_supplier_po\(uuid, text, uuid, uuid, date, text, jsonb\);/)
  assert.ok(CODE.indexOf('DROP FUNCTION public.create_supplier_po') < CODE.indexOf('CREATE FUNCTION public.create_supplier_po'))
  const head = squash(fn(CODE, 'create_supplier_po'))
  assert.match(
    head,
    /create_supplier_po\( p_lessor_id uuid, p_owner_class text, p_company_id uuid, p_project_id uuid, p_start_date date, p_notes text DEFAULT NULL, p_equipment jsonb DEFAULT '\[\]'::jsonb, p_additional_shift_pct numeric DEFAULT NULL \) RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/,
  )
  granted('create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)')
})

test('create_supplier_po: the 0194 body kept, the percentage checked before the reference', () => {
  const b = fn(CODE, 'create_supplier_po')
  const old = fn(strip(M0194), 'create_supplier_po')
  for (const token of ['party_required', 'invalid_party', 'invalid_owner_class', 'invalid_lessor', 'invalid_company',
    'invalid_project', 'invalid_start_date', 'invalid_equipment', 'po_has_no_lines', 'next_supplier_po_draft_ref',
    "NULLIF(v_item->>'entry_log_id', '')::uuid"]) {
    assert.ok(b.includes(token), token)
    assert.ok(old.includes(token), token)
  }
  assert.match(b, /'invalid_additional_shift_pct' USING ERRCODE = '22023'/)
  assert.ok(b.indexOf('invalid_additional_shift_pct') < b.indexOf('next_supplier_po_draft_ref()'))
  // NULL = the column default: the verbatim INSERT has no percentage.
  assert.match(squash(b), /start_date, notes, created_by \) VALUES/)
  assert.match(b, /IF p_additional_shift_pct IS NOT NULL THEN\s+v_pct := round\(p_additional_shift_pct, 2\);\s+UPDATE public\.supplier_pos/)
  assert.match(b, /'additional_shift_pct', v_pct/)
})

test('update_supplier_po: the 3-argument function dropped, one trailing default, the approval lock', () => {
  assert.match(CODE, /DROP FUNCTION public\.update_supplier_po\(uuid, date, text\);/)
  const head = squash(fn(CODE, 'update_supplier_po'))
  assert.match(
    head,
    /update_supplier_po\( p_po_id uuid, p_start_date date, p_notes text DEFAULT NULL, p_additional_shift_pct numeric DEFAULT NULL \) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp/,
  )
  granted('update_supplier_po(uuid, date, text, numeric)')
  const b = fn(CODE, 'update_supplier_po')
  assert.match(b, /v_pct := COALESCE\(round\(p_additional_shift_pct, 2\), v_po\.additional_shift_pct\);/)
  assert.match(
    squash(b),
    /IF v_po\.approval_status = 'approved' AND \(p_start_date <> v_po\.start_date OR v_pct <> v_po\.additional_shift_pct\) THEN RAISE EXCEPTION 'po_approved_locked'/,
  )
  // The notes stay free on an approved PO: they are not in the lock.
  assert.doesNotMatch(squash(b), /approval_status = 'approved' AND \([^)]*notes/)
  assert.match(b, /'old_additional_shift_pct', v_po\.additional_shift_pct/)
  assert.match(b, /'new_additional_shift_pct', v_pct/)
  assert.match(b, /'invalid_additional_shift_pct'/)
})

test('nothing the owner did not want', () => {
  for (const name of ['standard_hours_rule', 'standard_hours_fixed', 'month_days_standard_hours']) {
    assert.ok(!CODE.includes(name), name)
  }
  assert.doesNotMatch(CODE, /ALTER TABLE/)
})

test('new Arabic text has no hamza or madda', () => {
  const arabic = SQL.match(/[؀-ۿ][؀-ۿ\s:%]*/g) || []
  for (const piece of arabic) assert.doesNotMatch(piece, /[أإآ]/, piece)
})

test('the guard and the schema reload', () => {
  const guard = CODE.slice(CODE.lastIndexOf('DO $$'))
  for (const needle of [
    "create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb)') IS NOT NULL",
    "create_supplier_po(uuid, text, uuid, uuid, date, text, jsonb, numeric)') IS NULL",
    "update_supplier_po(uuid, date, text)') IS NOT NULL",
    "update_supplier_po(uuid, date, text, numeric)') IS NULL",
    'po_approved_locked',
  ]) {
    assert.ok(guard.includes(needle), needle)
  }
  assert.match(CODE, /NOTIFY pgrst, 'reload schema';\s*$/)
})
