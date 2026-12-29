-- ===========================================================================
-- 0306: «مصادقة حساب» — the balance date may be a coming day
-- ===========================================================================
-- Owner 2026-12-29: «خلي تاريخ الرصيد في المطابقة اقدر اختار ايام قادمة». A
-- letter printed today may ask the client to confirm the balance of a day
-- that has not come yet (the end of the month or of the year). 0297 refused
-- a balance date after the Saudi today in two places: the writer and the
-- table's CHECK (balance_date <= issued_on).
--
-- A. The CHECK keeps its year rule only (the number's year is the year of
--    «تاريخ الطلب»). No stored row changes.
-- B. issue_receivable_confirmation: verbatim from 0297 but the date rule:
--    NULL is refused, and a day more than a year (366 days) after the Saudi
--    today is refused as a typing slip, both with invalid_balance_date. The
--    amount is still read here from the statement up to that day.
-- Same signature, security, search_path and grants (CREATE OR REPLACE keeps
-- them).

-- ===========================================================================
-- A. The dates check: the year rule only
-- ===========================================================================
ALTER TABLE public.receivable_account_confirmations
  DROP CONSTRAINT receivable_account_confirmations_dates_check;
ALTER TABLE public.receivable_account_confirmations
  ADD CONSTRAINT receivable_account_confirmations_dates_check
    CHECK (year = extract(year FROM issued_on)::integer);

-- ===========================================================================
-- B. The writer: a coming balance date is accepted
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.issue_receivable_confirmation(
  p_company_id uuid,
  p_project_id uuid,
  p_whole_company boolean,
  p_balance_date date
)
RETURNS public.receivable_account_confirmations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_today date := public.saudi_today();
  v_year integer := extract(year FROM public.saudi_today())::integer;
  v_amount numeric;
  v_serial integer;
  v_row public.receivable_account_confirmations;
BEGIN
  IF auth.uid() IS NULL OR NOT public.has_permission('receivables.view') THEN
    RAISE EXCEPTION 'receivables_view_required'
      USING ERRCODE = '42501',
            HINT = 'A balance confirmation needs the receivables.view permission.';
  END IF;

  -- 0306: a coming day is allowed, up to a year after the Saudi today.
  IF p_balance_date IS NULL OR p_balance_date > v_today + 366 THEN
    RAISE EXCEPTION 'invalid_balance_date'
      USING ERRCODE = '22023',
            HINT = 'The balance date is a day up to a year after today (Saudi time).';
  END IF;

  IF p_whole_company IS NULL OR (p_whole_company AND p_project_id IS NOT NULL) THEN
    RAISE EXCEPTION 'invalid_confirmation_scope'
      USING ERRCODE = '22023',
            HINT = 'Either the whole client (no project) or one of its lines.';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'receivable_company_not_found'
      USING ERRCODE = 'P0002';
  END IF;

  -- The statement's own balance on the date: every debit minus every credit
  -- dated up to it (the opening row adds nothing without a start date).
  IF p_whole_company THEN
    SELECT COALESCE(sum(s.debit - s.credit), 0) INTO v_amount
    FROM public.receivable_company_statement(p_company_id, NULL, p_balance_date) s;
  ELSE
    SELECT COALESCE(sum(s.debit - s.credit), 0) INTO v_amount
    FROM public.receivable_statement(p_company_id, p_project_id, NULL, p_balance_date) s;
  END IF;
  v_amount := round(v_amount, 2);

  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'confirmation_balance_not_due'
      USING ERRCODE = '22023',
            HINT = 'Nothing is owed on that date: no confirmation is asked.';
  END IF;

  -- The year's row lock serialises two requests of the same year.
  INSERT INTO public.receivable_confirmation_counters AS c (year, last_number)
  VALUES (v_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_number = c.last_number + 1
  RETURNING c.last_number INTO v_serial;

  INSERT INTO public.receivable_account_confirmations (
    confirmation_number, year, serial, company_id, project_id, whole_company,
    issued_on, balance_date, amount, created_by
  )
  VALUES (
    'BC-' || v_year::text || '-'
      || CASE WHEN v_serial < 1000 THEN lpad(v_serial::text, 3, '0') ELSE v_serial::text END,
    v_year, v_serial, p_company_id,
    CASE WHEN p_whole_company THEN NULL ELSE p_project_id END,
    p_whole_company, v_today, p_balance_date, v_amount, auth.uid()
  )
  RETURNING * INTO v_row;

  RETURN v_row;
END;
$$;

DO $$
BEGIN
  EXECUTE format(
    'COMMENT ON FUNCTION public.issue_receivable_confirmation(uuid, uuid, boolean, date) IS %L',
    obj_description('public.issue_receivable_confirmation(uuid, uuid, boolean, date)'::regprocedure, 'pg_proc')
      || ' Since 0306 the balance date may be a coming day: invalid_balance_date only for NULL or a day more than 366 days after the Saudi today.'
  );
END;
$$;

-- ===========================================================================
-- C. Shape guard
-- ===========================================================================
DO $$
BEGIN
  IF has_function_privilege('anon', 'public.issue_receivable_confirmation(uuid, uuid, boolean, date)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.issue_receivable_confirmation(uuid, uuid, boolean, date)', 'EXECUTE') THEN
    RAISE EXCEPTION '0306: the grants of issue_receivable_confirmation changed';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM pg_proc p
    WHERE p.oid = 'public.issue_receivable_confirmation(uuid, uuid, boolean, date)'::regprocedure
      AND p.prosecdef
      AND p.proconfig @> ARRAY['search_path=public, pg_temp']
  ) THEN
    RAISE EXCEPTION '0306: issue_receivable_confirmation lost its security settings';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
