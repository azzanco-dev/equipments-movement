// The registration's expiry typed in Hijri (owner 2026-11-30, «اضف حقل الهجري
// فقط, وخليه يحوله لميلادي وياخذ الميلادي بدون مايخزن الهجري»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

function load(file) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, Intl, Date, Number, Math, String })
  return exports
}

const hijri = load('src/lib/hijriDate.ts')

test('Gregorian to Hijri and back is exact for every day of 1400-1500 AH', () => {
  let checked = 0
  for (let ms = Date.UTC(1979, 10, 21); ms <= Date.UTC(2077, 9, 15); ms += 86_400_000) {
    const iso = new Date(ms).toISOString().slice(0, 10)
    const h = hijri.toHijri(iso)
    if (!h || h.year < 1400 || h.year > 1500) continue
    checked += 1
    assert.equal(hijri.fromHijri(h.year, h.month, h.day), iso, `${iso} ${JSON.stringify(h)}`)
  }
  assert.ok(checked > 35000)
})

test('known days and a day that does not exist', () => {
  assert.equal(hijri.fromHijri(1448, 6, 20), '2026-11-30')
  assert.equal(JSON.stringify(hijri.toHijri('2026-11-30')), '{"year":1448,"month":6,"day":20}')
  assert.equal(hijri.toHijri('not a date'), null)
  let refused = 0
  for (let m = 1; m <= 12; m += 1) if (hijri.fromHijri(1448, m, 30) === null) refused += 1
  assert.ok(refused >= 4 && refused <= 8)
  assert.equal(hijri.fromHijri(1448, 13, 1), null)
  assert.equal(hijri.fromHijri(1399, 1, 1), null)
})

test('the field: only for «استمارة», only the Gregorian day leaves it, nothing Hijri is stored', () => {
  const fields = read('src/components/equipmentDocuments/EquipmentDocumentDateFields.tsx')
  assert.match(fields, /hijriExpiry \? \(\s*<HijriDateInput/)
  assert.match(
    read('src/components/equipmentDocuments/UploadEquipmentDocumentDialog.tsx'),
    /hijriExpiry=\{registration && variant === 'istimara'\}/,
  )
  assert.match(
    read('src/components/equipmentDocuments/EquipmentDocumentDialogs.tsx'),
    /hijriExpiry=\{document\.variant === 'istimara'\}/,
  )
  const input = read('src/components/equipmentDocuments/HijriDateInput.tsx')
  assert.match(input, /onChange\(gregorianOf\(d, m, y\) \?\? ''\)/)
  const tr = read('src/i18n/translations.ts')
  const block = tr.slice(tr.indexOf('// hijri-expiry (2026-11-30)'), tr.indexOf('// hijri-expiry — end'))
  for (const line of block.split('\n')) assert.doesNotMatch(line, /[أإآ]/, line)
})
// Owner 2026-11-30: «البطاقة الجمركية مالها تاريخ انتهاء, فخليه اختياري» (0221).
test('the customs card has an optional expiry, in the database and in both windows', () => {
  const sql = read('supabase/migrations/20261130100000_0221_customs_card_optional_expiry.sql')
  assert.match(
    sql,
    /IF v_type\.expiry = 'required' AND NEW\.expires_on IS NULL\s+AND NOT \(v_type\.key = 'registration' AND NEW\.variant = 'customs_card'\) THEN/,
  )
  assert.match(sql, /RAISE EXCEPTION 'equipment_document_path_invalid'/)
  const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort()
  assert.match(files[files.indexOf('20261130100000_0221_customs_card_optional_expiry.sql') - 1], /_0220_/)
  const lib = read('src/lib/equipmentDocuments.ts')
  assert.match(lib, /expiry === 'required' && variant === 'customs_card' \? 'optional' : expiry/)
  assert.match(
    read('src/components/equipmentDocuments/UploadEquipmentDocumentDialog.tsx'),
    /const expiry = documentExpiryFor\(typeExpiry, registration \? variant : null\)/,
  )
  assert.match(
    read('src/components/equipmentDocuments/EquipmentDocumentDialogs.tsx'),
    /const expiry = documentExpiryFor\(typeExpiry, document\.variant\)/,
  )
})
