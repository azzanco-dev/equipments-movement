// 0310 (owner 2026-12-29): the supplier price typed on «عقود التاجير» while it
// is not approved. The lock rule and the payload are run; the migration and
// the screen are read.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const raw = (...parts) => fs.readFileSync(path.join(ROOT, ...parts), 'utf8')
const read = (...parts) => raw(...parts).replace(/\r\n/g, '\n')
const FILE = '20261229150000_0310_supplier_price_on_rental_contracts.sql'
const MIG = read('supabase', 'migrations', FILE)
const CODE = MIG.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
const LIST = read('src', 'components', 'sales', 'RentalUnitsList.tsx')
const VIEW = read('src', 'screens', 'sales', 'RentalUnitsView.tsx')

function load(file, cache = new Map()) {
  if (cache.has(file)) return cache.get(file)
  const exports = {}
  cache.set(file, exports)
  const stub = new Proxy({}, { get: () => () => null })
  vm.runInNewContext(
    ts.transpileModule(read(...file.split('/')), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText,
    {
      exports, Date, Math, Number, Intl, URLSearchParams, parseInt,
      require(request) {
        if (request === 'zod') return require('zod')
        const lib = /^@\/lib\/(rentalContracts|sales|purchasing|operationsCards)$/.exec(request)
        return lib ? load(`src/lib/${lib[1]}.ts`, cache) : stub
      },
    },
    { filename: file },
  )
  return exports
}
const lib = load('src/lib/rentalContracts.ts')
const list = load('src/components/sales/RentalUnitsList.tsx')
const purchasing = load('src/lib/purchasing.ts')

const row = (patch = {}) => ({
  pricing_status: 'draft',
  supplier_line_id: 'line',
  supplier_po_approval_status: 'draft',
  supplier_price: 100,
  equipment_ownership_status: 'external_supplier',
  ...patch,
})

test('the lock: open only while the card AND its PO are drafts', () => {
  const mode = (patch) => lib.supplierPriceMode(row(patch))
  assert.equal(mode(), 'editable')
  assert.equal(mode({ supplier_price: null }), 'editable')
  assert.equal(mode({ pricing_status: 'approved' }), 'approved')
  assert.equal(mode({ supplier_po_approval_status: 'approved' }), 'approved')
  assert.equal(mode({ supplier_po_approval_status: null }), 'approved')
  assert.equal(mode({ pricing_status: null }), 'approved')
  assert.equal(mode({ supplier_line_id: null }), 'none')
  assert.equal(mode({ equipment_ownership_status: 'alazani' }), 'none')
})

test('a typed supplier price: what counts as a change', () => {
  const changed = (patch, text) => list.isSupplierPriceChanged(row(patch), text)
  assert.equal(changed({}, undefined), false)
  assert.equal(changed({}, '100.00'), false)
  assert.equal(changed({}, '90'), true)
  assert.equal(changed({}, ''), true)
  assert.equal(changed({ supplier_price: null }, ''), false)
  assert.equal(changed({ supplier_price: null }, '0'), true)
  assert.equal(changed({}, 'x'), true)
  assert.equal(changed({ supplier_po_approval_status: 'approved' }, '90'), false)
})

test('the payload carries the line, the price and the unit it was typed in', () => {
  assert.deepEqual(
    JSON.parse(JSON.stringify(
      lib.supplierPricesPayload([{ lineId: 'a', price: null, rateUnit: 'day' }]),
    )),
    [{ line_id: 'a', price: null, rate_unit: 'day' }],
  )
  assert.match(
    read('src', 'lib', 'salesData.ts'),
    /rpc\('set_supplier_po_line_prices', \{\s+p_items: supplierPricesPayload\(items\)/,
  )
})

test('the refusals read as messages, never as raw text', () => {
  const message = (token) => purchasing.supplierPoFormMessage({ message: token })
  assert.equal(message('card_pricing_approved_locked'), 'supplierPoErrorCardPricingApproved')
  assert.equal(message('po_approved_locked'), 'supplierPoErrorApprovedLocked')
  assert.equal(message('card_price_unit_from_supplier'), 'rentalErrorUnitFromSupplier')
  assert.equal(message('invalid_items'), 'cardMonthErrorInvalidItems')
  const tr = read('src', 'i18n', 'translations.ts')
  assert.equal(tr.split('    supplierPoErrorCardPricingApproved:').length - 1, 2)
})

test('the migration: LF, forward only, two definer functions, closed grants', () => {
  assert.ok(!raw('supabase', 'migrations', FILE).includes('\r'))
  assert.doesNotMatch(CODE, /\bDROP\b|CREATE OR REPLACE|ALTER TABLE|sales_hours_hub/)
  assert.equal(CODE.split('SECURITY DEFINER\nSET search_path = public, pg_temp').length - 1, 2)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.guard_supplier_line_approved_price\(\)\s+FROM PUBLIC, anon, authenticated;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.set_supplier_po_line_prices\(jsonb\) FROM PUBLIC, anon;/)
  assert.match(CODE, /GRANT EXECUTE ON FUNCTION public\.set_supplier_po_line_prices\(jsonb\) TO authenticated;/)
  assert.match(CODE.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

test('the guard: an approved, non Al-Azani card, on its current line, same unit', () => {
  assert.match(CODE, /BEFORE UPDATE OF price, rate_unit ON public\.supplier_po_equipment/)
  assert.match(CODE, /NEW\.price IS NOT DISTINCT FROM OLD\.price\s+OR NEW\.rate_unit IS DISTINCT FROM OLD\.rate_unit/)
  assert.match(CODE, /c\.pricing_status = 'approved'/)
  assert.match(CODE, /card_current_supplier_line\(NEW\.equipment_card_id\) = NEW\.id/)
  assert.match(CODE, /NOT public\.equipment_card_is_alazani\(NEW\.equipment_card_id\)/)
  assert.match(CODE, /RAISE EXCEPTION 'card_pricing_approved_locked'/)
})

test('the batch: the key first, lines then POs locked in id order, the existing writer', () => {
  const at = (text) => {
    const index = CODE.indexOf(text)
    assert.ok(index > 0, text)
    return index
  }
  const key = at('PERFORM public.assert_purchasing_manage();')
  const lines = at('ORDER BY l.id\n  FOR UPDATE;')
  const pos = at('ORDER BY p.id\n  FOR UPDATE;')
  const write = at('PERFORM public.update_supplier_po_equipment(')
  assert.ok(key < lines && lines < pos && pos < write)
  assert.match(CODE, /v_line\.note\s+\);/)
  assert.match(CODE, /RAISE EXCEPTION 'card_price_unit_from_supplier'/)
  assert.doesNotMatch(CODE, /UPDATE public\./)
})

test('the screen: locked price, unsaved blocks the approval, the PO return', () => {
  assert.match(LIST, /supplierMode === 'approved' && \(\s*<Lock/)
  assert.match(LIST, /unsaved: changed \|\| supplierChanged/)
  assert.match(LIST, /onSelect=\{\(\) => onReturnPo\(row\)\}/)
  assert.match(VIEW, /<ReturnSupplierPoDialog/)
  assert.match(VIEW, /const dirty = changedCount > 0/)
})
