// 0219: equipment photos (owner 2026-11-29, «نبغى الصور تنرفع, صور المعدات»,
// «في صفحة المعدة فقط», Figma approved «اعتمد»).
const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

const ROOT = path.join(__dirname, '..')
const read = (file) => fs.readFileSync(path.join(ROOT, file), 'utf8')
const SQL = read('supabase/migrations/20261129140000_0219_equipment_photos.sql')

test('0219 comes right after 0218', () => {
  const files = fs.readdirSync(path.join(ROOT, 'supabase/migrations')).sort()
  const at = files.indexOf('20261129140000_0219_equipment_photos.sql')
  assert.ok(at > 0)
  assert.match(files[at - 1], /_0218_/)
})

test('the key, the private bucket, the table with its limits', () => {
  assert.match(SQL, /'equipment\.photos\.manage', 'equipment',/)
  assert.match(SQL, /\('admin', 'equipment\.photos\.manage', NULL\)/)
  assert.match(SQL, /'equipment-photos',\s+'equipment-photos',\s+false,\s+10485760,\s+ARRAY\['image\/jpeg', 'image\/png', 'image\/webp'\]/)
  assert.match(SQL, /size_bytes integer NOT NULL CHECK \(size_bytes > 0 AND size_bytes <= 10485760\)/)
  assert.match(SQL, /updated_at timestamptz NOT NULL DEFAULT now\(\)/)
  assert.match(SQL, /CREATE UNIQUE INDEX IF NOT EXISTS equipment_photos_one_cover\s+ON public\.equipment_photos \(equipment_id\)\s+WHERE is_cover/)
})

test('the row rules: 10 a unit, the code folder, the first is the cover, locked after', () => {
  const body = SQL.slice(SQL.indexOf('CREATE OR REPLACE FUNCTION public.enforce_equipment_photo_row()'))
  assert.match(body, /SECURITY DEFINER/)
  assert.match(body, /FOR UPDATE;/)
  assert.match(body, /IF v_count >= 10 THEN\s+RAISE EXCEPTION 'equipment_photo_limit'/)
  assert.match(body, /v_folder := v_code \|\| '\/';/)
  assert.match(body, /NEW\.is_cover := v_count = 0;/)
  assert.match(body, /equipment_photo_identity_locked/)
  assert.match(SQL, /AFTER DELETE ON public\.equipment_photos\s+FOR EACH ROW EXECUTE FUNCTION public\.reassign_equipment_photo_cover\(\)/)
})

test('RLS and Storage: read with equipment.read, write with the key, no update grant', () => {
  assert.match(SQL, /GRANT SELECT, INSERT, DELETE ON public\.equipment_photos TO authenticated;/)
  assert.doesNotMatch(SQL, /GRANT[^;]*UPDATE[^;]*equipment_photos/)
  assert.match(SQL, /CREATE POLICY select_equipment_photos ON public\.equipment_photos\s+FOR SELECT TO authenticated\s+USING \(\(SELECT public\.has_permission\('equipment\.read'\)\)\);/)
  assert.match(SQL, /WHERE e\.code = v_parts\[1\]\);/)
  assert.match(SQL, /REVOKE ALL ON FUNCTION public\.set_equipment_photo_cover\(uuid\) FROM PUBLIC, anon;/)
  for (const op of ['select', 'insert', 'delete'])
    assert.match(SQL, new RegExp(`CREATE POLICY ${op}_equipment_photos_objects ON storage\\.objects`))
})

test('the screens: a «الصور» tab on the unit page, the cover in the unit card', () => {
  const page = read('src/components/equipment/detail/unitPage.ts')
  assert.match(page, /'documents',\s+\/\/[^\n]*\n\s+'photos',\s+'purchasing',/)
  const detail = read('src/screens/EquipmentDetail.tsx')
  assert.match(detail, /useEquipmentPhotos\(equipmentId\)/)
  assert.match(detail, /coverUrl=\{photos\.cover\?\.url \?\? null\}/)
  assert.match(detail, /canManage=\{can\(EQUIPMENT_PHOTOS_MANAGE\)\}/)
  const data = read('src/lib/equipmentPhotosData.ts')
  assert.match(data, /\.from\('equipment'\)\s*\.select\('code'\)/)
  assert.match(data, /createSignedUrls\(/)
  assert.match(data, /await removeObject\(path\)/)
  const lib = read('src/lib/equipmentPhotos.ts')
  assert.match(lib, /export const EQUIPMENT_PHOTO_LIMIT = 10/)
  // 5 MB a photo (0220, owner 2026-11-29)
  assert.match(lib, /EQUIPMENT_PHOTO_MAX_BYTES = 5 \* 1024 \* 1024/)
  const sql0220 = read('supabase/migrations/20261129160000_0220_equipment_photos_5mb.sql')
  assert.match(sql0220, /SET file_size_limit = 5242880/)
  assert.match(sql0220, /CHECK \(size_bytes > 0 AND size_bytes <= 5242880\)/)
  const lightbox = read('src/components/ui/Lightbox.tsx')
  assert.match(lightbox, /footer\?: ReactNode/)
  const tr = read('src/i18n/translations.ts')
  const block = tr.slice(tr.indexOf('// equipment-photos (0219)'), tr.indexOf('// equipment-photos — end'))
  for (const line of block.split('\n')) assert.doesNotMatch(line, /[أإآ]/, line)
})

test('no uploader name on the photos (owner 2026-11-29)', () => {
  const tab = read('src/components/equipmentPhotos/EquipmentPhotosTab.tsx')
  const hook = read('src/components/equipmentPhotos/useEquipmentPhotos.ts')
  assert.doesNotMatch(tab, /eqPhotoUploadedBy|nameOf|read\.names/)
  assert.doesNotMatch(hook, /fetchProfileNames/)
})
