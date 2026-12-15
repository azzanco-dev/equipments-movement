const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')

// Migration 0249 (owner 2026-12-15, the slow pages: «طيب الحين فواتير
// الموردين»): supplier_dues_summary returns the ten chip counts of
// supplier_dues_counts and the sixteen figures of supplier_dues_stats in one
// row from one pass over the month's rows. Speed only: the two functions stay
// and the row equals theirs. Static checks on the migration text.
const DIR = path.join(__dirname, '..', 'supabase', 'migrations')
const FILE = '20261215180000_0249_supplier_dues_summary.sql'
const SQL = fs.readFileSync(path.join(DIR, FILE), 'utf8')
const strip = (s) => s.replace(/--[^\n]*/g, '')
const squash = (s) => strip(s).replace(/\s+/g, ' ').trim()
const CODE = squash(SQL)
const M0245 = fs.readFileSync(path.join(DIR, '20261214100000_0245_supplier_dues_readers.sql'), 'utf8')
const M0246 = fs.readFileSync(path.join(DIR, '20261215100000_0246_supplier_invoice_payment.sql'), 'utf8')
const SIG = 'date, uuid[], text[], uuid[], uuid[], text'
const between = (text, head, end) => {
  const from = text.indexOf(head)
  assert.ok(from >= 0, head)
  const to = text.indexOf(end, from)
  assert.ok(to > from, end)
  return text.slice(from, to)
}

test('0249 sorts after 0248, LF only, ends with the reload', () => {
  const files = fs.readdirSync(DIR).sort()
  assert.equal(files.filter((f) => /_0249_/.test(f)).length, 1)
  assert.ok(files.indexOf(FILE) > files.indexOf('20261215160000_0248_equipment_state_rows.sql'))
  assert.ok(!SQL.includes('\r'))
  assert.ok(CODE.endsWith("NOTIFY pgrst, 'reload schema';"))
})

test('one new sql function: STABLE, SECURITY INVOKER, no SET clause, authenticated only', () => {
  assert.equal((CODE.match(/\bCREATE\b/g) || []).length, 1)
  assert.ok(!/\b(DROP|ALTER|REPLACE|TRIGGER|POLICY|INSERT|UPDATE|DELETE|SECURITY DEFINER)\b/.test(CODE))
  const head = between(CODE, 'CREATE FUNCTION public.supplier_dues_summary(', ' AS $$')
  assert.match(head, /LANGUAGE sql STABLE SECURITY INVOKER$/)
  // 0247: a sql function with a SET clause is never inlined.
  assert.doesNotMatch(head, /\bSET\b/)
  assert.ok(
    CODE.includes(
      `REVOKE ALL ON FUNCTION public.supplier_dues_summary(${SIG}) FROM PUBLIC, anon; GRANT EXECUTE ON FUNCTION public.supplier_dues_summary(${SIG}) TO authenticated;`,
    ),
  )
})

test('the row is the columns of supplier_dues_counts then those of supplier_dues_stats', () => {
  const columns = (text, name) =>
    squash(between(text, `CREATE FUNCTION public.${name}(`, 'LANGUAGE sql'))
      .replace(/^.*RETURNS TABLE \(/, '')
      .replace(/\)\s*$/, '')
      .split(',')
      .map((c) => c.trim())
  const counts = columns(M0246, 'supplier_dues_counts')
  const stats = columns(M0246, 'supplier_dues_stats')
  assert.equal(counts.length, 10)
  assert.equal(stats.length, 16)
  assert.deepEqual(columns(SQL, 'supplier_dues_summary'), [...counts, ...stats])
})

test('the figures are the stats expressions; the counts are the counts expressions under the search', () => {
  const body = (text, name) => {
    const from = text.indexOf(`CREATE FUNCTION public.${name}(`)
    return squash(text.slice(text.indexOf('AS $$', from) + 5, text.indexOf('$$;', from)))
  }
  const list = (sql, tail) => {
    const s = sql.slice(sql.lastIndexOf('SELECT ') + 7, sql.lastIndexOf(tail))
    // split on top-level commas
    const out = []
    let depth = 0
    let cur = ''
    for (const ch of s) {
      if (ch === '(') depth++
      if (ch === ')') depth--
      if (ch === ',' && depth === 0) {
        out.push(cur.trim())
        cur = ''
      } else cur += ch
    }
    out.push(cur.trim())
    return out
  }
  const mine = list(body(SQL, 'supplier_dues_summary'), ' FROM base b')
  const counts = list(body(M0246, 'supplier_dues_counts'), ' FROM public.supplier_dues_units(')
  const stats = list(body(M0246, 'supplier_dues_stats'), ' FROM public.supplier_dues_units(')
  assert.equal(mine.length, 26)
  // The figures: the same expressions, over the alias b.
  assert.deepEqual(mine.slice(10), stats.map((e) => e.replaceAll('u.', 'b.')))
  // The counts: the same expressions with the search hit added to the FILTER.
  assert.deepEqual(
    mine.slice(0, 10),
    counts.map((e) => e.replaceAll('u.', 'b.').replace('FILTER (WHERE ', 'FILTER (WHERE b.hit AND ')),
  )
})

test('the search test is the one of supplier_dues_units, word for word', () => {
  const units = squash(between(M0245, 'CREATE FUNCTION public.supplier_dues_units(', '$$;'))
  const term = between(units, 'SELECT NULLIF(', ' AS term')
  const where = between(units, 'q.term IS NULL', ' ) ORDER BY v.equipment_code')
  const mine = squash(between(SQL, 'CREATE FUNCTION public.supplier_dues_summary(', '$$;'))
  assert.ok(mine.includes(term + ' AS term'))
  assert.ok(mine.includes('( ' + where.replaceAll('v.', 'u.') + ' ) AS hit'))
  // One pass: the rows are read once, without the search, and kept.
  assert.match(mine, /WITH base AS MATERIALIZED \(/)
  assert.equal((mine.match(/public\.supplier_dues_units\(/g) || []).length, 1)
  assert.match(mine, /public\.supplier_dues_units\( p_month, p_lessor_ids, p_owner_classes, p_company_ids, p_project_ids, NULL \) u/)
})

test('the header says why and that the two functions stay', () => {
  assert.ok(SQL.includes('طيب الحين فواتير الموردين'))
  assert.match(SQL, /supplier_dues_counts and supplier_dues_stats stay as they are/)
  assert.match(SQL, /NO SET clause on purpose \(0247/)
})
