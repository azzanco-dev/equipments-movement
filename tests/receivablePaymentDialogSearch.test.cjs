// «تسجيل سداد» (owner 2026-12-27): «الفواتير خلي فيها بحث في السداد» and
// «لما اختار فاتورة وتظهر يطلع المربع شوي شوي». Static checks of the dialog
// and of the shared multi-select's opt-in search.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (file) => fs.readFileSync(path.join(__dirname, '..', file), 'utf8')
const MULTI = read('src/components/ui/MultiSelect.tsx')
const DIALOG = read('src/components/receivables/ReceivablePaymentDialog.tsx')

test('the multi-select search is opt-in and narrows the options the caller holds', () => {
  assert.match(MULTI, /searchable = false,/)
  assert.match(MULTI, /if \(!searchable \|\| words\.length === 0\) return options/)
  // every typed word must be found, in the label, a plain description or searchText
  assert.match(MULTI, /typeof option\.description === 'string' \? option\.description : ''/)
  assert.match(MULTI, /option\.searchText \?\? ''/)
  assert.match(MULTI, /return words\.every\(\(word\) => text\.includes\(word\)\)/)
  // the box only with the prop, 16 px on a phone, emptied on every opening
  assert.match(MULTI, /\{searchable && \(\s+<div className="relative shrink-0 border-b">/)
  assert.match(MULTI, /text-base outline-none md:text-sm/)
  assert.match(MULTI, /setDraft\(next && applyOnDone \? selected : null\)\s+setQuery\(''\)/)
  assert.match(MULTI, /\{visible\.length === 0 && \(\s+<li[^>]*>\s+\{t\('noResults'\)\}/)
  // the ticks are still written in the order of ALL the options, hidden ones kept
  assert.match(MULTI, /options\.map\(\(entry\) => entry\.value\)\.filter\(\(entry\) => next\.has\(entry\)\)/)
  assert.match(MULTI, /\{visible\.map\(\(option\) => \{/)
})

test('the payment dialog: the invoices are searched, and the shares sit in one box of a fixed height', () => {
  assert.match(DIALOG, /<MultiSelect\s+id=\{props\.id\}\s+className="w-64"\s+searchable/)
  // one box for every state, so a picked invoice does not move the centred dialog
  assert.equal((DIALOG.match(/className="h-64 overflow-auto rounded-lg border"/g) || []).length, 1)
  const box = DIALOG.slice(DIALOG.indexOf('className="h-64 overflow-auto rounded-lg border"'), DIALOG.indexOf('<dl className="grid grid-cols-3'))
  for (const part of ["t('loading')", "t('rcvErrItemsLoad')", "t('rcvNothingOpen')", '<table className="w-full text-[13px]">', "t('rcvPickInvoices')"])
    assert.ok(box.includes(part), part)
  assert.match(box, /<thead className="sticky top-0 z-\[1\] bg-surface text-xs text-muted">/)
  assert.doesNotMatch(DIALOG, /\) : null\}\s+<dl/)
})
