-- ===========================================================================
-- 0282: «مديونيات العملاء» — ONE opening-balance dialog per company
-- ===========================================================================
-- Owner 2026-12-23: «الحين مع الرصيد الافتتاحي ممكن اضيف 1200000 لشركة بس
-- تكون مقسمة حسب المشاريع», then «سوي النافذة اللي فيها الشركة وتحتها اسطر
-- المشاريع», and when a second dialog stood beside the first: «لا خليه واحد
-- ليش نموذجين». So «رصيد افتتاحي» is ONE dialog: the company once, then one
-- line per project («بدون مشروع» a line too), each line a whole opening
-- balance (date, amount, note, its listed invoices), lines added, changed
-- or removed, and the whole dialog saved in ONE call, all or nothing.
--
--   - receivable_company_balances(company): the company's balances, each
--     with its note, file, what is listed under it, what is paid on it and
--     what is paid on its unlisted part. SECURITY INVOKER: the 0276 RLS
--     (receivables.view) decides the rows. The listed invoices themselves
--     are read from receivable_item_list (0277) by the screen.
--   - save_receivable_company_balances(company, total, lines, remove):
--       lines  = [{id?, project_id?, balance_date?, amount, note?, invoices?}]
--                id = an existing balance of the company (its project
--                stays); no id = a new balance of project_id (null =
--                «بدون مشروع»). balance_date / note / invoices left out of
--                an existing line keep theirs (invoices = [{id?,
--                invoice_number, issue_date?, work_month?, total}], 0276's
--                shape); on a new line they are required / empty / none.
--       remove = ids of the company's balances to delete.
--       total  = NULL, or what the lines must add up to (the dialog's
--                «اجمالي رصيد الشركة» when it has two lines or more).
--     The whole is checked first, the company's balances are locked in id
--     order, the removed ones go through 0276's delete_receivable_opening_
--     balance and every line through 0276's save_receivable_opening_balance,
--     in this one transaction: every rule, token and event of those writers
--     holds as it is (receivables.manage, receivable_balance_exists,
--     breakdown_exceeds_balance, receivable_below_paid,
--     receivable_item_has_payments, duplicate_invoice_number,
--     receivable_invoice_number_taken, invalid_issue_date, invalid_note …,
--     balance_added / balance_updated / balance_deleted). A balance of the
--     company in neither list stays as it is, and so does an existing line
--     that changes nothing (amount, date and note as stored, its invoices
--     left out or the same by id, number, date, work month and total): it
--     is not written, so no updated_at moves and no balance_updated is
--     logged for the lines nobody touched. A refusal raised for a line
--     keeps its token and gets DETAIL 'line=<index from 0>'; for a removal
--     DETAIL 'remove=<index from 0>'; nothing of the call stays. Returns
--     {"ids": [the balance of each line, in line order], "removed_files":
--     [the file paths of the removed balances]} so the screen can attach
--     a line's file and clear the removed objects after.
--
-- 0276's functions are not changed. Apply after 0277. No data statement.
--
-- New tokens (22023): invalid_lines (not an array, more than 200 lines, no
-- line and nothing removed, a malformed line or removal, a line id that is
-- not a balance of the company, an id twice or both kept and removed),
-- duplicate_project (two lines of one project, or two «بدون مشروع»),
-- split_total_mismatch (the lines do not add up to the total; HINT says
-- so).
--
-- ===========================================================================
-- READ-ONLY checks for the rehearsal
-- ===========================================================================
--   SELECT b.company_id, count(*) FROM public.receivable_opening_balances b GROUP BY 1;
--   SELECT * FROM public.receivable_company_balances('<a company id>');
--   -- Rolled back: a split over two projects + «بدون مشروع» with listed
--   -- invoices on one; an existing balance's amount and invoices changed
--   -- together; a removal; then a mismatch, a duplicate project, a removal
--   -- with a payment, a line under what is paid — each refused with its
--   -- DETAIL and nothing left behind.
-- ===========================================================================

CREATE FUNCTION public.receivable_company_balances(p_company_id uuid)
RETURNS TABLE (
  id uuid,
  project_id uuid,
  project_name_ar text,
  project_name_en text,
  balance_date date,
  amount numeric,
  note text,
  file_path text,
  file_name text,
  file_size integer,
  listed numeric,
  paid numeric,
  balance_paid numeric,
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
    b.note,
    b.file_path,
    b.file_name,
    b.file_size,
    COALESCE(s.listed, 0)::numeric(14, 2) AS listed,
    COALESCE(s.paid, 0)::numeric(14, 2) AS paid,
    COALESCE(s.balance_paid, 0)::numeric(14, 2) AS balance_paid,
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
  '0282: the opening balances of one company (one per project, one «بدون مشروع» = project NULL, last): id, project and its names, date, amount, note, file (path, name, size), listed (its typed invoices), paid (posted shares on all its items), balance_paid (posted shares on its unlisted part), invoices (count listed). SECURITY INVOKER: receivables.view.';

REVOKE ALL ON FUNCTION public.receivable_company_balances(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.receivable_company_balances(uuid) TO authenticated;

CREATE FUNCTION public.save_receivable_company_balances(
  p_company_id uuid,
  p_total numeric,
  p_lines jsonb,
  p_remove uuid[]
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_total numeric(14, 2);
  v_line jsonb;
  v_index integer;
  v_id uuid;
  v_project uuid;
  v_amount numeric(14, 2);
  -- Unbounded: 200 lines could add up past numeric(14, 2) before the check.
  v_sum numeric := 0;
  v_ids uuid[] := '{}';
  v_projects uuid[] := '{}';
  v_no_project boolean := false;
  v_remove uuid[] := COALESCE(p_remove, '{}');
  v_old public.receivable_opening_balances%ROWTYPE;
  v_date date;
  v_note text;
  v_invoices jsonb;
  v_same boolean;
  v_saved uuid[] := '{}';
  v_files text[] := '{}';
  v_file text;
  v_message text;
  v_state text;
  v_hint text;
BEGIN
  PERFORM public.assert_receivables_manage();

  IF p_company_id IS NULL OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_total IS NOT NULL THEN
    IF p_total <= 0 OR p_total > 999999999999 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
    END IF;
    v_total := round(p_total, 2);
  END IF;
  IF p_lines IS NULL THEN
    p_lines := '[]'::jsonb;
  END IF;
  IF jsonb_typeof(p_lines) <> 'array' OR jsonb_array_length(p_lines) > 200
     OR (jsonb_array_length(p_lines) = 0 AND cardinality(v_remove) = 0) THEN
    RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023';
  END IF;

  -- The removals: balances of this company, each once.
  FOR v_index IN 1 .. cardinality(v_remove) LOOP
    IF v_remove[v_index] IS NULL
       OR v_remove[v_index] = ANY (v_remove[1 : v_index - 1])
       OR NOT EXISTS (
         SELECT 1 FROM public.receivable_opening_balances b
         WHERE b.id = v_remove[v_index] AND b.company_id = p_company_id
       ) THEN
      RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'remove=' || (v_index - 1);
    END IF;
  END LOOP;

  -- The lines, checked as a whole before anything is written.
  v_index := 0;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    IF jsonb_typeof(v_line) <> 'object'
       OR (v_line ? 'invoices' AND jsonb_typeof(v_line -> 'invoices') NOT IN ('array', 'null')) THEN
      RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END IF;
    BEGIN
      v_id := NULLIF(v_line ->> 'id', '')::uuid;
      v_project := NULLIF(v_line ->> 'project_id', '')::uuid;
      v_amount := round((v_line ->> 'amount')::numeric, 2);
    EXCEPTION
      WHEN invalid_text_representation THEN
        RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      -- A number past numeric(14, 2) («1e30»): the line's amount, not a raw error.
      WHEN numeric_value_out_of_range THEN
        RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END;
    BEGIN
      v_date := NULLIF(v_line ->> 'balance_date', '')::date;
    EXCEPTION WHEN invalid_datetime_format OR datetime_field_overflow OR invalid_text_representation THEN
      RAISE EXCEPTION 'invalid_balance_date' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END;
    IF v_amount IS NULL OR v_amount <= 0 OR v_amount > 999999999999 THEN
      RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
    END IF;
    IF v_id IS NOT NULL THEN
      -- An existing balance: of this company, once, not also removed; its
      -- project is its own.
      IF v_id = ANY (v_ids) OR v_id = ANY (v_remove) THEN
        RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      END IF;
      SELECT b.project_id INTO v_project
      FROM public.receivable_opening_balances b
      WHERE b.id = v_id AND b.company_id = p_company_id;
      IF NOT FOUND THEN
        RAISE EXCEPTION 'invalid_lines' USING ERRCODE = '22023', DETAIL = 'line=' || v_index;
      END IF;
      v_ids := v_ids || v_id;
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
  IF v_total IS NOT NULL AND v_sum <> v_total THEN
    RAISE EXCEPTION 'split_total_mismatch'
      USING ERRCODE = '22023',
            HINT = 'The lines do not add up to the total.';
  END IF;

  -- The company's balances, locked in id order before any of them changes.
  PERFORM 1 FROM public.receivable_opening_balances b
  WHERE b.company_id = p_company_id
  ORDER BY b.id
  FOR UPDATE;

  -- The removals first (a project removed and added again is free again),
  -- through 0276's delete with its rules.
  FOR v_index IN 1 .. cardinality(v_remove) LOOP
    BEGIN
      v_file := public.delete_receivable_opening_balance(v_remove[v_index]);
      IF v_file IS NOT NULL THEN
        v_files := v_files || v_file;
      END IF;
    EXCEPTION WHEN OTHERS THEN
      GET STACKED DIAGNOSTICS v_message = MESSAGE_TEXT, v_state = RETURNED_SQLSTATE, v_hint = PG_EXCEPTION_HINT;
      RAISE EXCEPTION USING
        MESSAGE = v_message,
        ERRCODE = v_state,
        HINT = COALESCE(v_hint, ''),
        DETAIL = 'remove=' || (v_index - 1);
    END;
  END LOOP;

  -- Every line through 0276's writer: its amount and its listed invoices
  -- travel together.
  v_index := 0;
  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_id := NULLIF(v_line ->> 'id', '')::uuid;
    v_amount := round((v_line ->> 'amount')::numeric, 2);
    BEGIN
      IF v_id IS NULL THEN
        v_saved := v_saved || public.save_receivable_opening_balance(
          NULL,
          p_company_id,
          NULLIF(v_line ->> 'project_id', '')::uuid,
          NULLIF(v_line ->> 'balance_date', '')::date,
          v_amount,
          v_line ->> 'note',
          COALESCE(NULLIF(v_line -> 'invoices', 'null'::jsonb), '[]'::jsonb)
        );
      ELSE
        SELECT * INTO v_old FROM public.receivable_opening_balances b WHERE b.id = v_id;
        v_date := CASE WHEN v_line ? 'balance_date'
                       THEN NULLIF(v_line ->> 'balance_date', '')::date
                       ELSE v_old.balance_date END;
        v_note := CASE WHEN v_line ? 'note' THEN v_line ->> 'note' ELSE v_old.note END;
        -- Unchanged (its amount, date and note as stored, its invoices left
        -- out or the same): not written. 0276's writer would update the
        -- balance and its items (moving updated_at) and log balance_updated
        -- for every untouched line of the dialog. Its id still returns, so
        -- the screen can attach a file to it.
        v_same := v_amount = v_old.amount
          AND v_date IS NOT DISTINCT FROM v_old.balance_date
          AND public.receivable_clean_note(v_note) IS NOT DISTINCT FROM v_old.note;
        IF v_same AND v_line ? 'invoices' AND jsonb_typeof(v_line -> 'invoices') = 'array' THEN
          -- The same invoices: as many as stored, each with a distinct id of
          -- a stored one and its number, date (none = the balance date),
          -- work month and total. A new one (no id) or a missing one is a
          -- change; a malformed one too (the writer then names it).
          BEGIN
            SELECT
              jsonb_array_length(v_line -> 'invoices') = (
                SELECT count(*) FROM public.receivable_items r
                WHERE r.opening_balance_id = v_id AND r.kind = 'old'
              )
              AND jsonb_array_length(v_line -> 'invoices') = (
                SELECT count(DISTINCT NULLIF(e.value ->> 'id', ''))
                FROM jsonb_array_elements(v_line -> 'invoices') e
              )
              AND NOT EXISTS (
                SELECT 1 FROM jsonb_array_elements(v_line -> 'invoices') e
                WHERE NOT EXISTS (
                  SELECT 1 FROM public.receivable_items r
                  WHERE r.opening_balance_id = v_id
                    AND r.kind = 'old'
                    AND r.id = NULLIF(e.value ->> 'id', '')::uuid
                    AND r.invoice_number = btrim(e.value ->> 'invoice_number')
                    AND r.issue_date = COALESCE(NULLIF(e.value ->> 'issue_date', '')::date, v_date)
                    AND r.work_month_from IS NOT DISTINCT FROM
                        public.receivable_work_month(NULLIF(e.value ->> 'work_month', '')::date)
                    AND r.total = round((e.value ->> 'total')::numeric, 2)
                )
              )
            INTO v_same;
          EXCEPTION WHEN OTHERS THEN
            v_same := false;
          END;
        END IF;
        IF v_line ? 'invoices' AND jsonb_typeof(v_line -> 'invoices') = 'array' THEN
          v_invoices := v_line -> 'invoices';
        ELSE
          -- Left out: its listed invoices go back as they are.
          SELECT COALESCE(jsonb_agg(jsonb_build_object(
                   'id', r.id,
                   'invoice_number', r.invoice_number,
                   'issue_date', r.issue_date,
                   'work_month', r.work_month_from,
                   'total', r.total
                 ) ORDER BY r.issue_date, r.id), '[]'::jsonb)
          INTO v_invoices
          FROM public.receivable_items r
          WHERE r.opening_balance_id = v_id
            AND r.kind = 'old';
        END IF;
        IF v_same THEN
          v_saved := v_saved || v_id;
        ELSE
          v_saved := v_saved || public.save_receivable_opening_balance(
            v_id, p_company_id, v_old.project_id, v_date, v_amount, v_note, v_invoices
          );
        END IF;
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

  RETURN jsonb_build_object('ids', to_jsonb(v_saved), 'removed_files', to_jsonb(v_files));
END;
$$;

COMMENT ON FUNCTION public.save_receivable_company_balances(uuid, numeric, jsonb, uuid[]) IS
  '0282: «رصيد افتتاحي» of one company as a whole, all or nothing: p_lines = [{id?, project_id?, balance_date?, amount, note?, invoices?}] (an id = an existing balance of the company, its project kept, a left-out date / note / invoices kept; no id = a new balance of project_id, NULL = «بدون مشروع»), p_remove = balances of the company to delete, p_total NULL or what the lines add up to (split_total_mismatch). Checked first: invalid_company, invalid_amount, invalid_balance_date, invalid_lines, duplicate_project. Then removals through delete_receivable_opening_balance and lines through save_receivable_opening_balance (0276), with all their rules, tokens and events; a refusal gets DETAIL line=<n> or remove=<n>. A balance in neither list stays; an existing line that changes nothing is not written (no updated_at, no event). Returns {ids: per line, unchanged ones included, removed_files}. Needs receivables.manage.';

REVOKE ALL ON FUNCTION public.save_receivable_company_balances(uuid, numeric, jsonb, uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_receivable_company_balances(uuid, numeric, jsonb, uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
