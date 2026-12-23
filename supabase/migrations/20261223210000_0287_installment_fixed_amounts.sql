-- 0287: an installment's amount typed by hand («تعديل مبلغ القسط»).
--
-- Owner 2026-12-23: «في الاقساط, مرات يجي القسط الاول مختلف, زايد كم ريال,
-- مجبور من كسور الاقساط» — the seller rounds the installment to a whole
-- riyal and puts the difference on one of them (100,000 over 36: the first
-- 2,805, the other 35 x 2,777), so the generated schedule did not match the
-- paper contract. Offered a typed «قيمة القسط», he chose instead: «عطني خيار
-- التعديل على القسط, واذا عدلت عليه يقسم الباقي».
--
-- ===========================================================================
-- The rule
-- ===========================================================================
--   The regular installments (never the final payment, the first payments
--   or the VAT row: those keep their own fields) may be typed by hand. A
--   typed installment stays as typed; what is left of the amount to divide
--   (installments_amount, minus the final payment, minus the typed ones) is
--   divided EQUALLY over the others, truncated to the halala, the leftover
--   on the LAST of them — the 0203 rule when nothing is typed, so every
--   existing schedule divides as before. Dates are untouched.
--
--   An installment with money on it (paid_amount > 0) stays as it is: an
--   edit divides the rest over the installments that carry no money and are
--   not typed. It keeps the mark it had.
--
--   Refused, with stable tokens (installment_division_amounts):
--     22023 invalid_fixed_installment     not an object, a number that is no
--                                         regular installment, an amount of
--                                         zero or less, more than two
--                                         decimals, or above the ceiling.
--     55000 installment_amount_locked     a typed amount for an installment
--                                         with money on it that is not its
--                                         amount.
--     22023 fixed_installments_exceed     the typed amounts (with those that
--                                         carry money) pass what there is to
--                                         divide, others left to divide.
--     22023 fixed_installments_mismatch   every installment typed (or paid)
--                                         and their sum is not what there is
--                                         to divide.
--     22023 fixed_installments_leave_none the others would get zero.
--
-- ===========================================================================
-- What changes
-- ===========================================================================
--   * installment_contracts.fixed_installments jsonb NOT NULL DEFAULT '{}':
--     {"<seq>": amount}. On the contract, not on the rows: a contract that
--     waits for its first due date has no installment rows, and the typed
--     amounts must wait with it. Every existing contract gets {} (no amount
--     moves, no row is touched). Readable like the rest of the row
--     (installments.view); written only by save_installment_contract.
--   * installment_division_amounts(amount, final, count, fixed, locked): the
--     ONE division, IMMUTABLE, executable by nobody. src/lib/installmentPlan.ts
--     `divideInstallments` mirrors it halala for halala.
--   * generate_installment_schedule (same signature, 0210's body): the
--     amounts come from installment_division_amounts with the contract's
--     typed amounts. So set_installment_first_due_date (unchanged) divides
--     with them too, and refuses with the tokens above when a new count
--     leaves a typed installment outside it.
--   * redivide_installment_rows(contract): only the typed amounts changed —
--     the installment rows take their new amounts IN PLACE (their days, moved
--     days, names and payments stay); rows with money are not touched.
--     Executable by nobody.
--   * save_installment_contract gains a trailing p_fixed_installments jsonb
--     DEFAULT NULL (SQL NULL keeps the stored amounts, {} returns every
--     installment to the automatic division). The 16-parameter function is
--     DROPPED and the 17-parameter one created in its place, so PostgREST has
--     ONE candidate and the live screen's call (the sixteen named parameters,
--     without p_fixed_installments) still resolves, keeping what is stored.
--     The body is 0210's word for word plus the typed amounts: checked after
--     the existing locks (contract_has_payments comes first), stored with
--     the contract, then a change of the division rebuilds the rows as
--     before and a change of the typed amounts alone re-divides them in
--     place.
--   * installment_contract_edit_key leaves the column out while it is {}, so
--     the key of every existing contract is the same after the apply.
--
-- Rollout: apply, then push the screens. The new screens also work before
-- the apply for contracts without typed amounts (they leave the parameter
-- out and read the column as {} when it is missing).

-- ===========================================================================
-- 1. The typed amounts, on the contract
-- ===========================================================================
ALTER TABLE public.installment_contracts
  ADD COLUMN fixed_installments jsonb NOT NULL DEFAULT '{}'::jsonb
    CONSTRAINT installment_contracts_fixed_installments_check
      CHECK (jsonb_typeof(fixed_installments) = 'object');

COMMENT ON COLUMN public.installment_contracts.fixed_installments IS
  '0287: the regular installments typed by hand, {"<seq>": amount}; the others share the rest (installment_division_amounts). {} = the automatic division. Written only by save_installment_contract.';

-- ===========================================================================
-- 2. The one division
-- ===========================================================================
CREATE FUNCTION public.installment_division_amounts(
  p_amount numeric,
  p_final numeric,
  p_count integer,
  p_fixed jsonb DEFAULT '{}'::jsonb,
  p_locked jsonb DEFAULT '{}'::jsonb
)
RETURNS numeric[]
LANGUAGE plpgsql
IMMUTABLE
SET search_path = public, pg_temp
AS $$
DECLARE
  v_final numeric := COALESCE(p_final, 0);
  v_regular_count integer;
  v_regular_total numeric;
  v_taken numeric[];
  v_key text;
  v_value jsonb;
  v_seq integer;
  v_amount numeric;
  v_sum numeric := 0;
  v_free integer := 0;
  v_last_free integer;
  v_each numeric := 0;
  v_last numeric := 0;
  v_result numeric[] := '{}';
BEGIN
  -- The count and the final payment are assert_installment_division's.
  v_regular_count := p_count - CASE WHEN v_final > 0 THEN 1 ELSE 0 END;
  v_regular_total := p_amount - v_final;
  v_taken := array_fill(NULL::numeric, ARRAY[p_count]);

  IF p_fixed IS NULL OR jsonb_typeof(p_fixed) <> 'object' THEN
    RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
  END IF;

  -- The installments with money on them: as they are. The final payment
  -- has its own field.
  IF p_locked IS NOT NULL AND jsonb_typeof(p_locked) = 'object' THEN
    FOR v_key, v_value IN SELECT e.key, e.value FROM jsonb_each(p_locked) AS e
    LOOP
      v_seq := CASE WHEN v_key ~ '^[0-9]{1,3}$' THEN v_key::integer ELSE 0 END;
      IF v_seq BETWEEN 1 AND v_regular_count THEN
        v_taken[v_seq] := (v_value #>> '{}')::numeric;
      END IF;
    END LOOP;
  END IF;

  -- The typed ones: as typed.
  FOR v_key, v_value IN SELECT e.key, e.value FROM jsonb_each(p_fixed) AS e
  LOOP
    v_seq := CASE WHEN v_key ~ '^[0-9]{1,3}$' THEN v_key::integer ELSE 0 END;
    IF v_seq < 1 OR v_seq > v_regular_count OR jsonb_typeof(v_value) <> 'number' THEN
      RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
    END IF;
    v_amount := (v_value #>> '{}')::numeric;
    IF v_amount <= 0 OR v_amount > 999999999999.99 OR v_amount <> round(v_amount, 2) THEN
      RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
    END IF;
    -- Set only by a row with money so far: keys are unique.
    IF v_taken[v_seq] IS NOT NULL AND v_taken[v_seq] <> v_amount THEN
      RAISE EXCEPTION 'installment_amount_locked' USING ERRCODE = '55000';
    END IF;
    v_taken[v_seq] := v_amount;
  END LOOP;

  FOR v_seq IN 1..v_regular_count LOOP
    IF v_taken[v_seq] IS NULL THEN
      v_free := v_free + 1;
      v_last_free := v_seq;
    ELSE
      v_sum := v_sum + v_taken[v_seq];
    END IF;
  END LOOP;

  IF v_free = 0 THEN
    IF v_sum <> v_regular_total THEN
      RAISE EXCEPTION 'fixed_installments_mismatch' USING ERRCODE = '22023';
    END IF;
  ELSE
    IF v_sum > v_regular_total THEN
      RAISE EXCEPTION 'fixed_installments_exceed' USING ERRCODE = '22023';
    END IF;
    -- Equal amounts truncated to the halala, the leftover on the last.
    v_each := trunc((v_regular_total - v_sum) / v_free, 2);
    IF v_each <= 0 THEN
      RAISE EXCEPTION 'fixed_installments_leave_none' USING ERRCODE = '22023';
    END IF;
    v_last := v_regular_total - v_sum - v_each * (v_free - 1);
  END IF;

  FOR v_seq IN 1..p_count LOOP
    v_result := v_result || CASE
      WHEN v_seq > v_regular_count THEN v_final
      WHEN v_taken[v_seq] IS NOT NULL THEN v_taken[v_seq]
      WHEN v_seq = v_last_free THEN v_last
      ELSE v_each
    END;
  END LOOP;
  RETURN v_result;
END;
$$;

COMMENT ON FUNCTION public.installment_division_amounts(numeric, numeric, integer, jsonb, jsonb) IS
  '0287: the amounts of a contract''s installments, by number: the final payment last; the typed ones (p_fixed) and those with money (p_locked) as they are; the rest divided equally, truncated to the halala, the leftover on the last of them. Raises invalid_fixed_installment, installment_amount_locked, fixed_installments_exceed, fixed_installments_mismatch, fixed_installments_leave_none. Executable by nobody.';

REVOKE ALL ON FUNCTION public.installment_division_amounts(numeric, numeric, integer, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 3. The rows: rebuilt with the typed amounts, or re-divided in place
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.generate_installment_schedule(p_contract_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.installment_contracts%ROWTYPE;
  v_final numeric(14, 2);
  v_regular_count integer;
  v_amounts numeric[];
  v_i integer;
  v_notes jsonb;
BEGIN
  SELECT * INTO c FROM public.installment_contracts WHERE id = p_contract_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_contract' USING ERRCODE = '22023';
  END IF;
  -- The callers check this too; a guard, because the delete cascades.
  IF EXISTS (
    SELECT 1 FROM public.installment_schedule s
    WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount > 0
  ) THEN
    RAISE EXCEPTION 'contract_has_payments' USING ERRCODE = '55000';
  END IF;

  -- 0210: the names stay with their installment numbers.
  SELECT jsonb_object_agg(s.seq::text, s.note) INTO v_notes
  FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.note IS NOT NULL;

  DELETE FROM public.installment_schedule
  WHERE contract_id = c.id AND kind = 'installment';

  IF c.first_due_date IS NULL THEN
    RETURN;
  END IF;

  v_final := c.balloon_amount;
  v_regular_count := c.installment_count - CASE WHEN v_final > 0 THEN 1 ELSE 0 END;
  -- 0287: the installments typed by hand stay as typed, the others share
  -- the rest (no row carries money here: checked above).
  v_amounts := public.installment_division_amounts(
    c.installments_amount, v_final, c.installment_count, c.fixed_installments, '{}'::jsonb
  );

  FOR v_i IN 1..c.installment_count LOOP
    INSERT INTO public.installment_schedule (
      contract_id, kind, seq, due_date, amount, is_balloon, note
    ) VALUES (
      c.id,
      'installment',
      v_i,
      (c.first_due_date + make_interval(months => (v_i - 1) * c.frequency_months))::date,
      v_amounts[v_i],
      v_i > v_regular_count,
      v_notes->>v_i::text
    );
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.generate_installment_schedule(uuid) IS
  '0203, re-created 0209 / 0210 / 0287: rebuilds the INSTALLMENT rows of a contract from installments_amount and its typed amounts (installment_division_amounts; none while first_due_date is NULL), keeping each installment''s name by its number; first payments and the VAT row are never touched. Executable by nobody.';

CREATE FUNCTION public.redivide_installment_rows(p_contract_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.installment_contracts%ROWTYPE;
  v_rows integer;
  v_locked jsonb;
  v_amounts numeric[];
BEGIN
  SELECT * INTO c FROM public.installment_contracts WHERE id = p_contract_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_contract' USING ERRCODE = '22023';
  END IF;

  SELECT
    count(*),
    COALESCE(jsonb_object_agg(s.seq::text, s.amount) FILTER (WHERE s.paid_amount > 0), '{}'::jsonb)
  INTO v_rows, v_locked
  FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment';

  -- Waiting for its first due date: the rows come with it.
  IF v_rows = 0 THEN
    RETURN;
  END IF;
  IF v_rows <> c.installment_count THEN
    RAISE EXCEPTION 'invalid_schedule_row' USING ERRCODE = '22023';
  END IF;

  v_amounts := public.installment_division_amounts(
    c.installments_amount, c.balloon_amount, c.installment_count, c.fixed_installments, v_locked
  );
  UPDATE public.installment_schedule s
  SET amount = v_amounts[s.seq]
  WHERE s.contract_id = c.id
    AND s.kind = 'installment'
    AND s.paid_amount = 0
    AND s.amount IS DISTINCT FROM v_amounts[s.seq];
END;
$$;

COMMENT ON FUNCTION public.redivide_installment_rows(uuid) IS
  '0287: gives a contract''s installment rows the amounts of installment_division_amounts in place, the rows with money left as they are; their days, names and payments stay. Called by save_installment_contract when only the typed amounts changed. Executable by nobody.';

REVOKE ALL ON FUNCTION public.redivide_installment_rows(uuid)
  FROM PUBLIC, anon, authenticated;

-- ===========================================================================
-- 4. The edit key: unchanged for a contract without typed amounts
-- ===========================================================================
CREATE OR REPLACE FUNCTION public.installment_contract_edit_key(p_contract_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
SET timezone = 'UTC'
SET datestyle = 'ISO, YMD'
AS $$
  SELECT md5(jsonb_build_object(
    -- 0287: the new column only once it holds something, so every key read
    -- before the apply still matches.
    'contract', to_jsonb(c) - 'updated_at'
      - CASE WHEN c.fixed_installments = '{}'::jsonb THEN 'fixed_installments' ELSE '' END,
    'rows', (
      SELECT jsonb_agg(to_jsonb(s) - 'updated_at' ORDER BY s.id)
      FROM public.installment_schedule s
      WHERE s.contract_id = c.id AND s.kind <> 'installment'
    ),
    'locked', EXISTS (
      SELECT 1 FROM public.installment_schedule s
      WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount > 0
    ),
    'units', (
      SELECT jsonb_agg(e.equipment_id ORDER BY e.equipment_id)
      FROM public.installment_contract_equipment e
      WHERE e.contract_id = c.id
    ),
    'items', (
      SELECT jsonb_agg(jsonb_build_array(i.name, i.quantity) ORDER BY i.position)
      FROM public.installment_contract_items i
      WHERE i.contract_id = c.id
    )
  )::text)
  FROM public.installment_contracts c
  WHERE c.id = p_contract_id
$$;

COMMENT ON FUNCTION public.installment_contract_edit_key(uuid) IS
  '0209 / 0210 / 0287: the version of a contract an edit is based on (save_installment_contract p_expected_key), its items and typed installment amounts included. Security invoker: RLS decides.';

-- ===========================================================================
-- 5. save_installment_contract: 0210's body verbatim plus the typed amounts
-- ===========================================================================
DROP FUNCTION public.save_installment_contract(
  uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid[], jsonb, jsonb, jsonb, text, jsonb
);

CREATE FUNCTION public.save_installment_contract(
  p_id uuid,
  p_description text,
  p_financier_id uuid,
  p_total_amount numeric,
  p_down_payment numeric,
  p_balloon_amount numeric,
  p_installment_count integer,
  p_frequency_months integer,
  p_first_due_date date,
  p_notes text DEFAULT NULL,
  p_equipment_ids uuid[] DEFAULT NULL,
  p_account jsonb DEFAULT NULL,
  -- {mode, amount, due, due_date, title, note, paid_on, method}; SQL NULL
  -- keeps the stored VAT.
  p_vat jsonb DEFAULT NULL,
  -- [{id, title, rate | amount, due_date, note, paid_on, method}] in their
  -- order; SQL NULL keeps the stored rows, [] removes them.
  p_first_payments jsonb DEFAULT NULL,
  -- installment_contract_edit_key as the edit page read it; NULL = no check.
  p_expected_key text DEFAULT NULL,
  -- 0210: [{name, quantity}] in their order; SQL NULL keeps the stored
  -- items, [] removes them.
  p_items jsonb DEFAULT NULL,
  -- 0287: {"<seq>": amount} of the installments typed by hand; SQL NULL
  -- keeps the stored ones (none on a new contract), {} returns every
  -- installment to the automatic division.
  p_fixed_installments jsonb DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.installment_contracts%ROWTYPE;
  v_old public.installment_schedule%ROWTYPE;
  v_new boolean := p_id IS NULL;
  v_id uuid;
  v_description text;
  v_notes text;
  v_total numeric(14, 2);
  v_prepaid numeric(14, 2);
  v_balloon numeric(14, 2);
  v_installments numeric;
  v_units uuid[];
  v_account_set boolean := false;
  v_bank text;
  v_iban text;
  v_vat_mode text := 'unspecified';
  v_vat numeric := 0;
  v_vat_due text;
  v_vat_date date;
  v_vat_row public.installment_schedule%ROWTYPE;
  v_vat_title text;
  v_vat_note text;
  v_vat_paid_on date;
  v_vat_method text;
  v_rate_base numeric;
  v_input jsonb;
  v_item jsonb;
  v_rows jsonb := '[]'::jsonb;
  v_payments jsonb := '[]'::jsonb;
  v_keep uuid[] := '{}';
  v_row_id uuid;
  v_seq integer := 0;
  v_title text;
  v_row_note text;
  v_rate numeric;
  v_base numeric;
  v_first_total numeric := 0;
  v_due date;
  v_paid_on date;
  v_method text;
  v_division_changed boolean;
  v_items jsonb;
  v_item_name text;
  v_item_qty numeric;
  v_fixed jsonb;
  v_locked jsonb := '{}'::jsonb;
BEGIN
  PERFORM public.assert_installments_manage();

  IF NOT v_new THEN
    SELECT * INTO c FROM public.installment_contracts WHERE id = p_id FOR UPDATE;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'invalid_contract' USING ERRCODE = '22023';
    END IF;
    IF c.status = 'cancelled' THEN
      RAISE EXCEPTION 'contract_not_active' USING ERRCODE = '55000';
    END IF;
    IF p_expected_key IS NOT NULL
       AND p_expected_key IS DISTINCT FROM public.installment_contract_edit_key(c.id) THEN
      RAISE EXCEPTION 'contract_changed' USING ERRCODE = '55000';
    END IF;
  END IF;

  v_description := btrim(COALESCE(p_description, ''));
  IF v_description = '' OR char_length(v_description) > 200 THEN
    RAISE EXCEPTION 'invalid_description' USING ERRCODE = '22023';
  END IF;
  IF p_financier_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.installment_financiers f WHERE f.id = p_financier_id
  ) THEN
    RAISE EXCEPTION 'invalid_financier' USING ERRCODE = '22023';
  END IF;
  v_notes := NULLIF(btrim(COALESCE(p_notes, '')), '');
  IF char_length(v_notes) > 1000 THEN
    RAISE EXCEPTION 'invalid_notes' USING ERRCODE = '22023';
  END IF;

  IF p_total_amount IS NULL OR p_total_amount <= 0
     OR p_total_amount > 999999999999.99 OR round(p_total_amount, 2) <= 0 THEN
    RAISE EXCEPTION 'invalid_amount' USING ERRCODE = '22023';
  END IF;
  v_total := round(p_total_amount, 2);
  IF p_down_payment < 0 OR p_down_payment > 999999999999.99 THEN
    RAISE EXCEPTION 'invalid_down_payment' USING ERRCODE = '22023';
  END IF;
  v_prepaid := round(COALESCE(p_down_payment, 0), 2);
  IF p_balloon_amount < 0 OR p_balloon_amount > 999999999999.99 THEN
    RAISE EXCEPTION 'invalid_balloon' USING ERRCODE = '22023';
  END IF;
  v_balloon := round(COALESCE(p_balloon_amount, 0), 2);

  -- 0208: the contract's own account. SQL NULL keeps the stored one (none
  -- on a new contract); JSON null or an object without values clears it
  -- (the financier's account is then used); an object sets it.
  IF p_account IS NOT NULL THEN
    IF jsonb_typeof(p_account) = 'object' THEN
      v_bank := NULLIF(btrim(COALESCE(p_account->>'bank_name', '')), '');
      v_iban := NULLIF(upper(regexp_replace(COALESCE(p_account->>'iban', ''), '[\s-]', '', 'g')), '');
    ELSIF jsonb_typeof(p_account) <> 'null' THEN
      RAISE EXCEPTION 'invalid_account' USING ERRCODE = '22023';
    END IF;
    IF v_bank IS NOT NULL AND NOT EXISTS (
      SELECT 1 FROM public.banks b WHERE b.name = v_bank
    ) THEN
      RAISE EXCEPTION 'invalid_bank' USING ERRCODE = '22023';
    END IF;
    IF v_iban IS NOT NULL AND v_iban !~ '^SA[0-9]{4}[0-9A-Z]{18}$' THEN
      RAISE EXCEPTION 'invalid_iban' USING ERRCODE = '22023';
    END IF;
    v_account_set := true;
  END IF;

  -- The linked units, without repeats; every one must exist.
  SELECT COALESCE(array_agg(DISTINCT u), '{}') INTO v_units
  FROM unnest(COALESCE(p_equipment_ids, '{}'::uuid[])) AS u;
  IF array_position(v_units, NULL) IS NOT NULL
     OR cardinality(v_units) > 200
     OR EXISTS (
       SELECT 1 FROM unnest(v_units) AS u
       WHERE NOT EXISTS (SELECT 1 FROM public.equipment e WHERE e.id = u)
     ) THEN
    RAISE EXCEPTION 'invalid_equipment' USING ERRCODE = '22023';
  END IF;

  -- 0210: what the contract covers, free text with a count. Checked before
  -- anything is written.
  IF p_items IS NOT NULL THEN
    IF jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) > 100 THEN
      RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
    END IF;
    v_items := '[]'::jsonb;
    FOR v_item IN SELECT e.value FROM jsonb_array_elements(p_items) WITH ORDINALITY AS e(value, n) ORDER BY e.n
    LOOP
      IF jsonb_typeof(v_item) <> 'object'
         OR jsonb_typeof(v_item->'name') IS DISTINCT FROM 'string'
         OR jsonb_typeof(v_item->'quantity') IS DISTINCT FROM 'number' THEN
        RAISE EXCEPTION 'invalid_items' USING ERRCODE = '22023';
      END IF;
      v_item_name := btrim(v_item->>'name');
      IF v_item_name = '' OR char_length(v_item_name) > 120 THEN
        RAISE EXCEPTION 'invalid_item_name' USING ERRCODE = '22023';
      END IF;
      v_item_qty := (v_item->>'quantity')::numeric;
      IF v_item_qty <= 0 OR v_item_qty > 99999999.99 OR v_item_qty <> round(v_item_qty, 2) THEN
        RAISE EXCEPTION 'invalid_item_quantity' USING ERRCODE = '22023';
      END IF;
      v_items := v_items || jsonb_build_array(jsonb_build_object('name', v_item_name, 'quantity', v_item_qty));
    END LOOP;
  END IF;

  -- VAT -----------------------------------------------------------------------
  IF NOT v_new THEN
    SELECT * INTO v_vat_row FROM public.installment_schedule s
    WHERE s.contract_id = c.id AND s.kind = 'vat';
  END IF;

  IF p_vat IS NULL THEN
    IF NOT v_new THEN
      v_vat_mode := c.vat_mode;
      v_vat_due := c.vat_due;
      v_vat_date := c.vat_due_date;
      v_vat := c.vat_amount;
      v_vat_title := v_vat_row.title;
      v_vat_note := v_vat_row.note;
    END IF;
  ELSE
    IF jsonb_typeof(p_vat) <> 'object'
       OR COALESCE(p_vat->>'mode', '') NOT IN ('unspecified', 'none', 'inside', 'separate') THEN
      RAISE EXCEPTION 'invalid_vat' USING ERRCODE = '22023';
    END IF;
    v_vat_mode := p_vat->>'mode';
    -- «غير محدد» is what the earlier contracts are, never a choice.
    IF v_vat_mode = 'unspecified' AND (v_new OR c.vat_mode <> 'unspecified') THEN
      RAISE EXCEPTION 'invalid_vat' USING ERRCODE = '22023';
    END IF;

    IF v_vat_mode = 'separate' THEN
      IF COALESCE(jsonb_typeof(p_vat->'amount'), 'null') = 'null' THEN
        v_vat := round(v_total * 15 / 115, 2);
      ELSIF jsonb_typeof(p_vat->'amount') = 'number' THEN
        v_vat := round((p_vat->>'amount')::numeric, 2);
      ELSE
        RAISE EXCEPTION 'invalid_vat_amount' USING ERRCODE = '22023';
      END IF;

      v_vat_due := COALESCE(p_vat->>'due', 'undecided');
      IF v_vat_due NOT IN ('undecided', 'date', 'last') THEN
        RAISE EXCEPTION 'invalid_vat_date' USING ERRCODE = '22023';
      END IF;
      IF v_vat_due = 'date' THEN
        v_vat_date := public.installment_json_day(p_vat->'due_date', 'invalid_vat_date');
        IF v_vat_date IS NULL THEN
          RAISE EXCEPTION 'invalid_vat_date' USING ERRCODE = '22023';
        END IF;
      END IF;

      v_vat_title := NULLIF(btrim(COALESCE(p_vat->>'title', '')), '');
      v_vat_note := NULLIF(btrim(COALESCE(p_vat->>'note', '')), '');
      IF char_length(v_vat_title) > 80 OR char_length(v_vat_note) > 200 THEN
        RAISE EXCEPTION 'invalid_vat' USING ERRCODE = '22023';
      END IF;

      v_vat_paid_on := public.installment_json_day(p_vat->'paid_on', 'invalid_paid_on');
      IF v_vat_paid_on > public.saudi_today() THEN
        RAISE EXCEPTION 'invalid_paid_on' USING ERRCODE = '22023';
      END IF;
      v_vat_method := COALESCE(p_vat->>'method', 'transfer');
      IF v_vat_paid_on IS NOT NULL
         AND v_vat_method NOT IN ('transfer', 'cheque', 'auto_debit', 'cash') THEN
        RAISE EXCEPTION 'invalid_method' USING ERRCODE = '22023';
      END IF;
    END IF;
  END IF;

  -- The VAT is inside the typed total: it adds nothing.
  IF v_vat_mode = 'inside' THEN
    v_vat := round(v_total * 15 / 115, 2);
  ELSIF v_vat_mode = 'separate' THEN
    IF v_vat <= 0 OR v_vat >= v_total THEN
      RAISE EXCEPTION 'invalid_vat_amount' USING ERRCODE = '22023';
    END IF;
    -- A fully paid one keeps its day.
    IF NOT v_new AND c.vat_mode = 'separate'
       AND v_vat_row.paid_amount >= v_vat_row.amount THEN
      v_vat_due := c.vat_due;
      v_vat_date := c.vat_due_date;
    END IF;
  ELSE
    v_vat := 0;
  END IF;

  IF v_vat_row.paid_amount > 0 THEN
    IF v_vat_mode <> 'separate' OR v_vat <> v_vat_row.amount OR v_vat_paid_on IS NOT NULL THEN
      RAISE EXCEPTION 'contract_has_payments' USING ERRCODE = '55000';
    END IF;
  END IF;

  -- What a percentage is of.
  v_rate_base := v_total - CASE WHEN v_vat_mode = 'separate' THEN v_vat ELSE 0 END;

  -- The first payments --------------------------------------------------------
  v_input := p_first_payments;
  IF v_input IS NULL THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', s.id,
      'title', s.title,
      'rate', s.rate,
      'amount', CASE WHEN s.rate IS NULL THEN s.amount END,
      'due_date', s.due_date,
      'note', s.note
    ) ORDER BY s.seq), '[]'::jsonb)
    INTO v_input
    FROM public.installment_schedule s
    WHERE s.contract_id = p_id AND s.kind = 'first_payment';
  END IF;
  IF jsonb_typeof(v_input) <> 'array' THEN
    RAISE EXCEPTION 'invalid_first_payments' USING ERRCODE = '22023';
  END IF;
  IF jsonb_array_length(v_input) > 100 THEN
    RAISE EXCEPTION 'invalid_first_payments' USING ERRCODE = '22023';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(v_input) WITH ORDINALITY AS e(value, n) ORDER BY e.n
  LOOP
    IF jsonb_typeof(v_item) <> 'object' THEN
      RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
    END IF;
    v_title := btrim(COALESCE(v_item->>'title', ''));
    v_row_note := NULLIF(btrim(COALESCE(v_item->>'note', '')), '');
    IF v_title = '' OR char_length(v_title) > 80 OR char_length(v_row_note) > 200 THEN
      RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
    END IF;

    v_rate := NULL;
    IF jsonb_typeof(v_item->'rate') = 'number'
       AND COALESCE(jsonb_typeof(v_item->'amount'), 'null') = 'null' THEN
      v_rate := (v_item->>'rate')::numeric;
      IF v_rate <= 0 OR v_rate >= 100 OR round(v_rate, 4) <> v_rate THEN
        RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
      END IF;
      v_base := round(v_rate_base * v_rate / 100, 2);
    ELSIF jsonb_typeof(v_item->'amount') = 'number'
       AND COALESCE(jsonb_typeof(v_item->'rate'), 'null') = 'null' THEN
      v_base := round((v_item->>'amount')::numeric, 2);
    ELSE
      RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
    END IF;
    IF v_base <= 0 OR v_base > 999999999999.99 THEN
      RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
    END IF;

    v_due := public.installment_json_day(v_item->'due_date', 'invalid_first_payment_date');
    v_paid_on := public.installment_json_day(v_item->'paid_on', 'invalid_paid_on');
    IF v_paid_on > public.saudi_today() THEN
      RAISE EXCEPTION 'invalid_paid_on' USING ERRCODE = '22023';
    END IF;
    v_method := COALESCE(v_item->>'method', 'transfer');
    IF v_paid_on IS NOT NULL
       AND v_method NOT IN ('transfer', 'cheque', 'auto_debit', 'cash') THEN
      RAISE EXCEPTION 'invalid_method' USING ERRCODE = '22023';
    END IF;

    v_row_id := NULL;
    IF COALESCE(jsonb_typeof(v_item->'id'), 'null') <> 'null' THEN
      SELECT * INTO v_old FROM public.installment_schedule s
      WHERE s.contract_id = p_id AND s.kind = 'first_payment'
        AND s.id::text = v_item->>'id';
      IF NOT FOUND OR v_old.id = ANY (v_keep) THEN
        RAISE EXCEPTION 'invalid_first_payment' USING ERRCODE = '22023';
      END IF;
      v_row_id := v_old.id;
      v_keep := v_keep || v_old.id;
      IF v_old.paid_amount > 0 THEN
        IF v_base <> v_old.amount OR v_paid_on IS NOT NULL THEN
          RAISE EXCEPTION 'first_payment_locked' USING ERRCODE = '55000';
        END IF;
        IF v_old.paid_amount >= v_old.amount THEN
          v_due := v_old.due_date;
        END IF;
      END IF;
    END IF;

    v_first_total := v_first_total + v_base;
    v_rows := v_rows || jsonb_build_array(jsonb_build_object(
      'id', v_row_id, 'title', v_title, 'note', v_row_note, 'rate', v_rate,
      'amount', v_base, 'due', v_due,
      'paid_on', v_paid_on, 'method', v_method
    ));
  END LOOP;

  IF NOT v_new AND EXISTS (
    SELECT 1 FROM public.installment_schedule s
    WHERE s.contract_id = c.id AND s.kind = 'first_payment'
      AND s.paid_amount > 0 AND NOT (s.id = ANY (v_keep))
  ) THEN
    RAISE EXCEPTION 'first_payment_locked' USING ERRCODE = '55000';
  END IF;

  -- What is left to divide ----------------------------------------------------
  v_installments := v_rate_base - v_prepaid - v_first_total;
  IF v_installments <= 0 THEN
    IF v_first_total > 0 THEN
      RAISE EXCEPTION 'invalid_first_payments' USING ERRCODE = '22023';
    END IF;
    RAISE EXCEPTION 'invalid_down_payment' USING ERRCODE = '22023';
  END IF;
  PERFORM public.assert_installment_division(
    v_installments, v_balloon, p_installment_count, p_frequency_months
  );

  IF v_new THEN
    v_division_changed := true;
  ELSE
    v_division_changed :=
      v_installments IS DISTINCT FROM c.installments_amount
      OR v_balloon IS DISTINCT FROM c.balloon_amount
      OR p_installment_count IS DISTINCT FROM c.installment_count
      OR p_frequency_months IS DISTINCT FROM c.frequency_months::integer
      OR p_first_due_date IS DISTINCT FROM c.first_due_date;

    -- none <-> inside moves no amount, so it stays open.
    IF (
      v_division_changed
      OR v_total IS DISTINCT FROM c.total_amount
      OR v_prepaid IS DISTINCT FROM c.down_payment
      OR (v_vat_mode = 'separate') <> (c.vat_mode = 'separate')
      OR (v_vat_mode = 'separate' AND v_vat IS DISTINCT FROM c.vat_amount)
    ) AND EXISTS (
      SELECT 1 FROM public.installment_schedule s
      WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount > 0
    ) THEN
      RAISE EXCEPTION 'contract_has_payments' USING ERRCODE = '55000';
    END IF;
  END IF;

  -- 0287: the installments typed by hand ---------------------------------------
  IF p_fixed_installments IS NULL THEN
    v_fixed := CASE WHEN v_new THEN '{}'::jsonb ELSE c.fixed_installments END;
  ELSIF jsonb_typeof(p_fixed_installments) = 'object' THEN
    v_fixed := p_fixed_installments;
  ELSE
    RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
  END IF;
  IF NOT v_new THEN
    -- An installment with money on it stays as it is.
    SELECT COALESCE(jsonb_object_agg(s.seq::text, s.amount), '{}'::jsonb) INTO v_locked
    FROM public.installment_schedule s
    WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount > 0;
  END IF;
  -- Checks every typed amount against what there is to divide (the tokens
  -- of installment_division_amounts), whether the days are known or not.
  PERFORM public.installment_division_amounts(
    v_installments, v_balloon, p_installment_count, v_fixed, v_locked
  );
  -- Stored as numbers of two decimals under plain numbers; a row with money
  -- keeps the mark it had.
  SELECT COALESCE(jsonb_object_agg(e.key::integer::text, round((e.value #>> '{}')::numeric, 2)), '{}'::jsonb)
  INTO v_fixed
  FROM jsonb_each(v_fixed) AS e
  WHERE NOT (v_locked ? (e.key::integer::text));
  IF NOT v_new THEN
    v_fixed := v_fixed || COALESCE((
      SELECT jsonb_object_agg(e.key, e.value)
      FROM jsonb_each(c.fixed_installments) AS e
      WHERE v_locked ? e.key
    ), '{}'::jsonb);
  END IF;

  -- The writes ----------------------------------------------------------------
  IF v_new THEN
    INSERT INTO public.installment_contracts (
      contract_number, description, financier_id, total_amount, down_payment,
      balloon_amount, installment_count, frequency_months, first_due_date,
      notes, created_by, bank_name, iban,
      vat_mode, vat_due, vat_amount, vat_due_date, installments_amount,
      fixed_installments
    ) VALUES (
      public.next_installment_contract_number(), v_description, p_financier_id,
      v_total, v_prepaid, v_balloon, p_installment_count, p_frequency_months,
      p_first_due_date, v_notes, auth.uid(), v_bank, v_iban,
      v_vat_mode, v_vat_due, v_vat, v_vat_date, v_installments,
      v_fixed
    )
    RETURNING id INTO v_id;
  ELSE
    v_id := c.id;
    UPDATE public.installment_contracts SET
      description = v_description,
      financier_id = p_financier_id,
      total_amount = v_total,
      down_payment = v_prepaid,
      balloon_amount = v_balloon,
      installment_count = p_installment_count,
      frequency_months = p_frequency_months,
      first_due_date = p_first_due_date,
      first_due_set_at = CASE
        WHEN p_first_due_date IS NULL THEN NULL
        WHEN p_first_due_date IS DISTINCT FROM c.first_due_date THEN now()
        ELSE c.first_due_set_at END,
      first_due_set_by = CASE
        WHEN p_first_due_date IS NULL THEN NULL
        WHEN p_first_due_date IS DISTINCT FROM c.first_due_date THEN auth.uid()
        ELSE c.first_due_set_by END,
      vat_mode = v_vat_mode,
      vat_due = v_vat_due,
      vat_amount = v_vat,
      vat_due_date = v_vat_date,
      installments_amount = v_installments,
      fixed_installments = v_fixed,
      notes = v_notes,
      bank_name = CASE WHEN v_account_set THEN v_bank ELSE c.bank_name END,
      iban = CASE WHEN v_account_set THEN v_iban ELSE c.iban END
    WHERE id = c.id;

    DELETE FROM public.installment_schedule s
    WHERE s.contract_id = v_id AND s.kind = 'first_payment' AND NOT (s.id = ANY (v_keep));
    -- Out of the way, so the rows can take their new order.
    UPDATE public.installment_schedule
    SET seq = seq + 1000
    WHERE contract_id = v_id AND kind = 'first_payment';
  END IF;

  IF v_division_changed THEN
    PERFORM public.generate_installment_schedule(v_id);
  ELSIF v_fixed IS DISTINCT FROM c.fixed_installments THEN
    -- 0287: only typed amounts changed: the rows take their new amounts in
    -- place, keeping their days, names and payments.
    PERFORM public.redivide_installment_rows(v_id);
  END IF;
  PERFORM public.sync_installment_vat_row(v_id);
  IF v_vat_mode = 'separate' THEN
    UPDATE public.installment_schedule
    SET title = v_vat_title, note = v_vat_note
    WHERE contract_id = v_id AND kind = 'vat';
  END IF;

  FOR v_item IN SELECT e.value FROM jsonb_array_elements(v_rows) WITH ORDINALITY AS e(value, n) ORDER BY e.n
  LOOP
    v_seq := v_seq + 1;
    v_row_id := (v_item->>'id')::uuid;
    v_base := (v_item->>'amount')::numeric;
    IF v_row_id IS NULL THEN
      INSERT INTO public.installment_schedule (
        contract_id, kind, seq, title, note, rate, amount, due_date
      ) VALUES (
        v_id, 'first_payment', v_seq, v_item->>'title', v_item->>'note',
        (v_item->>'rate')::numeric, v_base,
        (v_item->>'due')::date
      )
      RETURNING id INTO v_row_id;
    ELSE
      UPDATE public.installment_schedule SET
        seq = v_seq,
        title = v_item->>'title',
        note = v_item->>'note',
        rate = (v_item->>'rate')::numeric,
        amount = v_base,
        due_date = (v_item->>'due')::date
      WHERE id = v_row_id;
    END IF;

    IF v_item->>'paid_on' IS NOT NULL THEN
      v_payments := v_payments || jsonb_build_array(v_item || jsonb_build_object('id', v_row_id));
    END IF;
  END LOOP;

  IF v_vat_paid_on IS NOT NULL THEN
    v_payments := v_payments || jsonb_build_array(jsonb_build_object(
      'id', (SELECT s.id FROM public.installment_schedule s WHERE s.contract_id = v_id AND s.kind = 'vat'),
      'amount', v_vat, 'paid_on', v_vat_paid_on, 'method', v_vat_method
    ));
  END IF;

  -- «مدفوعة» is an ordinary payment: voided and receipted like any other.
  -- Recorded once every row exists, so paying one never closes the contract
  -- over a row still to be written.
  FOR v_item IN SELECT e.value FROM jsonb_array_elements(v_payments) WITH ORDINALITY AS e(value, n) ORDER BY e.n
  LOOP
    PERFORM public.record_installment_payment(
      v_id, (v_item->>'paid_on')::date, (v_item->>'amount')::numeric, v_item->>'method',
      NULL, NULL, (v_item->>'id')::uuid
    );
  END LOOP;

  DELETE FROM public.installment_contract_equipment ce
  WHERE ce.contract_id = v_id AND NOT (ce.equipment_id = ANY (v_units));
  INSERT INTO public.installment_contract_equipment (contract_id, equipment_id)
  SELECT v_id, u FROM unnest(v_units) AS u
  ON CONFLICT (contract_id, equipment_id) DO NOTHING;

  -- 0210: the items, replaced whole when sent.
  IF v_items IS NOT NULL THEN
    DELETE FROM public.installment_contract_items WHERE contract_id = v_id;
    INSERT INTO public.installment_contract_items (contract_id, position, name, quantity)
    SELECT v_id, e.n::integer, e.value->>'name', (e.value->>'quantity')::numeric
    FROM jsonb_array_elements(v_items) WITH ORDINALITY AS e(value, n);
  END IF;

  RETURN v_id;
END;
$$;

COMMENT ON FUNCTION public.save_installment_contract(uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid[], jsonb, jsonb, jsonb, text, jsonb, jsonb) IS
  '0203 / 0208 / 0209 / 0210, re-created 0287: creates or edits a contract with its first payments, VAT, installments (none while p_first_due_date is NULL), units and items in one transaction. p_total_amount is everything to pay, the VAT inside it. p_down_payment is what was paid before entry. A first payment or a separate VAT sent with paid_on records an ordinary payment. p_items: SQL NULL keeps the items, an array replaces them. p_fixed_installments: {"<seq>": amount} typed by hand, SQL NULL keeps the stored ones, {} clears them; the others share the rest. p_expected_key refuses a save over a changed contract (contract_changed). installments.manage.';

REVOKE ALL ON FUNCTION public.save_installment_contract(uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid[], jsonb, jsonb, jsonb, text, jsonb, jsonb)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_installment_contract(uuid, text, uuid, numeric, numeric, numeric, integer, integer, date, text, uuid[], jsonb, jsonb, jsonb, text, jsonb, jsonb)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
