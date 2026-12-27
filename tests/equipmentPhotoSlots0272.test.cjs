// 0272: named photo slots on a unit (owner 2026-12-21: «نبغى اضافة اسماء
// للصور», «الثمان صور غير الزامية, ونعم صورة وحدة لكل بند, و5 صور اضافية كحد
// اقصى», «من الامام الاساسية», «الصورة كحد اقصى 10 ميقا»). Static checks of
// the migration and the pure rules; no database is reached.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const FILE = '20261221190000_0272_equipment_photo_slots.sql'
const SQL = read(`supabase/migrations/${FILE}`)
const code = (sql) => sql.split('\n').filter((l) => !/^\s*--/.test(l)).join('\n')
const CODE = code(SQL)
const fn = (name) => {
  const at = CODE.indexOf(`CREATE OR REPLACE FUNCTION public.${name}(`)
  assert.ok(at >= 0, name)
  return CODE.slice(at, CODE.indexOf('$$;', CODE.indexOf('AS $$', at)) + 3)
}
const KINDS = ['right', 'left', 'front', 'back', 'plate', 'chassis', 'dashboard', 'hour_meter']
// 0301 (owner 2026-12-27): a ninth slot after the two plates.
const LIB_KINDS = ['right', 'left', 'front', 'back', 'plate', 'chassis', 'chassis_frame', 'dashboard', 'hour_meter']

test('0272 sorts right after 0271', () => {
  const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort()
  const at = files.indexOf(FILE)
  assert.ok(at > 0)
  assert.match(files[at - 1], /_0271_/)
})

test('the kind: nullable, no default, eight values, one of a kind a unit', () => {
  assert.match(CODE, /ADD COLUMN IF NOT EXISTS photo_kind text;/)
  assert.doesNotMatch(CODE, /photo_kind text[^;]*DEFAULT/)
  assert.match(CODE, new RegExp(`photo_kind IN \\(\\s*${KINDS.map((k) => `'${k}'`).join(', ')}\\s*\\)`))
  assert.match(CODE, /CREATE UNIQUE INDEX IF NOT EXISTS equipment_photos_one_kind\s+ON public\.equipment_photos \(equipment_id, photo_kind\)\s+WHERE photo_kind IS NOT NULL;/)
  // no stored row is written: nothing updates or deletes photos or units at the top level
  const top = CODE.replace(/AS \$\$[\s\S]*?\$\$;/g, '')
  assert.doesNotMatch(top, /UPDATE public\.equipment_photos|UPDATE public\.equipment\b|DELETE FROM/)
  assert.match(top, /UPDATE storage\.buckets\s+SET file_size_limit = 10485760\s+WHERE id = 'equipment-photos';/)
})

test('10 MB a photo: the bucket and the row check', () => {
  assert.match(CODE, /CHECK \(size_bytes > 0 AND size_bytes <= 10485760\)/)
  assert.match(CODE, /<> 10485760 THEN\s+RAISE EXCEPTION '0272: the bucket limit is not 10 MB'/)
})

test('the row trigger: 5 unnamed under the unit lock, one of a kind, the front photo the cover', () => {
  const body = fn('enforce_equipment_photo_row')
  assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  // the insert locks the unit before counting
  const insert = body.slice(body.indexOf('SELECT e.code INTO v_code'))
  assert.ok(insert.indexOf('FOR UPDATE') < insert.indexOf('v_unnamed >= 5'))
  assert.match(insert, /p\.photo_kind IS NULL;\s+IF v_unnamed >= 5 THEN\s+RAISE EXCEPTION 'equipment_photo_limit'/)
  assert.doesNotMatch(body, />= 10\b/)
  assert.match(insert, /RAISE EXCEPTION 'equipment_photo_kind_taken'/)
  assert.match(insert, /IF NEW\.photo_kind = 'front' THEN[\s\S]*?SET is_cover = false[\s\S]*?NEW\.is_cover := true;\s+ELSE[\s\S]*?NEW\.is_cover := v_count = 0;/)
  // an update: identity locked, a lost name counts against the 5, the guard on the cover
  const upd = body.slice(0, body.indexOf('SELECT e.code INTO v_code'))
  assert.match(upd, /equipment_photo_identity_locked/)
  assert.match(upd, /IF NEW\.photo_kind IS DISTINCT FROM OLD\.photo_kind THEN\s+PERFORM 1 FROM public\.equipment e WHERE e\.id = NEW\.equipment_id FOR UPDATE;/)
  assert.match(upd, /AND p\.id <> NEW\.id;\s+IF v_unnamed >= 5 THEN\s+RAISE EXCEPTION 'equipment_photo_limit'/)
  assert.match(upd, /IF NEW\.is_cover AND NOT OLD\.is_cover\s+AND NEW\.photo_kind IS DISTINCT FROM 'front'[\s\S]*?RAISE EXCEPTION 'equipment_photo_cover_front'/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.enforce_equipment_photo_row\(\) FROM PUBLIC, anon, authenticated;/)
})

test('deleting the cover: a front photo left first, else the oldest (0219)', () => {
  const body = fn('reassign_equipment_photo_cover')
  assert.match(body, /ORDER BY \(x\.photo_kind = 'front'\) DESC NULLS LAST, x\.created_at, x\.id/)
})

test('naming and replacing: the key, the unit lock, grants, the old cover call unchanged', () => {
  for (const name of ['set_equipment_photo_kind', 'replace_equipment_photo']) {
    const body = fn(name)
    assert.match(body, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
    assert.match(body, /NOT public\.has_permission\('equipment\.photos\.manage'\) THEN\s+RAISE EXCEPTION 'equipment_photos_manage_required' USING ERRCODE = '42501'/)
    assert.match(body, /PERFORM 1 FROM public\.equipment e WHERE e\.id = v_equipment FOR UPDATE;/)
  }
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.set_equipment_photo_kind\(uuid, text\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.set_equipment_photo_kind\(uuid, text\) TO authenticated;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.replace_equipment_photo\(uuid, text, text, text, integer\) FROM PUBLIC, anon;\s+GRANT EXECUTE ON FUNCTION public\.replace_equipment_photo\(uuid, text, text, text, integer\) TO authenticated;/)
  const replace = fn('replace_equipment_photo')
  // the old row goes under the lock, named only, then the new one takes its kind
  assert.ok(replace.indexOf('FOR UPDATE') < replace.indexOf('DELETE FROM public.equipment_photos'))
  assert.match(replace, /WHERE p\.id = p_photo_id AND p\.photo_kind IS NOT NULL\s+RETURNING p\.photo_kind, p\.is_cover INTO v_kind, v_was_cover;/)
  assert.match(replace, /p_mime_type, p_size_bytes, v_kind\s+\)/)
  // the old screen's calls are not redefined: same insert, same cover function
  assert.doesNotMatch(CODE, /FUNCTION public\.set_equipment_photo_cover/)
  assert.doesNotMatch(CODE, /CREATE POLICY|DROP POLICY|INSERT INTO public\.permissions/)
})

test('the header carries the owner, the rollout under the old screen and the rehearsal', () => {
  assert.ok(SQL.includes('الثمان صور غير'))
  assert.ok(SQL.includes('«من الامام\n-- الاساسية»') || SQL.includes('من الامام'))
  assert.ok(SQL.includes('الصورة كحد اقصى 10 ميقا'))
  assert.match(SQL, /-- Rollout/)
  assert.match(SQL, /the 6th unnamed photo of a\n--\s+unit is refused with equipment_photo_limit/)
  assert.match(SQL, /-- Rehearsal/)
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /NOTIFY pgrst, 'reload schema';$/)
})

// ------------------------------------------------------------------ library
function loadLib() {
  const out = ts.transpileModule(read('src/lib/equipmentPhotos.ts'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  }).outputText
  const module = { exports: {} }
  vm.runInNewContext(out, { module, exports: module.exports, require })
  return module.exports
}
const lib = loadLib()

test('the library: the nine kinds in his order, 5 unnamed, 10 MB', () => {
  assert.deepEqual([...lib.EQUIPMENT_PHOTO_KINDS], LIB_KINDS)
  assert.equal(lib.EQUIPMENT_FRONT_KIND, 'front')
  assert.equal(lib.EQUIPMENT_PHOTO_LIMIT, 5)
  assert.equal(lib.EQUIPMENT_PHOTO_MAX_BYTES, 10 * 1024 * 1024)
  assert.equal(lib.equipmentPhotoFileError({ type: 'image/jpeg', size: 10 * 1024 * 1024 }), null)
  assert.equal(lib.equipmentPhotoFileError({ type: 'image/jpeg', size: 10 * 1024 * 1024 + 1 }), 'eqPhotoErrTooLarge')
  assert.equal(lib.photosLeft(3), 2)
  assert.equal(lib.photosLeft(7), 0)
  assert.match(lib.EQUIPMENT_PHOTO_SELECT, /,photo_kind,/)
})

test('splitting: one photo a slot, the rest under «صور اخرى»', () => {
  const p = (id, kind, cover = false, at = '2026-12-01T00:00:00Z') => ({ id, photo_kind: kind, is_cover: cover, created_at: at })
  const { slots, others } = lib.splitEquipmentPhotos([
    p('a', null, true, '2026-10-01T00:00:00Z'),
    p('b', 'front'),
    p('c', null, false, '2026-11-01T00:00:00Z'),
    p('d', 'mystery'),
  ])
  assert.equal(slots.front.id, 'b')
  assert.equal(slots.right, null)
  assert.deepEqual(Object.keys(slots), LIB_KINDS)
  // the cover first, then the newest; an unknown kind is kept with the others
  assert.deepEqual(JSON.parse(JSON.stringify(others.map((x) => x.id))), ['a', 'd', 'c'])
})

test('the tokens map to messages, the kind token before invalid_photo', () => {
  const key = (message) => lib.equipmentPhotoErrorKey({ message })
  assert.equal(key('equipment_photo_kind_taken'), 'eqPhotoErrKindTaken')
  assert.equal(key('duplicate key value violates unique constraint "equipment_photos_one_kind"'), 'eqPhotoErrKindTaken')
  assert.equal(key('equipment_photo_cover_front'), 'eqPhotoErrCoverFront')
  assert.equal(key('invalid_photo_kind'), 'eqPhotoErrSave')
  assert.equal(key('invalid_photo'), 'eqPhotoErrGone')
  assert.equal(key('equipment_photo_limit'), 'eqPhotoErrLimit')
})

test('the data layer: replace swaps rows before the old file goes; a slot upload sends its kind', () => {
  const data = read('src/lib/equipmentPhotosData.ts')
  const replace = data.slice(data.indexOf('export async function replaceEquipmentPhoto'))
  const rpc = replace.indexOf("rpc('replace_equipment_photo'")
  assert.ok(replace.indexOf('putPhotoFile(') < rpc)
  // a refused swap removes the NEW file; the old file goes only after success
  assert.match(replace, /if \(error\) \{\s+await removeObject\(path\)\s+throw/)
  assert.ok(replace.indexOf('await removeObject(old.storage_path)') > replace.indexOf('if (error) {'))
  assert.match(data, /photo_kind: kind,/)
  assert.match(data, /rpc\('set_equipment_photo_kind', \{\s+p_photo_id: photoId,\s+p_kind: kind,/)
})

test('the translations of the slots: his nine names, no alif with hamza or madda', () => {
  const tr = read('src/i18n/translations.ts')
  const ar = tr.slice(tr.indexOf('// named photo slots (0272'), tr.indexOf('// equipment-photos — end'))
  for (const name of ['من اليمين', 'من اليسار', 'من الامام', 'من الخلف', 'بليتة المعدة', 'بليتة الغمارة', 'صورة الهيكل (الشاصي)', 'الطبلون', 'عداد ساعات التشغيل'])
    assert.ok(ar.includes(`'${name}'`), name)
  for (const line of ar.split('\n')) assert.doesNotMatch(line, /[أإآ]|يرجى|بنجاح/, line)
  assert.ok(tr.includes("eqPhotoSizeLimit: 'الحد 10 ميقا للصورة'"))
  assert.ok(tr.includes("eqPhotoErrTooLarge: 'اكبر من 10 ميقا'"))
})

// ------------------------------------------------------------------ screen
test('the tab: the slots in order with «N من 9», «صور اخرى» with the upload, no maximum written', () => {
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  assert.match(tab, /splitEquipmentPhotos\(photos\)/)
  assert.match(tab, /EQUIPMENT_PHOTO_KINDS\.map\(\(kind\) => \{/)
  assert.match(tab, /t\('eqPhotoSlotsCount'\)\.replace\('\{count\}', String\(filled\)\)/)
  assert.ok(read('src/i18n/translations.ts').includes("eqPhotoSlotsCount: '{count} من 9',"))
  assert.match(tab, /t\('eqPhotoCount'\)\.replace\('\{count\}', String\(others\.length\)\)/)
  assert.match(tab, /const left = photosLeft\(others\.length\)/)
  assert.doesNotMatch(tab, /من 5|eqPhotoOthersCount/)
  // the cover by hand only while no front photo exists, in the menu and the viewer
  assert.equal((tab.match(/!(photo|current)\.is_cover && !hasFront/g) || []).length, 2)
  // naming on «صور اخرى», replacing on a slot
  assert.match(tab, /canManage && !photo\.photo_kind && \(\s+<DropdownMenuItem icon=\{<Tag/)
  assert.match(tab, /canManage && photo\.photo_kind && \(\s+<DropdownMenuItem\s+icon=\{<RefreshCw/)
  // the notice only for a unit whose photos are all unnamed
  assert.match(tab, /const allOld = photos\.length > 0 && filled === 0/)
  assert.match(tab, /canManage && allOld && \(\s+<Notice tone="info"/)
})

test('the picker opens in the press itself; a failure stays in the slot', () => {
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  assert.match(tab, /picker\.current\.click\(\)/)
  // the replace confirmation opens the picker from its own button, not after an await
  const replace = tab.slice(tab.indexOf("{t('eqPhotoReplacePick')}") - 400, tab.indexOf("{t('eqPhotoReplacePick')}"))
  assert.match(replace, /openPicker\(\{ mode: 'replace', photo: replacing \}\)/)
  assert.doesNotMatch(replace, /await/)
  assert.match(tab, /setTile\(key, \{ status: 'error', messageKey \}\)/)
  assert.match(tab, /uploadEquipmentPhoto\(equipmentId, file, target\.kind\)/)
  assert.match(tab, /replaceEquipmentPhoto\(equipmentId, target\.photo, file\)/)
})

test('the tile: the photo filling it, an in-slot upload and error state, light tokens only', () => {
  const tile = read('src/components/equipmentPhotos/PhotoTile.tsx')
  // the photo fills its tile (owner 2026-12-21, «وخليه OBJECT COVER»)
  assert.match(tile, /className="h-full w-full object-cover"/)
  assert.doesNotMatch(tile, /object-contain/)
  // room for the tail of a final «ر» inside the clip («حرف الراء ماكول منه»)
  assert.match(tile, /className="truncate-safe pe-1 text-\[13px\] font-medium"/)
  assert.doesNotMatch(tile, /className="truncate /)
  assert.match(tile, /<Spinner size="md" \/>/)
  assert.match(tile, /role="alert"/)
  assert.match(tile, /t\('eqPhotoSlotPickAgain'\)/)
  assert.match(tile, /var\(--danger-soft\)/)
  for (const file of ['PhotoTile.tsx', 'EquipmentPhotosTab.tsx', 'NamePhotoDialog.tsx']) {
    const src = read(`src/components/equipmentPhotos/${file}`)
    assert.doesNotMatch(src, /\b(bg|text|border)-(gray|red|green|amber|emerald|slate|blue)-\d|#[0-9a-f]{6}\b/i, file)
  }
})

test('the naming dialog: his names, a taken slot disabled with «فيها صورة»', () => {
  const dialog = read('src/components/equipmentPhotos/NamePhotoDialog.tsx')
  assert.match(dialog, /EQUIPMENT_PHOTO_KINDS\.map\(\(value\) => \(\{/)
  assert.match(dialog, /description: taken\.has\(value\) \? t\('eqPhotoNameTaken'\) : undefined,\s+disabled: taken\.has\(value\),/)
})
