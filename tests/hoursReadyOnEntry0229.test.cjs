const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0229 (owner 2026-12-08, «من صلاحية المبيعات لما يحط الساعات, يكون
// جاهز للفوترة مباشرة»): hours typed by sales are ready for invoicing at
// once; «ارسال للمراجعة» and «اعتماد» wait for the foremen's entry.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261208100000_0229_hours_ready_on_sales_entry.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const M0225 = fs.readFileSync(
  path.join(DIR, '20261206100000_0225_card_month_review.sql'),
  'utf8',
)

/** The text of one function of the migration, from its CREATE to `$$;`. */
function fn(name) {
  const start = SQL.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return SQL.slice(start, SQL.indexOf('\n$$;', start))
}

test('0229 is one migration after 0228, LF only, replacing in place', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0229_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0228_/.test(f)))
  assert.ok(!SQL.includes('\r'))
  // Same signatures as 0225: replaced, never dropped (the grants and the
  // live screen keep working), and no data statement.
  assert.doesNotMatch(SQL, /DROP FUNCTION/)
  // The text outside the `$$` bodies (the even parts of the split) writes
  // no row: the migration changes behaviour, not data.
  const outside = SQL.split('$$')
    .filter((_, index) => index % 2 === 0)
    .join('\n')
  assert.doesNotMatch(outside, /^\s*(UPDATE|DELETE FROM|INSERT INTO)\b/m)
  assert.equal((SQL.match(/CREATE OR REPLACE FUNCTION/g) ?? []).length, 2)
})

test('a record written by sales is ready, with its approval stamp', () => {
  const rec = fn('record_equipment_card_month')
  // The signature of 0225, kept for the callers (p_submit changes nothing).
  assert.match(rec, /p_submit boolean DEFAULT false/)
  assert.match(rec, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(rec, /PERFORM public\.assert_sales_manage\(\);/)
  assert.equal((rec.match(/v_status := 'ready';/g) ?? []).length, 2)
  assert.doesNotMatch(
    rec,
    /under_review|'draft'|month_returned|month_submitted/,
  )
  // A new record carries the stamp the reviewed check needs.
  assert.match(rec, /standard_hours, status,\s+reviewed_at, reviewed_by/)
  assert.match(rec, /v_std, v_status,\s+now\(\), auth\.uid\(\)/)
  assert.match(rec, /'status', v_status, 'via', 'sales_entry'/)
  // An existing record: the stamp is renewed for a changed figure or a
  // month that was not ready; the note alone keeps it.
  assert.match(
    rec,
    /v_restamp := v_figures_changed OR v_old\.status <> 'ready';/,
  )
  assert.match(
    rec,
    /reviewed_at = CASE WHEN v_restamp THEN now\(\) ELSE reviewed_at END/,
  )
  assert.match(
    rec,
    /reviewed_by = CASE WHEN v_restamp THEN auth\.uid\(\) ELSE reviewed_by END/,
  )
  assert.match(
    rec,
    /IF v_old\.status <> 'ready' THEN[\s\S]*?'month_approved'[\s\S]*?'via', 'sales_entry'/,
  )
  // The 0225 rules stay: the lock of an invoiced month, the percentage
  // of an additional figure, the month within the visit and not in the
  // future.
  for (const token of [
    'card_month_invoiced_locked',
    'additional_shift_pct_missing',
    'month_outside_card',
    'month_in_future',
    'invalid_hours',
    'invalid_note',
  ])
    assert.ok(rec.includes(token), token)
})

test('the standard hours re-stamp keeps every status', () => {
  const std = fn('set_project_month_standard_hours')
  assert.match(std, /v_new_status := v_rec\.status;/)
  assert.doesNotMatch(std, /under_review|month_returned/)
  assert.match(std, /'standard_hours_changed'/)
  assert.match(std, /PERFORM public\.assert_sales_manage\(\);/)
})

test('the grants are restated and the review path of 0225 is untouched', () => {
  for (const sig of [
    'public.record_equipment_card_month(uuid, date, numeric, text, numeric, numeric, numeric, boolean)',
    'public.set_project_month_standard_hours(uuid, uuid, date, integer)',
  ]) {
    assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION ${sig}`), sig)
    assert.ok(SQL.includes(`GRANT EXECUTE ON FUNCTION ${sig}`), sig)
  }
  assert.doesNotMatch(SQL, /TO (anon|PUBLIC)\b/)
  // submit / approve / return and the status check live on in 0225.
  for (const name of [
    'submit_card_months',
    'approve_card_months',
    'return_card_months',
  ]) {
    assert.ok(M0225.includes(`FUNCTION public.${name}(`), name)
    assert.ok(!SQL.includes(`FUNCTION public.${name}(`), name)
  }
  assert.match(
    SQL,
    /0229: record_equipment_card_month is not the ready-on-entry version/,
  )
})

test('the self-check compares exact text (strpos), not LIKE patterns', () => {
  // The rolled-back rehearsal of 2026-12-08 failed on a LIKE pattern: its
  // underscore is a wildcard, so `under_review` matched «under review» in a
  // comment of the function.
  const check = SQL.slice(SQL.lastIndexOf('DO $$'))
  assert.match(check, /strpos\(v_rec, 'under_review'\) > 0/)
  assert.match(check, /strpos\(v_std, 'under_review'\) > 0/)
  // No LIKE comparison is left in the code (its comment names the word).
  assert.doesNotMatch(check, /LIKE '/)
})
