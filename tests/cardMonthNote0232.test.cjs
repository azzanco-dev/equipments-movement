const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0232 (owner 2026-12-08, «فيه معدة حطيناها صفر عشان نحط
// الملاحظة, ابغى اشيل الصفر, عشان تظهر في الي مانكتبت ساعاتها»): a month's
// note that needs no hours record, and the entry movement on the slots view
// for the link on the unit code. Static checks on the migration text and on
// the screens that read it, no database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261208160000_0232_card_month_note_without_hours.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const read = (file) =>
  fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')
// The statement that starts with `head`, up to the first `end` after it.
const between = (head, end) => {
  const from = SQL.indexOf(head)
  assert.ok(from >= 0, head)
  const to = SQL.indexOf(end, from)
  assert.ok(to > from, end)
  return SQL.slice(from, to + end.length)
}

test('0232 is one migration after 0231, LF only', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0232_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.findIndex((f) => /_0231_/.test(f)))
  assert.ok(!SQL.includes('\r'))
})

test('the notes table: one note per card and month, read-only to the client', () => {
  const table = between('CREATE TABLE public.equipment_card_month_notes', ');')
  assert.match(table, /REFERENCES public\.equipment_cards\(id\) ON DELETE CASCADE/)
  assert.match(table, /CHECK \(month = date_trunc\('month', month::timestamp\)::date\)/)
  assert.match(table, /note text NOT NULL/)
  assert.match(table, /CHECK \(char_length\(note\) BETWEEN 1 AND 500\)/)
  assert.match(table, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(table, /UNIQUE \(equipment_card_id, month\)/)
  assert.match(SQL, /ALTER TABLE public\.equipment_card_month_notes ENABLE ROW LEVEL SECURITY;/)
  // One policy, a SELECT one; no write grant.
  assert.equal((SQL.match(/CREATE POLICY /g) ?? []).length, 1)
  assert.match(
    SQL,
    /CREATE POLICY select_equipment_card_month_notes ON public\.equipment_card_month_notes\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('sales\.view'\)\) OR \(SELECT public\.has_permission\('purchasing\.view'\)\)\);/,
  )
  assert.match(SQL, /GRANT SELECT ON public\.equipment_card_month_notes TO authenticated;/)
  assert.doesNotMatch(SQL, /GRANT (INSERT|UPDATE|DELETE|ALL)[^;]*equipment_card_month_notes/)
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_card_month_notes_updated_at\s+BEFORE UPDATE ON public\.equipment_card_month_notes\s+FOR EACH ROW EXECUTE FUNCTION public\.update_updated_at\(\);/,
  )
})

test('set_card_month_note: sales.manage, the card lock first, the month rules', () => {
  const fn = between('CREATE FUNCTION public.set_card_month_note(', '$$;')
  assert.match(fn, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  const order = [
    'PERFORM public.assert_sales_manage();',
    'FROM public.equipment_cards c WHERE c.id = p_card_id FOR UPDATE;',
    'FROM public.equipment_card_months m',
    'DELETE FROM public.equipment_card_month_notes n',
    'INSERT INTO public.equipment_card_month_notes AS n',
  ].map((part) => fn.indexOf(part))
  assert.ok(order.every((at) => at > 0))
  assert.deepEqual([...order].sort((a, b) => a - b), order)
  for (const token of [
    'invalid_month',
    'invalid_card',
    'month_outside_card',
    'month_in_future',
    'invalid_note',
    'card_month_recorded',
  ])
    assert.ok(fn.includes(`RAISE EXCEPTION '${token}'`), token)
  // Trimmed, blank = none (a blank note removes the pending note).
  assert.match(fn, /v_note := NULLIF\(btrim\(p_note\), ''\);/)
  assert.match(fn, /IF v_note IS NULL THEN\s+DELETE FROM public\.equipment_card_month_notes n/)
  assert.match(fn, /ON CONFLICT \(equipment_card_id, month\) DO UPDATE/)
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.set_card_month_note\(uuid, date, text\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.set_card_month_note\(uuid, date, text\) TO authenticated;/,
  )
})

test('recording hours removes the pending note of the month', () => {
  const fn = between('CREATE FUNCTION public.clear_card_month_pending_note()', '$$;')
  assert.match(fn, /RETURNS trigger/)
  assert.match(fn, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(
    fn,
    /DELETE FROM public\.equipment_card_month_notes n\s+WHERE n\.equipment_card_id = NEW\.equipment_card_id\s+AND n\.month = NEW\.month;/,
  )
  assert.match(
    SQL,
    /REVOKE ALL ON FUNCTION public\.clear_card_month_pending_note\(\) FROM PUBLIC, anon, authenticated;/,
  )
  assert.match(
    SQL,
    /CREATE TRIGGER equipment_card_months_clear_pending_note\s+AFTER INSERT ON public\.equipment_card_months\s+FOR EACH ROW EXECUTE FUNCTION public\.clear_card_month_pending_note\(\);/,
  )
})

test('the batch: "hours": null is a note alone, everything else as 0225', () => {
  const fn = between(
    'CREATE OR REPLACE FUNCTION public.record_equipment_card_months(',
    '$$;',
  )
  // The 0225 signature, so every existing call keeps working.
  assert.match(
    fn,
    /p_month date,\s+p_items jsonb,\s+p_company_id uuid DEFAULT NULL,\s+p_project_id uuid DEFAULT NULL,\s+p_standard_hours integer DEFAULT NULL\s+\)\s+RETURNS integer/,
  )
  assert.match(fn, /PERFORM public\.assert_sales_manage\(\);/)
  // The key must be there: a missing "hours" is a bad item, not a note.
  assert.match(fn, /OR NOT \(v_item \? 'hours'\)/)
  assert.match(fn, /jsonb_typeof\(v_item -> 'hours'\) NOT IN \('number', 'null'\)/)
  assert.match(fn, /v_note_only := jsonb_typeof\(v_item -> 'hours'\) = 'null';/)
  // No figure and no submit beside a note alone.
  const guard = fn.slice(fn.indexOf('IF v_note_only\n'), fn.indexOf('BEGIN\n      v_card_id'))
  for (const key of ['days', 'additional_hours', 'additional_days', 'submit'])
    assert.ok(guard.includes(`'${key}'`), key)
  assert.match(guard, /RAISE EXCEPTION 'invalid_items'/)
  assert.match(
    fn,
    /IF v_note_only THEN\s+PERFORM public\.set_card_month_note\(v_card_id, p_month, v_item ->> 'note'\);\s+ELSE\s+PERFORM public\.record_equipment_card_month\(/,
  )
  // The single-month recorder is not redefined here.
  assert.doesNotMatch(SQL, /FUNCTION public\.record_equipment_card_month\(/)
})

test('the slots view is 0227 word for word plus two trailing columns', () => {
  const head = 'CREATE OR REPLACE VIEW public.sales_card_month_slots'
  const end = ') u ON true;'
  const view = between(head, end)
  const old = fs.readFileSync(
    path.join(DIR, '20261207120000_0227_contract_number_company_code.sql'),
    'utf8',
  )
  const from = old.indexOf(head)
  const oldView = old.slice(from, old.indexOf(end, from) + end.length)
  const stripped = view
    .replace(
      "  sc.contractor_equipment_code,\n  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).\n  pn.note AS pending_note,\n  -- 0232: the entry movement of the card, for the link on the unit code.\n  sc.entry_log_id\n",
      '  sc.contractor_equipment_code\n',
    )
    .replace(
      '-- 0232: a month without a record may carry a note of its own.\nLEFT JOIN public.equipment_card_month_notes pn\n  ON pn.equipment_card_id = sc.card_id\n AND pn.month = g.month\n',
      '',
    )
  assert.equal(stripped, oldView)
  assert.match(view, /WITH \(security_invoker = true\)/)
  // A pending note never makes the month recorded.
  assert.match(view, /\(m\.id IS NOT NULL\) AS recorded/)
  assert.match(view, /WHEN m\.id IS NULL THEN 'pending'/)
})

test('U097 2026-11: the 0 hours become a note alone, guarded', () => {
  const block = between('DO $u097$', '$u097$;')
  assert.match(block, /c_record constant uuid := '9286d823-23b2-41da-a6d0-4945890f105c'/)
  assert.match(block, /c_month constant date := DATE '2026-11-01'/)
  // Changed or deleted in the meantime: left as it is, the migration goes on.
  assert.equal((block.match(/RAISE NOTICE [^;]+;\s+RETURN;/g) ?? []).length, 2)
  assert.doesNotMatch(block, /RAISE EXCEPTION/)
  for (const guard of [
    'v_rec.hours <> 0',
    'v_rec.days IS NOT NULL',
    'COALESCE(v_rec.additional_hours, 0) <> 0',
    'COALESCE(v_rec.additional_days, 0) <> 0',
    "v_rec.status <> 'ready'",
    'v_rec.note IS NULL',
  ])
    assert.ok(block.includes(guard), guard)
  const note = block.indexOf('INSERT INTO public.equipment_card_month_notes')
  const del = block.indexOf('DELETE FROM public.equipment_card_months m WHERE m.id = c_record;')
  const event = block.indexOf('INSERT INTO public.equipment_card_events')
  assert.ok(note > 0 && del > note && event > del)
  assert.match(block, /'month_deleted'/)
  assert.match(block, /'via', 'note_without_hours_0232'/)
  assert.doesNotMatch(SQL, /session_replication_role|DISABLE TRIGGER/i)
})

test('the hours page reads the two columns and sends a note alone', () => {
  const data = read('src/lib/operationsHoursData.ts')
  assert.match(data, /quantity_unusual,pending_note,entry_log_id,equipment_lessor_name'/)
  // A note alone goes without "submit".
  assert.match(data, /\.\.\.\(item\.hours === null \? \{\} : \{ submit: item\.submit \?\? false \}\)/)
  const lib = read('src/lib/operationsHours.ts')
  assert.match(lib, /pending_note: string \| null/)
  assert.match(lib, /entry_log_id: string \| null/)
  assert.match(lib, /hours: number \| null/)
  assert.match(lib, /card_month_recorded: 'opsHubErrMonthRecorded'/)
})

test('the unit code on the hours page is a real link to its entry', () => {
  const row = read('src/components/operations/hours/HoursUnitRow.tsx')
  assert.match(
    row,
    /\{row\.entry_log_id \? \(\s+\/\/[^\n]+\n\s+<AppLink\s+href=\{`\/movements\/\$\{row\.entry_log_id\}`\}/,
  )
  assert.match(row, /const entryLabel = t\('opsHubOpenEntry'\)\.replace\('\{code\}', code\)/)
  // The note field no longer waits for a basic figure.
  assert.doesNotMatch(row, /slotNoteWritable|opsHubNoteNeedsHours/)
  const tr = read('src/i18n/translations.ts')
  assert.equal((tr.match(/\n    opsHubOpenEntry: /g) ?? []).length, 2)
  assert.equal((tr.match(/\n    opsHubErrMonthRecorded: /g) ?? []).length, 2)
  assert.doesNotMatch(tr, /opsHubNoteNeedsHours/)
  // New Arabic copy: no hamza or madda on the alif.
  for (const key of ['opsHubOpenEntry', 'opsHubErrMonthRecorded']) {
    const arabic = tr.match(new RegExp(`\\n    ${key}: '([^']*[\\u0600-\\u06FF][^']*)'`))
    assert.ok(arabic, key)
    assert.doesNotMatch(arabic[1], /[أإآ]/)
  }
})
