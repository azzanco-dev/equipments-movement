const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0238 (owner 2026-12-10, «انا ابغى التعديل يكون مسموح لكن ظهور
// التحذير بيحد من الاخطاء ... والتعديل مفروض ينعكس عليهم كلهم»): the admin
// edit of a project ENTRY whose card sits on a supplier PO or a rental
// contract moves the PO, the contract and the card with it, after the
// warning; the 0193 / 0194 lock keeps refusing every other path. Static
// checks on the migration text and the screen wiring, no database.

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const read = (file) => fs.readFileSync(path.join(DIR, file), 'utf8')
const readSrc = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')

const FILE = '20261210100000_0238_movement_edit_moves_its_po.sql'
const SQL = read(FILE)
const strip = (s) => s.replace(/--[^\n]*/g, '')
const CODE = strip(SQL)

const SIG = 'uuid, uuid, uuid, timestamptz, uuid, uuid, text, uuid, text, text'

// The (comment-free) definition of a function in a text, the last one.
function fn(code, name) {
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`, 'g')
  let m
  let last = -1
  while ((m = re.exec(code))) last = m.index
  assert.ok(last >= 0, `${name} is there`)
  return code.slice(last, code.indexOf('$$;', code.indexOf('AS $$', last)) + 3)
}
const L = (s) => s.split('\n').map((x) => x.trim()).filter(Boolean)

// The latest definition BEFORE 0238.
function latestBefore(name) {
  const files = fs.readdirSync(DIR).filter((f) => f < FILE).sort()
  const re = new RegExp(`CREATE (?:OR REPLACE )?FUNCTION public\\.${name}\\(`)
  const file = files.filter((f) => re.test(strip(read(f)))).pop()
  assert.ok(file, `an earlier ${name}`)
  return { file, def: fn(strip(read(file)), name) }
}

const GUARD = fn(CODE, 'guard_movement_with_po')
const EDIT = fn(CODE, 'admin_update_movement')

test('the file sorts last after 0237, LF only, forward only, ends with its guard and NOTIFY', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(FILE > '20261209160000_0237_supplier_additional_amount_per_unit.sql')
  // 0239 (supplier invoices) and 0240 (the inquiry's last exit: one new
  // function) sort after it and recreate neither function.
  const later = files.filter((f) => f > FILE)
  const KNOWN_LATER = [
    '20261212120000_0239_supplier_invoices.sql',
    '20261212140000_0240_inquiry_last_exit.sql',
    // 0241: the sales invoice file loses its 5 MB ceiling.
    '20261212150000_0241_sales_invoice_file_no_size_limit.sql',
    // 0242: «تم التسليم», a new mark table and its writer.
    '20261213100000_0242_supplier_month_delivered.sql',
    // 0243: «مبلغ الفاتورة الاجمالي» is the total with VAT (the list view).
    '20261213110000_0243_supplier_amount_with_vat.sql',
    // 0244: «سعر الشهر», a lower supplier price for one unit-month.
    '20261213120000_0244_supplier_month_price.sql',
    // 0245: the readers of the reworked supplier page.
    '20261214100000_0245_supplier_dues_readers.sql',
    // 0246: «السداد», the payment state of a supplier invoice.
    '20261215100000_0246_supplier_invoice_payment.sql',
    // 0247: the readers folded into their callers (speed only).
    '20261215140000_0247_readers_inlined.sql',
    // 0248: equipment_state_rows, the units' states in one pass (speed only).
    '20261215160000_0248_equipment_state_rows.sql',
    // 0249: supplier_dues_summary, the chips and the figures in one read.
    '20261215180000_0249_supplier_dues_summary.sql',
    // 0250: the number of «مستخلص السداد», given by the first payment.
    '20261216100000_0250_supplier_payment_voucher_number.sql',
    // 0251: the foremen's hours, new functions only.
    '20261216140000_0251_foreman_hours_entry.sql',
    // 0252: Al-Azani cards hold their visits; it re-creates
    // guard_movement_with_po (tests/alazaniCardRule0252.test.cjs), not
    // admin_update_movement.
    '20261216150000_0252_alazani_card_rule.sql',
    // 0254: the hours keys of «التشغيل» (eleven hours writers, neither
    // function of this file).
    '20261217100000_0254_operations_hours_permissions.sql',
    // 0255: installment contract files up to 50 MB (one installments
    // function, neither function of this file).
    '20261217110000_0255_installment_contract_files_50mb.sql',
    // 0256: «نقدي», the supplier cash entries (supplier invoice functions
    // and readers, neither function of this file).
    '20261217130000_0256_supplier_cash_entries.sql',
    // 0257: the chips of «حسب المعدات» in one read (one new reader, neither
    // function of this file).
    '20261219100000_0257_rental_units_chip_counts.sql',
    // 0258: group «ا» of the split visits joins its cards (data only, no
    // function).
    '20261219120000_0258_merge_split_visits_group_a.sql',
    // 0259: the chips' one read counts the Al-Azani cards (0257's reader
    // replaced, neither function of this file).
    '20261219140000_0259_rental_units_chip_counts_alazani.sql',
    // 0260: the split visits the owner chose join one card (data only).
    '20261219160000_0260_merge_split_visits_owner_picks.sql',
    // 0261: «ايجار الشهر للاضافي» (the hours views, the supplier readers).
    '20261220100000_0261_supplier_month_additional_price.sql',
    // 0262: the foremen's hours read their own entries, the units sort
    // (the foreman functions only, neither function of this file).
    '20261220120000_0262_foreman_hours_own_entries.sql',
    // 0263: the foremen's hours back to the assignments (the foreman
    // functions only, neither function of this file).
    '20261220140000_0263_foreman_hours_back_to_assignments.sql',
    // 0264: two equipment columns and the Excel update writer (neither
    // function of this file).
    '20261220150000_0264_equipment_serial_and_saso.sql',
    // 0265: the chassis rule of a «رقم الهيكل» unit (one equipment trigger,
    // neither function of this file).
    '20261220160000_0265_equipment_chassis_required.sql',
    // 0266: the key of «استخراج كروت الساعات» (a catalogue row only).
    '20261221100000_0266_timesheet_extract_permission.sql',
    // 0267: a supplier card opens at the entry (a new trigger, the supplier
    // PO writers, the chips' reader; neither function of this file).
    '20261221120000_0267_supplier_card_at_entry.sql',
    // 0268: cards for the supplier units already inside (data only).
    '20261221130000_0268_supplier_cards_for_units_inside.sql',
    // 0269: the equipment's own manufacturer and model (two equipment
    // columns and their trigger, neither function of this file).
    '20261221150000_0269_equipment_mounted_brand_model.sql',
    // 0270: the timesheet extraction key granted to the admin role (one
    // role_permissions row).
    '20261221170000_0270_timesheet_extract_admin_grant.sql',
    // 0271: the supplier dues search covers the unit's type (two readers of
    // the supplier invoices page, neither function of this file).
    '20261221180000_0271_supplier_dues_search_type.sql',
    // 0272: named photo slots on a unit (equipment_photos and its own
    // functions, neither function of this file).
    '20261221190000_0272_equipment_photo_slots.sql',
    // 0273: the hours page's sort (six trailing columns of the slots view,
    // neither function of this file).
    '20261222100000_0273_hours_sort_columns.sql',
    // 0274: «التوفر حسب التصنيف» of the admin home (two new readers,
    // neither function of this file).
    '20261222110000_0274_admin_availability_by_category.sql',
    // 0275: the types of an open category row (one new reader, neither
    // function of this file).
    '20261222130000_0275_admin_category_types.sql',
    // 0276: customer receivables (new tables, keys, role and writers; a
    // trigger on sales_invoices, neither function of this file).
    '20261223100000_0276_receivables.sql',
    // 0277: the receivables readers (views and two readers, neither
    // function of this file).
    '20261223110000_0277_receivables_readers.sql',
    // 0278: the supplier's additional opened and the basic split over it
    // (the supplier figures writer and its table's checks; neither function
    // of this file).
    '20261223120000_0278_supplier_additional_split.sql',
    // 0279: the month columns of the receivables overview (one new reader,
    // neither function of this file).
    '20261223130000_0279_receivables_month_columns.sql',
    // 0280: the home's «بانتظار الاعتماد» count in one pass (one new reader,
    // neither function of this file).
    '20261223140000_0280_supplier_pos_awaiting_approval_count.sql',
    // 0281: the equipment list's state through equipment_state_rows (one
    // new computed relationship, neither function of this file).
    '20261223150000_0281_equipment_state_row.sql',
    // 0282: one company's opening balance split by project (a reader and a
    // writer over 0276's, neither function of this file).
    '20261223160000_0282_receivable_company_balances.sql',
    // 0283: «قائمة المستندات» (a view and two readers over 0216's, neither
    // function of this file).
    '20261223170000_0283_equipment_document_rows.sql',
    // 0284: a client payment edited (one writer over 0276's tables, not a
    // function of this file).
    '20261223180000_0284_receivable_payment_edit.sql',
    // 0285: a department for a client's responsible person (0204's table
    // and writer, not a function of this file).
    '20261223190000_0285_company_contact_departments.sql',
    // 0286: a typed receivable invoice saved by its total (0276's writer,
    // not a function of this file).
    '20261223200000_0286_receivable_invoice_total.sql',
    // 0287: an installment's amount typed by hand (the installments'
    // division and save, not a function of this file).
    '20261223210000_0287_installment_fixed_amounts.sql',
    // 0288: the four cards of «قائمة المستندات» count units (two readers over
    // 0283's view, neither function of this file).
    '20261223220000_0288_equipment_document_units.sql',
    // 0289: the client's status, a column on companies and an AFTER trigger
    // of its own on entry_exit_logs (neither function of this file).
    '20261224100000_0289_company_active_status.sql',
    // 0290: «اشعار دائن», the receivables' credit notes (their own table,
    // writers and readers; neither function of this file).
    '20261224110000_0290_receivable_credit_notes.sql',
    // 0291: delete_supplier_po replaced whole from 0267; an EMPTY returned PO
    // is deleted although its official number was issued.
    '20261224120000_0291_delete_empty_numbered_po.sql',
    // 0292: return_supplier_po_approval replaced whole from 0189; a PO
    // return puts its cards' pricing back to draft (neither function of
    // this file).
    '20261224130000_0292_po_return_returns_card_pricing.sql',
    // 0293: «كشف حساب» of a whole company, a read of the receivables
    // (neither function of this file).
    '20261224140000_0293_receivable_company_statement.sql',
    // 0294: the typed total of a sales invoice (its writers, the totals,
    // the receivable sync and the list view; neither function of 0238).
    '20261224150000_0294_sales_invoice_typed_total.sql',
    // 0295: a default typed total on the existing sales invoices (data only).
    '20261224160000_0295_sales_invoice_default_typed_total.sql',
    // 0296: «اضافة بدل» on a card month (neither function of this file).
    '20261226100000_0296_card_month_allowances.sql',
    // 0297: «مصادقة حساب», its tables and its writer (neither function of
    // this file).
    '20261226110000_0297_receivable_account_confirmations.sql',
    // 0299: the client's status in receivable_client_list (the «الحالة» filter).
    '20261226130000_0299_receivable_client_status.sql',
    // 0301: a ninth named photo slot on a unit («صورة الهيكل (الشاصي)»).
    '20261227120000_0301_equipment_photo_chassis_frame.sql',
    // 0302: a client payment over several projects (the shares decide the line).
    '20261227130000_0302_receivable_client_payment.sql',
    '20261228100000_0303_company_stamp_bucket.sql',
    '20261228110000_0304_company_signatures.sql',
    '20261229100000_0305_second_card_company_number.sql',
    '20261229110000_0306_confirmation_future_balance_date.sql',
    '20261229120000_0307_home_document_completeness.sql',
    '20261229130000_0308_sales_additional_without_contract.sql',
    '20261229140000_0309_driver_documents.sql',
    '20261229150000_0310_supplier_price_on_rental_contracts.sql',
    '20261229160000_0311_workshop_link_outbox.sql',
    '20261231100000_0312_receivables_tab_permissions.sql',
    '20261231110000_0313_document_file_limits.sql',
    '20261231120000_0314_receivable_court_companies.sql',
    '20261231130000_0315_company_customer_number.sql',
  ]
  assert.ok(later.every((f) => KNOWN_LATER.includes(f)), 'only 0239 to 0302 sort after 0238')
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  assert.match(CODE, /DO \$\$[\s\S]*RAISE EXCEPTION '0238:/)
  // Plain $$ quoting only, no data written outside the two functions.
  assert.ok(!/\$[a-z_]+\$/i.test(CODE.replace(/\$\$/g, '')))
  assert.ok(!/^\s*(UPDATE|INSERT|DELETE)\b/m.test(CODE.slice(0, CODE.indexOf('CREATE OR REPLACE FUNCTION'))))
})

test('the header quotes the owner', () => {
  assert.ok(SQL.includes('والتعديل مفروض ينعكس عليهم كلهم'))
  assert.ok(SQL.includes('انا ابغى التعديل يكون مسموح'))
})

test('guard_movement_with_po is the 0194 body plus the marker clause only', () => {
  const before = latestBefore('guard_movement_with_po')
  assert.equal(before.file, '20261114100000_0194_po_free_start_date.sql')
  const added = L(GUARD).filter((x) => !L(before.def).includes(x))
  assert.deepEqual(added, [
    "AND COALESCE(current_setting('app.movement_po_cascade', true), '')",
    "<> OLD.id::text || '@' || extract(epoch FROM NEW.recorded_at)::text",
  ])
  // Nothing of the 0194 body is gone, in the same order.
  const mine = L(GUARD).filter((x) => !added.includes(x))
  assert.deepEqual(mine, L(before.def))
  // The marker sits in the day clause, after the DELETE refusal.
  const day = GUARD.indexOf('v_new_day IS DISTINCT FROM v_old_day\n        AND COALESCE')
  assert.ok(day > 0)
  assert.ok(GUARD.indexOf("IF TG_OP = 'DELETE' THEN\n    IF v_numbers IS NOT NULL THEN") < day)
  assert.equal(GUARD.split('app.movement_po_cascade').length - 1, 1)
  assert.match(SQL, /SECURITY DEFINER\nSET search_path = public, pg_temp\nAS \$\$\nDECLARE\n  v_old_day date;/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.guard_movement_with_po\(\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT EXECUTE ON FUNCTION public\.guard_movement_with_po/.test(CODE))
})

test('admin_update_movement is the 0195 body plus the cascade, in order', () => {
  const before = latestBefore('admin_update_movement')
  assert.equal(before.file, '20261114120000_0195_nested_workshop_visits.sql')
  // Every 0195 line is still there, in the same order (a subsequence).
  const mine = L(EDIT)
  let i = 0
  for (const line of L(before.def)) {
    while (i < mine.length && mine[i] !== line) i += 1
    assert.ok(i < mine.length, `0195 line kept: ${line}`)
    i += 1
  }
  assert.ok(EDIT.includes('SECURITY DEFINER\nSET search_path = public, pg_temp'))
  assert.ok(SQL.includes(`REVOKE ALL ON FUNCTION public.admin_update_movement(${SIG}) FROM PUBLIC, anon;`))
  assert.ok(SQL.includes(`GRANT EXECUTE ON FUNCTION public.admin_update_movement(${SIG}) TO authenticated;`))
  assert.ok(EDIT.includes("IF auth.uid() IS NULL OR NOT public.has_permission('movements.edit_delete') THEN"))
})

test('the cascade: a site entry with a card on a PO line or a contract line, refusals before any write', () => {
  const start = EDIT.indexOf("IF v_log.movement_type = 'entry' AND v_log.movement_context = 'site' THEN")
  const update = EDIT.indexOf('UPDATE public.entry_exit_logs l SET\n    equipment_id = p_equipment_id,\n    supervisor_id')
  assert.ok(start > 0 && update > start)
  const block = EDIT.slice(start, update)
  // Locks: the cards, then the supplier POs, then the contracts, id order.
  const cards = block.indexOf('FROM public.equipment_cards c\n      WHERE c.entry_log_id = v_log.id\n      ORDER BY c.id\n      FOR UPDATE;')
  const spos = block.indexOf('FROM public.supplier_pos sp\n      WHERE sp.id = ANY (v_spos)\n      ORDER BY sp.id\n      FOR UPDATE;')
  const cpos = block.indexOf('FROM public.client_pos cp\n      WHERE cp.id = ANY (v_cpos)\n      ORDER BY cp.id\n      FOR UPDATE;')
  assert.ok(cards > 0 && spos > cards && cpos > spos)
  // Each refusal: its own token, 55000, DETAIL.
  const tokens = [
    'movement_invoiced',
    'movement_po_shared',
    'movement_contract_shared',
    'movement_po_other_supplier',
    'movement_card_months_outside',
  ]
  let last = cpos
  for (const token of tokens) {
    const at = block.indexOf(`RAISE EXCEPTION '${token}'`)
    assert.ok(at > last, `${token} in order`)
    assert.match(block.slice(at, at + 160), /USING ERRCODE = '55000',\s+DETAIL = /)
    last = at
  }
  // The writes come after every refusal: PO events and PO, contracts, cards.
  const poEvent = block.indexOf('INSERT INTO public.supplier_po_events')
  const poUpdate = block.indexOf('UPDATE public.supplier_pos sp')
  const cEvent = block.indexOf('PERFORM public.record_client_po_event(')
  const cUpdate = block.indexOf('UPDATE public.client_pos cp')
  const cardUpdate = block.indexOf('UPDATE public.equipment_cards c')
  assert.ok(poEvent > last && poUpdate > poEvent && cEvent > poUpdate && cUpdate > cEvent && cardUpdate > cUpdate)
  // An approved PO stays approved; the PO number and the supplier never move.
  assert.ok(!/approval_status\s*=/.test(block))
  assert.ok(!/po_number\s*=/.test(block.replace(/sp\.po_number/g, '')))
  assert.ok(!/lessor_id\s*=\s*[^e]/.test(block.replace(/e\.lessor_id = sp\.lessor_id/g, '')))
  // The PO's start date follows only with one line that started on the old day.
  assert.match(block, /IF v_day_changed\s+AND v_spo\.start_date = v_old_day\s+AND \(SELECT count\(\*\) FROM public\.supplier_po_equipment sl WHERE sl\.supplier_po_id = v_spo\.id\) = 1 THEN\s+v_doc_start := v_new_day;/)
  // The events: 'updated', reason movement_edited, the acting user.
  assert.equal(block.split("'movement_edited'").length - 1, 2)
  assert.match(block, /v_spo\.id, 'updated',[\s\S]*?auth\.uid\(\)\s*\);/)
  // Invoices keep unit, company and project: all three are refused.
  assert.match(block, /IF v_unit_changed OR v_place_changed THEN\s+SELECT string_agg\(DISTINCT si\.invoice_number/)
  // The months bound follows card_visit_months (from the entry's month).
  assert.match(block, /m\.month < date_trunc\('month', v_new_day::timestamp\)::date/)
  // The 0138 unit rule of add_supplier_po_equipment, NULL-safe.
  assert.match(block, /NOT COALESCE\(\s*\(sp\.lessor_id IS NOT NULL AND e\.lessor_id = sp\.lessor_id\)\s*OR \(sp\.owner_class IS NOT NULL AND e\.ownership_status = sp\.owner_class\),\s*false\s*\)/)
})

test('the marker: set by admin_update_movement only, for this row and time, cleared after its update', () => {
  const set = EDIT.indexOf("PERFORM set_config(\n      'app.movement_po_cascade',\n      p_movement_id::text || '@' || extract(epoch FROM p_recorded_at)::text,\n      true\n    );")
  const update = EDIT.indexOf('UPDATE public.entry_exit_logs l SET\n    equipment_id = p_equipment_id,\n    supervisor_id')
  const clear = EDIT.indexOf("PERFORM set_config('app.movement_po_cascade', '', true);")
  const pair = EDIT.indexOf('IF v_pair.id IS NOT NULL THEN')
  assert.ok(set > 0 && update > set && clear > update && pair > clear)
  assert.match(EDIT, /IF v_cascade AND v_day_changed THEN\s+PERFORM set_config\(\s+'app\.movement_po_cascade'/)
  // No other migration names it, but 0252, whose guard_movement_with_po
  // keeps the marker clause verbatim (tests/alazaniCardRule0252.test.cjs).
  for (const f of fs.readdirSync(DIR).filter((x) => x !== FILE && x !== '20261216150000_0252_alazani_card_rule.sql')) {
    assert.ok(!read(f).includes('app.movement_po_cascade'), f)
  }
  // DELETE stays locked: admin_delete_movement is not re-created here.
  assert.ok(!/FUNCTION public\.admin_delete_movement\(/.test(CODE))
})

test('the API passes the numbers of the new refusals, validated', () => {
  const errors = readSrc('src', 'lib', 'movementErrors.ts')
  for (const token of [
    'movement_invoiced',
    'movement_po_shared',
    'movement_contract_shared',
    'movement_po_other_supplier',
    'movement_card_months_outside',
  ]) {
    assert.ok(errors.includes(`'${token}',`), token)
    assert.ok(errors.includes(`message.includes('${token}')`), token)
    assert.ok(SQL.includes(`'${token}'`), token)
  }
  assert.match(errors, /MOVEMENT_DOCUMENT_NUMBER_PATTERN = \/\^\[A-Za-z0-9\]\[A-Za-z0-9-\]\{0,49\}\$\//)
  const route = readSrc('app', 'api', 'movements', '[id]', 'route.ts')
  assert.match(route, /isMovementDocumentRefusal\(code\)\s+\? \{ po_numbers: movementRefusalNumbers\(code, error\.details\) \}/)
  assert.match(route, /code === 'movement_on_po'\s+\? \{ po_numbers: movementOnPoNumbers\(error\.details\) \}/)
})

test('the dialog warns on every save and lists what follows; the refusals have their own messages', () => {
  const lib = readSrc('src', 'lib', 'movementPoWarning.ts')
  assert.ok(!lib.includes('movementEditHitsPoLock'), 'the lock skip is gone')
  const dialog = readSrc('src', 'components', 'movement', 'MovementEditDialog.tsx')
  assert.match(dialog, /poWarning\.follow\?\.length/)
  assert.match(dialog, /t\('movementEditPoWarningApproved'\)/)
  assert.match(dialog, /<bdi dir="ltr" className="font-medium">/)
  const admin = readSrc('src', 'lib', 'movementAdmin.ts')
  for (const [code, key] of [
    ['movement_invoiced', 'movementEditInvoiced'],
    ['movement_po_shared', 'movementEditPoShared'],
    ['movement_contract_shared', 'movementEditContractShared'],
    ['movement_po_other_supplier', 'movementEditPoOtherSupplier'],
    ['movement_card_months_outside', 'movementEditCardMonthsOutside'],
  ]) {
    assert.ok(admin.includes(`${code}: '${key}',`), code)
  }
  assert.ok(admin.includes("movement_on_po: 'movementEditOnPo',"))
})

test('Arabic and English keys together; the new Arabic copy keeps the house rules', () => {
  const source = readSrc('src', 'i18n', 'translations.ts')
  const keys = [
    'movementEditPoWarningApproved',
    'movementEditPoFollowCompany',
    'movementEditPoFollowProject',
    'movementEditPoFollowUnit',
    'movementEditPoFollowStart',
    'movementEditContractFollowCompany',
    'movementEditContractFollowProject',
    'movementEditContractFollowUnit',
    'movementEditInvoiced',
    'movementEditPoShared',
    'movementEditContractShared',
    'movementEditPoOtherSupplier',
    'movementEditCardMonthsOutside',
  ]
  for (const key of keys) {
    const lines = source.split('\n').filter((line) => line.trim().startsWith(`${key}:`))
    assert.equal(lines.length, 2, `${key} in both languages`)
    const ar = lines[0]
    assert.ok(/[؀-ۿ]/.test(ar), `${key}: Arabic first`)
    assert.ok(!/[أإآ]/.test(ar), `${key}: no hamza`)
    assert.ok(!/يرجى|بنجاح|تم |حدث خطا|حدث خطأ/.test(ar), `${key}: plain wording`)
    if (key.includes('Follow')) {
      assert.ok(ar.includes('{value}') && lines[1].includes('{value}'), `${key}: {value}`)
    }
    if (/Invoiced|Shared|OtherSupplier|MonthsOutside/.test(key)) {
      assert.ok(ar.includes('({numbers})') && lines[1].includes('({numbers})'), `${key}: numbers`)
    }
  }
})
