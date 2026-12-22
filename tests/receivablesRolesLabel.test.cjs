const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// 0276 added the permission group `receivables`; the roles page titles a
// group through PERMISSION_GROUP_LABEL_KEYS, else it shows the raw key.

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

test('the roles page titles the receivables group «مديونيات العملاء»', () => {
  assert.match(read('src/lib/rolesAdmin.ts'), /receivables: 'permissionGroupReceivables'/)
  const translations = read('src/i18n/translations.ts')
  assert.ok(translations.includes("permissionGroupReceivables: 'مديونيات العملاء'"))
  assert.ok(translations.includes("permissionGroupReceivables: 'Receivables'"))
})
