// Owner 2026-12-26, «فيه مشكلة في طباعة المستخلص … مايجي لين اسوي REFRESH»: a print
// sheet's print effect must not tear down its `afterprint` listener and fallback
// when the effect re-runs (a cached logo's load event does that right after the
// print started). With the teardown `onDone` never came, the sheet stayed
// mounted, and the next print did nothing until the page was reloaded.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const SHEETS = [
  'src/components/supplierInvoices/SupplierStatementPrintSheet.tsx',
  'src/components/supplierInvoices/SupplierPaymentVoucherPrintSheet.tsx',
  'src/components/purchasing/SupplierPoPrintSheet.tsx',
  'src/components/sales/QuotationPrintSheet.tsx',
  'src/components/installments/InstallmentPrintSheet.tsx',
  'src/components/receivables/ReceivableStatementSheet.tsx',
  'src/components/receivables/AccountConfirmationSheet.tsx',
]

for (const file of SHEETS) {
  test(`${path.basename(file)}: the print effect keeps its afterprint listener`, () => {
    const source = fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
    const start = source.indexOf("window.addEventListener('afterprint', finish)")
    assert.ok(start > 0, 'the sheet listens for afterprint')
    const end = source.indexOf('\n  }, [', start)
    assert.ok(end > start, 'the print effect closes with its dependency list')
    const tail = source.slice(start, end)
    assert.match(tail, /window\.print\(\)/, 'the same effect prints')
    assert.doesNotMatch(
      tail,
      /return \(\) =>/,
      'no cleanup after the print started: finish() removes the listener and the fallback itself',
    )
    // finish() still removes both, and calls onDone once.
    const body = source.slice(source.lastIndexOf('const finish = () => {', start), start)
    assert.match(body, /removeEventListener\('afterprint', finish\)/)
    assert.match(body, /clearTimeout\(fallback\)/)
    assert.match(body, /doneRef\.current\(\)/)
  })
}

test('every sheet that prints through the browser is covered', () => {
  const root = path.join(__dirname, '..', 'src')
  const found = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.tsx?$/.test(entry.name) && fs.readFileSync(full, 'utf8').includes("addEventListener('afterprint'"))
        found.push(path.relative(path.join(__dirname, '..'), full).replace(/\\/g, '/'))
    }
  }
  walk(root)
  assert.deepEqual(found.sort(), [...SHEETS].sort())
})
