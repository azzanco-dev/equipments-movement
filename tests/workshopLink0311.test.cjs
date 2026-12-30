// The workshop link, our side (migration 0311, owner 2026-12-29 and
// 2026-12-30): our workshop and project movements of the other company's units
// are copied to its own site.
//
//   * the migration: the outbox, its triggers, the one caller, off by default;
//   * the two payload contracts: the same fixture files on both sites;
//   * the parsers and the browser requests of src/lib/workshopLink.ts;
//   * the delivery (src/lib/server/workshopLink.ts) against stand-in clients;
//   * the hooks of the movement routes.
// No network, no database: the SQL itself is rehearsed on the linked project.
const { test } = require('node:test')
const assert = require('node:assert/strict')
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const ts = require('typescript')

const ROOT = path.join(__dirname, '..')
const read = (...parts) =>
  fs.readFileSync(path.join(ROOT, ...parts), 'utf8').replace(/\r\n/g, '\n')
const FILE = '20261229160000_0311_workshop_link_outbox.sql'
const SQL = read('supabase', 'migrations', FILE)
const CODE = SQL.split('\n')
  .filter((line) => !line.trimStart().startsWith('--'))
  .join('\n')
const FIXTURE = read('tests', 'fixtures', 'workshopLinkPayload.json')
const PROJECT_FIXTURE = read('tests', 'fixtures', 'projectCopyPayload.json')

const plain = (value) => JSON.parse(JSON.stringify(value))

function body(name) {
  const start = CODE.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, name)
  return CODE.slice(start, CODE.indexOf('\n$$;', start))
}

function loadTs(parts, modules, globals = {}) {
  const file = path.join(ROOT, ...parts)
  const code = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
    },
  }).outputText
  const exports = {}
  vm.runInNewContext(
    code,
    {
      exports,
      URL,
      Date,
      AbortSignal,
      console: { error() {} },
      ...globals,
      require(request) {
        if (request in modules) return modules[request]
        throw new Error(`Unexpected module: ${request}`)
      },
    },
    { filename: file },
  )
  return exports
}

const lib = loadTs(['src', 'lib', 'workshopLink.ts'], {})

// --- The migration ----------------------------------------------------------

test('0311 is LF only, forward only, and re-creates nothing', () => {
  const raw = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', FILE), 'utf8')
  assert.ok(!raw.includes('\r'))
  assert.ok(!/^\s*(BEGIN|COMMIT)\s*;/im.test(CODE))
  assert.ok(!/CREATE OR REPLACE|DROP |ALTER POLICY/.test(CODE))
  assert.match(SQL.trimEnd(), /END;\n\$\$;\n\nNOTIFY pgrst, 'reload schema';$/)
  // The only policy added is a read for the link account.
  assert.equal((CODE.match(/CREATE POLICY/g) ?? []).length, 1)
  assert.match(CODE, /CREATE POLICY select_log_photos_workshop_link ON storage\.objects\nFOR SELECT TO authenticated/)
  // No new permission key.
  assert.ok(!/INSERT INTO public\.permissions|role_permissions/.test(CODE))
})

test('every function is SECURITY DEFINER with a fixed path and closed to anon', () => {
  const names = [...CODE.matchAll(/CREATE FUNCTION public\.(\w+)\(/g)].map((m) => m[1])
  assert.equal(names.length, 14)
  for (const name of names) {
    const text = body(name)
    assert.match(text, /SECURITY DEFINER/, name)
    assert.match(text, /SET search_path = public, pg_temp/, name)
    assert.match(
      CODE,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon`),
      name,
    )
  }
  // Internal: no signed-in user reaches these.
  for (const name of [
    'workshop_link_enqueue',
    'workshop_link_unit_payload',
    'workshop_link_unit_project_payload',
    'workshop_link_set_account',
    'workshop_link_backfill',
  ]) {
    assert.match(
      CODE,
      new RegExp(`REVOKE ALL ON FUNCTION public\\.${name}\\([^)]*\\)\\s+FROM PUBLIC, anon, authenticated;`),
      name,
    )
    assert.ok(!new RegExp(`GRANT EXECUTE ON FUNCTION public\\.${name}\\(`).test(CODE), name)
  }
})

test('the server functions answer the one configured account, first thing', () => {
  for (const name of [
    'workshop_link_start_run',
    'workshop_link_finish_run',
    'workshop_link_claim',
    'workshop_link_complete',
  ]) {
    const text = body(name)
    assert.match(
      text.slice(text.indexOf('BEGIN')),
      /^BEGIN\n  IF NOT public\.is_workshop_link_caller\(\) THEN\n    RAISE EXCEPTION 'workshop_link_forbidden' USING ERRCODE = '42501';/,
      name,
    )
  }
  assert.match(body('is_workshop_link_caller'), /c\.link_user_id = auth\.uid\(\)/)
  assert.match(body('workshop_link_may_read_photo'), /SELECT public\.is_workshop_link_caller\(\) AND EXISTS/)
  assert.match(body('workshop_link_status'), /has_permission\('settings\.integrations'\)/)
})

test('off by default: nothing is queued without an account, and only for Takween units', () => {
  assert.match(CODE, /INSERT INTO public\.workshop_link_config \(id\) VALUES \(true\)/)
  const enqueue = body('workshop_link_enqueue')
  assert.match(enqueue, /c\.link_user_id IS NOT NULL\n  \) THEN\n    RETURN;/)
  assert.match(enqueue, /e\.ownership_status = 'takween'/)
  assert.match(body('workshop_link_backfill'), /workshop_link_not_configured/)
})

test('the triggers follow workshop and project movements and photos, and never fail a movement', () => {
  assert.match(
    CODE,
    /CREATE TRIGGER entry_exit_logs_workshop_link\n  AFTER INSERT OR UPDATE OR DELETE ON public\.entry_exit_logs\n  FOR EACH ROW/,
  )
  assert.match(
    CODE,
    /CREATE TRIGGER entry_exit_photos_workshop_link\n  AFTER INSERT OR DELETE OR UPDATE OF sort_order ON public\.entry_exit_photos\n  FOR EACH ROW/,
  )
  for (const name of ['workshop_link_movement_changed', 'workshop_link_photo_changed']) {
    assert.match(body(name), /EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING/, name)
  }
  const movement = body('workshop_link_movement_changed')
  for (const column of [
    'equipment_id', 'supervisor_id', 'movement_type', 'movement_context',
    'recorded_at', 'notes', 'workshop_purpose',
    // What the project payload carries beside them.
    'project_id', 'driver_id', 'driver_name', 'exit_purpose',
    'contractor_equipment_code',
  ])
    assert.ok(movement.includes(`NEW.${column} IS DISTINCT FROM OLD.${column}`), column)
  // Both contexts, in every place that asks for one: insert, update, delete,
  // the photos, the backfill.
  assert.match(movement, /NEW\.movement_context IN \('workshop', 'site'\) THEN\n\s+PERFORM public\.workshop_link_enqueue\(NEW\.equipment_id, NEW\.id, 'movement_created'\)/)
  assert.match(movement, /OLD\.movement_context IN \('workshop', 'site'\) THEN\n\s+PERFORM public\.workshop_link_enqueue\(OLD\.equipment_id, OLD\.id, 'movement_deleted'\)/)
  assert.match(movement, /ELSIF \(OLD\.movement_context IN \('workshop', 'site'\)\n\s+OR NEW\.movement_context IN \('workshop', 'site'\)\)/)
  for (const name of ['workshop_link_photo_changed', 'workshop_link_backfill'])
    assert.match(body(name), /l\.movement_context IN \('workshop', 'site'\)/, name)
  assert.match(body('workshop_link_backfill'), /e\.ownership_status = 'takween'\n  ORDER BY l\.recorded_at, l\.id/)
  // The unit a movement left is queued before the unit it went to.
  assert.ok(
    movement.indexOf("(OLD.equipment_id, OLD.id, 'movement_updated')") <
      movement.indexOf("(NEW.equipment_id, NEW.id, 'movement_updated')"),
  )
})

test('the link account reads the photos of both kinds of movements of Takween units, no other', () => {
  const may = body('workshop_link_may_read_photo')
  assert.match(
    may,
    /WHERE p\.file_path = p_name\n      AND l\.movement_context IN \('workshop', 'site'\)\n      AND e\.ownership_status = 'takween'/,
  )
  assert.match(
    CODE,
    /USING \(\n  bucket_id = 'log-photos'\n  AND \(SELECT public\.is_workshop_link_caller\(\)\)\n  AND public\.workshop_link_may_read_photo\(name\)\n\);/,
  )
})

test('the tables: RLS on, no client grant, updated_at kept, safe error codes', () => {
  for (const table of ['workshop_link_config', 'workshop_link_outbox']) {
    assert.ok(CODE.includes(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`), table)
    assert.ok(
      CODE.includes(`REVOKE ALL ON TABLE public.${table} FROM PUBLIC, anon, authenticated;`),
      table,
    )
    assert.match(CODE, new RegExp(`BEFORE UPDATE ON public\\.${table}\\n  FOR EACH ROW EXECUTE FUNCTION public\\.update_updated_at\\(\\)`))
  }
  assert.ok(!/GRANT (SELECT|INSERT|UPDATE|DELETE|ALL)/.test(CODE))
  assert.match(CODE, /last_error IS NULL OR last_error ~ '\^\[a-z0-9_\]\{1,40\}\$'/)
})

// --- The contract -----------------------------------------------------------

test('the payload contract: the fixture both sites hold, and the builder writes exactly its keys', () => {
  // The same hash is pinned in the other site's test: change both together,
  // with a new contract number.
  assert.equal(
    crypto.createHash('sha256').update(FIXTURE).digest('hex'),
    'c81162e51de255f3e841f6264ba11f579ade0b10c9516d91431e6b694961e1a5',
  )
  const fixture = JSON.parse(FIXTURE)
  assert.equal(fixture.contract, lib.WORKSHOP_LINK_CONTRACT)
  const keys = new Set([
    ...Object.keys(fixture),
    ...Object.keys(fixture.unit),
    ...Object.keys(fixture.movements[0]),
    ...Object.keys(fixture.movements[0].photos[0]),
  ])
  const written = [
    ...body('workshop_link_unit_payload').matchAll(/^\s*'(\w+)', /gm),
  ].map((m) => m[1])
  assert.deepEqual([...new Set(written)].sort(), [...keys].sort())
  // Microseconds survive: the order of the rows depends on them.
  assert.match(body('workshop_link_unit_payload'), /'YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'/)
  assert.match(body('workshop_link_unit_payload'), /ORDER BY l\.recorded_at, l\.id/)
})

test('the project contract: the fixture both sites hold, and the builder writes exactly its keys', () => {
  assert.equal(
    crypto.createHash('sha256').update(PROJECT_FIXTURE).digest('hex'),
    '0118e5d74a56668c1ec3f4e6115ae3d7158e549b9acd8c7a474723288474d5a0',
  )
  const fixture = JSON.parse(PROJECT_FIXTURE)
  assert.equal(fixture.contract, lib.WORKSHOP_LINK_CONTRACT)
  assert.equal(fixture.kind, 'project')
  const [movement] = fixture.movements
  const keys = new Set([
    ...Object.keys(fixture),
    ...Object.keys(fixture.unit),
    ...Object.keys(movement),
    ...Object.keys(movement.project),
    ...Object.keys(movement.driver),
    ...Object.keys(movement.photos[0]),
  ])
  const text = body('workshop_link_unit_project_payload')
  const written = [...text.matchAll(/^\s*'(\w+)', /gm)].map((m) => m[1])
  assert.deepEqual([...new Set(written)].sort(), [...keys].sort())
  assert.match(text, /'contract', 1,\n    'kind', 'project',\n    'version', p_version,/)
  assert.match(text, /'YYYY-MM-DD"T"HH24:MI:SS\.US"Z"'/)
  assert.match(text, /ORDER BY l\.recorded_at, l\.id/)
  assert.match(text, /AND l\.movement_context = 'site'/)
  // The workshop payload stays the workshop chain, and never says «kind».
  const workshop = body('workshop_link_unit_payload')
  assert.match(workshop, /AND l\.movement_context = 'workshop'/)
  assert.ok(!workshop.includes("'kind'"))
  // The same unit object in both.
  const unit = (value) =>
    value.slice(value.indexOf("'unit', "), value.indexOf("'movements', "))
  assert.equal(unit(text), unit(workshop))
})

test('the project payload: the driver on entries only, the purpose on exits only', () => {
  const text = body('workshop_link_unit_project_payload')
  assert.match(text, /'driver', CASE\n\s+WHEN l\.movement_type <> 'entry' THEN NULL\n\s+WHEN d\.id IS NOT NULL THEN jsonb_build_object\(\n\s+'id_number', d\.id_number,\n\s+'name', d\.full_name\n/)
  assert.match(text, /WHEN NULLIF\(btrim\(l\.driver_name\), ''\) IS NOT NULL THEN jsonb_build_object\(\n\s+'id_number', NULL,\n\s+'name', l\.driver_name\n\s+\)\n\s+END,/)
  assert.match(text, /'exit_purpose', CASE WHEN l\.movement_type = 'exit' THEN l\.exit_purpose END,/)
  // A movement without a project, a driver or an account is still sent.
  for (const join of ['auth.users u', 'public.projects pr', 'public.drivers d'])
    assert.ok(text.includes(`LEFT JOIN ${join} ON`), join)
})

test('one claim hands over both chains under one version, with the files of both', () => {
  const claim = body('workshop_link_claim')
  assert.match(claim, /'payload', public\.workshop_link_unit_payload\(v_equipment_id, v_version\),\n    'project_payload', public\.workshop_link_unit_project_payload\(v_equipment_id, v_version\),/)
  assert.match(claim, /'photo_files'[\s\S]+l\.movement_context IN \('workshop', 'site'\)/)
})

const EQUIPMENT = '00000000-0000-4000-8000-000000000001'
const MOVEMENT = '00000000-0000-4000-8000-000000000011'
const PHOTO = '00000000-0000-4000-8000-000000000021'
const PROJECT_PHOTO = '00000000-0000-4000-8000-000000000121'
const claimed = (overrides = {}) => ({
  equipment_id: EQUIPMENT,
  version: 42,
  payload: JSON.parse(FIXTURE),
  project_payload: JSON.parse(PROJECT_FIXTURE),
  photo_files: {
    [PHOTO]: 'ours/movement/photo.jpg',
    [PROJECT_PHOTO]: 'ours/visit/photo.jpg',
  },
  ...overrides,
})

test('the parsers accept the agreed shapes only', () => {
  const claim = lib.parseWorkshopLinkClaim(claimed())
  assert.equal(claim.version, 42)
  assert.equal(claim.photoFiles.get(PHOTO), 'ours/movement/photo.jpg')
  assert.equal(lib.parseWorkshopLinkClaim(null), null)
  assert.equal(
    lib.parseWorkshopLinkClaim(claimed({ payload: { contract: 2 } })),
    null,
  )
  assert.equal(claim.projectPayload.kind, 'project')
  // One chain is never taken for the other, and none is missing.
  for (const wrong of [
    { payload: JSON.parse(PROJECT_FIXTURE) },
    { project_payload: JSON.parse(FIXTURE) },
    { project_payload: undefined },
    { project_payload: { contract: 2, kind: 'project' } },
  ])
    assert.equal(lib.parseWorkshopLinkClaim(claimed(wrong)), null)
  assert.deepEqual(
    plain(
      lib.parseWorkshopLinkApplied({
        ok: false,
        code: 'recorder_not_found',
        failed_movement: MOVEMENT,
        missing_photos: [{ source_id: PHOTO, path: 'theirs/a/b.jpg' }],
      }),
    ),
    {
      code: 'recorder_not_found',
      failedMovement: MOVEMENT,
      missingPhotos: [{ sourceId: PHOTO, path: 'theirs/a/b.jpg' }],
    },
  )
  // A raw text is never taken for a code.
  assert.equal(
    lib.parseWorkshopLinkApplied({ ok: false, code: 'ERROR: x', missing_photos: [] }).code,
    'apply_failed',
  )
  assert.equal(lib.parseWorkshopLinkApplied({ ok: true }), null)
  assert.equal(lib.workshopLinkConfirmError({ ok: true }), null)
  assert.equal(lib.workshopLinkConfirmError('x'), 'photo_failed')
  assert.deepEqual(plain(lib.parseWorkshopLinkStatus({ configured: false })), {
    configured: false,
  })
  assert.equal(lib.parseWorkshopLinkStatus({}), null)
  assert.equal(lib.workshopLinkError('something new'), 'unknown')
})

// --- The delivery -----------------------------------------------------------

const ENV = {
  NEXT_PUBLIC_SUPABASE_URL: 'https://ours.example.test',
  NEXT_PUBLIC_SUPABASE_ANON_KEY: 'our-anon',
  WORKSHOP_LINK_SOURCE_EMAIL: 'reader@example.test',
  WORKSHOP_LINK_SOURCE_PASSWORD: 'placeholder',
  WORKSHOP_LINK_TARGET_URL: 'https://theirs.example.test',
  WORKSHOP_LINK_TARGET_ANON_KEY: 'their-anon',
  WORKSHOP_LINK_TARGET_EMAIL: 'writer@example.test',
  WORKSHOP_LINK_TARGET_PASSWORD: 'placeholder',
}

/** Two stand-in Supabase clients and the module that talks to them. */
function delivery({ env = ENV, claims = [], applied, project, confirm, signIn = {}, upload } = {}) {
  const calls = []
  const scheduled = []
  const waiting = [...claims]
  const createClient = (url) => {
    const side = url === ENV.NEXT_PUBLIC_SUPABASE_URL ? 'source' : 'target'
    return {
      auth: {
        async signInWithPassword() {
          calls.push([side, 'sign_in'])
          return (
            signIn[side] ?? {
              data: { session: { expires_in: 3600 } },
              error: null,
            }
          )
        },
      },
      async rpc(name, args) {
        calls.push([side, name, args])
        if (name === 'workshop_link_start_run')
          return { data: '2026-01-05T00:00:00+00:00', error: null, status: 200 }
        if (name === 'workshop_link_claim')
          return { data: waiting.shift() ?? null, error: null, status: 200 }
        if (name === 'workshop_copy_apply_unit' || name === 'project_copy_apply_unit')
          return (
            (name === 'project_copy_apply_unit' ? project : applied) ?? {
              data: { ok: true, code: null, failed_movement: null, missing_photos: [] },
              error: null,
              status: 200,
            }
          )
        if (name === 'workshop_copy_confirm_photo')
          return { data: confirm ?? { ok: true }, error: null, status: 200 }
        return { data: null, error: null, status: 204 }
      },
      storage: {
        from: () => ({
          async download(name) {
            calls.push([side, 'download', name])
            return { data: { size: 10, type: 'image/jpeg' }, error: null }
          },
          async upload(name, _file, options) {
            calls.push([side, 'upload', name, options])
            return { data: null, error: upload ?? null }
          },
        }),
      },
    }
  }
  const server = loadTs(
    ['src', 'lib', 'server', 'workshopLink.ts'],
    {
      '@supabase/supabase-js': { createClient },
      'next/server': { after: (task) => scheduled.push(task) },
      '@/lib/workshopLink': lib,
    },
    { process: { env }, fetch() { throw new Error('no network') } },
  )
  const named = (name) => calls.filter((call) => call[1] === name)
  return { server, calls, scheduled, named }
}

test('without its variables the link does nothing at all', async () => {
  for (const missing of Object.keys(ENV).filter((key) => key.startsWith('WORKSHOP_'))) {
    const { server, calls, scheduled } = delivery({ env: { ...ENV, [missing]: '' } })
    server.scheduleWorkshopLink(EQUIPMENT)
    const run = await server.runWorkshopLink({ mode: 'everything' })
    assert.equal(run.error, 'not_configured', missing)
    assert.equal(calls.length, 0, missing)
    assert.equal(scheduled.length, 0, missing)
  }
})

test('a target that is our own database, or not https, is refused before any request', async () => {
  for (const url of [ENV.NEXT_PUBLIC_SUPABASE_URL, 'http://theirs.example.test', 'x']) {
    const { server, calls } = delivery({ env: { ...ENV, WORKSHOP_LINK_TARGET_URL: url } })
    const run = await server.runWorkshopLink({ mode: 'everything' })
    assert.equal(run.error, 'misconfigured', url)
    assert.equal(calls.length, 0, url)
  }
})

test('a unit goes with its missing photos, under the names the other site gave', async () => {
  const { server, calls, named } = delivery({
    claims: [claimed()],
    applied: {
      data: {
        ok: true,
        code: null,
        failed_movement: null,
        missing_photos: [{ source_id: PHOTO, path: 'theirs/movement/photo.jpg' }],
      },
      error: null,
      status: 200,
    },
  })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.deepEqual([run.ok, run.sent, run.failed, run.more], [true, 1, 0, false])
  assert.deepEqual(plain(named('workshop_copy_apply_unit')[0][2]), {
    p_payload: JSON.parse(FIXTURE),
  })
  // Our own paths stay here.
  assert.ok(!JSON.stringify(named('workshop_copy_apply_unit')).includes('ours/'))
  assert.deepEqual(named('download').map((c) => [c[0], c[2]]), [['source', 'ours/movement/photo.jpg']])
  assert.equal(named('upload')[0][0], 'target')
  assert.equal(named('upload')[0][2], 'theirs/movement/photo.jpg')
  assert.equal(named('upload')[0][3].upsert, false)
  const order = calls.map((c) => c[1])
  assert.ok(order.indexOf('upload') < order.indexOf('workshop_copy_confirm_photo'))
  const done = named('workshop_link_complete')[0][2]
  assert.deepEqual([done.p_equipment_id, done.p_version, done.p_error], [EQUIPMENT, 42, null])
  assert.equal(named('workshop_link_finish_run')[0][2].p_error, null)
})

test('a file already uploaded by a cut pass is only confirmed', async () => {
  const { server, named } = delivery({
    claims: [claimed()],
    upload: { message: 'The resource already exists' },
    applied: {
      data: { ok: true, code: null, missing_photos: [{ source_id: PHOTO, path: 'a/b/c.jpg' }] },
      error: null,
      status: 200,
    },
  })
  assert.equal((await server.runWorkshopLink({ mode: 'everything' })).sent, 1)
  assert.equal(named('workshop_link_complete')[0][2].p_error, null)
})

test('a refused unit keeps its reason and its movement; the next unit still goes', async () => {
  const refused = {
    data: { ok: false, code: 'recorder_not_found', failed_movement: MOVEMENT, missing_photos: [] },
    error: null,
    status: 200,
  }
  const { server, named } = delivery({ claims: [claimed(), claimed()], applied: refused })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.deepEqual([run.ok, run.failed], [true, 2])
  const done = named('workshop_link_complete')[0][2]
  assert.deepEqual([done.p_error, done.p_failed_movement_id], ['recorder_not_found', MOVEMENT])
})

const answer = (data) => ({
  data: { ok: true, code: null, failed_movement: null, missing_photos: [], ...data },
  error: null,
  status: 200,
})

test('the workshop chain first, then the project chain, then the photos of both', async () => {
  const { server, calls, named } = delivery({
    claims: [claimed()],
    applied: answer({ missing_photos: [{ source_id: PHOTO, path: 'theirs/a/1.jpg' }] }),
    project: answer({ missing_photos: [{ source_id: PROJECT_PHOTO, path: 'theirs/b/2.jpg' }] }),
  })
  assert.equal((await server.runWorkshopLink({ mode: 'everything' })).sent, 1)
  assert.deepEqual(
    calls
      .filter((c) => c[0] === 'target' || c[1] === 'workshop_link_complete')
      .map((c) => c[1]),
    [
      'sign_in',
      'workshop_copy_apply_unit',
      'project_copy_apply_unit',
      'upload',
      'workshop_copy_confirm_photo',
      'upload',
      'workshop_copy_confirm_photo',
      'workshop_link_complete',
    ],
  )
  assert.deepEqual(plain(named('project_copy_apply_unit')[0][2]), {
    p_payload: JSON.parse(PROJECT_FIXTURE),
  })
  assert.deepEqual(named('download').map((c) => c[2]), [
    'ours/movement/photo.jpg',
    'ours/visit/photo.jpg',
  ])
  assert.equal(named('workshop_link_complete')[0][2].p_error, null)
})

test('empty chains are sent too, so removals travel', async () => {
  const { server, named } = delivery({
    claims: [
      claimed({
        payload: { ...JSON.parse(FIXTURE), movements: [] },
        project_payload: { ...JSON.parse(PROJECT_FIXTURE), movements: [] },
      }),
    ],
  })
  assert.equal((await server.runWorkshopLink({ mode: 'everything' })).sent, 1)
  for (const name of ['workshop_copy_apply_unit', 'project_copy_apply_unit'])
    assert.deepEqual(plain(named(name)[0][2].p_payload.movements), [], name)
})

test('a refused workshop chain holds the project chain back; its photos still go', async () => {
  const { server, named } = delivery({
    claims: [claimed()],
    applied: answer({
      ok: false,
      code: 'sequence_conflict',
      failed_movement: MOVEMENT,
      missing_photos: [{ source_id: PHOTO, path: 'theirs/a/1.jpg' }],
    }),
  })
  assert.equal((await server.runWorkshopLink({ mode: 'everything' })).failed, 1)
  assert.equal(named('project_copy_apply_unit').length, 0)
  assert.equal(named('upload').length, 1)
  const done = named('workshop_link_complete')[0][2]
  assert.deepEqual([done.p_error, done.p_failed_movement_id], ['sequence_conflict', MOVEMENT])
})

test('a refused project chain fails the unit with its own code, after the photos of both', async () => {
  const { server, named } = delivery({
    claims: [claimed()],
    applied: answer({ missing_photos: [{ source_id: PHOTO, path: 'theirs/a/1.jpg' }] }),
    project: answer({
      ok: false,
      code: 'unit_in_workshop',
      failed_movement: MOVEMENT,
      missing_photos: [{ source_id: PROJECT_PHOTO, path: 'theirs/b/2.jpg' }],
    }),
  })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.deepEqual([run.ok, run.sent, run.failed], [true, 0, 1])
  assert.equal(named('upload').length, 2)
  const done = named('workshop_link_complete')[0][2]
  assert.deepEqual([done.p_error, done.p_failed_movement_id], ['unit_in_workshop', MOVEMENT])
})

test('the other site not answering the project call stops the run, the unit waits', async () => {
  const { server, named } = delivery({
    claims: [claimed(), claimed()],
    project: { data: null, error: { message: 'x' }, status: 0 },
  })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.deepEqual([run.ok, run.error], [false, 'target_unreachable'])
  assert.equal(named('workshop_link_claim').length, 1)
  assert.equal(named('workshop_link_complete')[0][2].p_error, 'time_limit')
})

test('the limits stay: 12 s a request, a pass of 30 s, one unit and one photo at a time', () => {
  const source = read('src', 'lib', 'server', 'workshopLink.ts')
  assert.match(source, /REQUEST_TIMEOUT_MS = 12_000/)
  assert.match(source, /RUN_BUDGET_MS = 30_000/)
  assert.ok(!/Promise\.(all|allSettled|race)\b/.test(source))
  // The project chain is not started after the time is up either.
  assert.match(
    source,
    /if \(!workshop\.code\) \{\n    if \(Date\.now\(\) >= deadline\)\n      return \{ error: 'time_limit'/,
  )
})

test('the other site not answering stops the run and leaves the unit waiting', async () => {
  const { server, named } = delivery({
    claims: [claimed(), claimed()],
    applied: { data: null, error: { message: 'x' }, status: 0 },
  })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.deepEqual([run.ok, run.error], [false, 'target_unreachable'])
  assert.equal(named('workshop_link_claim').length, 1)
  assert.equal(named('workshop_link_complete')[0][2].p_error, 'time_limit')
  assert.equal(named('workshop_link_finish_run')[0][2].p_error, 'target_unreachable')
})

test('a refused sign-in there claims nothing and is recorded', async () => {
  const { server, named } = delivery({
    claims: [claimed()],
    signIn: { target: { data: { session: null }, error: { status: 400 } } },
  })
  const run = await server.runWorkshopLink({ mode: 'everything' })
  assert.equal(run.error, 'target_sign_in_failed')
  assert.equal(named('workshop_link_claim').length, 0)
  assert.equal(named('workshop_link_finish_run')[0][2].p_error, 'target_sign_in_failed')
})

test('after a save: its own unit first, then new ones, old failures only after six hours', async () => {
  const { server, scheduled, named } = delivery({ claims: [claimed()] })
  server.scheduleWorkshopLink(EQUIPMENT)
  assert.equal(named('sign_in').length, 0, 'nothing runs before the response')
  await scheduled[0]()
  const [first, second] = named('workshop_link_claim').map((c) => c[2])
  assert.equal(first.p_equipment_id, EQUIPMENT)
  assert.equal(second.p_equipment_id, null)
  assert.equal(second.p_failed_before, '2026-01-04T18:00:00.000Z')
})

test('the server module holds no service-role key, no public variable of its own, no raw log', () => {
  const source = read('src', 'lib', 'server', 'workshopLink.ts')
  assert.match(source, /^\/\/ SERVER ONLY\./)
  assert.ok(!/SERVICE_ROLE|service_role/.test(source))
  assert.ok(!/NEXT_PUBLIC_WORKSHOP/.test(source))
  for (const call of source.match(/console\.error\([^)]*\)/g) ?? [])
    assert.ok(!/email|password|message|url|path|payload/i.test(call), call)
  // The browser's module knows neither.
  assert.ok(!/process\.env|supabase-js/.test(read('src', 'lib', 'workshopLink.ts')))
})

// --- The hooks --------------------------------------------------------------

test('the movement routes only schedule: after the save, never awaited', () => {
  const create = read('app', 'api', 'movements', 'route.ts')
  assert.ok(
    create.indexOf('\n    scheduleWorkshopLink(equipmentId)\n') >
      create.indexOf('.insert(payload)'),
  )
  // Of either context.
  assert.ok(!/if \([^)]*\) scheduleWorkshopLink/.test(create))
  const edit = read('app', 'api', 'movements', '[id]', 'route.ts')
  const photos = read('app', 'api', 'movements', '[id]', 'photos', 'route.ts')
  assert.equal((edit.match(/scheduleWorkshopLink\(/g) ?? []).length, 2)
  assert.equal((photos.match(/if \(response\.ok\) scheduleWorkshopLink\(\)/g) ?? []).length, 2)
  for (const source of [create, edit, photos])
    assert.ok(!/await scheduleWorkshopLink|runWorkshopLink/.test(source))
})

test('both classifying screens send the kick, after a successful classification', () => {
  for (const file of [
    ['src', 'screens', 'HomeScreen.tsx'],
    ['src', 'screens', 'admin-home', 'LogsScreen.tsx'],
  ]) {
    const source = read(...file)
    assert.equal((source.match(/void kickWorkshopLink\(supabase\)/g) ?? []).length, 1)
    assert.ok(source.indexOf('void kickWorkshopLink') > source.indexOf("'classify_workshop_entry',"))
  }
})

test('the daily run: one schedule a day, GET, behind the cron secret', () => {
  const config = JSON.parse(read('vercel.json'))
  assert.deepEqual(config.schedules['workshop-link'], {
    schedule: '0 21 * * *',
    timezone: 'Asia/Riyadh',
    path: '/api/cron/workshop-link',
    requestMethod: 'GET',
  })
  const route = read('app', 'api', 'cron', 'workshop-link', 'route.ts')
  assert.match(route, /export async function GET\(/)
  assert.ok(route.indexOf('secretMatches(request') < route.indexOf('await runWorkshopLink('))
})

test('every code has a text, in both languages and without a hamza', () => {
  for (const code of [
    'company_not_set', 'project_not_found', 'project_ambiguous',
    'unit_in_workshop', 'movement_in_use',
  ])
    assert.equal(lib.workshopLinkError(code), code)
  const screen = read('src', 'components', 'workshopLink', 'WorkshopLinkSettings.tsx')
  const translations = read('src', 'i18n', 'translations.ts')
  for (const code of [...lib.WORKSHOP_LINK_ERRORS, 'unknown'])
    assert.match(screen, new RegExp(`^  ${code}: 'workshopLink`, 'm'), code)
  const keys = new Set([...screen.matchAll(/'(workshopLink\w+)'/g)].map((m) => m[1]))
  for (const key of keys)
    assert.equal(
      (translations.match(new RegExp(`^    ${key}:`, 'gm')) ?? []).length,
      2,
      key,
    )
  const arabic = translations.slice(
    translations.indexOf('workshopLinkTitle'),
    translations.indexOf('workshopLinkErrorUnknown'),
  )
  assert.ok(!/[أإآ]|بنجاح|يرجى/.test(arabic))
  // The title and the hint name both kinds of movements.
  assert.equal((arabic.match(/حركات الورشة والمشاريع/g) ?? []).length, 2)
})
