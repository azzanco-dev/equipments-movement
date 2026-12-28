// «توزيع الصور» (owner 2026-12-28): several photos dropped over the unit's
// «الصور» tab, or picked together, each given its slot, then uploaded. The
// pure rules, and static checks of the screen; nothing is uploaded here.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')

function load(file, modules = {}) {
  const out = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(out, {
    exports,
    require(request) {
      if (request in modules) return modules[request]
      throw new Error(`Unexpected runtime import: ${request}`)
    },
  })
  return exports
}
const photos = load('src/lib/equipmentPhotos.ts')
const lib = load('src/lib/equipmentPhotoDistribution.ts', { '@/lib/equipmentPhotos': photos })

const file = (over = {}) => ({ type: 'image/jpeg', size: 1000, ...over })
const kinds = (rows) => Array.from(rows, (row) => row.kind)
const counts = (rows) => ({ ...lib.distributionCounts(rows) })

test('every row starts on «صور اخرى»; a refused file carries its reason and is not counted', () => {
  const rows = lib.distributionRows([
    file(),
    file({ type: 'application/pdf' }),
    file({ size: 10 * 1024 * 1024 + 1 }),
  ])
  assert.deepEqual(kinds(rows), [null, null, null])
  assert.deepEqual(
    Array.from(rows, (row) => row.fileError),
    [null, 'eqPhotoErrType', 'eqPhotoErrTooLarge'],
  )
  assert.equal(new Set(Array.from(rows, (row) => row.key)).size, 3)
  assert.deepEqual(counts(rows), { total: 1, named: 0, others: 1, done: 0 })
  assert.equal(lib.validRows(rows).length, 1)
})

test('choosing a slot of another row moves it; «صور اخرى» is shared', () => {
  let rows = lib.distributionRows([file(), file(), file()])
  rows = lib.chooseSlot(rows, rows[0].key, 'front')
  rows = lib.chooseSlot(rows, rows[1].key, 'right')
  assert.deepEqual(kinds(rows), ['front', 'right', null])
  rows = lib.chooseSlot(rows, rows[2].key, 'front')
  assert.deepEqual(kinds(rows), [null, 'right', 'front'])
  rows = lib.chooseSlot(rows, rows[1].key, null)
  assert.deepEqual(kinds(rows), [null, null, 'front'])
  assert.deepEqual(counts(rows), { total: 3, named: 1, others: 2, done: 0 })
})

test('removing a row leaves the others and their keys', () => {
  const rows = lib.distributionRows([file(), file(), file()])
  const left = lib.removeRow(rows, rows[1].key)
  assert.deepEqual(
    Array.from(left, (row) => row.key),
    [rows[0].key, rows[2].key],
  )
})

test('the upload waits until «صور اخرى» has room, and needs a valid row', () => {
  let rows = lib.distributionRows([file(), file(), file()])
  assert.equal(lib.othersOverLimit(rows, 3), false)
  assert.equal(lib.canUploadRows(rows, 3), true)
  assert.equal(lib.othersOverLimit(rows, 2), true)
  assert.equal(lib.canUploadRows(rows, 2), false)
  rows = lib.chooseSlot(rows, rows[0].key, 'back')
  assert.equal(lib.canUploadRows(rows, 2), true)
  assert.equal(lib.canUploadRows(rows, 0), false)
  assert.equal(lib.canUploadRows([], 5), false)
  assert.equal(lib.canUploadRows(lib.distributionRows([file({ type: '' })]), 5), false)
})

test('only a drag of files from the computer counts', () => {
  assert.equal(lib.isComputerFileDrag(['Files']), true)
  assert.equal(lib.isComputerFileDrag(['text/plain']), false)
  assert.equal(lib.isComputerFileDrag(['text/uri-list', 'text/html', 'Files']), false)
})

test('the tab wires the drop zone and the dialog, for whoever manages photos', () => {
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  assert.match(
    tab,
    /<PhotosDropZone\s+enabled=\{canManage && read\.status === 'ready'\}\s+onFiles=\{setBatch\}/,
  )
  assert.match(tab, /onSeveral=\{setBatch\}/)
  assert.match(tab, /<DistributePhotosDialog\s+files=\{batch\}/)
  assert.match(tab, /othersLeft=\{left\}/)
  // the dialogs sit outside the zone: React would bubble their drops into it
  assert.ok(tab.indexOf('</PhotosDropZone>') < tab.indexOf('<UploadEquipmentPhotosDialog\n'))
  const zone = read('src/components/equipmentPhotos/PhotosDropZone.tsx')
  for (const name of ['onDragEnter', 'onDragOver', 'onDragLeave', 'onDrop'])
    assert.ok(zone.includes(`${name}={`), name)
  assert.match(zone, /pointer-events-none absolute inset-0/)
})

test('several photos picked from «رفع صور» go to the new dialog, one stays', () => {
  const upload = read('src/components/equipmentPhotos/UploadEquipmentPhotosDialog.tsx')
  assert.match(upload, /if \(all\.length > 1 \|\| left === 0\) \{\s+close\(\)\s+onSeveral\(all\)\s+return/)
  // «رفع صور» is open while any place is free, also with «صور اخرى» full
  // (owner 2026-12-28, «افتح زر رفع صور على الجوال»).
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  assert.match(tab, /const roomAnywhere = left > 0 \|\| filled < EQUIPMENT_PHOTO_KINDS\.length/)
  assert.match(tab, /disabled=\{!roomAnywhere\}/)
  assert.doesNotMatch(tab, /disabled=\{left === 0\}/)
})

test('the dialog: a taken slot disabled, no hint line under any option, each row with its kind', () => {
  const dialog = read('src/components/equipmentPhotos/DistributePhotosDialog.tsx')
  assert.match(dialog, /disabled: taken\.has\(kind\)/)
  assert.doesNotMatch(dialog, /فيها صورة|مختارة لصورة ثانية|eqPhotoNameTaken/)
  const options = dialog.slice(dialog.indexOf('const options = ['), dialog.indexOf('/** Uploads the rows'))
  assert.doesNotMatch(options, /description/)
  assert.ok(!read('src/i18n/translations.ts').includes('مختارة لصورة ثانية'))
  assert.match(dialog, /uploadEquipmentPhoto\(equipmentId, row\.file, row\.kind\)/)
  assert.match(dialog, /if \(!next && !busy\) onClose\(\)/)
  assert.match(dialog, /URL\.revokeObjectURL\(next\)/)
  assert.match(dialog, /object-contain/)
  for (const name of ['DistributePhotosDialog', 'PhotosDropZone'])
    assert.doesNotMatch(
      read(`src/components/equipmentPhotos/${name}.tsx`),
      /\b(bg|text|border)-(gray|red|green|amber|emerald|slate|blue)-\d|#[0-9a-f]{6}\b|tracking-/i,
      name,
    )
})

test('the new keys exist once in each language', () => {
  const tr = read('src/i18n/translations.ts')
  for (const key of [
    'eqPhotoDropHere',
    'eqPhotoDropHint',
    'eqPhotoDistTitle',
    'eqPhotoDistDesc',
    'eqPhotoDistCount',
    'eqPhotoDistRoom',
    'eqPhotoDistFull',
    'eqPhotoDistSlotAria',
    'eqPhotoDistResult',
    'eqPhotoDistClose',
  ])
    assert.equal(tr.split(`    ${key}: '`).length - 1, 2, key)
})
