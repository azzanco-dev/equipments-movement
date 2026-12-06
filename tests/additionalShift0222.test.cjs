const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0222 (owner 2026-12-05): «نسبة ايجار الدوام الاضافي %» on both
// purchase orders («النسبة 70 للموردين افتراضي وقابل للتغيير»), the three
// trailing columns of sales_equipment_cards and the new label of
// sales.approve («اعتماد الاسعار والهامش»). Additive only.

const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')

const FILE = '20261205100000_0222_additional_shift_pct_columns.sql'
const SQL = read(FILE)
const M0189 = read('20261111100000_0189_po_start_date_only.sql')

const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => s.replace(/\s+/g, ' ').trim()
const CODE = strip(SQL)

function view(code, name) {
  const start = code.search(new RegExp(`CREATE (?:OR REPLACE )?VIEW public\\.${name}\\b`))
  assert.ok(start >= 0, `${name} is there`)
  return code.slice(start, code.indexOf(';\n', start) + 1)
}

test('0222 is the single 0222 migration, after 0221, LF only', () => {
  const files = fs.readdirSync(DIR)
  assert.equal(files.filter((f) => /_0222_/.test(f)).length, 1)
  assert.ok(FILE > '20261130100000_0221_customs_card_optional_expiry.sql')
  assert.ok(!SQL.includes('\r'))
})

test('client_pos.additional_shift_pct: numeric(5, 2) NULL, CHECK 0 to 100', () => {
  assert.match(
    squash(CODE),
    /ALTER TABLE public\.client_pos ADD COLUMN IF NOT EXISTS additional_shift_pct numeric\(5, 2\) CONSTRAINT client_pos_additional_shift_pct_check CHECK \(additional_shift_pct IS NULL OR \(additional_shift_pct >= 0 AND additional_shift_pct <= 100\)\);/,
  )
})

test('client_pos.reference_type: text NULL, CHECK contract / po / quotation, no backfill', () => {
  assert.match(
    squash(CODE),
    /ALTER TABLE public\.client_pos ADD COLUMN IF NOT EXISTS reference_type text CONSTRAINT client_pos_reference_type_check CHECK \(reference_type IS NULL OR reference_type IN \('contract', 'po', 'quotation'\)\);/,
  )
  assert.match(CODE, /COMMENT ON COLUMN public\.client_pos\.reference_type IS/)
  assert.doesNotMatch(CODE, /SET reference_type/)
})

test('supplier_pos.additional_shift_pct: NOT NULL DEFAULT 70, CHECK 0 to 100, no UPDATE of the rows', () => {
  assert.match(
    squash(CODE),
    /ALTER TABLE public\.supplier_pos ADD COLUMN IF NOT EXISTS additional_shift_pct numeric\(5, 2\) NOT NULL DEFAULT 70 CONSTRAINT supplier_pos_additional_shift_pct_check CHECK \(additional_shift_pct >= 0 AND additional_shift_pct <= 100\);/,
  )
  assert.doesNotMatch(CODE, /UPDATE public\.supplier_pos/)
  assert.doesNotMatch(CODE, /UPDATE public\.client_pos/)
  assert.doesNotMatch(CODE, /DISABLE TRIGGER/)
})

test('sales_equipment_cards: the 0189 definition verbatim plus four trailing columns', () => {
  const now = view(CODE, 'sales_equipment_cards')
  const before = view(strip(M0189), 'sales_equipment_cards')
  assert.match(now, /^CREATE OR REPLACE VIEW public\.sales_equipment_cards/)
  // Removing the 0222 additions gives back the 0189 text.
  const back = now
    .replace('CREATE OR REPLACE VIEW', 'CREATE VIEW')
    .replace(
      /sp\.supplier_po_start_date,\s*cl\.client_po_additional_shift_pct,\s*cl\.client_po_issue_date,\s*sp\.supplier_additional_shift_pct,\s*cl\.client_po_reference_type\s*FROM/,
      'sp.supplier_po_start_date\nFROM',
    )
    .replace(
      /p\.updated_at AS client_po_updated_at,\s*p\.additional_shift_pct AS client_po_additional_shift_pct,\s*p\.issue_date AS client_po_issue_date,\s*p\.reference_type AS client_po_reference_type/,
      'p.updated_at AS client_po_updated_at',
    )
    .replace(
      /sp2\.start_date AS supplier_po_start_date,\s*sp2\.additional_shift_pct AS supplier_additional_shift_pct/,
      'sp2.start_date AS supplier_po_start_date',
    )
  assert.equal(squash(back), squash(before))
  // The four new columns are the last four of the select list.
  const list = squash(now.slice(0, now.indexOf('FROM public.equipment_cards c')))
  assert.match(
    list,
    /sp\.supplier_po_start_date, cl\.client_po_additional_shift_pct, cl\.client_po_issue_date, sp\.supplier_additional_shift_pct, cl\.client_po_reference_type$/,
  )
  assert.match(SQL, /client_po_reference_type \(the client line''s document/)
  assert.match(now, /WITH \(security_invoker = true\)/)
  assert.match(CODE, /GRANT SELECT ON public\.sales_equipment_cards TO authenticated;/)
})

test('the label of sales.approve, the row only', () => {
  assert.match(
    squash(CODE),
    /UPDATE public\.permissions SET name_ar = 'المبيعات: اعتماد الاسعار والهامش', name_en = 'Sales: approve prices and margin' WHERE key = 'sales\.approve';/,
  )
  assert.doesNotMatch(CODE, /role_permissions/)
  assert.doesNotMatch(CODE, /\bGRANT\b[^;]*permissions/)
})

test('nothing the owner did not want', () => {
  for (const name of ['standard_hours_rule', 'standard_hours_fixed', 'month_days_standard_hours']) {
    // Named only in the guard that refuses them.
    assert.doesNotMatch(CODE, new RegExp(`ADD COLUMN[^;]*${name}`))
    assert.doesNotMatch(CODE, new RegExp(`FUNCTION public\\.${name}`))
  }
  assert.doesNotMatch(CODE, /ALTER TABLE public\.equipment_cards/)
  assert.doesNotMatch(CODE, /CREATE (OR REPLACE )?FUNCTION/)
})

test('new Arabic text has no hamza or madda', () => {
  const arabic = SQL.match(/[؀-ۿ][؀-ۿ\s:%]*/g) || []
  for (const piece of arabic) assert.doesNotMatch(piece, /[أإآ]/, piece)
})

test('the guard and the schema reload', () => {
  const guard = CODE.slice(CODE.lastIndexOf('DO $$'))
  for (const needle of [
    'client_pos_additional_shift_pct_check',
    'supplier_pos_additional_shift_pct_check',
    "'client_po_reference_type', 'supplier_additional_shift_pct'",
    'client_pos_reference_type_check',
    'LIMIT 5',
    'sales.approve',
    'standard_hours_rule',
  ]) {
    assert.ok(guard.includes(needle), needle)
  }
  assert.match(guard, /RAISE EXCEPTION '0222:/)
  assert.match(CODE, /NOTIFY pgrst, 'reload schema';\s*$/)
})
