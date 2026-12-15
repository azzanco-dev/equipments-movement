const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0246: «السداد» of a supplier invoice (stage 4, the database part):
// the payment state on supplier_invoices (بانتظار السداد / مسدد / موقوف عن
// السداد مع ملاحظة — owner 2026-12-15, «مبدئيا خليه موقوف عن السداد مع
// ملاحظة»), the invoice's log, four narrow writers, a paid invoice frozen,
// and the readers (the invoice list, the unit-months view, the chip counts
// and the figures over the page) with the payment appended at the end.
// Static checks on the migration text, no database.
const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261215100000_0246_supplier_invoice_payment.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const CODE = SQL.replace(/--[^\n]*/g, '')
const read = (f) => fs.readFileSync(path.join(DIR, f), 'utf8')
const between = (text, head, end) => {
  const from = text.indexOf(head)
  assert.ok(from >= 0, head)
  const to = text.indexOf(end, from)
  assert.ok(to > from, end)
  return text.slice(from, to + end.length)
}
const lines = (s) => s.split('\n').map((x) => x.trimEnd())
const SIG = 'date, uuid[], text[], uuid[], uuid[], text'
const SIG4 = 'date, uuid[], text[], uuid[], uuid[]'
const WRITERS = {
  set_supplier_invoice_paid: 'uuid, date',
  undo_supplier_invoice_paid: 'uuid',
  set_supplier_invoice_hold: 'uuid, text',
  release_supplier_invoice_hold: 'uuid',
}
const fn = (name) => between(SQL, `CREATE FUNCTION public.${name}(`, '$$;')

test('0246 sorts after 0245, LF only, no data statement, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0246_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261214100000_0245_supplier_dues_readers.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
  // Outside the function bodies: no row written, nothing truncated.
  const outside = CODE.replace(/\$\$[\s\S]*?\$\$/g, '')
  assert.ok(!/^\s*(UPDATE|INSERT|DELETE|TRUNCATE)\b/im.test(outside))
  // The only drops are the two RETURNS TABLE readers of 0245.
  const drops = outside.match(/^DROP [^\n]+/gm)
  assert.deepEqual(drops, [
    `DROP FUNCTION public.supplier_dues_counts(${SIG});`,
    `DROP FUNCTION public.supplier_dues_stats(${SIG4});`,
  ])
  // Only one ALTER of a live table: the added columns (and the log's RLS).
  assert.deepEqual(outside.match(/^ALTER TABLE [^\n]+/gm), [
    'ALTER TABLE public.supplier_invoices',
    'ALTER TABLE public.supplier_invoice_events ENABLE ROW LEVEL SECURITY;',
  ])
  const alter = between(CODE, 'ALTER TABLE public.supplier_invoices', ');\n')
  assert.ok(!/\b(DROP|ALTER COLUMN|RENAME)\b/.test(alter))
  // Nothing the live site reads is recreated but the list view (appended).
  for (const name of ['supplier_invoice_waiting_units', 'sales_card_months', 'sales_card_month_slots', 'supplier_dues_units'])
    assert.ok(!new RegExp(`CREATE (OR REPLACE )?(FUNCTION|VIEW) public\\.${name}\\b`).test(CODE), name)
})

test('the header quotes the owner', () => {
  assert.ok(SQL.includes('مبدئيا خليه موقوف عن السداد مع ملاحظة'))
  assert.ok(SQL.includes('المفوتر بيكون له حالاتين, مسدد او موقوف عن السداد لسبب'))
  assert.ok(SQL.includes('«ايوه»'))
  assert.ok(SQL.includes('«نعم»'))
})

test('the payment columns and their checks', () => {
  const alter = between(CODE, 'ALTER TABLE public.supplier_invoices', ');\n')
  assert.match(alter, /ADD COLUMN payment_status text NOT NULL DEFAULT 'unpaid'/)
  assert.match(alter, /CHECK \(payment_status IN \('unpaid', 'paid', 'held'\)\)/)
  for (const col of ['paid_on date', 'paid_at timestamptz', 'hold_note text', 'held_at timestamptz'])
    assert.ok(alter.includes(`ADD COLUMN ${col}`), col)
  assert.match(alter, /ADD COLUMN paid_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL/)
  assert.match(alter, /ADD COLUMN held_by uuid REFERENCES public\.profiles\(id\) ON DELETE SET NULL/)
  assert.match(alter, /hold_note = btrim\(hold_note\) AND char_length\(hold_note\) BETWEEN 1 AND 500/)
  assert.match(alter, /\(payment_status = 'paid'\) = \(paid_on IS NOT NULL\)/)
  assert.match(alter, /\(payment_status = 'held'\) = \(hold_note IS NOT NULL\)/)
  for (const col of ['payment_status', 'paid_on', 'paid_at', 'paid_by', 'hold_note', 'held_at', 'held_by'])
    assert.ok(SQL.includes(`COMMENT ON COLUMN public.supplier_invoices.${col} IS`), col)
  // updated_at already moves with 0239's trigger: no new one.
  assert.ok(!/CREATE TRIGGER supplier_invoices_updated_at/.test(CODE))
})

test('the log: append-only, read by purchasing.view, written by the payment functions only', () => {
  const table = between(CODE, 'CREATE TABLE public.supplier_invoice_events (', ');')
  assert.match(table, /invoice_id uuid NOT NULL REFERENCES public\.supplier_invoices\(id\) ON DELETE CASCADE/)
  assert.match(table, /'payment_paid', 'payment_undone', 'payment_held', 'hold_note_changed', 'hold_released'/)
  assert.match(table, /created_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.ok(!table.includes('updated_at'))
  assert.match(CODE, /CREATE POLICY select_supplier_invoice_events ON public\.supplier_invoice_events\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('purchasing\.view'\)\)\);/)
  assert.match(CODE, /REVOKE ALL ON public\.supplier_invoice_events FROM PUBLIC, anon, authenticated;\nGRANT SELECT ON public\.supplier_invoice_events TO authenticated;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.record_supplier_invoice_event\(uuid, text, jsonb\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.record_supplier_invoice_event/.test(CODE))
})

test('the writers: definer, fixed path, purchasing.manage, the row lock before any check', () => {
  for (const [name, args] of Object.entries(WRITERS)) {
    const body = fn(name)
    assert.match(body, /SECURITY DEFINER\nSET search_path = public, pg_temp\n/, name)
    const manage = body.indexOf('PERFORM public.assert_purchasing_manage();')
    const lock = body.indexOf('WHERE i.id = p_invoice_id FOR UPDATE;')
    assert.ok(manage > 0 && lock > manage, name)
    // Every refusal but «not found» comes after the lock.
    const raises = [...body.matchAll(/RAISE EXCEPTION '([a-z_]+)'/g)]
    assert.equal(raises[0][1], 'supplier_invoice_not_found', name)
    for (const r of raises) assert.ok(r.index > lock, `${name} ${r[1]}`)
    assert.ok(body.includes('PERFORM public.record_supplier_invoice_event('), name)
    assert.ok(SQL.includes(`COMMENT ON FUNCTION public.${name}(${args}) IS`), name)
    assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION public.${name}(${args}) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public.${name}(${args}) TO authenticated;`), name)
  }
})

test('the tokens and the state walk', () => {
  const paid = fn('set_supplier_invoice_paid')
  assert.match(paid, /'supplier_invoice_already_paid'\s+USING ERRCODE = '55000'/)
  assert.match(paid, /'supplier_invoice_on_hold'\s+USING ERRCODE = '55000'/)
  assert.match(paid, /p_paid_on IS NULL OR p_paid_on > \(now\(\) AT TIME ZONE 'Asia\/Riyadh'\)::date/)
  assert.match(paid, /'invalid_payment_date'\s+USING ERRCODE = '22023'/)
  assert.match(paid, /SET payment_status = 'paid', paid_on = p_paid_on, paid_at = now\(\), paid_by = auth\.uid\(\)/)
  assert.match(paid, /'payment_paid',\s+jsonb_build_object\('paid_on', p_paid_on, 'total', v_old\.total\)/)

  const undo = fn('undo_supplier_invoice_paid')
  assert.match(undo, /IF v_old\.payment_status <> 'paid' THEN\s+RAISE EXCEPTION 'supplier_invoice_not_paid'\s+USING ERRCODE = '55000'/)
  assert.match(undo, /SET payment_status = 'unpaid', paid_on = NULL, paid_at = NULL, paid_by = NULL/)

  const hold = fn('set_supplier_invoice_hold')
  assert.match(hold, /'supplier_invoice_already_paid'\s+USING ERRCODE = '55000'/)
  assert.match(hold, /v_note := NULLIF\(btrim\(p_note\), ''\);/)
  assert.match(hold, /'hold_note_required'\s+USING ERRCODE = '22023'/)
  assert.match(hold, /char_length\(v_note\) > 500 THEN\s+RAISE EXCEPTION 'invalid_hold_note'\s+USING ERRCODE = '22023'/)
  // «تعديل الملاحظة» on a held invoice keeps who and when; the same note is a no-op.
  assert.match(hold, /IF v_note = v_old\.hold_note THEN\s+RETURN;/)
  assert.match(hold, /SET hold_note = v_note\n    WHERE id = p_invoice_id;/)
  assert.match(hold, /'hold_note_changed'/)
  assert.match(hold, /SET payment_status = 'held', hold_note = v_note, held_at = now\(\), held_by = auth\.uid\(\)/)

  const release = fn('release_supplier_invoice_hold')
  assert.match(release, /IF v_old\.payment_status <> 'held' THEN\s+RAISE EXCEPTION 'supplier_invoice_not_held'\s+USING ERRCODE = '55000'/)
  assert.match(release, /SET payment_status = 'unpaid', hold_note = NULL, held_at = NULL, held_by = NULL/)
  // The note stays in the log after the release.
  assert.match(release, /'hold_released',\s+jsonb_build_object\(\s+'note', v_old\.hold_note/)
})

test('a paid invoice is frozen by triggers, 0239 writers untouched', () => {
  const guard = fn('guard_supplier_invoice_paid')
  assert.match(guard, /SECURITY DEFINER\nSET search_path = public, pg_temp\n/)
  // Every invoice of the line is locked FOR SHARE (the one it leaves and
  // the one it joins on an UPDATE that moves it); a paid one is reported.
  assert.match(guard, /WHERE i\.id = ANY \(v_invoice_ids\)\s+FOR SHARE\s+\) l\s+ORDER BY \(l\.payment_status = 'paid'\) DESC, l\.id\s+LIMIT 1;/)
  assert.match(guard, /IF TG_OP = 'DELETE' THEN\s+v_invoice_ids := ARRAY\[OLD\.invoice_id\];\s+ELSIF TG_OP = 'INSERT' THEN\s+v_invoice_ids := ARRAY\[NEW\.invoice_id\];\s+ELSE\s+v_invoice_ids := ARRAY\[OLD\.invoice_id, NEW\.invoice_id\];/)
  // The lead's review (2026-12-15): a line UPDATE that changes only the
  // ON DELETE SET NULL pointers passes, so deleting a profile, a supplier PO
  // line or a supplier PO a paid line points to is not refused here. The
  // three are exactly the line's SET NULL foreign keys of 0239.
  assert.match(guard, /c_pointers CONSTANT text\[\] := ARRAY\['created_by', 'supplier_line_id', 'supplier_po_id'\];/)
  assert.match(guard, /IF TG_OP = 'UPDATE'\s+AND \(to_jsonb\(NEW\) - c_pointers\) = \(to_jsonb\(OLD\) - c_pointers\) THEN\s+RETURN NEW;\s+END IF;/)
  const m0239 = read('20261212120000_0239_supplier_invoices.sql').replace(/\r\n/g, '\n')
  const lines = m0239.slice(m0239.indexOf('CREATE TABLE public.supplier_invoice_lines'))
  const table = lines.slice(0, lines.indexOf('\n);'))
  assert.deepEqual(
    [...table.matchAll(/^\s+(\w+) uuid[^\n]*ON DELETE SET NULL/gm)].map((m) => m[1]).sort(),
    ['created_by', 'supplier_line_id', 'supplier_po_id'],
  )
  // The pointer pass comes before the lock and the refusal.
  assert.ok(guard.indexOf('RETURN NEW;') < guard.indexOf('FOR SHARE'))
  assert.match(guard, /IF v_status = 'paid' THEN\s+RAISE EXCEPTION 'supplier_invoice_paid'\s+USING ERRCODE = '55000',\s+DETAIL = v_number,/)
  assert.match(CODE, /CREATE TRIGGER supplier_invoices_paid_guard\s+BEFORE DELETE ON public\.supplier_invoices\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_supplier_invoice_paid\(\);/)
  assert.match(CODE, /CREATE TRIGGER supplier_invoice_lines_paid_guard\s+BEFORE INSERT OR UPDATE OR DELETE ON public\.supplier_invoice_lines\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_supplier_invoice_paid\(\);/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.guard_supplier_invoice_paid\(\) FROM PUBLIC, anon, authenticated;/)
  for (const name of ['add_supplier_invoice_months', 'remove_supplier_invoice_months', 'delete_supplier_invoice', 'update_supplier_invoice', 'supplier_invoice_attach_months', 'supplier_invoice_detach_months'])
    assert.ok(!new RegExp(`FUNCTION public\\.${name}\\(`).test(CODE.replace(/COMMENT ON[\s\S]*?';\n/g, '')), name)
})

test('supplier_invoice_list is 0243\'s view with the payment appended', () => {
  const old = between(read('20261213110000_0243_supplier_amount_with_vat.sql'), 'CREATE OR REPLACE VIEW public.supplier_invoice_list', 'pn.id = i.created_by;')
  const now = between(SQL, 'CREATE OR REPLACE VIEW public.supplier_invoice_list', 'hpn.id = i.held_by;')
  const o = lines(old)
  const n = lines(now)
  // The old columns, in order, then the payment, then the two joins.
  const cut = o.indexOf('  i.updated_at')
  assert.deepEqual(n.slice(0, cut), o.slice(0, cut))
  assert.deepEqual(n.slice(cut, cut + 11), [
    '  i.updated_at,',
    '  -- 0246: the payment.',
    '  i.payment_status,',
    '  i.paid_on,',
    '  i.paid_at,',
    '  i.paid_by,',
    '  ppn.full_name AS paid_by_name,',
    '  i.hold_note,',
    '  i.held_at,',
    '  i.held_by,',
    '  hpn.full_name AS held_by_name',
  ])
  assert.deepEqual(n.slice(cut + 11, cut + 11 + (o.length - cut - 2)), o.slice(cut + 1, o.length - 1))
  assert.deepEqual(n.slice(-3), [
    'LEFT JOIN public.profile_names pn ON pn.id = i.created_by',
    'LEFT JOIN public.profile_names ppn ON ppn.id = i.paid_by',
    'LEFT JOIN public.profile_names hpn ON hpn.id = i.held_by;',
  ])
  assert.match(now, /WITH \(security_invoker = true\)/)
})

test('supplier_dues_unit_months is 0245\'s view with three columns appended', () => {
  const old = between(read('20261214100000_0245_supplier_dues_readers.sql'), 'CREATE VIEW public.supplier_dues_unit_months', 'AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);')
  const now = between(SQL, 'CREATE OR REPLACE VIEW public.supplier_dues_unit_months', 'AND (b.supplier_po_id IS NULL OR sp.id IS NOT NULL);')
  const expected = old
    .replace('CREATE VIEW', 'CREATE OR REPLACE VIEW')
    .replace(
      '  si.file_path AS supplier_invoice_file_path\nFROM base b',
      "  si.file_path AS supplier_invoice_file_path,\n  -- 0246: the payment of the row's supplier invoice (NULL off an invoice).\n  si.payment_status AS supplier_invoice_payment_status,\n  si.paid_on AS supplier_invoice_paid_on,\n  si.hold_note AS supplier_invoice_hold_note\nFROM base b",
    )
  assert.equal(now, expected)
  for (const col of ['supplier_invoice_payment_status', 'supplier_invoice_paid_on', 'supplier_invoice_hold_note'])
    assert.ok(SQL.includes(`COMMENT ON COLUMN public.supplier_dues_unit_months.${col} IS`), col)
})

test('the counts and the stats keep 0245\'s columns and body, the payment at the end', () => {
  const old = read('20261214100000_0245_supplier_dues_readers.sql')
  for (const [name, sig, added] of [
    ['supplier_dues_counts', SIG, ['invoiced_unpaid integer', 'invoiced_paid integer', 'invoiced_held integer']],
    [
      'supplier_dues_stats',
      SIG4,
      ['unpaid_units integer', 'unpaid_amount numeric', 'unpaid_invoices integer', 'paid_units integer', 'paid_amount numeric', 'paid_invoices integer', 'held_units integer', 'held_amount numeric', 'held_invoices integer'],
    ],
  ]) {
    const before = between(old, `CREATE FUNCTION public.${name}(`, '$$;')
    const after = between(SQL, `CREATE FUNCTION public.${name}(`, '$$;')
    const cols = (s) => lines(s.slice(s.indexOf('RETURNS TABLE ('), s.indexOf(')\nLANGUAGE'))).slice(1).map((x) => x.trim().replace(/,$/, '')).filter(Boolean)
    assert.deepEqual(cols(after), [...cols(before), ...added], name)
    // The old select list stays first and in order; the FROM is the same.
    const sel = (s) => lines(s.slice(s.indexOf('  SELECT\n'), s.indexOf('  FROM public.supplier_dues_units('))).filter(Boolean)
    const b = sel(before)
    const a = sel(after)
    assert.deepEqual(a.slice(0, b.length - 1), b.slice(0, -1), name)
    assert.equal(a[b.length - 1], b[b.length - 1] + ',', name)
    assert.equal(after.slice(after.indexOf('  FROM public.supplier_dues_units(')), before.slice(before.indexOf('  FROM public.supplier_dues_units(')), name)
    assert.match(after, /STABLE\nSECURITY INVOKER\nSET search_path = public, pg_temp/)
    // Dropped right before it is created; grants and comment given again.
    assert.ok(SQL.indexOf(`DROP FUNCTION public.${name}(${sig});`) < SQL.indexOf(`CREATE FUNCTION public.${name}(`))
    assert.ok(SQL.includes(`COMMENT ON FUNCTION public.${name}(${sig}) IS`))
    assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION public.${name}(${sig}) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public.${name}(${sig}) TO authenticated;`))
  }
  const stats = fn('supplier_dues_stats')
  for (const st of ['unpaid', 'paid', 'held'])
    assert.equal(stats.split(`u.supplier_invoice_payment_status = '${st}'`).length - 1, 3, st)
})

test('every created object carries a comment', () => {
  for (const m of CODE.matchAll(/CREATE FUNCTION public\.([a-z_]+)\(/g))
    assert.ok(new RegExp(`COMMENT ON FUNCTION public\\.${m[1]}\\(`).test(SQL), m[1])
  assert.ok(SQL.includes('COMMENT ON TABLE public.supplier_invoice_events IS'))
  assert.ok(SQL.includes('COMMENT ON VIEW public.supplier_invoice_list IS'))
  assert.ok(SQL.includes('COMMENT ON VIEW public.supplier_dues_unit_months IS'))
  assert.ok(SQL.includes('COMMENT ON CONSTRAINT supplier_invoices_payment_check ON public.supplier_invoices IS'))
})
