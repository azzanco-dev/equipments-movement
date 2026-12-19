const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0260 (owner 2026-12-19, his «قرارك» column in
// split-visits-remaining.xlsx): seven more split visits join one card. Static
// checks on the migration text, no database.

const FILE = path.join(
  __dirname,
  '..',
  'supabase',
  'migrations',
  '20261219160000_0260_merge_split_visits_owner_picks.sql',
)
const SQL = fs.readFileSync(FILE, 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')

test('0260 merges exactly the seven units he chose, with their POs', () => {
  const rows = [...CODE.matchAll(/ARRAY\['([^']+)',\s*'([0-9-]+)',\s*'([0-9-]+)',\s*(NULL|'[^']+')\]/g)].map(
    (m) => [m[1], m[2], m[3], m[4] === 'NULL' ? null : m[4].slice(1, -1)],
  )
  assert.deepEqual(rows, [
    ['TK-EX-11', '2026-11-08', '2026-05-20', null],
    ['A103', '2026-11-08', '2026-01-07', 'PO-2026110006'],
    ['A290', '2026-11-07', '2026-01-09', 'PO-2026110008'],
    ['F090', '2026-10-31', '2026-01-19', 'PO-2026120613'],
    ['F101', '2026-10-15', '2026-06-10', 'PO-2026120616'],
    ['U254', '2026-10-15', '2026-08-13', 'PO-2026120661'],
    ['A301', '2026-10-13', '2026-10-14', 'DRAFT-0606'],
  ])
  // Left on his word.
  for (const left of ['F071', 'U207', 'U180', 'A217', 'F102', 'TK-DT-33']) {
    assert.ok(!CODE.includes(`'${left}'`), `${left} stays as it is`)
  }
})

test('0260 checks the donor card before it deletes anything', () => {
  for (const t of [
    'equipment_card_months',
    'equipment_card_month_holds',
    'equipment_card_month_notes',
    'sales_invoice_lines',
    'supplier_invoice_lines',
  ]) {
    assert.match(CODE, new RegExp(`FROM public\\.${t} x WHERE x\\.equipment_card_id = v_own`))
  }
  assert.match(CODE, /k\.client_po_id = v_client_line\.client_po_id/)
  assert.match(CODE, /v_po\.po_number <> v_po_number/)
  assert.match(CODE, /v_own_row\.client_price IS DISTINCT FROM v_target_row\.client_price/)
  assert.match(CODE, /v_target_line\.price IS DISTINCT FROM v_line\.price/)
  assert.match(CODE, /v_entry\.company_id IS DISTINCT FROM v_kept_entry\.company_id/)
})

test('0260 locks, keeps the history and records every deleted PO', () => {
  assert.match(CODE, /pg_advisory_xact_lock\(hashtextextended\(v_equipment_id::text, 0\)\)/)
  assert.match(CODE, /FROM public\.equipment_cards c WHERE c\.id = v_target FOR UPDATE/)
  assert.match(CODE, /UPDATE public\.equipment_card_events ev SET equipment_card_id = v_target/)
  assert.match(CODE, /INSERT INTO public\.supplier_po_deletions/)
  assert.match(CODE, /'دمج الزيارات 0260'/)
  assert.match(CODE, /'merged_into_card_id', v_target/)
  assert.match(CODE, /'visit_joined'/)
  assert.match(CODE, /'via', 'merge_0260'/)
  // The kept card's first visit is its earliest (A301 joins the later card).
  assert.match(CODE, /UPDATE public\.equipment_cards c SET entry_log_id = v_first/)
})

test('0260 keeps «اخر تعديل» and insists on the expected counts', () => {
  assert.match(SQL, /ALTER TABLE public\.equipment_cards DISABLE TRIGGER equipment_cards_updated_at;/)
  assert.match(SQL, /ALTER TABLE public\.equipment_cards ENABLE TRIGGER equipment_cards_updated_at;\s*$/)
  assert.match(
    CODE,
    /cardinality\(v_done\) <> 7 OR cardinality\(v_pos\) <> 6 OR v_contract_lines <> 1/,
  )
  assert.match(CODE, /RAISE NOTICE '0260: none of the expected units exist here/)
})
