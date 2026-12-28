// The site's brand (owner 2026-12-28, Takween's logo): NEXT_PUBLIC_SITE_BRAND
// picks the logo of the header, the sign-in page, the print page and the tab
// icon; unset (our site) it is the Al-Azani logo as before.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
function load(name) {
  const code = ts.transpileModule(read('src', 'lib', `${name}.ts`), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(code, { exports, Object })
  return exports
}
const brand = load('siteBrand')

test('unset, empty or unknown is our own brand', () => {
  for (const raw of [undefined, null, '', '  ', 'nonsense', 'toString', '__proto__'])
    assert.equal(brand.siteBrand(raw).key, 'azzanco', String(raw))
  assert.equal(brand.siteBrand(undefined).logoFull, '/azzanco-logo-full.png')
  assert.equal(brand.siteBrand(undefined).logoMark, '/azzanco-logo.png')
})

test('takween, any case and spacing, is Takween with its files in public', () => {
  const takween = brand.siteBrand(' Takween ')
  assert.equal(takween.key, 'takween')
  for (const b of Object.values(brand.SITE_BRANDS))
    for (const file of [b.logoFull, b.logoMark])
      assert.ok(fs.existsSync(path.join(ROOT, 'public', file)), file)
})

test('the setting is read once and written out for the build', () => {
  assert.match(
    read('src', 'lib', 'currentSiteBrand.ts'),
    /siteBrand\(process\.env\.NEXT_PUBLIC_SITE_BRAND\)/,
  )
})

test('every screen logo goes through the brand', () => {
  const layout = read('src', 'components', 'Layout.tsx')
  assert.match(layout, /src=\{SITE_BRAND\.logoFull\}\s*alt=\{SITE_BRAND\.logoAlt\[lang\]\}/)
  assert.match(layout, /src=\{SITE_BRAND\.logoMark\}/)
  assert.match(read('src', 'screens', 'AuthScreen.tsx'), /src=\{SITE_BRAND\.logoMark\}/)
  assert.match(read('src', 'screens', 'PrintExport.tsx'), /src=\{SITE_BRAND\.logoMark\}/)
  const appLayout = read('app', 'layout.tsx')
  for (const icon of ['icon', 'shortcut', 'apple'])
    assert.match(appLayout, new RegExp(`${icon}: SITE_BRAND\\.logoMark`))
  for (const source of [layout, read('src', 'screens', 'AuthScreen.tsx'), read('src', 'screens', 'PrintExport.tsx'), appLayout])
    assert.doesNotMatch(source, /azzanco-logo/)
})
