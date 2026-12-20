// The supplier dues export count (owner 2026-12-20, «يطلع تعذر حساب عدد
// السجلات»): a head-only RPC is a HEAD request whose null arguments reach
// PostgREST as the text «null» (400). The count is a POST with one row.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const data = fs.readFileSync(path.join(__dirname, '..', 'src/lib/supplierInvoicesData.ts'), 'utf8')

test('the export count does not call the reader head-only', () => {
  const body = data.slice(data.indexOf('export async function countSupplierDues'), data.indexOf('export async function fetchSupplierDuesExportPage'))
  assert.ok(body.length > 0)
  assert.doesNotMatch(body.replace(/\/\/.*$/gm, ''), /head: true/)
  assert.match(body, /duesQuery\(request, \{ count: 'exact' \}\)\.select\('row_id'\)\.limit\(1\)/)
})

test('no supplier dues call sends head: true', () => {
  assert.doesNotMatch(data.replace(/\/\/.*$/gm, ''), /\{ count: 'exact', head: true \}/)
})
