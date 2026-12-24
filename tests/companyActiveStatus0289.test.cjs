const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')

// Migration 0289, the client's status «نشط» / «غير نشط» (owner 2026-12-23,
// «اذا ماله حركة او اخر معدة عنده خرجت تصير حالته غير نشط, وهذي لازم تكون
// عمود في العملاء»; plan approved 2026-12-24): a stored column on companies,
// kept by a trigger on entry_exit_logs. Static checks of the file, plus a
// model of the trigger's choice of clients to recompute.

const ROOT = path.join(__dirname, '..')
const DIR = path.join(ROOT, 'supabase', 'migrations')
const FILE = '20261224100000_0289_company_active_status.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
// The statements without the comment lines.
const CODE = SQL.split('\n')
  .filter((line) => !/^\s*--/.test(line))
  .join('\n')

function body(name) {
  const start = CODE.indexOf(`CREATE FUNCTION public.${name}(`)
  assert.ok(start >= 0, `${name} is created`)
  const end = CODE.indexOf('\n$$;', start)
  assert.ok(end > start)
  return CODE.slice(start, end)
}
const after = (needle) => {
  const at = CODE.indexOf(needle)
  assert.ok(at >= 0, needle)
  return CODE.slice(at)
}

const DEFINITION = body('company_has_units_inside')
const WORKER = body('sync_company_active_status')
const ON_MOVEMENT = body('company_active_status_on_movement')
const REFRESH = body('refresh_company_active_status')
const TOUCH = body('companies_touch_updated_at')
const GUARD = body('guard_company_active_status')

test('0289: sorts after 0288, LF only, new objects only, ends with the schema reload', () => {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort()
  assert.ok(files.indexOf(FILE) > files.indexOf('20261223220000_0288_equipment_document_units.sql'))
  assert.equal(files.filter((f) => /_0289_/.test(f)).length, 1, 'one 0289')
  assert.ok(!SQL.includes('\r'))
  assert.match(SQL.trimEnd(), /ENABLE TRIGGER trg_companies_updated_at;\n\nNOTIFY pgrst, 'reload schema';$/)
  // Every function is new (no CREATE OR REPLACE of an older one), and the
  // shared update_updated_at() is left alone.
  assert.ok(!/CREATE OR REPLACE FUNCTION/.test(CODE))
  assert.ok(!/FUNCTION public\.update_updated_at\b/.test(CODE))
  // Plain $$ quoting only.
  assert.ok(!/\$[a-z_]+\$/i.test(CODE.replace(/\$\$/g, '')))
})

test('0289: the header quotes the owner and states the definition', () => {
  assert.ok(SQL.includes('اذا ماله حركة او اخر معدة عنده خرجت تصير حالته غير نشط'))
  assert.ok(SQL.includes('افتراضاتك سليمة ابدا حالة العميل'))
  assert.match(SQL, /LATEST `site` movement, by\n--   \(recorded_at, id\), is an ENTRY of that client/)
})

test('0289: the column, NOT NULL DEFAULT false, commented', () => {
  assert.match(
    CODE,
    /ALTER TABLE public\.companies\s+ADD COLUMN has_units_inside boolean NOT NULL DEFAULT false;/,
  )
  assert.match(CODE, /COMMENT ON COLUMN public\.companies\.has_units_inside IS\s+'0289 \(owner 2026-12-23/)
})

test('0289: the definition — a unit whose latest site movement is an entry of this client', () => {
  assert.match(DEFINITION, /LANGUAGE sql\s+STABLE\s+SET search_path = public, pg_temp/)
  assert.match(DEFINITION, /e\.company_id = p_company_id/)
  assert.match(DEFINITION, /e\.movement_context = 'site'\s+AND e\.movement_type = 'entry'/)
  // No later SITE row of the same unit, in (recorded_at, id) order; workshop
  // rows are not read (a nested workshop stay keeps the client active).
  assert.match(
    DEFINITION,
    /NOT EXISTS \(\s+SELECT 1\s+FROM public\.entry_exit_logs n\s+WHERE n\.equipment_id = e\.equipment_id\s+AND n\.movement_context = 'site'\s+AND \(n\.recorded_at, n\.id\) > \(e\.recorded_at, e\.id\)\s+\)/,
  )
  assert.ok(!/workshop/.test(DEFINITION))
  assert.ok(!/movement_type = 'exit'/.test(DEFINITION))
  // No equipment status or is_active test: a sold or ended unit inside counts.
  assert.ok(!/public\.equipment\b/.test(DEFINITION))
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.company_has_units_inside\(uuid\) FROM PUBLIC, anon, authenticated;/)
})

test('0289: the worker locks the client row, then reads in a later statement, writes only a change', () => {
  assert.match(WORKER, /RETURNS boolean\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  const lock = WORKER.indexOf('FOR NO KEY UPDATE;')
  const read = WORKER.indexOf('SELECT public.company_has_units_inside(p_company_id) INTO v_inside;')
  const write = WORKER.indexOf('UPDATE public.companies')
  assert.ok(lock > 0 && read > lock && write > read, 'lock, then read, then write')
  assert.ok(!/FOR UPDATE\b/.test(WORKER.replace('FOR NO KEY UPDATE', '')), 'never FOR UPDATE')
  assert.match(WORKER, /WHERE c\.id = p_company_id\s+FOR NO KEY UPDATE;\s+IF NOT FOUND THEN\s+RETURN false;/)
  assert.match(WORKER, /SET has_units_inside = v_inside\s+WHERE id = p_company_id\s+AND has_units_inside IS DISTINCT FROM v_inside;/)
  // The marker is set to this client for its own update, then cleared.
  const set = WORKER.indexOf("set_config('app.company_status_sync', p_company_id::text, true)")
  const clear = WORKER.indexOf("set_config('app.company_status_sync', '', true)")
  assert.ok(set > read && set < write && clear > write)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.sync_company_active_status\(uuid\) FROM PUBLIC, anon, authenticated;/)
  assert.ok(!/GRANT [^;]*sync_company_active_status/.test(CODE), 'no client may call the worker')
})

test('0289: the movement trigger — its events and column list, company_id in, project_id out', () => {
  assert.match(
    CODE,
    /CREATE TRIGGER entry_exit_logs_company_status\s+AFTER INSERT OR DELETE OR UPDATE OF equipment_id, movement_type, movement_context, recorded_at, company_id\s+ON public\.entry_exit_logs\s+FOR EACH ROW\s+EXECUTE FUNCTION public\.company_active_status_on_movement\(\);/,
  )
  const trigger = after('CREATE TRIGGER entry_exit_logs_company_status')
  assert.ok(!/project_id/.test(trigger.slice(0, trigger.indexOf(';'))))
  assert.match(ON_MOVEMENT, /SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.company_active_status_on_movement\(\) FROM PUBLIC, anon, authenticated;/)
  assert.match(ON_MOVEMENT, /RETURN NULL;\s*END;$/)
})

test('0289: the trigger recomputes OLD and NEW clients, the neighbour, a moved chain, in ascending id', () => {
  assert.match(ON_MOVEMENT, /IF TG_OP IN \('UPDATE', 'DELETE'\) THEN\s+v_companies := v_companies \|\| OLD\.company_id;/)
  assert.match(ON_MOVEMENT, /IF TG_OP IN \('INSERT', 'UPDATE'\) THEN\s+v_companies := v_companies \|\| NEW\.company_id;/)
  // The site row right before an inserted / deleted site row.
  for (const row of ['NEW', 'OLD']) {
    assert.match(
      ON_MOVEMENT,
      new RegExp(
        `WHERE l\\.equipment_id = ${row}\\.equipment_id\\s+AND l\\.movement_context = 'site'\\s+AND \\(l\\.recorded_at, l\\.id\\) < \\(${row}\\.recorded_at, ${row}\\.id\\)\\s+ORDER BY l\\.recorded_at DESC, l\\.id DESC\\s+LIMIT 1;`,
      ),
    )
  }
  assert.match(ON_MOVEMENT, /TG_OP = 'INSERT' AND NEW\.movement_context = 'site'/)
  assert.match(ON_MOVEMENT, /TG_OP = 'DELETE' AND OLD\.movement_context = 'site'/)
  // An update that moves a row in a site chain: every client of both units.
  assert.match(
    ON_MOVEMENT,
    /\(OLD\.equipment_id, OLD\.recorded_at, OLD\.movement_type, OLD\.movement_context\)\s+IS DISTINCT FROM\s+\(NEW\.equipment_id, NEW\.recorded_at, NEW\.movement_type, NEW\.movement_context\)/,
  )
  assert.match(ON_MOVEMENT, /WHERE l\.equipment_id IN \(OLD\.equipment_id, NEW\.equipment_id\)\s+AND l\.movement_context = 'site'/)
  // Distinct, non-null, ascending.
  assert.match(ON_MOVEMENT, /SELECT DISTINCT c\s+FROM unnest\(v_companies\) AS c\s+WHERE c IS NOT NULL\s+ORDER BY c/)
})

test('0289: a failure never fails the movement and is logged as a WARNING per client', () => {
  assert.match(
    ON_MOVEMENT,
    /LOOP\s+BEGIN\s+PERFORM public\.sync_company_active_status\(v_company\);\s+EXCEPTION WHEN OTHERS THEN\s+RAISE WARNING '0289: the status of client % was not updated: % \(%\)',\s+v_company, SQLERRM, SQLSTATE;\s+END;\s+END LOOP;/,
  )
})

test('0289: the repair is for companies_projects.edit (no role test) and counts what it corrected', () => {
  assert.match(REFRESH, /RETURNS integer\s+LANGUAGE plpgsql\s+SECURITY DEFINER\s+SET search_path = public, pg_temp/)
  assert.match(
    REFRESH,
    /IF auth\.uid\(\) IS NULL OR NOT public\.has_permission\('companies_projects\.edit'\) THEN\s+RAISE EXCEPTION 'company_status_refresh_denied' USING ERRCODE = '42501';/,
  )
  assert.ok(!/is_admin\(\)/.test(CODE), 'no role test (wave22Roles)')
  assert.match(REFRESH, /SELECT c\.id FROM public\.companies c ORDER BY c\.id/)
  assert.match(REFRESH, /IF public\.sync_company_active_status\(v_id\) THEN\s+v_fixed := v_fixed \+ 1;/)
  assert.match(CODE, /REVOKE ALL ON FUNCTION public\.refresh_company_active_status\(\) FROM PUBLIC, anon;\nGRANT EXECUTE ON FUNCTION public\.refresh_company_active_status\(\) TO authenticated;/)
})

test('0289: «اخر تعديل» keeps its value for the status alone and moves on every other update', () => {
  assert.match(
    TOUCH,
    /IF NEW\.has_units_inside IS DISTINCT FROM OLD\.has_units_inside\s+AND \(to_jsonb\(NEW\) - ARRAY\['has_units_inside', 'updated_at', 'name_ar_search'\]\)\s+= \(to_jsonb\(OLD\) - ARRAY\['has_units_inside', 'updated_at', 'name_ar_search'\]\) THEN\s+NEW\.updated_at := OLD\.updated_at;\s+ELSE\s+NEW\.updated_at := now\(\);\s+END IF;/,
  )
  assert.match(
    CODE,
    /DROP TRIGGER IF EXISTS trg_companies_updated_at ON public\.companies;\s+CREATE TRIGGER trg_companies_updated_at\s+BEFORE UPDATE ON public\.companies\s+FOR EACH ROW EXECUTE FUNCTION public\.companies_touch_updated_at\(\);/,
  )
})

test('0289: the guard — only the worker\'s marker for this row changes the status; a new client starts inactive', () => {
  assert.match(
    CODE,
    /CREATE TRIGGER guard_company_active_status\s+BEFORE INSERT OR UPDATE ON public\.companies\s+FOR EACH ROW EXECUTE FUNCTION public\.guard_company_active_status\(\);/,
  )
  assert.match(GUARD, /IF TG_OP = 'INSERT' THEN\s+IF NEW\.has_units_inside THEN\s+RAISE EXCEPTION 'company_status_read_only' USING ERRCODE = '42501';/)
  assert.match(
    GUARD,
    /ELSIF NEW\.has_units_inside IS DISTINCT FROM OLD\.has_units_inside\s+AND COALESCE\(current_setting\('app\.company_status_sync', true\), ''\)\s+<> NEW\.id::text THEN\s+RAISE EXCEPTION 'company_status_read_only' USING ERRCODE = '42501';/,
  )
  // No public wrapper of set_config anywhere in the file.
  assert.equal((CODE.match(/set_config\(/g) || []).length, 2)
})

test('0289: the backfill — movements locked first, both company triggers off around one update', () => {
  const statements = CODE.trim().split(/;\s*\n/)
  assert.equal(statements[0].trim(), 'LOCK TABLE public.entry_exit_logs IN SHARE ROW EXCLUSIVE MODE')
  const tail = after('ALTER TABLE public.companies DISABLE TRIGGER trg_companies_updated_at;')
  assert.match(
    tail,
    /^ALTER TABLE public\.companies DISABLE TRIGGER trg_companies_updated_at;\nALTER TABLE public\.companies DISABLE TRIGGER guard_company_active_status;\n\nUPDATE public\.companies c\nSET has_units_inside = true\nWHERE public\.company_has_units_inside\(c\.id\);\n\nALTER TABLE public\.companies ENABLE TRIGGER guard_company_active_status;\nALTER TABLE public\.companies ENABLE TRIGGER trg_companies_updated_at;\n/,
  )
  // The backfill comes after the trigger exists, so no movement is missed.
  assert.ok(CODE.indexOf('CREATE TRIGGER entry_exit_logs_company_status') < CODE.indexOf('UPDATE public.companies c'))
  // One data statement only, and no new index.
  assert.equal((CODE.match(/^UPDATE /gm) || []).length, 1)
  assert.ok(!/CREATE (UNIQUE )?INDEX/.test(CODE))
  assert.ok(!/GRANT [^;]* TO anon/.test(CODE))
})

// --- The trigger's choice of clients, modelled -----------------------------
// A model of the unit's SITE rows: [{ t, type, company }], sorted by t. A
// client is active when some unit's last row is an entry of it. The trigger
// recomputes, for an inserted or deleted row, its own client and the client
// of the row right before it; the claim is that no other client can change.

function activeClients(units) {
  const out = new Set()
  for (const rows of units) {
    const last = rows[rows.length - 1]
    if (last && last.type === 'entry' && last.company) out.add(last.company)
  }
  return out
}
function changed(before, after) {
  const all = new Set([...before, ...after])
  return [...all].filter((c) => before.has(c) !== after.has(c))
}
function rng(seed) {
  let s = seed
  return () => {
    s = (s * 1103515245 + 12345) % 2147483648
    return s / 2147483648
  }
}

test('0289 model: an inserted or deleted site row changes only its own client and its neighbour\'s', () => {
  const rand = rng(289)
  const pick = (list) => list[Math.floor(rand() * list.length)]
  const companies = ['A', 'B', 'C', 'D', null]
  for (let run = 0; run < 3000; run += 1) {
    // Any chain, even a broken one (the trigger does not rely on alternation).
    const units = Array.from({ length: 3 }, () =>
      Array.from({ length: Math.floor(rand() * 6) }, (_, i) => ({
        t: i * 10,
        type: pick(['entry', 'exit']),
        company: pick(companies),
      })),
    )
    const u = Math.floor(rand() * units.length)
    const rows = units[u]
    const before = activeClients(units)
    if (rand() < 0.5 || rows.length === 0) {
      const row = { t: Math.floor(rand() * 70) - 5 + 0.5, type: pick(['entry', 'exit']), company: pick(companies) }
      const next = [...rows, row].sort((a, b) => a.t - b.t)
      const at = next.indexOf(row)
      const neighbour = at > 0 ? next[at - 1].company : null
      const nextUnits = units.map((r, i) => (i === u ? next : r))
      for (const c of changed(before, activeClients(nextUnits)))
        assert.ok(c === row.company || c === neighbour, `insert run ${run}: ${c}`)
    } else {
      const at = Math.floor(rand() * rows.length)
      const row = rows[at]
      const neighbour = at > 0 ? rows[at - 1].company : null
      const nextUnits = units.map((r, i) => (i === u ? rows.filter((x) => x !== row) : r))
      for (const c of changed(before, activeClients(nextUnits)))
        assert.ok(c === row.company || c === neighbour, `delete run ${run}: ${c}`)
    }
  }
})
