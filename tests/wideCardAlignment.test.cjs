// The wide card's alignment (owner 2026-12-06, «انتبه على المحاذاة»): the
// plate on ONE line on the code's start edge, the desktop place line that
// never wraps, the phone labels of one width, amounts with their unit on
// one line on a phone.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const read = (...parts) =>
  fs.readFileSync(path.join(__dirname, '..', ...parts), 'utf8')

const IDENTITY = read('src', 'components', 'sales', 'UnitIdentityCell.tsx')
const CARD = read('src', 'components', 'sales', 'UnitWideCard.tsx')
const OPS = read('src', 'components', 'sales', 'OperationsCardsList.tsx')
const RENTAL = read('src', 'components', 'sales', 'RentalUnitsList.tsx')

test('the plate reads on one line, LTR inside a bdi, no letter-spacing', () => {
  const plate = IDENTITY.slice(
    IDENTITY.indexOf('export function PlateOrChassis'),
    IDENTITY.indexOf('export function UnitIdentityCell'),
  )
  assert.match(plate, /whitespace-nowrap text-start text-xs text-muted/)
  assert.match(plate, /<bdi dir="ltr">\{text\}<\/bdi>/)
  assert.match(plate, /`\$\{parts\.digits\} \$\{parts\.letters\}`/)
  // The outer box keeps the page direction (its start edge is the code's).
  assert.doesNotMatch(plate, /<span[^>]*dir="ltr"/)
  assert.doesNotMatch(plate, /tracking-|uppercase/)
})

test('the identity lines share the start edge; the desktop place line never wraps', () => {
  // The code line also carries «ترقيم الشركة» (0227) after the code.
  assert.match(CARD, /<span className="inline-flex max-w-full items-center gap-1\.5 whitespace-nowrap text-start">\s+<bdi\s+dir="ltr"/)
  // The place and the supplier's name are never cut: they wrap in full.
  assert.match(CARD, /<span className="min-w-0 break-words text-start">\s+\{place \?\? '—'\}/)
  assert.match(CARD, /"hidden min-w-0 break-words text-start text-xs text-muted lg:inline"/)
  assert.doesNotMatch(CARD, /truncate-safe[^"]*"\s+title=\{(?:place|supplierName)/)
  // The visit group moves whole: badge and days never break apart.
  assert.match(CARD, /hidden shrink-0 items-center gap-x-1\.5 whitespace-nowrap lg:inline-flex/)
  // The widths given to the details column: identity 144 px, status 160 px.
  assert.match(CARD, /const IDENTITY_COLUMN = 'lg:w-\[9rem\] lg:shrink-0'/)
  for (const source of [OPS, RENTAL])
    assert.match(source, /const STATUS_COLUMN = 'min-\[1360px\]:w-40 min-\[1360px\]:shrink-0'/)
  assert.match(CARD, /export const UNIT_WIDE_CARDS_GAP = 'space-y-2\.5'/)
  assert.match(CARD, /export const UNIT_WIDE_CARD_LABEL =/)
  assert.match(CARD, /cn\('text-xs text-muted', UNIT_WIDE_CARD_LABEL\)/)
})

test('on a phone the labels share one width and amounts keep their unit beside them', () => {
  for (const [name, source] of [
    ['OperationsCardsList', OPS],
    ['RentalUnitsList', RENTAL],
  ]) {
    assert.match(source, /'text-xs text-muted lg:sr-only', UNIT_WIDE_CARD_LABEL/, name)
    assert.match(source, /className=\{UNIT_WIDE_CARDS_GAP\}/, name)
    assert.doesNotMatch(source, /justify-between gap-3 lg:min-w-0/, name)
  }
  assert.match(OPS, /inline-flex flex-nowrap items-baseline gap-x-1\.5 whitespace-nowrap lg:flex-col/)
})

test('logical utilities and tokens only in the wide-card files', () => {
  for (const [name, source] of [
    ['UnitIdentityCell', IDENTITY],
    ['UnitWideCard', CARD],
    ['OperationsCardsList', OPS],
    ['RentalUnitsList', RENTAL],
  ]) {
    assert.doesNotMatch(source, /\b(?:ml|mr|pl|pr|left|right)-\d|text-(?:left|right)\b/, name)
    assert.doesNotMatch(source, /#[0-9a-fA-F]{6}\b|\b(?:bg|text|border)-(?:gray|zinc|slate|emerald|green|amber|red|blue)-\d/, name)
    assert.doesNotMatch(source, /tracking-/, name)
  }
})
