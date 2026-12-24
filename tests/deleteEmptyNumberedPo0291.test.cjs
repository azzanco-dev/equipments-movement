// 0291 (owner 2026-12-24, «طالما الPO مافيه معدات خلاص عطني خيار الحذف»): a
// returned supplier PO with an official number is deleted once it is empty.
// Static checks of the migration and the screens.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const read = (...parts) => fs.readFileSync(path.join(root, ...parts), 'utf8').replace(/\r\n/g, '\n')
const MIG = read('supabase', 'migrations', '20261224120000_0291_delete_empty_numbered_po.sql')
const OLD = read('supabase', 'migrations', '20261221120000_0267_supplier_card_at_entry.sql')

const body = (sql) => {
  const from = sql.indexOf('CREATE OR REPLACE FUNCTION public.delete_supplier_po(')
  const to = sql.indexOf('$$;', from)
  assert.ok(from >= 0 && to > from)
  return sql.slice(from, to)
}

test('the function is 0267\'s whole, with the one number condition changed', () => {
  const now = body(MIG)
  const before = body(OLD)
  const cut = (text) => {
    const from = text.indexOf('  -- 0190')
    const to = text.indexOf('  -- The history, before the cascade removes it.')
    assert.ok(from > 0 && to > from)
    return [text.slice(0, from), text.slice(to), text.slice(from, to)]
  }
  const [headNow, tailNow, ruleNow] = cut(now)
  const [headOld, tailOld, ruleOld] = cut(before)
  assert.equal(headNow, headOld)
  assert.equal(tailNow, tailOld)
  assert.notEqual(ruleNow, ruleOld)
  // refused only while the numbered PO holds a unit or an invoice line names it
  assert.match(
    ruleNow,
    /IF v_po\.po_number !~ '\^DRAFT-\[0-9\]\{4,\}\$'\s+AND \(\s+EXISTS \(\s+SELECT 1 FROM public\.supplier_po_equipment l\s+WHERE l\.supplier_po_id = p_po_id\s+\)\s+OR EXISTS \(\s+SELECT 1 FROM public\.supplier_invoice_lines il\s+WHERE il\.supplier_po_id = p_po_id\s+\)\s+\) THEN\s+RAISE EXCEPTION 'po_number_issued'/,
  )
  // an approved PO is still locked, before the number rule
  assert.ok(now.indexOf("RAISE EXCEPTION 'po_approved_locked'") < now.indexOf("RAISE EXCEPTION 'po_number_issued'"))
  // the PO is still archived before it goes
  assert.ok(now.indexOf('INSERT INTO public.supplier_po_deletions') < now.indexOf('DELETE FROM public.supplier_pos WHERE id = v_po.id'))
})

test('same signature and grants, no other object', () => {
  assert.equal(MIG.split('CREATE OR REPLACE FUNCTION').length - 1, 1)
  assert.doesNotMatch(MIG, /\bCREATE (TABLE|TRIGGER|VIEW|INDEX)\b|\bALTER TABLE\b|\bDROP\b/)
  assert.match(MIG, /RETURNS jsonb\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(MIG, /PERFORM public\.assert_purchasing_manage\(\);/)
  assert.match(MIG, /REVOKE ALL ON FUNCTION public\.delete_supplier_po\(uuid\)\s+FROM PUBLIC, anon;/)
  assert.match(MIG, /GRANT EXECUTE ON FUNCTION public\.delete_supplier_po\(uuid\)\s+TO authenticated;/)
  assert.match(MIG, /COMMENT ON FUNCTION public\.delete_supplier_po\(uuid\) IS[\s\S]*0291/)
})

test('the page offers the delete for a draft reference or an empty PO', () => {
  const page = read('src', 'screens', 'purchasing', 'SupplierPoDetail.tsx')
  assert.match(
    page,
    /onDelete=\{\s+canManage &&\s+!approved &&\s+\(isSupplierPoDraftRef\(po\.po_number\) \|\| lines\.length === 0\)\s+\? \(\) => setDeleteOpen\(true\)\s+: undefined\s+\}/,
  )
  const dialog = read('src', 'components', 'purchasing', 'DeleteSupplierPoDialog.tsx')
  assert.match(dialog, /: isSupplierPoDraftRef\(po\.po_number\)\s+\? t\('supplierPoDeleteDescEmpty'\)\s+: t\('supplierPoDeleteDescNumbered'\)/)
})

test('the copy: Arabic and English, no hamza forms', () => {
  const tr = read('src', 'i18n', 'translations.ts')
  const lines = tr.split('\n').filter((line) => /supplierPoDeleteDescNumbered|supplierPoErrorNumberIssued/.test(line))
  assert.equal(lines.length, 4)
  const arabic = lines.filter((line) => /[\u0600-\u06FF]/.test(line))
  assert.equal(arabic.length, 2)
  for (const line of arabic) assert.doesNotMatch(line, /[أإآ]|يرجى|بنجاح/)
})
