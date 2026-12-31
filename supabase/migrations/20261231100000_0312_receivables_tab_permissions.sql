-- 0312: one permission per tab of «مديونيات العملاء».
--
-- Owner 2026-12-31: «سوي محادثة فرعية تسوي صلاحيات للمديونيات حسب التابات
-- حقها». The page has four tabs; each gets a VIEW key of its own, so a role
-- sees only the tabs it holds.
--
-- What this migration does
--   1. Four permission keys (group receivables, unscoped, each requiring
--      receivables.view), listed under «عرض» in the order of the tabs:
--      receivables.tab.overview / .clients / .invoices / .payments.
--      receivables.view stays the gate of the section (the sidebar, the page,
--      the client page, the statement, the confirmation letter);
--      receivables.payments and receivables.manage do not change.
--      Grants: all four to `admin`, and to every role that holds
--      receivables.view today, so nobody loses a tab. A copy of that day's
--      grants, not a link: a role that gets receivables.view later is given
--      its tabs on the roles page.
--   2. receivable_month_columns() (0279), the only reader one tab has to
--      itself («نظرة عامة»), answers only a holder of receivables.view AND
--      receivables.tab.overview: anyone else gets no row (before, a caller
--      without receivables.view got thirteen columns of zeros). The figures
--      do not change. Its body is 0279's plus that condition.
--
-- The other readers serve more than one tab, the client page, the statement
-- or the payment dialogs (receivables_board, receivable_item_list,
-- receivable_client_list, receivable_project_list, receivable_payment_list),
-- so they stay on receivables.view alone: for «العملاء», «الفواتير» and
-- «السدادات» the key hides the tab in the screen (enforced_in 'interface').
--
-- No policy, view, writer or stored receivable changes.
--
-- Rollout: apply BEFORE the screens that check the keys. Until it is applied
-- nobody holds them, and those screens would show no tab at all.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   -- Before and after, as the admin: the same thirteen rows.
--   SELECT * FROM public.receivable_month_columns();
--   -- After: every holder of receivables.view holds the four tabs.
--   SELECT role_key, array_agg(permission_key ORDER BY permission_key)
--   FROM public.role_permissions
--   WHERE permission_key LIKE 'receivables.%' GROUP BY role_key;
--   -- As a user of a role with receivables.view but without
--   -- receivables.tab.overview: receivable_month_columns() gives no row and
--   -- receivables_board() still answers.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.permissions WHERE key = 'receivables.view') THEN
    RAISE EXCEPTION '0312: apply 0276 first';
  END IF;
  IF to_regprocedure('public.receivable_month_columns()') IS NULL THEN
    RAISE EXCEPTION '0312: apply 0279 first';
  END IF;
END;
$$;

-- ===========================================================================
-- 1. Permission keys
-- ===========================================================================
INSERT INTO public.permissions (
  key, group_key, name_ar, name_en, description_ar, description_en,
  scoped, scopes, requires, admin_only, enforced_in, sort
) VALUES
(
  'receivables.tab.overview', 'receivables',
  'مديونيات العملاء: تبويب «نظرة عامة»', 'Receivables: Overview tab',
  'عرض تبويب «نظرة عامة»: ارقام المديونيات واقدمها واعمارها والفواتير حسب الشهر.',
  'Show the Overview tab: the receivables figures, the oldest accounts, the ages and the invoices by month.',
  false, NULL, ARRAY['receivables.view'], false, 'database', 1302
),
(
  'receivables.tab.clients', 'receivables',
  'مديونيات العملاء: تبويب «العملاء»', 'Receivables: Clients tab',
  'عرض تبويب «العملاء»: قائمة العملاء ومشاريعهم وما على كل واحد.',
  'Show the Clients tab: the list of clients with their projects and what each one owes.',
  false, NULL, ARRAY['receivables.view'], false, 'interface', 1304
),
(
  'receivables.tab.invoices', 'receivables',
  'مديونيات العملاء: تبويب «الفواتير»', 'Receivables: Invoices tab',
  'عرض تبويب «الفواتير»: قائمة فواتير كل العملاء وحالاتها.',
  'Show the Invoices tab: the list of every client''s invoices and their statuses.',
  false, NULL, ARRAY['receivables.view'], false, 'interface', 1306
),
(
  'receivables.tab.payments', 'receivables',
  'مديونيات العملاء: تبويب «السدادات»', 'Receivables: Payments tab',
  'عرض تبويب «السدادات»: قائمة السدادات المسجلة لكل العملاء. تسجيل السداد له صلاحيته.',
  'Show the Payments tab: the list of every client''s recorded payments. Recording a payment has its own permission.',
  false, NULL, ARRAY['receivables.view'], false, 'interface', 1308
)
ON CONFLICT (key) DO NOTHING;

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES
  ('admin', 'receivables.tab.overview', NULL),
  ('admin', 'receivables.tab.clients', NULL),
  ('admin', 'receivables.tab.invoices', NULL),
  ('admin', 'receivables.tab.payments', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- Every role that sees the page today keeps its four tabs.
INSERT INTO public.role_permissions (role_key, permission_key, scope)
SELECT rp.role_key, k.key, NULL
FROM public.role_permissions rp
CROSS JOIN (VALUES
  ('receivables.tab.overview'),
  ('receivables.tab.clients'),
  ('receivables.tab.invoices'),
  ('receivables.tab.payments')
) AS k(key)
WHERE rp.permission_key = 'receivables.view'
ON CONFLICT (role_key, permission_key) DO NOTHING;

-- ===========================================================================
-- 2. The reader of «نظرة عامة»
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.receivable_month_columns()
RETURNS TABLE (
  seq integer,
  month date,
  total numeric,
  paid numeric,
  remaining numeric,
  overdue numeric,
  items integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH bounds AS (
    SELECT (date_trunc('month', public.saudi_today()) - interval '11 months')::date AS first_month
  ),
  columns AS (
    SELECT 0 AS seq, NULL::date AS month
    UNION ALL
    SELECT g.n, (b.first_month + make_interval(months => g.n - 1))::date
    FROM bounds b
    CROSS JOIN generate_series(1, 12) AS g(n)
  ),
  tagged AS (
    SELECT
      i.total,
      i.paid,
      i.remaining,
      i.status,
      CASE
        WHEN i.kind = 'balance' OR i.issue_date < b.first_month THEN 0
        -- A day after the current month (a sales invoice dated ahead)
        -- counts in the current month.
        ELSE LEAST(
          (
            (extract(year FROM i.issue_date) - extract(year FROM b.first_month)) * 12
            + extract(month FROM i.issue_date) - extract(month FROM b.first_month)
          )::integer + 1,
          12
        )
      END AS seq
    FROM public.receivable_item_list i
    CROSS JOIN bounds b
  )
  SELECT
    c.seq,
    c.month,
    COALESCE(sum(t.total), 0)::numeric(14, 2) AS total,
    COALESCE(sum(t.paid), 0)::numeric(14, 2) AS paid,
    COALESCE(sum(t.remaining), 0)::numeric(14, 2) AS remaining,
    COALESCE(sum(t.remaining) FILTER (WHERE t.status = 'late'), 0)::numeric(14, 2) AS overdue,
    count(t.seq)::integer AS items
  FROM columns c
  LEFT JOIN tagged t ON t.seq = c.seq
  -- 0312: the tab's own key beside the section's; without both, no row.
  WHERE (SELECT public.has_permission('receivables.view'))
    AND (SELECT public.has_permission('receivables.tab.overview'))
  GROUP BY c.seq, c.month
  ORDER BY c.seq;
$$;

COMMENT ON FUNCTION public.receivable_month_columns() IS
  '0279: the columns of the «نظرة عامة» chart, ordered by seq: seq 0 «اقدم» (month NULL) = the items issued before the twelve months plus every opening balance''s unlisted part; seq 1..12 = the twelve months up to the Saudi current month (month = its first day) with the items by issue date. Each: total, paid, remaining, overdue (the remaining of late items) and the item count. SECURITY INVOKER. 0312: only for a holder of receivables.view and receivables.tab.overview; no row otherwise.';

REVOKE ALL ON FUNCTION public.receivable_month_columns() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_month_columns() TO authenticated;

-- ===========================================================================
-- 3. Guard
-- ===========================================================================
DO $$
DECLARE
  v_tabs constant text[] := ARRAY[
    'receivables.tab.overview',
    'receivables.tab.clients',
    'receivables.tab.invoices',
    'receivables.tab.payments'
  ];
BEGIN
  IF (SELECT count(*) FROM public.role_permissions
      WHERE role_key = 'admin' AND permission_key = ANY (v_tabs)) <> 4 THEN
    RAISE EXCEPTION '0312 guard: the admin role must hold the four tab keys';
  END IF;
  -- The holders of the page and the holders of its tabs are the same roles.
  IF EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    CROSS JOIN unnest(v_tabs) AS tab(key)
    WHERE rp.permission_key = 'receivables.view'
      AND NOT EXISTS (
        SELECT 1 FROM public.role_permissions r
        WHERE r.role_key = rp.role_key AND r.permission_key = tab.key
      )
  ) THEN
    RAISE EXCEPTION '0312 guard: a role that sees the receivables lost a tab';
  END IF;
  IF EXISTS (
    SELECT 1
    FROM public.role_permissions rp
    WHERE rp.permission_key = ANY (v_tabs)
      AND NOT EXISTS (
        SELECT 1 FROM public.role_permissions r
        WHERE r.role_key = rp.role_key AND r.permission_key = 'receivables.view'
      )
  ) THEN
    RAISE EXCEPTION '0312 guard: a role holds a tab key without receivables.view';
  END IF;
  IF (SELECT prosecdef FROM pg_proc
      WHERE oid = 'public.receivable_month_columns()'::regprocedure) THEN
    RAISE EXCEPTION '0312 guard: receivable_month_columns must stay SECURITY INVOKER';
  END IF;
  IF has_function_privilege('anon', 'public.receivable_month_columns()', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.receivable_month_columns()', 'EXECUTE') THEN
    RAISE EXCEPTION '0312 guard: the grants of receivable_month_columns are wrong';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
