const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0258 (owner 2026-12-19, «جهز دمج مجموعة ا»): the older return
// visits of group «ا» join the card of the visit before them. Static checks
// on the migration text, no database.

const FILE = path.join(
  __dirname,
  '..',
  'supabase',
  'migrations',
  '20261219120000_0258_merge_split_visits_group_a.sql',
)
const SQL = fs.readFileSync(FILE, 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')

test('0258 lists exactly the group «ا» units and the two draft POs', () => {
  const m = CODE.match(/v_codes constant text\[\] := ARRAY\[([^\]]+)\]/)
  assert.ok(m, 'the unit list is there')
  const codes = m[1].match(/'([^']+)'/g).map((s) => s.slice(1, -1))
  assert.deepEqual(codes.sort(), [
    'A059', 'F077', 'F104', 'F127', 'F129', 'F140',
    'TK-BT-15', 'TK-DT-41', 'TK-TH-04', 'TK-TH-05', 'TK-TH-10',
  ])
  for (const left of ['U254', 'F101', 'A103', 'A290', 'U180']) {
    assert.ok(!codes.includes(left), `${left} is left to the owner`)
  }
  assert.match(CODE, /v_drafts constant text\[\] := ARRAY\['DRAFT-0004', 'DRAFT-0025'\]/)
  // No PO with an issued number is ever touched.
  assert.doesNotMatch(CODE, /PO-20261/)
})

test('0258 checks the visit, the place, the gap and the return card', () => {
  assert.match(CODE, /s\.prev_at >= timestamptz '2026-09-01'/)
  assert.match(CODE, /s\.recorded_at - s\.prev_at <= interval '8 days'/)
  assert.match(CODE, /l\.company_id = r\.company_id\s+AND l\.project_id = r\.project_id/)
  for (const t of [
    'client_po_equipment', 'equipment_card_months', 'equipment_card_month_holds',
    'equipment_card_month_notes', 'sales_invoice_lines', 'supplier_invoice_lines',
  ]) {
    assert.match(CODE, new RegExp(`EXISTS \\(SELECT 1 FROM public\\.${t} x WHERE x\\.equipment_card_id = v_own\\)`))
  }
  assert.match(CODE, /v_po\.approval_status <> 'draft'/)
  assert.match(CODE, /the client price differs/)
  assert.match(CODE, /the supplier price differs/)
})

test('0258 locks, keeps the history and records the deleted PO', () => {
  assert.match(CODE, /pg_advisory_xact_lock\(hashtextextended\(r\.equipment_id::text, 0\)\)/)
  assert.match(CODE, /ORDER BY s\.recorded_at, s\.id/)
  assert.match(CODE, /ORDER BY l\.recorded_at DESC, l\.id DESC/)
  assert.match(CODE, /UPDATE public\.equipment_card_events ev\s+SET equipment_card_id = v_target/)
  assert.match(CODE, /INSERT INTO public\.supplier_po_deletions/)
  assert.match(CODE, /'visit_joined'/)
  assert.match(CODE, /'via', 'merge_0258'/)
  // The events and the link move before the card is deleted.
  assert.ok(
    CODE.indexOf('UPDATE public.equipment_card_events') <
      CODE.indexOf('DELETE FROM public.equipment_cards WHERE id = v_own'),
  )
  assert.ok(
    CODE.indexOf('UPDATE public.equipment_card_visits v') <
      CODE.indexOf('DELETE FROM public.equipment_cards WHERE id = v_own'),
  )
})

test('0258 keeps «اخر تعديل» and refuses an unexpected count', () => {
  assert.match(CODE, /DISABLE TRIGGER equipment_cards_updated_at/)
  assert.match(CODE, /ENABLE TRIGGER equipment_cards_updated_at/)
  assert.match(CODE, /cardinality\(v_done\) <> 12 OR cardinality\(v_pos\) <> 2/)
  assert.match(CODE, /none of the expected units exist here/)
})
