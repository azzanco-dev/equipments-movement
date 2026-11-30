// 0221: the customs card has an optional expiry (owner 2026-11-30). The Hijri
// input of the istimara was built and cancelled the same day («خلاص الغ
// التاريخ الهجري, ورجعه زي ماكان»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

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

test('no Hijri date is left (cancelled)', () => {
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/lib/hijriDate.ts')))
  assert.ok(!fs.existsSync(path.join(ROOT, 'src/components/equipmentDocuments/HijriDateInput.tsx')))
  assert.doesNotMatch(read('src/components/equipmentDocuments/EquipmentDocumentDateFields.tsx'), /hijri/i)
  assert.doesNotMatch(read('src/i18n/translations.ts'), /hijri-expiry/)
})
