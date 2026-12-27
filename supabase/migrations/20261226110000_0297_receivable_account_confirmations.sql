-- 0297: «مصادقة حساب» (owner 2026-12-26: the Figma sheet 630:6523 «اعتمد»,
-- then «ابنه على اللوكل»).
--
-- A letter that asks a client to confirm the balance it owes us on a date,
-- printed from the company page of «مديونيات العملاء» for the whole client or
-- for one of its lines (a project, or «بدون مشروع»), like «كشف حساب».
--
-- Each request takes a number that is never given twice: BC-<year>-<3 digits>
-- (BC-2026-001), one series per year that starts again at 001 each year
-- (the year of the request date, a Saudi day). The request is stored (an
-- append-only log: created_at only); no screen lists the requests yet.
--
-- The amount is read on the server from the statements themselves
-- (receivable_statement 0277/0290, receivable_company_statement 0293): the
-- sum of every debit minus every credit dated up to the balance date, the
-- statement's own «الرصيد المستحق» for that date. A balance of zero or in
-- the client's favour cannot be requested.
--
-- The permission is the statement's own, receivables.view: whoever prints
-- «كشف حساب» prints «مصادقة حساب». No new key.

-- ===========================================================================
-- A. The counter of each year
-- ===========================================================================
CREATE TABLE public.receivable_confirmation_counters (
  year integer PRIMARY KEY
    CONSTRAINT receivable_confirmation_counters_year_check CHECK (year BETWEEN 2000 AND 9999),
  last_number integer NOT NULL
    CONSTRAINT receivable_confirmation_counters_last_number_check CHECK (last_number >= 1),
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.receivable_confirmation_counters IS
  '0297: the last number of «مصادقة حساب» given in each year (a counter table: created_at only). Written only by issue_receivable_confirmation; read by no client.';

ALTER TABLE public.receivable_confirmation_counters ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.receivable_confirmation_counters FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- B. The requests
-- ===========================================================================
CREATE TABLE public.receivable_account_confirmations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  confirmation_number text NOT NULL
    CONSTRAINT receivable_account_confirmations_number_key UNIQUE,
  year integer NOT NULL
    CONSTRAINT receivable_account_confirmations_year_check CHECK (year BETWEEN 2000 AND 9999),
  serial integer NOT NULL
    CONSTRAINT receivable_account_confirmations_serial_check CHECK (serial >= 1),
  company_id uuid NOT NULL REFERENCES public.companies(id) ON DELETE RESTRICT,
  -- NULL with whole_company = false: the client's «بدون مشروع» line.
  project_id uuid REFERENCES public.projects(id) ON DELETE RESTRICT,
  whole_company boolean NOT NULL,
  -- «تاريخ الطلب» (a Saudi day): the year of the number.
  issued_on date NOT NULL,
  -- «تاريخ الرصيد».
  balance_date date NOT NULL,
  amount numeric(14, 2) NOT NULL
    CONSTRAINT receivable_account_confirmations_amount_check CHECK (amount > 0),
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT receivable_account_confirmations_year_serial_key UNIQUE (year, serial),
  CONSTRAINT receivable_account_confirmations_scope_check
    CHECK (NOT (whole_company AND project_id IS NOT NULL)),
  CONSTRAINT receivable_account_confirmations_dates_check
    CHECK (balance_date <= issued_on AND year = extract(year FROM issued_on)::integer)
);

CREATE INDEX receivable_account_confirmations_company_idx
  ON public.receivable_account_confirmations (company_id, created_at DESC);

COMMENT ON TABLE public.receivable_account_confirmations IS
  '0297: «مصادقة حساب» — every request printed: its number BC-<year>-<serial, 3 digits at the least>, the client (company_id), the whole client (whole_company) or one line (project_id; NULL = «بدون مشروع»), «تاريخ الطلب» (issued_on, a Saudi day), «تاريخ الرصيد» (balance_date) and the balance read on that date (amount > 0). Append-only (created_at only): written only by issue_receivable_confirmation, read by receivables.view.';

ALTER TABLE public.receivable_account_confirmations ENABLE ROW LEVEL SECURITY;

CREATE POLICY receivable_account_confirmations_select
  ON public.receivable_account_confirmations
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('receivables.view')));

REVOKE ALL ON public.receivable_account_confirmations FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.receivable_account_confirmations TO authenticated;

-- ===========================================================================
-- C. The one writer
-- ===========================================================================
CREATE FUNCTION public.issue_receivable_confirmation(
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

  IF p_balance_date IS NULL OR p_balance_date > v_today THEN
    RAISE EXCEPTION 'invalid_balance_date'
      USING ERRCODE = '22023',
            HINT = 'The balance date is a day up to today (Saudi time).';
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

COMMENT ON FUNCTION public.issue_receivable_confirmation(uuid, uuid, boolean, date) IS
  '0297: «مصادقة حساب» — issues and stores one request and returns its row. receivables.view (receivables_view_required, 42501); invalid_balance_date (NULL or after the Saudi today); invalid_confirmation_scope (p_whole_company NULL, or true with a project); receivable_company_not_found. The amount is read here, never sent: with p_whole_company the sum of receivable_company_statement(p_company_id, NULL, p_balance_date), else of receivable_statement(p_company_id, p_project_id, NULL, p_balance_date) (p_project_id NULL = «بدون مشروع»), debit minus credit; zero or less refuses with confirmation_balance_not_due. The number is BC-<year of the Saudi today>-<the year''s counter, 3 digits at the least>, from receivable_confirmation_counters (INSERT … ON CONFLICT DO UPDATE: two requests of a year wait for each other, a number is never given twice, a new year starts at 001).';

REVOKE ALL ON FUNCTION public.issue_receivable_confirmation(uuid, uuid, boolean, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.issue_receivable_confirmation(uuid, uuid, boolean, date) TO authenticated;

-- ===========================================================================
-- D. Self-checks
-- ===========================================================================
DO $$
BEGIN
  IF to_regprocedure('public.receivable_statement(uuid, uuid, date, date)') IS NULL
     OR to_regprocedure('public.receivable_company_statement(uuid, date, date)') IS NULL THEN
    RAISE EXCEPTION '0297: apply 0290 and 0293 first';
  END IF;
  IF has_function_privilege('anon', 'public.issue_receivable_confirmation(uuid, uuid, boolean, date)', 'EXECUTE')
     OR NOT has_function_privilege('authenticated', 'public.issue_receivable_confirmation(uuid, uuid, boolean, date)', 'EXECUTE') THEN
    RAISE EXCEPTION '0297: the grants of issue_receivable_confirmation are wrong';
  END IF;
  IF has_table_privilege('authenticated', 'public.receivable_account_confirmations', 'INSERT')
     OR has_table_privilege('authenticated', 'public.receivable_account_confirmations', 'UPDATE')
     OR has_table_privilege('authenticated', 'public.receivable_account_confirmations', 'DELETE')
     OR has_table_privilege('authenticated', 'public.receivable_confirmation_counters', 'SELECT')
     OR has_table_privilege('anon', 'public.receivable_account_confirmations', 'SELECT') THEN
    RAISE EXCEPTION '0297: the table grants are wrong';
  END IF;
  IF EXISTS (SELECT 1 FROM public.receivable_account_confirmations)
     OR EXISTS (SELECT 1 FROM public.receivable_confirmation_counters) THEN
    RAISE EXCEPTION '0297: the new tables are not empty';
  END IF;
END;
$$;

NOTIFY pgrst, 'reload schema';
