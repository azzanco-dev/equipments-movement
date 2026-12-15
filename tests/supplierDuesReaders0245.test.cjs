const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0245: the readers of «استحقاقات وفواتير الموردين» (owner
// 2026-12-14, the reworked supplier page): the view supplier_dues_unit_months
// of EVERY supplier unit-month (recorded or «بدون ساعات»), with the state the
// chips filter on, the delivery mark, the sales invoice, the operations note
// and the supplier invoice header; the list supplier_dues_units with the
// multi-select filters and the search; the chip counts and the figures over
// the page in one call each. Static checks on the migration text, no
// database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261214100000_0245_supplier_dues_readers.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')
const between = (head, end) => {
  const from = SQL.indexOf(head)
  assert.ok(from >= 0, head)
  const to = SQL.indexOf(end, from)
  assert.ok(to > from, end)
  return SQL.slice(from, to + end.length)
}
const VIEW = between('CREATE VIEW public.supplier_dues_unit_months', "AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);")
const UNITS = between('CREATE FUNCTION public.supplier_dues_units(', '$$;')
const COUNTS = between('CREATE FUNCTION public.supplier_dues_counts(', '$$;')
const STATS = between('CREATE FUNCTION public.supplier_dues_stats(', '$$;')
const SIG = 'date, uuid[], text[], uuid[], uuid[], text'
const SIG4 = 'date, uuid[], text[], uuid[], uuid[]'

test('0245 sorts after 0244, LF only, no data statement, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0245_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261213120000_0244_supplier_month_price.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  assert.ok(!/^\s*(UPDATE|INSERT|DELETE|ALTER|DROP|TRUNCATE)\b/im.test(CODE))
  // Nothing the live site reads is recreated.
  for (const name of [
    'supplier_invoice_waiting_units',
    'supplier_invoice_list',
    'sales_card_months',
    'sales_card_month_slots',
  ])
    assert.ok(!new RegExp(`CREATE (OR REPLACE )?(FUNCTION|VIEW) public\\.${name}\\b`).test(CODE), name)
})

test('the header quotes the owner', () => {
  assert.ok(SQL.includes('مورد عنده 10 معدات, بتظهر فقط الي انكتبت ساعاتها'))
  assert.ok(SQL.includes('اختيار متعدد للشركات والموردين'))
  assert.ok(SQL.includes('اضافة ملاحظات الساعات من التشغيل'))
  assert.ok(SQL.includes('المفوتر خليه يظهر المعدات, بدال الفواتير'))
})

test('the view: every supplier unit-month, recorded or not, behind purchasing.view', () => {
  assert.match(VIEW, /WITH \(security_invoker = true\)/)
  assert.match(VIEW, /FROM public\.sales_card_months s\s+WHERE s\.owned IS NOT TRUE\s+UNION ALL/)
  assert.match(VIEW, /FROM public\.sales_card_month_slots sl\s+WHERE NOT sl\.recorded\s+AND sl\.owned IS NOT TRUE/)
  assert.match(VIEW, /s\.id::text AS row_id,\s+s\.id AS card_month_id,\s+true AS recorded,/)
  assert.match(VIEW, /sl\.slot_id,\s+NULL::uuid,\s+false,/)
  assert.match(VIEW, /WHERE \(SELECT public\.has_permission\('purchasing\.view'\)\)/)
  assert.match(VIEW, /sp\.id IS NULL OR \(sp\.owner_class IS DISTINCT FROM 'alazani' AND NOT sp\.is_internal\)/)
  // The party of a unit with no supplier line is the unit's own.
  assert.match(VIEW, /WHEN b\.equipment_ownership_status = 'external_supplier' THEN b\.equipment_lessor_id/)
  assert.match(VIEW, /IN \('takween', 'third_party_f', 'third_party_partnership_b'\)/)
  // The notes: the record's, else «ملاحظة بدون ساعات».
  assert.match(VIEW, /s\.note AS operations_note/)
  assert.match(VIEW, /sl\.pending_note\n/)
})

test('the view starts with the old reader\'s columns, in their order', () => {
  const old = fs.readFileSync(path.join(DIR, '20261213120000_0244_supplier_month_price.sql'), 'utf8')
  const ret = old.slice(old.indexOf('CREATE FUNCTION public.supplier_invoice_waiting_units('))
  const cols = ret
    .slice(ret.indexOf('RETURNS TABLE ('), ret.indexOf('LANGUAGE sql'))
    .split('\n')
    .map((line) => line.match(/^\s+([a-z_]+) [a-z]/))
    .filter(Boolean)
    .map((m) => m[1])
  assert.equal(cols.length, 71)
  const select = VIEW.slice(VIEW.indexOf('-- 1. Every column'), VIEW.indexOf('-- 2. 0245'))
  const names = select
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('--'))
    .map((line) => {
      const as = line.match(/ AS ([a-z_]+),?$/)
      if (as) return as[1]
      const dotted = line.match(/^[a-z]+\.([a-z_]+),?$/)
      return dotted ? dotted[1] : null
    })
  assert.deepEqual(names, cols)
})

test('the state: one column for the chips, the ticking and «لم يُسلّم الكرت»', () => {
  assert.match(VIEW, /WHEN NOT b\.recorded THEN 'no_hours'/)
  assert.match(VIEW, /ELSE 'no_supplier_po'/)
  assert.match(VIEW, /ELSE public\.supplier_invoice_blocked_reason\(/)
  for (const [state, order] of [
    ['no_hours', 1],
    ['awaiting_approval', 2],
    ['ready', 3],
    ['held', 4],
    ['invoiced', 5],
  ])
    assert.ok(VIEW.includes(`'${state}'`) && VIEW.includes(`${state === 'held' ? 'ELSE' : 'THEN'} ${order}`), state)
  assert.match(VIEW, /\(r\.blocked_reason IS NULL OR r\.blocked_reason = 'additional_missing'\)/)
  assert.match(VIEW, /\(sel\.can_select AND dl\.card_month_id IS NULL\) AS not_delivered/)
  assert.match(VIEW, /\(b\.recorded AND sil\.id IS NULL AND r\.blocked_reason IS NULL\) AS can_invoice/)
  assert.match(VIEW, /WHEN NOT b\.recorded THEN NULL\s+WHEN sil\.id IS NOT NULL THEN sil\.amount/)
  // The marks and the invoices served by the reader itself.
  assert.match(VIEW, /LEFT JOIN public\.card_month_supplier_deliveries dl ON dl\.card_month_id = b\.card_month_id/)
  assert.match(VIEW, /LEFT JOIN public\.sales_invoice_lines sal ON sal\.card_month_id = b\.card_month_id/)
  assert.match(VIEW, /si\.supplier_amount AS supplier_invoice_supplier_amount/)
})

test('the list: multi-select filters, the server search, a fixed order', () => {
  assert.match(UNITS, /RETURNS SETOF public\.supplier_dues_unit_months/)
  assert.match(UNITS, /SECURITY INVOKER\nSET search_path = public, pg_temp/)
  assert.match(UNITS, /OR v\.lessor_id = ANY \(COALESCE\(p_lessor_ids, '\{\}'::uuid\[\]\)\)\s+OR v\.owner_class = ANY/)
  assert.match(UNITS, /v\.company_id = ANY \(p_company_ids\)/)
  assert.match(UNITS, /v\.project_id = ANY \(p_project_ids\)/)
  for (const field of [
    'equipment_code',
    'equipment_plate_number',
    'contractor_equipment_code',
    'party_name',
    'supplier_invoice_number',
    'sales_invoice_number',
  ])
    assert.ok(UNITS.includes(`normalize_search_text(v.${field})`), field)
  assert.match(UNITS, /'%', '\\%'\), '_', '\\_'\)/)
  assert.match(UNITS, /ORDER BY v\.equipment_code, v\.row_id\n\$\$;$/)
})

test('the counts and the figures read the list, one row each', () => {
  assert.match(COUNTS, /FROM public\.supplier_dues_units\(\s+p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, p_search\s+\) u/)
  for (const column of ['all_count', 'no_hours', 'awaiting_approval', 'ready', 'held', 'not_delivered', 'invoiced'])
    assert.match(COUNTS, new RegExp(`\\n  ${column} integer`))
  assert.match(STATS, /p_project_ids, NULL\s+\) u/)
  for (const column of ['units_total', 'units_with_hours', 'waiting_units', 'waiting_amount', 'invoiced_units', 'invoiced_amount', 'invoiced_invoices'])
    assert.ok(STATS.includes(`  ${column} `), column)
  assert.match(STATS, /count\(DISTINCT u\.supplier_invoice_id\)/)
})

test('grants: authenticated only, comments on every new object, no definer', () => {
  assert.ok(!/SECURITY DEFINER/.test(CODE))
  assert.ok(CODE.includes('REVOKE ALL ON public.supplier_dues_unit_months FROM PUBLIC, anon;'))
  assert.ok(CODE.includes('GRANT SELECT ON public.supplier_dues_unit_months TO authenticated;'))
  assert.ok(CODE.includes('COMMENT ON VIEW public.supplier_dues_unit_months IS'))
  for (const [name, sig] of [
    ['supplier_dues_units', SIG],
    ['supplier_dues_counts', SIG],
    ['supplier_dues_stats', SIG4],
  ]) {
    assert.ok(CODE.includes(`COMMENT ON FUNCTION public.${name}(${sig}) IS`), name)
    assert.ok(CODE.includes(`REVOKE ALL ON FUNCTION public.${name}(${sig}) FROM PUBLIC, anon;`), name)
    assert.ok(CODE.includes(`GRANT EXECUTE ON FUNCTION public.${name}(${sig}) TO authenticated;`), name)
  }
})
