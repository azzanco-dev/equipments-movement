// A second site's colours (owner 2026-12-28, «لا خليك عالكحلي»): the navy of
// Takween's logo takes the place of our black, through one block of
// src/index.css that the site's brand switches on. Our site is unchanged.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const css = read('src', 'index.css')

function block(selector) {
  const start = css.indexOf(selector + ' {')
  assert.notEqual(start, -1, selector)
  return css.slice(start, css.indexOf('}', start))
}

test('the page root carries the site brand', () => {
  const layout = read('app', 'layout.tsx')
  assert.match(layout, /data-brand=\{SITE_BRAND\.key\}/)
  // Our own key has no block: nothing changes on our site.
  assert.doesNotMatch(css, /\[data-brand='azzanco'\]/)
})

test('the navy replaces the black in the brand tokens only', () => {
  const light = block("[data-brand='takween']")
  assert.match(light, /--primary: #31314d;/)
  assert.match(light, /--primary-contrast: #ffffff;/)
  assert.match(light, /--ring: #31314d;/)
  // The functional colours are not part of a brand.
  for (const token of ['success', 'warning', 'danger', 'info', 'entry', 'exit', 'bg', 'border', 'surface'])
    assert.doesNotMatch(light, new RegExp(`--${token}(-soft)?:`), token)
  // The gold is never the primary (tried and refused the same day).
  assert.doesNotMatch(light, /--primary(-hover)?: #caaa69/)
})

test('dark mode gets a readable primary back', () => {
  const dark = block(".dark [data-brand='takween']")
  assert.match(dark, /--primary: #f5f5f5;/)
  assert.match(dark, /--primary-contrast: #0a0a0a;/)
  assert.ok(
    css.indexOf(".dark[data-brand='takween']") > css.indexOf("[data-brand='takween'] {"),
    'the dark block follows the light one',
  )
})

test('/ui-kit shows it beside ours', () => {
  const show = read('src', 'screens', 'ui-kit', 'TakweenBrandShowcase.tsx')
  assert.match(show, /<div data-brand="takween">/)
  assert.match(read('src', 'screens', 'UiKit.tsx'), /id: 'takween-brand'/)
})
