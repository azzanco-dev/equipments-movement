-- ===========================================================================
-- 0282: «مديونيات العملاء» — one company's opening balance split by project
-- ===========================================================================
-- Owner 2026-12-23: «الحين مع الرصيد الافتتاحي ممكن اضيف 1200000 لشركة بس
-- تكون مقسمة حسب المشاريع», then «سوي النافذة اللي فيها الشركة وتحتها اسطر
-- المشاريع». A dialog where the company is chosen once, with its total and
-- one balance date, and under them lines of «مشروع + مبلغ» («بدون مشروع» a
-- line too) adding up to the total, saved in ONE call, all or nothing.
--
--   - receivable_company_balances(company): the company's existing opening
--     balances (one per project, one «بدون مشروع»), each with what is listed
--     under it, what is paid on it and the least amount it may take
--     (min_amount = listed + what is paid on its unlisted part). SECURITY
--     INVOKER: the 0276 RLS (receivables.view) decides the rows. The dialog
--     loads them as lines whose amount may change there.
--   - save_receivable_company_balances(company, date, total, note, lines):
--     lines = [{project_id | null, amount}]. Checks the whole first (the
--     lines add up to the total; one line per project), then runs 0276's
--     save_receivable_opening_balance once per line, in this one
--     transaction: every rule, token and event of that writer holds as it
--     is (receivables.manage, receivable_balance_exists,
--     breakdown_exceeds_balance, receivable_below_paid, balance_added /
--     balance_updated). A line of a project that already has a balance
--     changes that balance's AMOUNT only: its date, note, file and listed
--     invoices stay (passed back as they are); an unchanged amount is not
--     written. A new line takes the dialog's date and note. A balance of
--     the company missing from the lines is left as it is (deleting one is
--     the single dialog's). A refusal inside a line comes back with its
--     token and DETAIL 'line=<index from 0>', and nothing of the call stays.
--
-- 0276's function is not changed. Apply after 0277. No data statement.
--
-- New tokens (22023): invalid_lines (not an array, empty, more than 200,
-- or a line that is not {project_id, amount}), duplicate_project (two lines
-- of one project, or two «بدون مشروع»), split_total_mismatch (the lines do
-- not add up to the total; HINT says so).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT b.company_id, count(*) FROM public.receivable_opening_balances b GROUP BY 1;
--   SELECT * FROM public.receivable_company_balances('<a company id>');
--   -- Rolled back: a split over two projects, then a mismatch and a
--   -- duplicate, each refused with nothing left behind.
-- ===========================================================================

CREATE FUNCTION public.receivable_company_balances(p_company_id uuid)
RETURNS TABLE (
  id uuid,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  balance_date date,
  amount numeric,
  listed numeric,
  paid numeric,
  min_amount numeric,
  invoices integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  SELECT
    b.id,
    b.project_id,
    pr.name_ar AS project_name_ar,
    pr.name_en AS project_name_en,
    b.balance_date,
    b.amount,
    COALESCE(s.listed, 0)::numeric(14, 2) AS listed,
    COALESCE(s.paid, 0)::numeric(14, 2) AS paid,
    (COALESCE(s.listed, 0) + COALESCE(s.balance_paid, 0))::numeric(14, 2) AS min_amount,
    COALESCE(s.invoices, 0)::integer AS invoices
  FROM public.receivable_opening_balances b
  LEFT JOIN public.projects pr ON pr.id = b.project_id
  LEFT JOIN LATERAL (
    SELECT
      sum(r.total) FILTER (WHERE r.kind = 'old') AS listed,
      count(*) FILTER (WHERE r.kind = 'old') AS invoices,
      sum(pa.paid) AS paid,
      sum(pa.paid) FILTER (WHERE r.kind = 'balance') AS balance_paid
    FROM public.receivable_items r
    LEFT JOIN LATERAL (
      SELECT COALESCE(sum(a.amount), 0) AS paid
      FROM public.receivable_payment_allocations a
      JOIN public.receivable_payments p ON p.id = a.payment_id
      WHERE a.item_id = r.id
        AND p.status = 'posted'
    ) pa ON true
    WHERE r.opening_balance_id = b.id
  ) s ON true
  WHERE b.company_id = p_company_id
  ORDER BY b.project_id IS NULL, pr.name_ar, b.id;
$$;

COMMENT ON FUNCTION public.receivable_company_balances(uuid) IS
  '0282: the opening balances of one company (one per project, one «بدون مشروع» = project NULL, last): id, project and its names, date, amount, listed (its typed invoices), paid (posted shares on all its items), min_amount (listed + what is paid on its unlisted part: the least amount it may take), invoices (count listed). SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_company_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_company_balances(uuid) TO authenticated;

CREATE FUNCTION public.save_receivable_company_balances(
  p_company_id uuid,
  p_balance_date date,
  p_total numeric,
  p_note text,
  p_lines jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total numeric(14, 2);
  v_note text;
  v_line jsonb;
  v_index integer := 0;
  v_project uuid;
  v_amount numeric(14, 2);
  -- Unbounded: 200 lines could add up past numeric(14, 2) before the check.
  v_sum numeric := 0;
  v_projects uuid[] := '{}';
  v_no_project boolean := false;
  v_old public.receivable_opening_balances%ROWTYPE;
  v_listed jsonb;
  v_saved integer := 0;
  v_message text;
  v_state text;
  v_hint text;
BEGIN
  PERFORM public.assert_receivables_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_balance_date IS NULL OR p_balance_date > public.saudi_today() THEN
    RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023';
  END IF;
  IF p_total IS NULL OR p_total <= 0 OR p_total > 999999999999 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_total := round(p_total, 2);
  v_note := public.receivable_clean_note(p_note);
  IF p_lines IS NULL OR jsonb_typeof(p_lines) <> 'array'
     OR jsonb_array_length(p_lines) = 0 OR jsonb_array_length(p_lines) > 200 THEN
    RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023';
  END IF;

  -- The whole, checked before anything is written.
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(v_line) <> 'object' THEN
      RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END IF;
    BEGIN
      v_project := NULLIF(v_line ->> 'project_id', '')::uuid;
      v_amount := round((v_line ->> 'amount')::numeric, 2);
    EXCEPTION
      WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      -- A number past numeric(14, 2) («1e30»): the line's amount, not a raw error.
      WHEN numeric_value_out_of_range THEN
        RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END;
    IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 999999999999 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END IF;
    IF v_project IS NULL THEN
      IF v_no_project THEN
        RAISE EXCEPTION 'duplicate_project' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      END IF;
      v_no_project := true;
    ELSE
      IF v_project = ANY (v_projects) THEN
        RAISE EXCEPTION 'duplicate_project' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      END IF;
      v_projects := v_projects || v_project;
    END IF;
    v_sum := v_sum + v_amount;
    v_index := v_index + 1;
  END LOOP;
  IF v_sum <> v_total THEN
    RAISE EXCEPTION 'split_total_mismatch'
      USING ERRCODE = '22023',
            HINT = 'The lines do not add up to the total.';
  END IF;

  -- The company's balances, locked in id order before any of them changes.
  PERFORM 1 FROM public.receivable_opening_balances b
  WHERE b.company_id = p_company_id
  ORDER BY b.id
  FOR UPDATE;

  v_index := 0;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_project := NULLIF(v_line ->> 'project_id', '')::uuid;
    v_amount := round((v_line ->> 'amount')::numeric, 2);
    BEGIN
      SELECT * INTO v_old
      FROM public.receivable_opening_balances b
      WHERE b.company_id = p_company_id
        AND b.project_id IS NOT DISTINCT FROM v_project;
      IF NOT FOUND THEN
        PERFORM public.save_receivable_opening_balance(
          NULL, p_company_id, v_project, p_balance_date, v_amount, v_note, '[]'::jsonb
        );
        v_saved := v_saved + 1;
      ELSIF v_old.amount <> v_amount THEN
        -- Only the amount changes: its listed invoices go back as they are.
        SELECT COALESCE(jsonb_agg(jsonb_build_object(
                 'id', r.id,
                 'invoice_number', r.invoice_number,
                 'issue_date', r.issue_date,
                 'work_month', r.work_month_from,
                 'total', r.total
               ) ORDER BY r.issue_date, r.id), '[]'::jsonb)
        INTO v_listed
        FROM public.receivable_items r
        WHERE r.opening_balance_id = v_old.id
          AND r.kind = 'old';
        PERFORM public.save_receivable_opening_balance(
          v_old.id, p_company_id, v_old.project_id, v_old.balance_date, v_amount, v_old.note, v_listed
        );
        v_saved := v_saved + 1;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      -- The line's own refusal, with its place; the whole call is undone.
      GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
      RAISE EXCEPTION USING
        MESSAGE = v_message,
        ERRCODE = v_state,
        HINT = COALESCE(v_hint, ''),
        DETAIL = 'line=' || v_index;
    END;
    v_index := v_index + 1;
  END LOOP;

  RETURN v_saved;
END;
$$;

COMMENT ON FUNCTION public.save_receivable_company_balances(uuid, date, numeric, text, jsonb) IS
  '0282: one company''s opening balance split by project, all or nothing: p_lines = [{project_id | null, amount}] (invalid_lines; duplicate_project; each amount > 0, invalid_amount) adding up to p_total (split_total_mismatch), the date up to the Saudi today (invalid_balance_date), the note (invalid_note). Each line runs 0276''s save_receivable_opening_balance with every rule, token and event of it: a new project gets a balance on p_balance_date with p_note; an existing balance changes its amount only (date, note, file and listed invoices kept; an unchanged amount is not written); a balance missing from the lines stays. A line''s refusal keeps its token and gets DETAIL line=<index from 0>. Returns the balances written. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.save_receivable_company_balances(uuid, date, numeric, text, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_receivable_company_balances(uuid, date, numeric, text, jsonb) TO authenticated;

NOTIFY pgrst, 'reload schema';
