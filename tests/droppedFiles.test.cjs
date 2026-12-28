// A dropped FOLDER gives its photos (owner 2026-12-28, «اقدر ارفع مجلد من
// ويندوز وهو يستخرج الصور؟», «اضفها»): `src/lib/droppedFiles.ts`.
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8').replace(/\r\n/g, '\n')

function load() {
  const out = ts.transpileModule(read('src/lib/droppedFiles.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const exports = {}
  vm.runInNewContext(out, { exports, Promise })
  return exports
}

const { collectDroppedFiles } = load()

const file = (name, type = 'image/jpeg') => ({ name, type })
const fileEntry = (f) => ({ isFile: true, isDirectory: false, name: f.name, file: (done) => done(f) })
// The reader hands its children out two at a time, then an empty batch.
const dirEntry = (name, children) => ({
  isFile: false,
  isDirectory: true,
  name,
  createReader() {
    let at = 0
    return {
      readEntries(done) {
        const batch = children.slice(at, at + 2)
        at += 2
        done(batch)
      },
    }
  },
})
const isPhoto = (f) => /^image\/(jpeg|png|webp)$/.test(f.type)
const names = (files) => Array.from(files, (f) => f.name)

test('a folder gives its photos, sub-folders included, and leaves the rest out', async () => {
  const folder = dirEntry('unit photos', [
    fileEntry(file('10.jpg')),
    fileEntry(file('2.jpg')),
    fileEntry(file('notes.pdf', 'application/pdf')),
    dirEntry('inside', [fileEntry(file('b.png', 'image/png')), fileEntry(file('Thumbs.db', ''))]),
    fileEntry(file('1.webp', 'image/webp')),
  ])
  const files = await collectDroppedFiles([folder], [], isPhoto)
  // Sorted by name (2 before 10), the folder's own photos before its sub-folder's.
  assert.deepEqual(names(files), ['1.webp', '2.jpg', '10.jpg', 'b.png'])
})

test('a file dropped on its own is passed on even when it is not a photo', async () => {
  const pdf = file('notes.pdf', 'application/pdf')
  const files = await collectDroppedFiles([fileEntry(file('a.jpg')), fileEntry(pdf)], [], isPhoto)
  assert.deepEqual(names(files), ['a.jpg', 'notes.pdf'])
})

test('files and folders together keep the order dropped', async () => {
  const files = await collectDroppedFiles(
    [fileEntry(file('z.jpg')), dirEntry('d', [fileEntry(file('a.jpg'))])],
    [],
    isPhoto,
  )
  assert.deepEqual(names(files), ['z.jpg', 'a.jpg'])
})

test('without entries the plain files are the answer', async () => {
  const loose = [file('a.jpg'), file('b.jpg')]
  assert.deepEqual(names(await collectDroppedFiles([null, null], loose, isPhoto)), ['a.jpg', 'b.jpg'])
  assert.deepEqual(names(await collectDroppedFiles([], loose, isPhoto)), ['a.jpg', 'b.jpg'])
})

test('an empty folder and an unreadable entry give nothing, without throwing', async () => {
  const broken = { isFile: true, isDirectory: false, name: 'x', file: (_done, fail) => fail(new Error('x')) }
  const noReader = { isFile: false, isDirectory: true, name: 'y' }
  assert.deepEqual(names(await collectDroppedFiles([dirEntry('empty', [])], [], isPhoto)), [])
  assert.deepEqual(names(await collectDroppedFiles([broken, noReader], [], isPhoto)), [])
})

test('the drop zone asks for the entries inside the event and reports an empty drop', () => {
  const zone = read('src/components/equipmentPhotos/PhotosDropZone.tsx')
  const drop = zone.slice(zone.indexOf('onDrop={'), zone.indexOf('{children}'))
  assert.ok(drop.indexOf('item.webkitGetAsEntry()') < drop.indexOf('collectDroppedFiles<File>('))
  assert.match(drop, /isEquipmentPhotoMime\(file\.type\)/)
  assert.match(drop.replace(/\s+/g, ' '), /if \(files\.length > 0\) onFiles\(files\) else onEmpty\?\.\(\)/)
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  assert.match(tab, /onEmpty=\{\(\) => toast\(\{ title: t\('eqPhotoDropNoPhotos'\), tone: 'warning' \}\)\}/)
  const tr = read('src/i18n/translations.ts')
  const lines = tr.match(/^\s+eqPhotoDropNoPhotos: .*$/gm) || []
  assert.equal(lines.length, 2)
  for (const line of lines) assert.doesNotMatch(line, /[أإآ]/)
})
