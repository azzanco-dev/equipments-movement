-- 0227: «عقود التاجير» — an INTERNAL contract number for every rental
-- contract, an OPTIONAL reference, and «ترقيم الشركة» on the operations
-- readers. Apply BEFORE the screens that read the new columns; the live site
-- (old code) keeps working (see «Rollout» below). Numbered 0227: 0226 is
-- the Takween movements scope (20261207100000_0226_takween_movements_scope),
-- written the same day; the two touch different objects and may be applied
-- in either order.
--
-- Owner notes 2026-12-07:
--   «نوع المستند والرقم خليهم اختياري, كذا بيكون فيه رقم داخلي لكل عقد صادر»
--     — the reference type and the reference number of a rental contract are
--     OPTIONAL, and every contract gets an internal number of ours;
--   «اظهار ترقيم الشركات في جميع صفحات التشغيل» — the unit's number at the
--     client company (entry_exit_logs.contractor_equipment_code of the card's
--     entry, «ترقيم الشركة») shows on every operations page («كروت المعدات»,
--     «عقود التاجير», «ساعات التشغيل»), so their readers carry it.
--
-- A. client_pos.contract_number text NOT NULL UNIQUE, CHECK ^RC[0-9]{6,}$:
--    RC + the two-digit Saudi year of the contract's creation + a sequence of
--    at least four digits that restarts every year (RC260001), the 0136
--    pattern of the supplier PO numbers: the per-year counter table
--    client_po_contract_counters (RLS on, no policy, no client privilege) and
--    next_client_po_contract_number(timestamptz) (SECURITY DEFINER, fixed
--    search_path, executable by nobody; INSERT … ON CONFLICT DO UPDATE locks
--    the year's row, so concurrent creations queue and each takes its own
--    number; a rolled-back creation gives its number back). It is set by the
--    BEFORE INSERT trigger client_pos_contract_number (whatever an INSERT
--    gives is replaced) and never changes: an UPDATE of the column is refused
--    with contract_number_immutable (55000). Backfill: the existing contracts
--    in (created_at, id) order, numbered per Saudi year of created_at, with
--    the trigger client_pos_updated_at DISABLED around the UPDATE so
--    updated_at does not move (the owner's rule after 0218); the counters
--    start where the backfill ended.
-- B. client_pos.po_number («الرقم المرجعي») becomes NULLable: its CHECK
--    client_pos_number_check is re-stated as NULL or trimmed, not empty, at
--    most 60 characters; the unique index per company
--    client_pos_company_number_unique is unchanged (NULLs never collide).
--    Rule: a reference type needs a reference number — the writers store the
--    type as NULL when the number is NULL (silently: no caller is refused),
--    and the CHECK client_pos_reference_type_needs_number holds it. A number
--    without a type stays allowed. The 0190 CPO-#### references already
--    stored stay as they are (they are numbers the users have seen); no new
--    one is issued (next_client_po_ref and its counter stay, unused).
-- C. The writers of client_pos, re-created with the SAME signatures (the
--    latest bodies VERBATIM except the lines marked 0227):
--    create_client_po(uuid, uuid, text, date, date, integer, text, jsonb,
--      numeric, jsonb, text) — 0223: a NULL or blank number is stored as
--      NULL (no CPO-#### any more), the duplicate check runs only for a
--      given number, the type is NULL without a number, the created event
--      carries contract_number. Still RETURNS uuid (the contract's id).
--    update_client_po(uuid, date, date, text, numeric, boolean, text, text)
--      — 0223: p_po_number NULL = unchanged (the live site's four-argument
--      calls), BLANK = cleared to NULL (it was «unchanged» in 0223), else
--      trimmed, at most 60, unique per company; the type is NULL without a
--      number; the no-change test compares the number with IS NOT DISTINCT
--      FROM.
--    Unchanged: close_client_po (status only) and touch_client_po_from_line
--    (updated_at only) never touch the number; link_cards_to_client_po and
--    the line writers never write client_pos. Tokens unchanged
--    (invalid_po_number, duplicate_po_number, invalid_reference_type, …);
--    one new: contract_number_immutable.
-- D. The readers — CREATE OR REPLACE VIEW, every existing column in place
--    with its name and type, security_invoker as before, the new columns at
--    the END:
--    sales_equipment_cards (0223): client_po_number now = the reference
--      number, else the internal number (never NULL for a linked contract);
--      + client_po_internal_number, contractor_equipment_code (the card's
--      entry movement's, under the reader's movement RLS).
--    sales_card_months / sales_card_month_slots (0225): the same two
--      trailing columns (their client_po_number reads the card view's).
--    sales_po_units (0189): po_number = reference, else internal number;
--      + contract_number, contractor_equipment_code.
--    purchasing_site_visits / purchasing_site_units (0195, the latest;
--      «المعدات في المشاريع» and the inquiry's PO card): ONLY the client
--      lookups change — client_po_number and project_client_po_number =
--      reference, else internal number; no new column (they already carry
--      contractor_equipment_code). The 0194 / 0195 tests exempt exactly this
--      file for exactly these two views.
--    sales_hours_rows(date) (0225, the unit rows of «ساعات التشغيل»): its
--      result gains contractor_equipment_code at the end; a function's
--      result cannot change in place, so it is DROPPED and created again with
--      the same body, comment and grants (sales_hours_hub and
--      sales_hours_attention call it by name, are SQL functions with a string
--      body and so record no dependency; the live site never calls it).
--    The contracts list («حسب العقود») and the contract page read the TABLE
--    client_pos: they get contract_number as a new column; po_number there
--    stays the stored reference (NULL when none), so those screens show
--    po_number, else contract_number.
--    Searches: no database search function matches a client PO number; the
--    list searches are PostgREST filters of the screens (on client_po_number
--    of the card views, which now falls back to the internal number, and on
--    client_pos.po_number): the screens add client_po_internal_number /
--    contract_number to their search fields. A trigram index on
--    contract_number serves an ilike on it, as po_number's does.
-- E. The closing guard.
--
-- No new permission key, no policy change, nothing on movements.
--
-- Rollout: apply 0227 first, then the screens that read contract_number /
-- client_po_internal_number / contractor_equipment_code. Before those
-- screens ship: the live site's calls all resolve (same signatures, same
-- defaults), and its views keep every column; a contract created WITHOUT a
-- number (by the live «PO العملاء» form or the new form) now stores po_number
-- NULL, so a screen that prints client_pos.po_number raw shows it empty until
-- it falls back to contract_number — the card and month views never give
-- NULL for a linked contract.

-- ===========================================================================
-- A1. The yearly counter and the generator (the 0136 pattern)
-- ===========================================================================
CREATE TABLE public.client_po_contract_counters (
  year smallint PRIMARY KEY,
  last_seq integer NOT NULL DEFAULT 0
    CONSTRAINT client_po_contract_counters_last_seq_check CHECK (last_seq >= 0)
);

COMMENT ON TABLE public.client_po_contract_counters IS
  '0227: the last consumed sequence of the internal rental-contract numbers (client_pos.contract_number) per two-digit year (Saudi time). Read and written only by next_client_po_contract_number(timestamptz); no client access.';

ALTER TABLE public.client_po_contract_counters ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.client_po_contract_counters FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.next_client_po_contract_number(p_created_at timestamptz)
RETURNS text
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_year smallint;
  v_seq integer;
BEGIN
  v_year := to_char(COALESCE(p_created_at, now()) AT TIME ZONE 'Asia/Riyadh', 'YY')::smallint;
  -- The year's row, locked by the upsert itself: concurrent creations queue
  -- here and each takes its own number.
  INSERT INTO public.client_po_contract_counters (year, last_seq)
  VALUES (v_year, 1)
  ON CONFLICT (year) DO UPDATE SET last_seq = public.client_po_contract_counters.last_seq + 1
  RETURNING last_seq INTO v_seq;
  -- At least four digits; never cut (lpad would truncate a fifth digit).
  RETURN 'RC' || lpad(v_year::text, 2, '0')
    || CASE WHEN v_seq < 10000 THEN lpad(v_seq::text, 4, '0') ELSE v_seq::text END;
END;
$$;

COMMENT ON FUNCTION public.next_client_po_contract_number(timestamptz) IS
  '0227: consumes and returns the next internal rental-contract number, RC + the two-digit Saudi year of p_created_at (now() when NULL) + a sequence of at least four digits that restarts every year (RC260001). Called only by the trigger client_pos_contract_number; a rolled-back creation gives its number back.';

REVOKE ALL ON FUNCTION public.next_client_po_contract_number(timestamptz)
  FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.set_client_po_contract_number()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    -- Never typed: whatever the INSERT gave is replaced.
    NEW.contract_number := public.next_client_po_contract_number(COALESCE(NEW.created_at, now()));
  ELSIF NEW.contract_number IS DISTINCT FROM OLD.contract_number THEN
    RAISE EXCEPTION 'contract_number_immutable' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.set_client_po_contract_number() IS
  '0227: BEFORE INSERT OR UPDATE OF contract_number trigger of client_pos — an insert takes the next internal number (next_client_po_contract_number of its created_at); a change of the number is refused (contract_number_immutable, 55000). Not callable by clients.';

REVOKE ALL ON FUNCTION public.set_client_po_contract_number()
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- A2. client_pos.contract_number, the backfill, the constraints, the trigger
-- ===========================================================================
ALTER TABLE public.client_pos
  ADD COLUMN contract_number text;

-- Backfill: not an edit by a user, so updated_at does not move.
ALTER TABLE public.client_pos DISABLE TRIGGER client_pos_updated_at;

WITH numbered AS (
  SELECT
    p.id,
    to_char(p.created_at AT TIME ZONE 'Asia/Riyadh', 'YY')::smallint AS yy,
    row_number() OVER (
      PARTITION BY to_char(p.created_at AT TIME ZONE 'Asia/Riyadh', 'YY')
      ORDER BY p.created_at, p.id
    )::integer AS seq
  FROM public.client_pos p
)
UPDATE public.client_pos p
SET contract_number = 'RC' || lpad(n.yy::text, 2, '0')
  || CASE WHEN n.seq < 10000 THEN lpad(n.seq::text, 4, '0') ELSE n.seq::text END
FROM numbered n
WHERE n.id = p.id;

ALTER TABLE public.client_pos ENABLE TRIGGER client_pos_updated_at;

-- The counters continue where the backfill ended, per year.
INSERT INTO public.client_po_contract_counters (year, last_seq)
SELECT
  to_char(p.created_at AT TIME ZONE 'Asia/Riyadh', 'YY')::smallint,
  count(*)::integer
FROM public.client_pos p
GROUP BY 1;

ALTER TABLE public.client_pos
  ALTER COLUMN contract_number SET NOT NULL;

ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_contract_number_key UNIQUE (contract_number);

ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_contract_number_format
    CHECK (contract_number ~ '^RC[0-9]{6,}$');

CREATE INDEX client_pos_contract_number_trgm_idx
  ON public.client_pos USING gin (contract_number extensions.gin_trgm_ops);

CREATE TRIGGER client_pos_contract_number
  BEFORE INSERT OR UPDATE OF contract_number ON public.client_pos
  FOR EACH ROW EXECUTE FUNCTION public.set_client_po_contract_number();

COMMENT ON COLUMN public.client_pos.contract_number IS
  '0227: the INTERNAL number of the rental contract («رقم العقد»), RC + the two-digit Saudi year of its creation + a yearly sequence of at least four digits (RC260001); unique; set by the trigger client_pos_contract_number on insert (next_client_po_contract_number), never typed, never changed (contract_number_immutable). The contracts before 0227 were numbered in (created_at, id) order per year.';

-- ===========================================================================
-- B. The reference becomes optional
-- ===========================================================================
ALTER TABLE public.client_pos
  ALTER COLUMN po_number DROP NOT NULL;

ALTER TABLE public.client_pos
  DROP CONSTRAINT client_pos_number_check;

ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_number_check
    CHECK (po_number IS NULL
           OR (po_number = btrim(po_number) AND po_number <> '' AND char_length(po_number) <= 60));

-- A reference type says what the reference number is: none without one.
ALTER TABLE public.client_pos
  ADD CONSTRAINT client_pos_reference_type_needs_number
    CHECK (reference_type IS NULL OR po_number IS NOT NULL);

COMMENT ON COLUMN public.client_pos.po_number IS
  '0169/0190/0227: «الرقم المرجعي» — the client''s own document number (trimmed, at most 60 characters, unique per company as upper(btrim(po_number)) through client_pos_company_number_unique), OPTIONAL since 0227: NULL when none (a blank is stored as NULL). The internal CPO-#### references stored by 0190 for a blank number stay; none is issued since 0227 — every contract has its internal contract_number. Screens show po_number, else contract_number.';

COMMENT ON COLUMN public.client_pos.reference_type IS
  '0222/0227: «نوع المستند المرجعي» — what po_number («الرقم المرجعي») is: contract (a contract number), po (the client''s PO number) or quotation (the number of a quotation issued by Al-Azani); NULL = not set. Since 0227 it needs a reference number (client_pos_reference_type_needs_number): create_client_po / update_client_po store it as NULL when the number is NULL. A number without a type is allowed.';

COMMENT ON TABLE public.client_pos IS
  '0169/0227: rental contracts («عقود التاجير»; the database keeps the name client purchase orders). One company (the client) + one project; the internal number contract_number (RC + YY + sequence, 0227) and the optional client reference po_number with its optional reference_type; an issue date, an optional expiry date, the default standard hours of its lines (260), notes, «نسبة ايجار الدوام الاضافي %» (0222); status open / closed; no approval. Read by sales.view; written only by create_client_po, update_client_po and close_client_po.';

-- ===========================================================================
-- C1. create_client_po: 0223 verbatim, the number optional (NULL, no CPO)
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.create_client_po(
  p_company_id uuid,
  p_project_id uuid,
  p_po_number text,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_standard_hours integer DEFAULT 260,
  p_notes text DEFAULT NULL,
  p_equipment jsonb DEFAULT '[]'::jsonb,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_cards jsonb DEFAULT '[]'::jsonb,
  p_reference_type text DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_number text;
  v_standard_hours integer;
  v_notes text;
  v_item jsonb;
  v_pct numeric(5, 2);
  v_reference_type text;
  v_contract_number text;
BEGIN
  PERFORM public.assert_sales_manage();

  IF p_company_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.companies c WHERE c.id = p_company_id) THEN
    RAISE EXCEPTION 'invalid_company' USING ERRCODE = '22023';
  END IF;
  IF p_project_id IS NULL
     OR NOT EXISTS (SELECT 1 FROM public.projects p WHERE p.id = p_project_id) THEN
    RAISE EXCEPTION 'invalid_project' USING ERRCODE = '22023';
  END IF;
  -- The client's own number: trimmed, at most 60 characters. 0227: it is
  -- optional; NULL or blank is stored as NULL (no CPO-#### reference any
  -- more: every contract takes its internal contract_number on insert).
  v_number := NULLIF(btrim(p_po_number), '');
  IF v_number IS NOT NULL AND char_length(v_number) > 60 THEN
    RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
  END IF;
  IF v_number IS NOT NULL THEN
    -- Unique per client company, compared as upper(btrim()).
    IF EXISTS (
      SELECT 1 FROM public.client_pos p
      WHERE p.company_id = p_company_id
        AND upper(btrim(p.po_number)) = upper(v_number)
    ) THEN
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
    END IF;
  END IF;
  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_standard_hours := COALESCE(p_standard_hours, 260);
  IF v_standard_hours <= 0 THEN
    RAISE EXCEPTION 'invalid_standard_hours' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;
  IF p_equipment IS NOT NULL AND jsonb_typeof(p_equipment) <> 'array' THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نسبة ايجار الدوام الاضافي %», optional, 0 to 100.
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := round(p_additional_shift_pct, 2);
  -- 0223: the cards to link (an array; empty = none).
  IF p_cards IS NOT NULL AND jsonb_typeof(p_cards) <> 'array' THEN
    RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
  END IF;
  -- 0223: «نوع المستند المرجعي»: NULL or blank = not set, else one of the
  -- three. 0227: NULL below when there is no number.
  v_reference_type := NULLIF(btrim(p_reference_type), '');
  IF v_reference_type IS NOT NULL
     AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
    RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
  END IF;
  -- 0227: a reference type needs a reference number; without one it is
  -- stored as NULL (client_pos_reference_type_needs_number).
  IF v_number IS NULL THEN
    v_reference_type := NULL;
  END IF;

  BEGIN
    INSERT INTO public.client_pos (
      company_id, project_id, po_number, issue_date, expiry_date, standard_hours,
      notes, created_by, additional_shift_pct, reference_type
    ) VALUES (
      p_company_id, p_project_id, v_number, p_issue_date, p_expiry_date, v_standard_hours,
      v_notes, auth.uid(), v_pct, v_reference_type
    )
    -- 0227: contract_number is set by the trigger client_pos_contract_number.
    RETURNING id, contract_number INTO v_id, v_contract_number;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent creation with the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    v_id, 'created',
    jsonb_build_object(
      'po_number', v_number,
      'company_id', p_company_id,
      'project_id', p_project_id,
      'issue_date', p_issue_date,
      'expiry_date', p_expiry_date,
      'standard_hours', v_standard_hours,
      'additional_shift_pct', v_pct,
      'reference_type', v_reference_type,
      'contract_number', v_contract_number
    )
  );

  -- The equipment, in the same transaction: every line passes the rules of
  -- add_client_po_equipment or the whole call is rolled back. Each item:
  -- {"equipment_id": uuid, "price": number|null, "rate_unit":
  -- "month"|"day"|"hour"|null, "standard_hours": integer|null, "quantity":
  -- number|null, "note": text|null}.
  FOR v_item IN SELECT value FROM jsonb_array_elements(COALESCE(p_equipment, '[]'::jsonb))
  LOOP
    PERFORM public.add_client_po_equipment(
      v_id,
      NULLIF(v_item->>'equipment_id', '')::uuid,
      NULLIF(v_item->>'price', '')::numeric,
      NULLIF(v_item->>'rate_unit', ''),
      NULLIF(v_item->>'standard_hours', '')::integer,
      NULLIF(v_item->>'quantity', '')::numeric,
      v_item->>'note'
    );
  END LOOP;

  -- 0223: the cards, in the same transaction, through the card link.
  IF p_cards IS NOT NULL AND jsonb_array_length(p_cards) > 0 THEN
    PERFORM public.link_cards_to_client_po(v_id, p_cards);
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text) IS
  '0169/0190/0223/0227: creates an open client PO («عقد التاجير») for one company and project with its internal number contract_number (RC + YY + sequence, set by the trigger client_pos_contract_number; the created event carries it) and the client''s OPTIONAL number (trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number; since 0227 NULL or blank is stored as NULL — no CPO-#### reference any more), with its issue date, optional expiry date (invalid_expiry_date when before the issue date), default standard hours (260), notes and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct, 0 to 100 or NULL: invalid_additional_shift_pct) and «نوع المستند المرجعي» (p_reference_type: NULL or blank = not set, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the number is NULL), and, in the same transaction, its lines: p_equipment ([{equipment_id, price|null, rate_unit, standard_hours|null, quantity|null, note}]) through add_client_po_equipment, then p_cards ([{card_id, price|null, quantity|null, note|null}], 0223: each line takes the given price and the card''s unit) through link_cards_to_client_po; a refused line rolls the whole call back. A PO with neither stays allowed. Returns the new contract''s id. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)
  FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)
  TO authenticated;

-- ===========================================================================
-- C2. update_client_po: 0223 verbatim, a blank number clears it
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.update_client_po(
  p_client_po_id uuid,
  p_issue_date date,
  p_expiry_date date DEFAULT NULL,
  p_notes text DEFAULT NULL,
  p_additional_shift_pct numeric DEFAULT NULL,
  p_clear_additional_shift boolean DEFAULT false,
  p_po_number text DEFAULT NULL,
  p_reference_type text DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_po public.client_pos%ROWTYPE;
  v_notes text;
  v_pct numeric(5, 2);
  v_number text;
  v_reference_type text;
BEGIN
  PERFORM public.assert_sales_manage();

  SELECT * INTO v_po
  FROM public.client_pos p
  WHERE p.id = p_client_po_id
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_client_po' USING ERRCODE = '22023';
  END IF;
  IF v_po.status <> 'open' THEN
    RAISE EXCEPTION 'client_po_closed' USING ERRCODE = '55000';
  END IF;

  IF p_issue_date IS NULL THEN
    RAISE EXCEPTION 'invalid_issue_date' USING ERRCODE = '22023';
  END IF;
  IF p_expiry_date IS NOT NULL AND p_expiry_date < p_issue_date THEN
    RAISE EXCEPTION 'invalid_expiry_date' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(p_notes), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;

  -- 0223: «نسبة ايجار الدوام الاضافي %»: NULL = unchanged, the clear flag =
  -- back to NULL (both at once is ambiguous and refused), else 0 to 100.
  IF COALESCE(p_clear_additional_shift, false) AND p_additional_shift_pct IS NOT NULL THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  IF p_additional_shift_pct IS NOT NULL
     AND (p_additional_shift_pct = 'NaN'::numeric
          OR p_additional_shift_pct < 0 OR p_additional_shift_pct > 100) THEN
    RAISE EXCEPTION 'invalid_additional_shift_pct' USING ERRCODE = '22023';
  END IF;
  v_pct := CASE
    WHEN COALESCE(p_clear_additional_shift, false) THEN NULL
    WHEN p_additional_shift_pct IS NOT NULL THEN round(p_additional_shift_pct, 2)
    ELSE v_po.additional_shift_pct
  END;

  -- 0223: the client's number typed later. 0227: NULL = unchanged, blank =
  -- cleared (stored as NULL), else trimmed, at most 60 characters, unique per
  -- company.
  IF p_po_number IS NULL THEN
    v_number := v_po.po_number;
  ELSE
    v_number := NULLIF(btrim(p_po_number), '');
    IF v_number IS NOT NULL THEN
      IF char_length(v_number) > 60 THEN
        RAISE EXCEPTION 'invalid_po_number' USING ERRCODE = '22023';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.client_pos p
        WHERE p.company_id = v_po.company_id
          AND p.id <> v_po.id
          AND upper(btrim(p.po_number)) = upper(v_number)
      ) THEN
        RAISE EXCEPTION 'duplicate_po_number'
          USING ERRCODE = '23505',
                HINT = 'This client already has a PO with this number.';
      END IF;
    END IF;
  END IF;

  -- 0223: «نوع المستند المرجعي»: NULL = unchanged, blank = cleared to NULL,
  -- else one of the three. 0227: NULL below when there is no number.
  IF p_reference_type IS NULL THEN
    v_reference_type := v_po.reference_type;
  ELSE
    v_reference_type := NULLIF(btrim(p_reference_type), '');
    IF v_reference_type IS NOT NULL
       AND v_reference_type NOT IN ('contract', 'po', 'quotation') THEN
      RAISE EXCEPTION 'invalid_reference_type' USING ERRCODE = '22023';
    END IF;
  END IF;
  -- 0227: a reference type needs a reference number; without one it is
  -- stored as NULL (client_pos_reference_type_needs_number).
  IF v_number IS NULL THEN
    v_reference_type := NULL;
  END IF;

  IF p_issue_date = v_po.issue_date
     AND p_expiry_date IS NOT DISTINCT FROM v_po.expiry_date
     AND v_notes IS NOT DISTINCT FROM v_po.notes
     AND v_pct IS NOT DISTINCT FROM v_po.additional_shift_pct
     AND v_number IS NOT DISTINCT FROM v_po.po_number
     AND v_reference_type IS NOT DISTINCT FROM v_po.reference_type THEN
    RETURN;
  END IF;

  BEGIN
    UPDATE public.client_pos
    SET issue_date = p_issue_date,
        expiry_date = p_expiry_date,
        notes = v_notes,
        additional_shift_pct = v_pct,
        po_number = v_number,
        reference_type = v_reference_type
    WHERE id = p_client_po_id;
  EXCEPTION
    WHEN unique_violation THEN
      -- A concurrent change to the same number for the same client.
      RAISE EXCEPTION 'duplicate_po_number'
        USING ERRCODE = '23505',
              HINT = 'This client already has a PO with this number.';
  END;

  PERFORM public.record_client_po_event(
    p_client_po_id, 'updated',
    jsonb_build_object(
      'old_issue_date', v_po.issue_date,
      'new_issue_date', p_issue_date,
      'old_expiry_date', v_po.expiry_date,
      'new_expiry_date', p_expiry_date,
      'old_notes', v_po.notes,
      'new_notes', v_notes,
      'old_additional_shift_pct', v_po.additional_shift_pct,
      'new_additional_shift_pct', v_pct,
      'old_po_number', v_po.po_number,
      'new_po_number', v_number,
      'old_reference_type', v_po.reference_type,
      'new_reference_type', v_reference_type
    )
  );
END;
$$;

COMMENT ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) IS
  '0169/0223/0227: changes the issue date, the expiry date (NULL = none) and the notes of an OPEN client PO and, since 0223, «نسبة ايجار الدوام الاضافي %» (p_additional_shift_pct: NULL = unchanged, 0 to 100; p_clear_additional_shift = back to NULL; both at once or out of range: invalid_additional_shift_pct) and the client''s number (p_po_number: NULL = unchanged, since 0227 blank = cleared to NULL; trimmed, at most 60 characters: invalid_po_number; unique per company: duplicate_po_number) and «نوع المستند المرجعي» (p_reference_type: NULL = unchanged, blank = cleared, else contract / po / quotation: invalid_reference_type; 0227: stored as NULL when the resulting number is NULL), recording old and new (event updated). The company, the project and the internal contract_number never change. Needs sales.manage.';

REVOKE ALL ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.update_client_po(uuid, date, date, text, numeric, boolean, text, text) TO authenticated;

-- ===========================================================================
-- D1. sales_equipment_cards: 0223 verbatim, the display number, two trailing
--     columns
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_equipment_cards
WITH (security_invoker = true)
AS
SELECT
  -- The card.
  c.id AS card_id,
  c.equipment_id,
  c.company_id,
  c.project_id,
  c.rate_unit,
  c.standard_hours,
  c.note,
  c.entry_log_id,
  el.recorded_at AS entry_at,
  -- 0189: the exit that closes the card's entry (NULL while the unit is
  -- still inside, or for a reader who may not see the movement).
  CASE WHEN nx.movement_type = 'exit' THEN nx.recorded_at END AS exit_at,
  c.created_at,
  c.updated_at,
  -- The unit.
  e.code AS equipment_code,
  e.type AS equipment_type,
  e.type_search AS equipment_type_search,
  e.plate_number AS equipment_plate_number,
  e.plate_digits AS equipment_plate_digits,
  e.chassis_number AS equipment_chassis_number,
  e.ownership_status AS equipment_ownership_status,
  e.lessor_id AS equipment_lessor_id,
  ls.name AS equipment_lessor_name,
  -- The company (the client) and the project.
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  -- The client side.
  cl.client_line_id,
  cl.client_po_id,
  cl.client_po_number,
  cl.client_po_status,
  cl.client_price,
  cl.client_rate_unit,
  cl.client_standard_hours,
  cl.client_quantity,
  (cl.client_po_id IS NOT NULL AND cl.client_po_status = 'open') AS has_client_po,
  -- The supplier side.
  sp.supplier_line_id,
  sp.supplier_po_id,
  sp.supplier_po_number,
  sp.supplier_price,
  sp.supplier_rate_unit,
  (sp.supplier_po_id IS NOT NULL) AS has_supplier_po,
  -- 0174: the card's own client price («اسعار المعدات») and its approval.
  c.client_price AS card_client_price,
  c.pricing_status,
  c.pricing_approved_at,
  c.pricing_approved_by,
  pn.full_name AS pricing_approved_by_name,
  m.card_margin,
  CASE
    WHEN m.card_margin IS NULL OR c.client_price IS NULL OR c.client_price = 0 THEN NULL
    ELSE round(m.card_margin / c.client_price * 100, 2)
  END AS card_margin_pct,
  sp.supplier_po_approval_status,
  -- 0184: the two PO dates and the latest modification, at the END.
  cl.client_po_updated_at,
  sp.supplier_po_updated_at,
  GREATEST(c.updated_at, cl.client_po_updated_at, sp.supplier_po_updated_at) AS last_modified_at,
  -- 0185: the unit of the card's client price.
  c.client_price_unit AS card_client_price_unit,
  -- 0189: the supplier PO's start date — the date of the card's supplier
  -- side now that the card has no period.
  sp.supplier_po_start_date,
  -- 0222: the percentage «نسبة ايجار الدوام الاضافي» and the start date of
  -- the client line's PO, and the percentage of the card's latest supplier
  -- PO, at the END.
  cl.client_po_additional_shift_pct,
  cl.client_po_issue_date,
  sp.supplier_additional_shift_pct,
  -- 0222: «نوع المستند المرجعي» of the client line's document.
  cl.client_po_reference_type,
  -- 0223: THE unit of the card (equal to its latest supplier line's), the
  -- EFFECTIVE client price — the rental contract line's (the cl lateral)
  -- whenever the card has one, even unpriced, else the legacy card price —
  -- with its unit and source, and the margin over it (the 0185 rule: both
  -- prices set and the same unit), at the END.
  c.rate_unit AS card_rate_unit,
  ef.effective_client_price,
  ef.effective_client_price_unit,
  ef.client_price_source,
  em.effective_margin,
  CASE
    WHEN em.effective_margin IS NULL OR ef.effective_client_price IS NULL
         OR ef.effective_client_price = 0 THEN NULL
    ELSE round(em.effective_margin / ef.effective_client_price * 100, 2)
  END AS effective_margin_pct,
  -- 0227: the client line's contract internal number and «ترقيم الشركة» of
  -- the card's entry movement, at the END.
  cl.client_po_internal_number,
  el.contractor_equipment_code
FROM public.equipment_cards c
LEFT JOIN public.equipment e ON e.id = c.equipment_id
LEFT JOIN public.lessors ls ON ls.id = e.lessor_id
LEFT JOIN public.companies co ON co.id = c.company_id
LEFT JOIN public.projects pr ON pr.id = c.project_id
LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
-- 0189: the unit's next movement in the entry's context, in the chain's own
-- (recorded_at, id) order (the index idx_entry_exit_logs_equipment_context_time
-- serves it): an exit closes the visit.
LEFT JOIN LATERAL (
  SELECT n.movement_type, n.recorded_at
  FROM public.entry_exit_logs n
  WHERE n.equipment_id = el.equipment_id
    AND n.movement_context = el.movement_context
    AND (n.recorded_at, n.id) > (el.recorded_at, el.id)
  ORDER BY n.recorded_at, n.id
  LIMIT 1
) nx ON true
LEFT JOIN public.profile_names pn ON pn.id = c.pricing_approved_by
LEFT JOIN LATERAL (
  SELECT
    l.id AS client_line_id,
    p.id AS client_po_id,
    -- 0227: the number to show — the reference, else the internal number.
    COALESCE(p.po_number, p.contract_number) AS client_po_number,
    p.status AS client_po_status,
    l.price AS client_price,
    l.rate_unit AS client_rate_unit,
    l.standard_hours AS client_standard_hours,
    l.quantity AS client_quantity,
    p.updated_at AS client_po_updated_at,
    p.additional_shift_pct AS client_po_additional_shift_pct,
    p.issue_date AS client_po_issue_date,
    p.reference_type AS client_po_reference_type,
    p.contract_number AS client_po_internal_number
  FROM public.client_po_equipment l
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE l.equipment_card_id = c.id
  ORDER BY (p.status = 'open') DESC, p.created_at DESC, p.id DESC
  LIMIT 1
) cl ON true
LEFT JOIN LATERAL (
  SELECT
    sl.id AS supplier_line_id,
    sp2.id AS supplier_po_id,
    sp2.po_number AS supplier_po_number,
    sl.price AS supplier_price,
    sl.rate_unit AS supplier_rate_unit,
    sp2.approval_status AS supplier_po_approval_status,
    sp2.updated_at AS supplier_po_updated_at,
    sp2.start_date AS supplier_po_start_date,
    sp2.additional_shift_pct AS supplier_additional_shift_pct
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp2 ON sp2.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = c.id
  -- 0189: the card's LATEST supplier PO (no open / closed state).
  ORDER BY sp2.created_at DESC, sp2.id DESC
  LIMIT 1
) sp ON true
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN c.client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         -- 0185: the same unit on both sides (any of the four).
         AND sp.supplier_rate_unit = c.client_price_unit
      THEN round(c.client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS card_margin
) m
-- 0223: the effective client price.
CROSS JOIN LATERAL (
  SELECT
    CASE WHEN cl.client_line_id IS NOT NULL THEN cl.client_price ELSE c.client_price END
      AS effective_client_price,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN cl.client_rate_unit
      WHEN c.client_price IS NOT NULL THEN c.client_price_unit
    END AS effective_client_price_unit,
    CASE
      WHEN cl.client_line_id IS NOT NULL THEN 'contract'
      WHEN c.client_price IS NOT NULL THEN 'card'
    END AS client_price_source
) ef
CROSS JOIN LATERAL (
  SELECT CASE
    WHEN ef.effective_client_price IS NOT NULL
         AND sp.supplier_price IS NOT NULL
         AND sp.supplier_rate_unit = ef.effective_client_price_unit
      THEN round(ef.effective_client_price - sp.supplier_price, 2)
    ELSE NULL
  END AS effective_margin
) em;

COMMENT ON VIEW public.sales_equipment_cards IS
  '0169 / 0174 / 0184 / 0185 / 0189 / 0222 / 0223 / 0227: one row per equipment card («كرت المعدة») with the unit, the company and project, the visit it was created from (entry_log_id, entry_at and, since 0189, exit_at: the exit that closes that entry, NULL while inside — the card has NO period of its own any more) and both sides — the client PO line (id, number, status, price, unit, standard hours, quantity; has_client_po = an open one; the open PO''s line first, else the latest) and the supplier PO line (id, number, price, unit; has_supplier_po = any; since 0189 the line of the card''s LATEST supplier PO, which has no open / closed state) — plus the card''s own client price card_client_price (excluding VAT) with card_client_price_unit, pricing_status / pricing_approved_at / pricing_approved_by / pricing_approved_by_name, card_margin (= card_client_price − supplier_price when both are set and card_client_price_unit = supplier_rate_unit, else NULL) and card_margin_pct (over the client price, NULL when it is NULL or 0), supplier_po_approval_status, client_po_updated_at, supplier_po_updated_at, last_modified_at (the latest of the card''s, the client PO''s and the supplier PO''s updated_at), supplier_po_start_date (0189) and, since 0222, client_po_additional_shift_pct / client_po_issue_date (the client line''s PO) and supplier_additional_shift_pct (the card''s latest supplier PO): «نسبة ايجار الدوام الاضافي», and client_po_reference_type (the client line''s document: contract / po / quotation, «نوع المستند المرجعي»). Since 0223 the card''s unit card_rate_unit (THE price unit of the card, equal to its latest supplier line''s), the EFFECTIVE client price effective_client_price with effective_client_price_unit and client_price_source (contract = the client line above, even unpriced, whenever the card has one; card = the legacy card_client_price of a card with no client line; NULL = neither), effective_margin (effective price minus supplier_price when both are set in the same unit) and effective_margin_pct; the legacy columns keep their meaning. Since 0227 client_po_number is the number to SHOW — the client line''s contract reference (po_number), else its internal number — so it is never NULL for a linked contract, and two trailing columns: client_po_internal_number (that contract''s contract_number, RC + YY + sequence) and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). security_invoker: sales.view or purchasing.view for the card, each side''s own key, movements RLS for the entry and the exit.';

REVOKE ALL ON public.sales_equipment_cards FROM PUBLIC, anon;
GRANT SELECT ON public.sales_equipment_cards TO authenticated;

-- ===========================================================================
-- D2. sales_card_months: 0225 verbatim plus two trailing columns
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_card_months
WITH (security_invoker = true)
AS
SELECT
  -- The record.
  m.id,
  m.month,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  sc.supplier_price,
  sc.supplier_rate_unit,
  -- The amounts.
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END.
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(m.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code
FROM public.equipment_card_months m
JOIN public.sales_equipment_cards sc ON sc.card_id = m.equipment_card_id
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, m.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, m.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (m.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((m.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (m.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = m.equipment_card_id
 AND h.month = m.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = m.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(m.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    public.card_month_additional_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
      m.additional_days, sc.client_po_additional_shift_pct
    ) AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_additional_due(
        sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days, sc.supplier_additional_shift_pct
      )
    END AS supplier_due_additional
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < m.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_months IS
  '0172/0185/0189/0225/0227: one row per RECORDED month of an equipment card with the card''s facts (sales_equipment_cards), the hours, the note and the LEGACY amounts (client_due / supplier_due / margin / due_standard_hours: the client line''s price and standard hours, unchanged since 0189 for the first hours screen), days and presence_days and, since 0225, at the end: status, display_status (draft, under_review, ready, invoiced or held — a hold overlays any status but invoiced), additional_hours / additional_days, record_standard_hours, month_standard_hours (project_month_standard_hours), proposed_standard_hours (month_days_standard_hours), effective_standard_hours (record, else month, else proposed), card_rate_unit, the effective client price (contract line first, else the legacy card price) with its unit and source, client_additional_pct (the rental contract''s percentage) / supplier_additional_pct, client_due_basic / client_due_additional / client_due_total and the supplier ones (NULL for an owned unit) computed through card_month_due and card_month_additional_due over the effective standard hours, additional_pct_missing («الاضافي ينتظر النسبة»), reviewed_at / reviewed_by, the hold (id, reason id / code / names, note, held_at), usual_quantity (average basic figure of the unit''s up to three previous recorded months) with quantity_unusual (above 1.5 × usual), has_client_po; since 0227 client_po_number reads the card view''s number to show (reference, else internal number) and two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Nothing is stored. security_invoker.';

REVOKE ALL ON public.sales_card_months FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_months TO authenticated;

-- ===========================================================================
-- D3. sales_card_month_slots: 0225 verbatim plus two trailing columns
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_card_month_slots
WITH (security_invoker = true)
AS
SELECT
  -- The slot (a stable id for a list row) and the record, when any.
  sc.card_id::text || ':' || to_char(g.month, 'YYYY-MM') AS slot_id,
  g.month,
  (m.id IS NOT NULL) AS recorded,
  m.id AS month_id,
  m.hours,
  m.note,
  m.created_by,
  m.created_at,
  m.updated_at,
  -- The card.
  sc.card_id,
  sc.equipment_id,
  sc.company_id,
  sc.project_id,
  -- 0189: the card's visit instead of its period.
  sc.entry_at,
  sc.exit_at,
  sc.rate_unit,
  sc.standard_hours,
  -- The unit.
  sc.equipment_code,
  sc.equipment_type,
  sc.equipment_type_search,
  sc.equipment_plate_number,
  sc.equipment_plate_digits,
  sc.equipment_chassis_number,
  sc.equipment_ownership_status,
  sc.equipment_lessor_id,
  sc.equipment_lessor_name,
  (sc.equipment_ownership_status = 'alazani') AS owned,
  -- The company (the client) and the project.
  sc.company_name_ar,
  sc.company_name_en,
  sc.project_name_ar,
  sc.project_name_en,
  -- The client side.
  sc.client_line_id,
  sc.client_po_id,
  sc.client_po_number,
  sc.client_po_status,
  sc.client_price,
  sc.client_rate_unit,
  sc.client_standard_hours,
  -- The supplier side.
  sc.supplier_line_id,
  sc.supplier_po_id,
  sc.supplier_po_number,
  sc.supplier_price,
  sc.supplier_rate_unit,
  -- The amounts (NULL while not recorded).
  COALESCE(sc.client_standard_hours, sc.standard_hours) AS due_standard_hours,
  d.client_due,
  d.supplier_due,
  CASE
    WHEN d.client_due IS NULL THEN NULL
    ELSE round(d.client_due - COALESCE(d.supplier_due, 0), 2)
  END AS margin,
  -- 0185: at the END, the recorded days and the days inside the project.
  m.days,
  COALESCE(pd.presence_days, 0) AS presence_days,
  -- 0225: the review, the additional figures, the month's standard hours,
  -- the effective dues and the hold, at the END (NULL figures while not
  -- recorded; display_status pending).
  m.status,
  CASE
    WHEN m.status = 'invoiced' THEN 'invoiced'
    WHEN h.id IS NOT NULL THEN 'held'
    WHEN m.id IS NULL THEN 'pending'
    ELSE m.status
  END AS display_status,
  m.additional_hours,
  m.additional_days,
  m.standard_hours AS record_standard_hours,
  pm.standard_hours AS month_standard_hours,
  public.month_days_standard_hours(g.month) AS proposed_standard_hours,
  f.std AS effective_standard_hours,
  sc.card_rate_unit,
  sc.effective_client_price,
  sc.effective_client_price_unit,
  sc.client_price_source,
  sc.client_po_additional_shift_pct AS client_additional_pct,
  sc.supplier_additional_shift_pct AS supplier_additional_pct,
  nd.client_due_basic,
  nd.client_due_additional,
  CASE
    WHEN nd.client_due_basic IS NULL THEN NULL
    ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
  END AS client_due_total,
  (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL) AS additional_pct_missing,
  nd.supplier_due_basic,
  nd.supplier_due_additional,
  CASE
    WHEN nd.supplier_due_basic IS NULL THEN NULL
    ELSE nd.supplier_due_basic + COALESCE(nd.supplier_due_additional, 0)
  END AS supplier_due_total,
  m.reviewed_at,
  m.reviewed_by,
  h.id AS hold_id,
  h.reason_id AS hold_reason_id,
  hr.code AS hold_reason_code,
  hr.name_ar AS hold_reason_name_ar,
  hr.name_en AS hold_reason_name_en,
  h.note AS hold_note,
  h.created_at AS held_at,
  u.usual_quantity,
  (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5)
    AS quantity_unusual,
  sc.has_client_po,
  -- 0227: the contract's internal number and «ترقيم الشركة», at the END.
  sc.client_po_internal_number,
  sc.contractor_equipment_code
FROM public.sales_equipment_cards sc
CROSS JOIN LATERAL (
  SELECT s::date AS month
  FROM generate_series(
    -- 0189: the months of the card's VISIT — from the Saudi month of its
    -- entry (the month the card was created when the entry is not visible)
    -- to the smaller of the month of its exit and the current month.
    date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        sc.supplier_price, sc.supplier_rate_unit, m.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
      )
    END AS supplier_due
) d
-- 0185: the distinct Saudi days of the month on which the unit was inside
-- the card's company and project (site visits of movement_visits, filtered
-- by its partition keys equipment_id and movement_context).
LEFT JOIN LATERAL (
  SELECT count(DISTINCT pdays.day)::integer AS presence_days
  FROM public.movement_visits v
  CROSS JOIN LATERAL generate_series(
    GREATEST((v.entry_at AT TIME ZONE 'Asia/Riyadh')::date, g.month)::timestamp,
    LEAST(
      COALESCE(
        (v.exit_at AT TIME ZONE 'Asia/Riyadh')::date,
        (now() AT TIME ZONE 'Asia/Riyadh')::date
      ),
      (g.month + interval '1 month' - interval '1 day')::date
    )::timestamp,
    interval '1 day'
  ) AS pdays(day)
  WHERE v.equipment_id = sc.equipment_id
    AND v.movement_context = 'site'
    AND v.company_id = sc.company_id
    AND v.project_id = sc.project_id
    AND v.entry_at < ((g.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (g.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = sc.card_id
 AND h.month = g.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
LEFT JOIN public.project_month_standard_hours pm
  ON pm.company_id = sc.company_id
 AND pm.project_id = sc.project_id
 AND pm.month = g.month
CROSS JOIN LATERAL (
  SELECT
    COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(g.month)) AS std,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
    CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
) f
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
    ) AS client_due_basic,
    CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(
      sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
      m.additional_days, sc.client_po_additional_shift_pct
    ) END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, m.hours, f.std, m.days)
    END AS supplier_due_basic,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      ELSE public.card_month_additional_due(
        sc.supplier_price, sc.supplier_rate_unit, m.additional_hours, f.std,
        m.additional_days, sc.supplier_additional_shift_pct
      )
    END AS supplier_due_additional
) nd
-- 0225: the unit's usual basic figure = the average of its up to three
-- previous recorded months (any card of the same unit), in this card's unit.
LEFT JOIN LATERAL (
  SELECT round(avg(q.qty), 2) AS usual_quantity
  FROM (
    SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
    FROM public.equipment_card_months m2
    JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
    WHERE c2.equipment_id = sc.equipment_id
      AND m2.month < g.month
    ORDER BY m2.month DESC
    LIMIT 3
  ) q
) u ON true;

COMMENT ON VIEW public.sales_card_month_slots IS
  '0172/0185/0189/0225/0227: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»). Feeds the hours page''s project panel. security_invoker as sales_card_months.';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

-- ===========================================================================
-- D4. sales_po_units: 0189 verbatim, the display number, two trailing columns
-- ===========================================================================
CREATE OR REPLACE VIEW public.sales_po_units
WITH (security_invoker = true)
AS
SELECT
  -- The line.
  l.id AS line_id,
  l.price,
  l.rate_unit,
  l.standard_hours,
  l.quantity,
  l.note AS line_note,
  l.created_at AS line_created_at,
  l.updated_at,
  (l.price IS NOT NULL) AS is_priced,
  -- The PO.
  p.id AS client_po_id,
  -- 0227: the number to show — the reference, else the internal number.
  COALESCE(p.po_number, p.contract_number) AS po_number,
  p.status AS po_status,
  p.issue_date,
  p.expiry_date,
  p.standard_hours AS po_standard_hours,
  -- The PO's company (the client) and project.
  p.company_id,
  co.name_ar AS company_name_ar,
  co.name_en AS company_name_en,
  p.project_id,
  pr.name_ar AS project_name_ar,
  pr.name_en AS project_name_en,
  -- The unit and its card.
  c.id AS equipment_card_id,
  c.equipment_id,
  e.code AS equipment_code,
  e.type AS equipment_type,
  e.type_search AS equipment_type_search,
  e.plate_number AS equipment_plate_number,
  e.plate_digits AS equipment_plate_digits,
  e.chassis_number AS equipment_chassis_number,
  e.ownership_status AS equipment_ownership_status,
  e.lessor_id AS equipment_lessor_id,
  ls.name AS equipment_lessor_name,
  -- The supplier side of the same card, when present.
  sp.supplier_po_id,
  sp.supplier_po_number,
  sp.supplier_price,
  sp.supplier_rate_unit,
  -- 0227: the contract's internal number and «ترقيم الشركة» of the card's
  -- entry movement, at the END.
  p.contract_number,
  el.contractor_equipment_code
FROM public.client_po_equipment l
JOIN public.client_pos p ON p.id = l.client_po_id
JOIN public.equipment_cards c ON c.id = l.equipment_card_id
LEFT JOIN public.equipment e ON e.id = c.equipment_id
LEFT JOIN public.lessors ls ON ls.id = e.lessor_id
LEFT JOIN public.companies co ON co.id = p.company_id
LEFT JOIN public.projects pr ON pr.id = p.project_id
LEFT JOIN public.entry_exit_logs el ON el.id = c.entry_log_id
LEFT JOIN LATERAL (
  SELECT
    sp2.id AS supplier_po_id,
    sp2.po_number AS supplier_po_number,
    sl.price AS supplier_price,
    sl.rate_unit AS supplier_rate_unit
  FROM public.supplier_po_equipment sl
  JOIN public.supplier_pos sp2 ON sp2.id = sl.supplier_po_id
  WHERE sl.equipment_card_id = c.id
  -- 0189: the card's LATEST supplier PO (no open / closed state).
  ORDER BY sp2.created_at DESC, sp2.id DESC
  LIMIT 1
) sp ON true;

COMMENT ON VIEW public.sales_po_units IS
  '0169/0189/0227: one row per client PO line (client_po_equipment) with its PO (number, status, issue / expiry date, standard hours), the PO''s company and project, the unit, its card (equipment_card_id; no period since 0189) and the supplier side of the same card when present (supplier_po_id, supplier_po_number, supplier_price, supplier_rate_unit: the line of the card''s latest supplier PO); since 0227 po_number is the number to show (the reference, else the internal number) and two trailing columns contract_number and contractor_equipment_code («ترقيم الشركة», the card''s entry movement''s, under movements RLS). The «حسب المعدات» view of the client PO list. security_invoker: sales.view, purchasing.view and the master-data policies apply as for the reader.';

REVOKE ALL ON public.sales_po_units FROM PUBLIC, anon;
GRANT SELECT ON public.sales_po_units TO authenticated;

-- ===========================================================================
-- D5. purchasing_site_visits: 0195 verbatim, the client display numbers
-- ===========================================================================
CREATE OR REPLACE VIEW public.purchasing_site_visits
WITH (security_invoker = true)
AS
SELECT
  v.entry_id,
  v.equipment_id,
  v.equipment_code,
  v.equipment_type,
  v.equipment_type_search,
  v.equipment_plate_number,
  e.chassis_number AS equipment_chassis_number,
  v.equipment_ownership_status,
  v.equipment_lessor_id,
  v.equipment_lessor_name,
  v.company_id,
  v.company_name_ar,
  v.company_name_en,
  v.project_id,
  v.project_name_ar,
  v.project_name_en,
  -- The foreman who recorded the site entry.
  v.entry_supervisor_id,
  v.entry_supervisor_name,
  v.entry_at,
  -- «ترقيم الشركة»: the client company's number on the entry, when set.
  v.contractor_equipment_code,
  -- The supplier PO of the visit (0189; 0194: an earlier visit's PO by its
  -- card's entry, see the join below).
  po.id AS supplier_po_id,
  po.po_number,
  (po.id IS NOT NULL) AS has_po,
  -- Without one: the open PO of the unit's party for this company and
  -- project, which the unit can join (add_supplier_po_equipment re-checks).
  -- 0148: only a PO whose start date is the day this unit entered.
  -- 0160: and only a DRAFT one (an approved PO is locked).
  party_po.id AS party_po_id,
  party_po.po_number AS party_po_number,
  -- 0169: the open CLIENT PO the unit sits on for this company and project.
  cpo.id AS client_po_id,
  cpo.po_number AS client_po_number,
  (cpo.id IS NOT NULL) AS has_client_po,
  -- 0169: without one, the open client PO of this company and project that
  -- the unit can join (add_client_po_equipment re-checks).
  project_cpo.id AS project_client_po_id,
  project_cpo.po_number AS project_client_po_number,
  -- 0188: the visit's state and its exit (NULL while inside).
  CASE WHEN v.exit_id IS NULL THEN 'inside' ELSE 'exited' END AS visit_state,
  v.exit_at,
  v.exit_purpose,
  -- 0192: appended; everything above is 0189 verbatim. When the visit's
  -- ENTRY was registered in the system (movement_visits, 0159).
  v.entry_created_at,
  -- 0195: appended; everything above is 0194 verbatim. The visit is open
  -- AND the unit sits in the workshop now (a nested workshop stay).
  (v.is_open AND ws_now.movement_type IS NOT DISTINCT FROM 'entry') AS in_workshop
FROM public.movement_visits v
LEFT JOIN public.equipment e ON e.id = v.equipment_id
LEFT JOIN LATERAL (
  -- 0189: the visit's supplier PO — a line of the unit on a PO of this
  -- company and project, through the card of this very visit, else (0194)
  -- through a card whose ENTRY is at or before this visit's entry in the
  -- chain's (recorded_at, id) order (a PO of an earlier stay still covers
  -- the unit when it returns; a PO of a LATER visit never marks an older
  -- one; the start date is free since 0194 and says nothing about the
  -- visit). The visit's own card first, then the latest card entry, then
  -- the latest PO. The card's entry is read under the reader's movement RLS.
  SELECT p.id, p.po_number
  FROM public.supplier_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.supplier_pos p ON p.id = l.supplier_po_id
  LEFT JOIN public.entry_exit_logs ce ON ce.id = c.entry_log_id
  WHERE c.equipment_id = v.equipment_id
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND (
      c.entry_log_id IS NOT DISTINCT FROM v.entry_id
      OR (ce.recorded_at, ce.id) <= (v.entry_at, v.entry_id)
    )
  ORDER BY (c.entry_log_id IS NOT DISTINCT FROM v.entry_id) DESC,
           ce.recorded_at DESC NULLS LAST, ce.id DESC NULLS LAST,
           p.created_at DESC, p.id DESC
  LIMIT 1
) po ON true
LEFT JOIN LATERAL (
  SELECT p.id, p.po_number
  FROM public.supplier_pos p
  WHERE po.id IS NULL
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND p.start_date = (v.entry_at AT TIME ZONE 'Asia/Riyadh')::date
    AND p.approval_status = 'draft'
    AND (
      (v.equipment_ownership_status = 'external_supplier'
        AND p.lessor_id IS NOT NULL
        AND p.lessor_id = v.equipment_lessor_id)
      OR (v.equipment_ownership_status <> 'external_supplier'
        AND p.owner_class = v.equipment_ownership_status)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) party_po ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE c.equipment_id = v.equipment_id
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    -- 0189: a CLOSED visit only through its own card (0188 used the card's
    -- period, which is gone), so a later visit's PO does not cover it.
    AND (
      v.exit_id IS NULL
      OR c.entry_log_id IS NOT DISTINCT FROM v.entry_id
    )
  ORDER BY (c.entry_log_id IS NOT DISTINCT FROM v.entry_id) DESC, p.created_at DESC, p.id DESC
  LIMIT 1
) cpo ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_pos p
  WHERE cpo.id IS NULL
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) project_cpo ON true
-- 0195: the unit's latest WORKSHOP movement, for in_workshop.
LEFT JOIN LATERAL (
  SELECT wl.movement_type
  FROM public.entry_exit_logs wl
  WHERE wl.equipment_id = v.equipment_id
    AND wl.movement_context = 'workshop'
  ORDER BY wl.recorded_at DESC, wl.id DESC
  LIMIT 1
) ws_now ON v.is_open
WHERE v.movement_context = 'site';

COMMENT ON VIEW public.purchasing_site_visits IS
  '0188/0189/0192/0194/0195/0227: every SITE visit of movement_visits, open or closed, with the supplier PO of the visit (supplier_po_id, po_number, has_po) — a line of the unit on a PO of that company and project through the visit''s own card, else (0194) through a card whose entry is at or before the visit''s entry in (recorded_at, id) order (the visit''s card first, then the latest card entry, then the latest PO; a supplier PO has no open / closed state and its start date is free since 0194) —, else the DRAFT PO of its party there whose start date is the visit''s entry day that it can join (party_po_id, party_po_number), the client columns of 0169 (the open client PO; a closed visit only through its own card) and visit_state (inside / exited), exit_at and exit_purpose; since 0192 also entry_created_at, when the visit''s entry was registered in the system; since 0195 in_workshop, true while the visit is open and the unit''s latest workshop movement is an entry (a workshop stay nested in the visit); since 0227 client_po_number and project_client_po_number are the numbers to show (the rental contract''s reference, else its internal number contract_number). The «المعدات في المشاريع» page. security_invoker: movements RLS (also for the cards'' entries and the workshop rows), purchasing.view and sales.view apply as for the reader.';

REVOKE ALL ON public.purchasing_site_visits FROM PUBLIC, anon;
GRANT SELECT ON public.purchasing_site_visits TO authenticated;

-- ===========================================================================
-- D6. purchasing_site_units: 0195 verbatim, the client display numbers
-- ===========================================================================
CREATE OR REPLACE VIEW public.purchasing_site_units
WITH (security_invoker = true)
AS
SELECT
  v.entry_id,
  v.equipment_id,
  v.equipment_code,
  v.equipment_type,
  v.equipment_type_search,
  v.equipment_plate_number,
  e.chassis_number AS equipment_chassis_number,
  v.equipment_ownership_status,
  v.equipment_lessor_id,
  v.equipment_lessor_name,
  v.company_id,
  v.company_name_ar,
  v.company_name_en,
  v.project_id,
  v.project_name_ar,
  v.project_name_en,
  -- The foreman who recorded the open site entry.
  v.entry_supervisor_id,
  v.entry_supervisor_name,
  v.entry_at,
  -- «ترقيم الشركة»: the client company's number on the entry, when set.
  v.contractor_equipment_code,
  -- The open PO the unit sits on for this company and project.
  po.id AS supplier_po_id,
  po.po_number,
  (po.id IS NOT NULL) AS has_po,
  -- Without one: the open PO of the unit's party for this company and
  -- project, which the unit can join (add_supplier_po_equipment re-checks).
  -- 0148: only a PO whose start date is the day this unit entered.
  -- 0160: and only a DRAFT one (an approved PO is locked).
  party_po.id AS party_po_id,
  party_po.po_number AS party_po_number,
  -- 0169: the open CLIENT PO the unit sits on for this company and project.
  cpo.id AS client_po_id,
  cpo.po_number AS client_po_number,
  (cpo.id IS NOT NULL) AS has_client_po,
  -- 0169: without one, the open client PO of this company and project that
  -- the unit can join (add_client_po_equipment re-checks).
  project_cpo.id AS project_client_po_id,
  project_cpo.po_number AS project_client_po_number,
  -- 0195: appended; everything above is 0194 verbatim. The unit sits in the
  -- workshop now while its project visit is open (a nested workshop stay).
  (v.is_open AND ws_now.movement_type IS NOT DISTINCT FROM 'entry') AS in_workshop
FROM public.movement_visits v
LEFT JOIN public.equipment e ON e.id = v.equipment_id
LEFT JOIN LATERAL (
  -- 0189: the visit's supplier PO — a line of the unit on a PO of this
  -- company and project, through the card of this very visit, else (0194)
  -- through a card whose ENTRY is at or before this visit's entry in the
  -- chain's (recorded_at, id) order (a PO of an earlier stay still covers
  -- the unit when it returns; a PO of a LATER visit never marks an older
  -- one; the start date is free since 0194 and says nothing about the
  -- visit). The visit's own card first, then the latest card entry, then
  -- the latest PO. The card's entry is read under the reader's movement RLS.
  SELECT p.id, p.po_number
  FROM public.supplier_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.supplier_pos p ON p.id = l.supplier_po_id
  LEFT JOIN public.entry_exit_logs ce ON ce.id = c.entry_log_id
  WHERE c.equipment_id = v.equipment_id
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND (
      c.entry_log_id IS NOT DISTINCT FROM v.entry_id
      OR (ce.recorded_at, ce.id) <= (v.entry_at, v.entry_id)
    )
  ORDER BY (c.entry_log_id IS NOT DISTINCT FROM v.entry_id) DESC,
           ce.recorded_at DESC NULLS LAST, ce.id DESC NULLS LAST,
           p.created_at DESC, p.id DESC
  LIMIT 1
) po ON true
LEFT JOIN LATERAL (
  SELECT p.id, p.po_number
  FROM public.supplier_pos p
  WHERE po.id IS NULL
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
    AND p.start_date = (v.entry_at AT TIME ZONE 'Asia/Riyadh')::date
    AND p.approval_status = 'draft'
    AND (
      (v.equipment_ownership_status = 'external_supplier'
        AND p.lessor_id IS NOT NULL
        AND p.lessor_id = v.equipment_lessor_id)
      OR (v.equipment_ownership_status <> 'external_supplier'
        AND p.owner_class = v.equipment_ownership_status)
    )
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) party_po ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_po_equipment l
  JOIN public.equipment_cards c ON c.id = l.equipment_card_id
  JOIN public.client_pos p ON p.id = l.client_po_id
  WHERE c.equipment_id = v.equipment_id
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) cpo ON true
LEFT JOIN LATERAL (
  -- 0227: the number to show — the reference, else the internal number.
  SELECT p.id, COALESCE(p.po_number, p.contract_number) AS po_number
  FROM public.client_pos p
  WHERE cpo.id IS NULL
    AND p.status = 'open'
    AND p.company_id = v.company_id
    AND p.project_id = v.project_id
  ORDER BY p.created_at DESC, p.id DESC
  LIMIT 1
) project_cpo ON true
-- 0195: the unit's latest WORKSHOP movement, for in_workshop.
LEFT JOIN LATERAL (
  SELECT wl.movement_type
  FROM public.entry_exit_logs wl
  WHERE wl.equipment_id = v.equipment_id
    AND wl.movement_context = 'workshop'
  ORDER BY wl.recorded_at DESC, wl.id DESC
  LIMIT 1
) ws_now ON v.is_open
WHERE v.is_open
  AND v.movement_context = 'site';

COMMENT ON VIEW public.purchasing_site_units IS
  '0147/0148/0160/0169/0189/0194/0195/0227: the units inside a project now (open site visits of movement_visits) with the supplier PO of the visit (supplier_po_id, po_number, has_po) — as purchasing_site_visits finds it: through the visit''s own card, else (0194) through a card whose entry is at or before the visit''s entry (a supplier PO has no open / closed state and its start date is free since 0194) —, else the DRAFT PO of their party there whose start date is the visit''s entry day (Saudi time) that they can join (party_po_id, party_po_number); and (0169) the open client PO they sit on there (client_po_id, client_po_number, has_client_po), else the open client PO of that company and project they can join (project_client_po_id, project_client_po_number); since 0195 in_workshop, true while the unit''s latest workshop movement is an entry (a workshop stay nested in the visit); since 0227 client_po_number and project_client_po_number are the numbers to show (the rental contract''s reference, else its internal number contract_number). The inquiry''s PO card reads it. security_invoker: movements RLS (also for the cards'' entries and the workshop rows), purchasing.view and sales.view apply as for the reader.';

REVOKE ALL ON public.purchasing_site_units FROM PUBLIC, anon;
GRANT SELECT ON public.purchasing_site_units TO authenticated;

-- ===========================================================================
-- D7. sales_hours_rows: 0225 verbatim plus contractor_equipment_code
-- ===========================================================================
DROP FUNCTION public.sales_hours_rows(date);

CREATE FUNCTION public.sales_hours_rows(p_month date)
RETURNS TABLE (
  card_id uuid,
  equipment_id uuid,
  equipment_code text,
  company_id uuid,
  project_id uuid,
  company_name_ar text,
  company_name_en text,
  project_name_ar text,
  project_name_en text,
  month date,
  month_id uuid,
  status text,
  display_status text,
  rate_unit text,
  hours numeric,
  days numeric,
  additional_hours numeric,
  additional_days numeric,
  basic_quantity numeric,
  additional_quantity numeric,
  effective_standard_hours integer,
  month_standard_hours integer,
  proposed_standard_hours integer,
  client_additional_pct numeric,
  client_due_basic numeric,
  client_due_additional numeric,
  client_due_total numeric,
  additional_pct_missing boolean,
  hold_reason_id uuid,
  hold_reason_code text,
  hold_reason_name_ar text,
  hold_reason_name_en text,
  usual_quantity numeric,
  quantity_unusual boolean,
  owned boolean,
  contractor_equipment_code text
)
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
  WITH mo AS (
    SELECT date_trunc('month', p_month::timestamp)::date AS month
  )
  SELECT
    sc.card_id,
    sc.equipment_id,
    sc.equipment_code,
    sc.company_id,
    sc.project_id,
    sc.company_name_ar,
    sc.company_name_en,
    sc.project_name_ar,
    sc.project_name_en,
    mo.month,
    m.id,
    m.status,
    CASE
      WHEN m.status = 'invoiced' THEN 'invoiced'
      WHEN h.id IS NOT NULL THEN 'held'
      WHEN m.id IS NULL THEN 'pending'
      ELSE m.status
    END,
    sc.rate_unit,
    m.hours,
    m.days,
    m.additional_hours,
    m.additional_days,
    f.basic_qty,
    f.add_qty,
    f.std,
    pm.standard_hours,
    public.month_days_standard_hours(mo.month),
    sc.client_po_additional_shift_pct,
    nd.client_due_basic,
    nd.client_due_additional,
    CASE
      WHEN nd.client_due_basic IS NULL THEN NULL
      ELSE nd.client_due_basic + COALESCE(nd.client_due_additional, 0)
    END,
    (COALESCE(f.add_qty, 0) > 0 AND sc.client_po_additional_shift_pct IS NULL),
    h.reason_id,
    hr.code,
    hr.name_ar,
    hr.name_en,
    u.usual_quantity,
    (f.basic_qty IS NOT NULL AND u.usual_quantity > 0 AND f.basic_qty > u.usual_quantity * 1.5),
    (sc.equipment_ownership_status = 'alazani'),
    -- 0227: «ترقيم الشركة» of the card's entry movement, at the END.
    sc.contractor_equipment_code
  FROM mo
  JOIN public.sales_equipment_cards sc
    ON date_trunc('month', COALESCE(sc.entry_at, sc.created_at) AT TIME ZONE 'Asia/Riyadh')::date <= mo.month
   AND LEAST(
         date_trunc('month', COALESCE(sc.exit_at, now()) AT TIME ZONE 'Asia/Riyadh'),
         date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
       )::date >= mo.month
  LEFT JOIN public.equipment_card_months m
    ON m.equipment_card_id = sc.card_id
   AND m.month = mo.month
  LEFT JOIN public.equipment_card_month_holds h
    ON h.equipment_card_id = sc.card_id
   AND h.month = mo.month
  LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
  LEFT JOIN public.project_month_standard_hours pm
    ON pm.company_id = sc.company_id
   AND pm.project_id = sc.project_id
   AND pm.month = mo.month
  CROSS JOIN LATERAL (
    SELECT
      COALESCE(m.standard_hours, pm.standard_hours, public.month_days_standard_hours(mo.month)) AS std,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.days ELSE m.hours END AS basic_qty,
      CASE WHEN sc.rate_unit IN ('day', 'week') THEN m.additional_days ELSE m.additional_hours END AS add_qty
  ) f
  CROSS JOIN LATERAL (
    SELECT
      public.card_month_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.hours, f.std, m.days
      ) AS client_due_basic,
      CASE WHEN m.id IS NULL THEN NULL ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      ) END AS client_due_additional
  ) nd
  LEFT JOIN LATERAL (
    SELECT round(avg(q.qty), 2) AS usual_quantity
    FROM (
      SELECT CASE WHEN sc.rate_unit IN ('day', 'week') THEN m2.days ELSE m2.hours END AS qty
      FROM public.equipment_card_months m2
      JOIN public.equipment_cards c2 ON c2.id = m2.equipment_card_id
      WHERE c2.equipment_id = sc.equipment_id
        AND m2.month < mo.month
      ORDER BY m2.month DESC
      LIMIT 3
    ) q
  ) u ON true
  WHERE mo.month IS NOT NULL
$$;

COMMENT ON FUNCTION public.sales_hours_rows(date) IS
  '0225/0227: one row per equipment card whose VISIT touches the given Saudi month (never after the current month), with its record, status and display_status (pending, draft, under_review, ready, invoiced, held), the basic and additional figures (days for a day / week unit), the effective standard hours (record, else project-month, else the suggestion), the client dues basic / additional / total over the effective client price and the rental contract''s percentage, the hold reason, the usual figure and quantity_unusual, owned and, since 0227, contractor_equipment_code («ترقيم الشركة» of the card''s entry). The same rules as the trailing columns of sales_card_month_slots, without presence_days. SECURITY INVOKER: the caller''s RLS applies. Feeds sales_hours_hub and sales_hours_attention.';

REVOKE ALL ON FUNCTION public.sales_hours_rows(date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.sales_hours_rows(date) TO authenticated;

-- ===========================================================================
-- E. The closing guard
-- ===========================================================================
DO $$
DECLARE
  v_total bigint;
  v_distinct bigint;
  v_bad bigint;
  v_view text;
  v_cols text[];
BEGIN
  SELECT count(*), count(DISTINCT contract_number),
         count(*) FILTER (WHERE contract_number IS NULL OR contract_number !~ '^RC[0-9]{6,}$')
    INTO v_total, v_distinct, v_bad
  FROM public.client_pos;
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0227: % contract(s) without a valid internal number', v_bad;
  END IF;
  IF v_distinct <> v_total THEN
    RAISE EXCEPTION '0227: the internal numbers are not unique (% rows, % numbers)', v_total, v_distinct;
  END IF;
  -- Each year's counter is at least the greatest sequence issued that year.
  IF EXISTS (
    SELECT 1
    FROM public.client_pos p
    LEFT JOIN public.client_po_contract_counters k
      ON k.year = substr(p.contract_number, 3, 2)::smallint
    WHERE k.year IS NULL OR k.last_seq < substr(p.contract_number, 5)::integer
  ) THEN
    RAISE EXCEPTION '0227: a yearly counter is behind its numbers';
  END IF;
  IF (SELECT a.attnotnull FROM pg_attribute a
      WHERE a.attrelid = 'public.client_pos'::regclass AND a.attname = 'po_number') THEN
    RAISE EXCEPTION '0227: client_pos.po_number is still NOT NULL';
  END IF;
  IF EXISTS (SELECT 1 FROM public.client_pos WHERE reference_type IS NOT NULL AND po_number IS NULL) THEN
    RAISE EXCEPTION '0227: a reference type without a number';
  END IF;
  IF to_regprocedure('public.create_client_po(uuid, uuid, text, date, date, integer, text, jsonb, numeric, jsonb, text)') IS NULL
     OR to_regprocedure('public.update_client_po(uuid, date, date, text, numeric, boolean, text, text)') IS NULL
     OR to_regprocedure('public.sales_hours_rows(date)') IS NULL THEN
    RAISE EXCEPTION '0227: a re-created function is missing';
  END IF;
  -- The new columns are the LAST ones, and the views stay security_invoker.
  FOREACH v_view IN ARRAY ARRAY['sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots'] LOOP
    SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
      INTO v_cols
    FROM information_schema.columns c
    WHERE c.table_schema = 'public' AND c.table_name = v_view;
    IF v_cols[1] <> 'contractor_equipment_code' OR v_cols[2] <> 'client_po_internal_number' THEN
      RAISE EXCEPTION '0227: % does not end with the new columns', v_view;
    END IF;
  END LOOP;
  SELECT array_agg(c.column_name::text ORDER BY c.ordinal_position DESC)
    INTO v_cols
  FROM information_schema.columns c
  WHERE c.table_schema = 'public' AND c.table_name = 'sales_po_units';
  IF v_cols[1] <> 'contractor_equipment_code' OR v_cols[2] <> 'contract_number' THEN
    RAISE EXCEPTION '0227: sales_po_units does not end with the new columns';
  END IF;
  FOREACH v_view IN ARRAY ARRAY['sales_equipment_cards', 'sales_card_months', 'sales_card_month_slots',
                                'sales_po_units', 'purchasing_site_visits', 'purchasing_site_units'] LOOP
    IF NOT EXISTS (
      SELECT 1 FROM pg_class k
      WHERE k.oid = ('public.' || v_view)::regclass
        AND 'security_invoker=true' = ANY (k.reloptions)
    ) THEN
      RAISE EXCEPTION '0227: % is not security_invoker', v_view;
    END IF;
  END LOOP;
END;
$$;
