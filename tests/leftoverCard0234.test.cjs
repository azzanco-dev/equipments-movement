const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0234 (owner 2026-12-09, «احذف كرت TK-CS-03 الزايد الي هو
// R0169I»): the leftover second card of one entry is deleted. Static checks
// on the migration text, no database.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261209090000_0234_tk_cs_03_leftover_card_removed.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
// The code without its comments.
const CODE = SQL.split('\n')
  .map((line) => {
    const at = line.indexOf('--')
    return at >= 0 ? line.slice(0, at) : line
  })
  .join('\n')

test('0234 is one migration, after 0232 and before 0233, LF only, one DO block', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0234_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0232_/.test(f)))
  // Applied by itself before 0233 (another conversation's, not applied
  // yet): it sorts before it so the remote history keeps its order.
  const later = files.findIndex((f) => /_0233_/.test(f))
  assert.ok(later < 0 || files.indexOf(FILE) < later)
  assert.ok(!SQL.includes('\r'))
  assert.equal((CODE.match(/DO \$fix\$/g) ?? []).length, 1)
  // A data fix only: no schema or function statement.
  assert.doesNotMatch(CODE, /CREATE |ALTER |DROP |GRANT |REVOKE /)
})

test('it names the card, its entry and the card that stays', () => {
  const ids = CODE.match(/'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}'/g)
  assert.equal(ids.length, 3)
  assert.equal(new Set(ids).size, 3)
  assert.ok(CODE.includes("c_card constant uuid := '675a2f3d-f9a1-44c2-8b1e-8ea1a9001123'"))
  assert.ok(CODE.includes("c_kept constant uuid := 'dc044e1c-be12-43e2-bd78-23346fc34f38'"))
})

test('one delete, of that card only, after its row is locked', () => {
  assert.equal((CODE.match(/DELETE FROM /g) ?? []).length, 1)
  assert.match(CODE, /DELETE FROM public\.equipment_cards c WHERE c\.id = c_card;/)
  assert.doesNotMatch(CODE, /UPDATE public\.|INSERT INTO/)
  const lock = CODE.indexOf('FOR UPDATE;')
  const del = CODE.indexOf('DELETE FROM public.equipment_cards')
  assert.ok(lock > 0 && del > lock)
  assert.doesNotMatch(CODE, /session_replication_role|DISABLE TRIGGER/i)
})

test('already gone is a no-op, any other state refuses before the delete', () => {
  assert.match(CODE, /IF NOT FOUND THEN\s+RAISE NOTICE [^;]+;\s+RETURN;/)
  const del = CODE.indexOf('DELETE FROM public.equipment_cards')
  for (const refusal of [
    'the card is not on the entry that was read',
    'the entry is not found',
    'the card matches its entry, it is not a leftover',
    'the card that stays is not as read',
    'the card is on a supplier PO',
    'the card is on a rental contract',
    'the card has hours, a note or a hold',
    'the card price is no longer a draft',
  ]) {
    const at = CODE.indexOf(`fix_0234: ${refusal}`)
    assert.ok(at > 0 && at < del, refusal)
  }
  assert.ok(CODE.indexOf('fix_0234: self-check failed') > del)
  // Everything that can hang on a card is looked at.
  for (const table of [
    'supplier_po_equipment',
    'client_po_equipment',
    'equipment_card_months',
    'equipment_card_month_notes',
    'equipment_card_month_holds',
  ])
    assert.ok(CODE.includes(`FROM public.${table} `), table)
})

test('the entry keeps exactly one card, the one that matches it', () => {
  assert.match(
    CODE,
    /k\.id = c_kept\s+AND k\.entry_log_id = c_entry\s+AND k\.equipment_id = v_card\.equipment_id\s+AND k\.company_id = v_entry\.company_id\s+AND k\.project_id = v_entry\.project_id;/,
  )
  assert.match(CODE, /WHERE k\.entry_log_id = c_entry;\s+IF v_n <> 1/)
})
