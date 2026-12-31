-- 0314: «في المحكمة» — the clients whose debt is before the court, marked in
-- «مديونيات العملاء».
--
-- Owner 2026-12-31: «بعض الشركات رافعين عليها في المحكمة, نبغى نميزها في
-- المديونيات عشان المحصلين مايتشتتون , لانهم خلاص محكمة مافي شغل للمحصلين».
--
-- What this migration does
--   1. Table receivable_court_companies: one row per client in court (the
--      row IS the mark), with an optional note, who marked it and when. Read
--      with receivables.view, written only by the two functions below.
--      Bringing a client back deletes the row, so nothing stale is left; the
--      history is in receivable_events.
--   2. receivable_events gains the types court_marked {note} and
--      court_cleared {note, marked_at}. They are the client's, not a line's:
--      project_id is NULL, and the screen shows them in the log of each of
--      his lines.
--   3. mark_receivable_company_court(company, note) and
--      clear_receivable_company_court(company), both receivables.manage.
--   4. receivable_court_list (security_invoker): the marks with the name of
--      who set them.
--   5. receivable_client_list: 0299's SELECT column for column, plus in_court
--      at the END (the filter of «العملاء», and «اقدم المديونيات» leaving
--      these clients out).
--
-- No figure changes: the board, the ages, the month chart, the statements and
-- «مصادقة حساب» keep counting these clients (the money is still owed). No
-- permission key is added and no stored row changes.
--
-- The screens work before it is applied: no badge, no action, no filter.
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   -- Before and after: the same row, and the same board.
--   SELECT count(*), sum(remaining), sum(total), sum(paid), sum(overdue)
--   FROM public.receivable_client_list;
--   SELECT public.receivables_board();
--   -- After: nobody is in court.
--   SELECT in_court, count(*) FROM public.receivable_client_list GROUP BY 1;

DO $$
BEGIN
  IF to_regprocedure('public.assert_receivables_manage()') IS NULL
     OR to_regprocedure('public.receivable_clean_note(text)') IS NULL THEN
    RAISE EXCEPTION '0314: apply 0276 first';
  END IF;
  IF to_regclass('public.receivable_credit_notes') IS NULL THEN
    RAISE EXCEPTION '0314: apply 0290 first';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = 'public.receivable_client_list'::regclass
      AND attname = 'has_units_inside'
      AND NOT attisdropped
  ) THEN
    RAISE EXCEPTION '0314: apply 0299 first';
  END IF;
END;
$$;

-- ===========================================================================
-- 1. The mark
-- ===========================================================================
CREATE TABLE public.receivable_court_companies (
  -- The mark goes with its client; a client with receivables cannot be
  -- deleted (0276's RESTRICT), so this cascade never reaches them.
  company_id uuid PRIMARY KEY REFERENCES public.companies(id) ON DELETE CASCADE,
  note text
    CONSTRAINT receivable_court_companies_note_check CHECK (note IS NULL OR char_length(note) BETWEEN 1 AND 500),
  marked_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  marked_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER set_receivable_court_companies_updated_at
  BEFORE UPDATE ON public.receivable_court_companies
  FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();

COMMENT ON TABLE public.receivable_court_companies IS
  '0314: the clients «في المحكمة»: one row per client with a court case against him, with an optional note (the case number), who marked him and when. No row = not in court. Read by receivables.view; written only by mark_receivable_company_court and clear_receivable_company_court; the history is in receivable_events.';

ALTER TABLE public.receivable_court_companies ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_receivable_court_companies ON public.receivable_court_companies
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));

REVOKE ALL ON public.receivable_court_companies FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.receivable_court_companies TO authenticated;

-- ===========================================================================
-- 2. The log's event types
-- ===========================================================================
ALTER TABLE public.receivable_events
  DROP CONSTRAINT receivable_events_type_check;
ALTER TABLE public.receivable_events
  ADD CONSTRAINT receivable_events_type_check CHECK (
    event_type IN (
      'invoice_added', 'invoice_updated', 'invoice_deleted',
      'balance_added', 'balance_updated', 'balance_deleted',
      'payment_recorded', 'payment_voided',
      'payment_updated',
      'credit_note_recorded', 'credit_note_voided',
      'court_marked', 'court_cleared'
    )
  );

-- ===========================================================================
-- 3. Writers
-- ===========================================================================
CREATE FUNCTION public.mark_receivable_company_court(
  p_company_id uuid,
  p_note text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_note text;
BEGIN
  PERFORM public.assert_receivables_manage();
  v_note := public.receivable_clean_note(p_note);

  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.receivable_court_companies (company_id, note, marked_by)
  VALUES (p_company_id, v_note, auth.uid())
  ON CONFLICT (company_id) DO NOTHING;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company_already_in_court' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payload, actor_id)
  VALUES (p_company_id, NULL, 'court_marked', jsonb_build_object('note', v_note), auth.uid());
END;
$$;

COMMENT ON FUNCTION public.mark_receivable_company_court(uuid, text) IS
  '0314: marks a client «في المحكمة» with an optional note (invalid_note over 500 characters; invalid_company; company_already_in_court). Event court_marked {note}. No figure changes. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.mark_receivable_company_court(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_receivable_company_court(uuid, text) TO authenticated;

CREATE FUNCTION public.clear_receivable_company_court(p_company_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_old public.receivable_court_companies%ROWTYPE;
BEGIN
  PERFORM public.assert_receivables_manage();

  DELETE FROM public.receivable_court_companies k
  WHERE k.company_id = p_company_id
  RETURNING k.* INTO v_old;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'company_not_in_court' USING ERRCODE = '55000';
  END IF;

  INSERT INTO public.receivable_events (company_id, project_id, event_type, payload, actor_id)
  VALUES (p_company_id, NULL, 'court_cleared',
          jsonb_build_object('note', v_old.note, 'marked_at', v_old.marked_at),
          auth.uid());
END;
$$;

COMMENT ON FUNCTION public.clear_receivable_company_court(uuid) IS
  '0314: brings a client back from «في المحكمة»: the mark is deleted (company_not_in_court when there is none). Event court_cleared {note, marked_at} keeps what it was. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.clear_receivable_company_court(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.clear_receivable_company_court(uuid) TO authenticated;

-- ===========================================================================
-- 4. The marks with who set them
-- ===========================================================================
CREATE VIEW public.receivable_court_list
WITH (security_invoker = true)
AS
SELECT
  k.company_id,
  k.note,
  k.marked_by,
  pn.full_name AS marked_by_name,
  k.marked_at
FROM public.receivable_court_companies k
LEFT JOIN public.profile_names pn ON pn.id = k.marked_by;

COMMENT ON VIEW public.receivable_court_list IS
  '0314: the clients «في المحكمة» with the note, who marked them and when. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_court_list FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.receivable_court_list TO authenticated;

-- ===========================================================================
-- 5. The «العملاء» list: 0299's columns, then in_court
-- ===========================================================================
CREATE OR REPLACE VIEW public.receivable_client_list
WITH (security_invoker = true)
AS
SELECT
  p.company_id,
  min(p.company_name_ar) AS company_name_ar,
  min(p.company_name_en) AS company_name_en,
  count(*) FILTER (WHERE p.project_id IS NOT NULL)::integer AS projects,
  bool_or(p.project_id IS NULL) AS has_no_project,
  sum(p.invoices)::integer AS invoices,
  sum(p.total)::numeric(14, 2) AS total,
  sum(p.paid)::numeric(14, 2) AS paid,
  sum(p.remaining)::numeric(14, 2) AS remaining,
  sum(p.overdue)::numeric(14, 2) AS overdue,
  sum(p.late_items)::integer AS late_items,
  sum(p.open_items)::integer AS open_items,
  max(p.oldest_open_age) AS oldest_open_age,
  max(p.last_paid_on) AS last_paid_on,
  concat_ws(' ', min(p.company_name_ar), min(p.company_name_en),
            string_agg(concat_ws(' ', p.project_name_ar, p.project_name_en), ' ')) AS search_text,
  (SELECT c.has_units_inside FROM public.companies c WHERE c.id = p.company_id) AS has_units_inside,
  EXISTS (SELECT 1 FROM public.receivable_court_companies k WHERE k.company_id = p.company_id) AS in_court
FROM public.receivable_project_list p
GROUP BY p.company_id;

COMMENT ON VIEW public.receivable_client_list IS
  '0277: one row per client: his projects (and whether a «بدون مشروع» line shows), invoices, total, paid, remaining, overdue, late and open items, the oldest open age, the last payment day; search_text covers his projects. 0299: has_units_inside, the client''s status «نشط» / «غير نشط» (companies.has_units_inside of 0289), for the filter «الحالة». 0314: in_court, the client is «في المحكمة» (a row in receivable_court_companies); the figures count him all the same. security_invoker: receivables.view.';

REVOKE ALL ON public.receivable_client_list FROM PUBLIC, anon;
GRANT SELECT ON public.receivable_client_list TO authenticated;

-- ===========================================================================
-- 6. Guard
-- ===========================================================================
DO $$
DECLARE
  v_view oid := 'public.receivable_client_list'::regclass;
  v_last text;
  v_name text;
BEGIN
  SELECT attname INTO v_last
  FROM pg_attribute
  WHERE attrelid = v_view AND attnum > 0 AND NOT attisdropped
  ORDER BY attnum DESC
  LIMIT 1;
  IF v_last IS DISTINCT FROM 'in_court'
     OR (SELECT count(*) FROM pg_attribute
         WHERE attrelid = v_view AND attnum > 0 AND NOT attisdropped) <> 17 THEN
    RAISE EXCEPTION '0314 guard: receivable_client_list must have 17 columns, in_court last';
  END IF;

  FOREACH v_name IN ARRAY ARRAY['public.receivable_client_list', 'public.receivable_court_list'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class
      WHERE oid = v_name::regclass AND 'security_invoker=true' = ANY (reloptions)
    ) THEN
      RAISE EXCEPTION '0314 guard: % must be security_invoker', v_name;
    END IF;
  END LOOP;

  IF NOT (SELECT relrowsecurity FROM pg_class
          WHERE oid = 'public.receivable_court_companies'::regclass) THEN
    RAISE EXCEPTION '0314 guard: receivable_court_companies has no RLS';
  END IF;

  FOREACH v_name IN ARRAY ARRAY[
    'public.receivable_court_companies',
    'public.receivable_court_list',
    'public.receivable_client_list'
  ] LOOP
    IF NOT has_table_privilege('authenticated', v_name, 'SELECT')
       OR has_table_privilege('anon', v_name, 'SELECT') THEN
      RAISE EXCEPTION '0314 guard: the read grants of % are wrong', v_name;
    END IF;
  END LOOP;
  IF has_table_privilege('authenticated', 'public.receivable_court_companies', 'INSERT')
     OR has_table_privilege('authenticated', 'public.receivable_court_companies', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.receivable_court_companies', 'DELETE') THEN
    RAISE EXCEPTION '0314 guard: receivable_court_companies is written only by its functions';
  END IF;

  FOREACH v_name IN ARRAY ARRAY[
    'public.mark_receivable_company_court(uuid, text)',
    'public.clear_receivable_company_court(uuid)'
  ] LOOP
    IF NOT has_function_privilege('authenticated', v_name, 'EXECUTE')
       OR has_function_privilege('anon', v_name, 'EXECUTE') THEN
      RAISE EXCEPTION '0314 guard: the grants of % are wrong', v_name;
    END IF;
  END LOOP;
END;
$$;

NOTIFY pgrst, 'reload schema';
