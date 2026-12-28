// The company letterhead («قالب 1», Figma 668:21224, approved 2026-12-27): a
// shared print part with its values in one place. Only «مصادقة حساب» uses it
// for now; the other sheets stay on their own header and footer.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

test('the letterhead values live in one place', () => {
  const lib = read('src/lib/letterhead.ts')
  for (const value of [
    "commercialRegister: '1010190305'",
    "phone: '+966 53 331 5222'",
    "email: 'info@azzanco.com'",
    "website: 'www.azzanco.com'",
    "shortAddress: 'REFA8064'",
  ])
    assert.ok(lib.includes(value), value)
  // The owner took the VAT number and the unified national number off it.
  const values = lib.slice(lib.indexOf('export const LETTERHEAD = {'), lib.indexOf('} as const'))
  assert.doesNotMatch(values, /vat|unified|310524041500003|7002399579/i)
  // The footer bar, left to right: phone, email, website, short address.
  const keys = [...lib.matchAll(/\{ key: '(\w+)', value: LETTERHEAD\.\1 \}/g)].map((m) => m[1])
  assert.deepEqual(keys, ['phone', 'email', 'website', 'shortAddress'])
})

test('the letterhead part takes its colours from the tokens', () => {
  const part = read('src/components/print/Letterhead.tsx')
  assert.doesNotMatch(part, /#[0-9a-fA-F]{3,8}\b/, 'no raw hex')
  assert.match(part, /bg-\[var\(--brand-charcoal\)\]/)
  assert.match(part, /bg-\[var\(--brand-amber\)\]/)
  // Its values come from the lib only.
  for (const value of ['1010190305', 'info@azzanco.com', 'REFA8064', '+966'])
    assert.ok(!part.includes(value), value)
  assert.match(part, /LETTERHEAD\.commercialRegister/)
  assert.match(part, /LETTERHEAD_CONTACTS\.map/)
  // The title is optional and centred; the page has no margin.
  assert.match(part, /title\?: \{ ar: string; en: string \}/)
  assert.match(part, /\{title && \(/)
  assert.match(part, /@page \{ size: A4 portrait; margin: 0; \}/)
})

test('only the account confirmation sheet uses the letterhead for now', () => {
  const users = []
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.tsx?$/.test(entry.name) && fs.readFileSync(full, 'utf8').includes("from '@/components/print/Letterhead'"))
        users.push(path.relative(ROOT, full).replace(/\\/g, '/'))
    }
  }
  walk(path.join(ROOT, 'src'))
  assert.deepEqual(users, ['src/components/receivables/AccountConfirmationSheet.tsx'])
})
