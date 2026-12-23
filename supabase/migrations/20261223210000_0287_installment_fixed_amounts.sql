-- 0287: an installment's amount typed by hand («تعديل المبلغ»), on the
-- contract's page.
--
-- Owner 2026-12-23: «في الاقساط, مرات يجي القسط الاول مختلف, زايد كم ريال,
-- مجبور من كسور الاقساط» — the seller rounds the installment to a whole
-- riyal and puts the difference on one of them (100,000 over 36: the first
-- 2,805, the other 35 x 2,777), so the generated schedule did not match the
-- paper contract. «عطني خيار التعديل على القسط, واذا عدلت عليه يقسم
-- الباقي», then «خلي التعديل بعد ما احط تاريخ اول قسط / ويكون في صفحة
-- العقد»: the edit is a row action of a scheduled contract's page; the
-- new-contract page and the edit form are unchanged.
--
-- ===========================================================================
-- The rule
-- ===========================================================================
--   A regular installment row (never the final payment, the first payments
--   or the VAT row) may be typed by hand. A typed row stays as typed and is
--   marked (installment_schedule.amount_fixed); what is left of the amount
--   to divide (installments_amount, minus the final payment, minus the typed
--   rows, minus the rows with money) is divided EQUALLY over the other rows,
--   truncated to the halala, the leftover on the LAST of them — the 0203
--   rule when nothing is typed. Days, moved days, names and payments stay.
--   A row with money on it (paid_amount > 0) is locked: it cannot be typed
--   and keeps its amount when another is typed.
--
--   set_installment_amount(row, amount) types one row; (row, NULL) returns
--   it to the automatic division. Refused, with stable tokens:
--     22023 invalid_fixed_installment     an amount of zero or less, more
--                                         than two decimals, above the
--                                         ceiling, or the final payment.
--     55000 installment_amount_locked     the row carries money.
--     22023 fixed_installments_exceed     the typed rows (with those that
--                                         carry money) pass what there is to
--                                         divide.
--     22023 fixed_installments_mismatch   every row typed (or paid) and
--                                         their sum is not what there is to
--                                         divide.
--     22023 fixed_installments_leave_none the others would get zero.
--     and the existing invalid_schedule_row, contract_not_active,
--     installments_not_scheduled.
--
--   A rebuild of the schedule (generate_installment_schedule: a change of
--   the amount, the count, the final payment, the frequency or the first
--   due date) is REFUSED while a row is typed: 55000
--   installment_amounts_fixed. The typed rows are returned to the automatic
--   division on the contract's page first. Every other save of the form
--   (names, phone, notes, files…) is unchanged.
--
-- Rollout: apply, then push the screens. The screens read the mark
-- tolerantly (a missing column reads as no typed row), so the live site and
-- the new screens keep working on either side of the apply.

-- ===========================================================================
-- 1. The mark, on the schedule row
-- ===========================================================================
ALTER TABLE public.installment_schedule
  ADD COLUMN amount_fixed boolean NOT NULL DEFAULT false,
  ADD COLUMN amount_edited_at timestamptz,
  ADD COLUMN amount_edited_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  ADD COLUMN amount_edited_by_name text,
  ADD CONSTRAINT installment_schedule_amount_fixed_check
    CHECK (NOT amount_fixed OR (kind = 'installment' AND NOT is_balloon));

COMMENT ON COLUMN public.installment_schedule.amount_fixed IS
  '0287: the installment''s amount was typed by hand (set_installment_amount); the other unpaid installments share the rest. Refuses a rebuild of the schedule (installment_amounts_fixed).';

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
-- 3. A rebuild is refused while a row is typed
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
  v_regular_total numeric(14, 2);
  v_each numeric(14, 2);
  v_amount numeric(14, 2);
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
  -- 0287: a typed amount is never dropped silently.
  IF EXISTS (
    SELECT 1 FROM public.installment_schedule s
    WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.amount_fixed
  ) THEN
    RAISE EXCEPTION 'installment_amounts_fixed' USING ERRCODE = '55000';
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
  v_regular_total := c.installments_amount - v_final;
  v_each := trunc(v_regular_total / v_regular_count, 2);

  FOR v_i IN 1..c.installment_count LOOP
    v_amount := CASE
      WHEN v_i > v_regular_count THEN v_final
      WHEN v_i = v_regular_count THEN v_regular_total - v_each * (v_regular_count - 1)
      ELSE v_each
    END;
    INSERT INTO public.installment_schedule (
      contract_id, kind, seq, due_date, amount, is_balloon, note
    ) VALUES (
      c.id,
      'installment',
      v_i,
      (c.first_due_date + make_interval(months => (v_i - 1) * c.frequency_months))::date,
      v_amount,
      v_i > v_regular_count,
      v_notes->>v_i::text
    );
  END LOOP;
END;
$$;

COMMENT ON FUNCTION public.generate_installment_schedule(uuid) IS
  '0203, re-created 0209 / 0210 / 0287: rebuilds the INSTALLMENT rows of a contract from installments_amount (none while first_due_date is NULL), keeping each installment''s name by its number; first payments and the VAT row are never touched. Refuses while a row is typed by hand (installment_amounts_fixed, 0287). Executable by nobody.';

-- ===========================================================================
-- 4. Type an installment's amount, or return it to the division
-- ===========================================================================
CREATE FUNCTION public.set_installment_amount(p_schedule_id uuid, p_amount numeric)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  c public.installment_contracts%ROWTYPE;
  v_row public.installment_schedule%ROWTYPE;
  v_fixed jsonb := '{}'::jsonb;
  v_locked jsonb := '{}'::jsonb;
  v_rows integer;
  v_amounts numeric[];
BEGIN
  PERFORM public.assert_installments_manage();

  IF p_amount IS NOT NULL
     AND (p_amount <= 0 OR p_amount > 999999999999.99 OR p_amount <> round(p_amount, 2)) THEN
    RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
  END IF;
  SELECT * INTO v_row FROM public.installment_schedule
  WHERE id = p_schedule_id AND kind = 'installment';
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_schedule_row' USING ERRCODE = '22023';
  END IF;
  -- The contract first, the lock order of the other writers; then every
  -- installment row of it, since the others take new amounts.
  SELECT * INTO c FROM public.installment_contracts WHERE id = v_row.contract_id FOR UPDATE;
  PERFORM 1 FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment'
  ORDER BY s.seq
  FOR UPDATE;
  SELECT * INTO v_row FROM public.installment_schedule WHERE id = p_schedule_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'invalid_schedule_row' USING ERRCODE = '22023';
  END IF;
  IF c.status <> 'active' THEN
    RAISE EXCEPTION 'contract_not_active' USING ERRCODE = '55000';
  END IF;
  IF c.first_due_date IS NULL THEN
    RAISE EXCEPTION 'installments_not_scheduled' USING ERRCODE = '55000';
  END IF;
  IF v_row.is_balloon THEN
    RAISE EXCEPTION 'invalid_fixed_installment' USING ERRCODE = '22023';
  END IF;
  IF v_row.paid_amount > 0 THEN
    RAISE EXCEPTION 'installment_amount_locked' USING ERRCODE = '55000';
  END IF;
  IF p_amount IS NULL AND NOT v_row.amount_fixed THEN
    RETURN;
  END IF;
  IF p_amount IS NOT NULL AND v_row.amount_fixed AND v_row.amount = p_amount THEN
    RETURN;
  END IF;

  SELECT count(*) INTO v_rows FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment';
  IF v_rows <> c.installment_count THEN
    RAISE EXCEPTION 'invalid_schedule_row' USING ERRCODE = '22023';
  END IF;

  -- The typed rows but this one, then this one as asked; the rows with
  -- money as they are.
  SELECT COALESCE(jsonb_object_agg(s.seq::text, s.amount), '{}'::jsonb) INTO v_fixed
  FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.amount_fixed
    AND s.paid_amount = 0 AND s.id <> v_row.id;
  IF p_amount IS NOT NULL THEN
    v_fixed := v_fixed || jsonb_build_object(v_row.seq::text, p_amount);
  END IF;
  SELECT COALESCE(jsonb_object_agg(s.seq::text, s.amount), '{}'::jsonb) INTO v_locked
  FROM public.installment_schedule s
  WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount > 0;

  v_amounts := public.installment_division_amounts(
    c.installments_amount, c.balloon_amount, c.installment_count, v_fixed, v_locked
  );

  -- Only the rows without money take new amounts; the final payment's is
  -- its own field and comes back unchanged.
  UPDATE public.installment_schedule s
  SET amount = v_amounts[s.seq]
  WHERE s.contract_id = c.id AND s.kind = 'installment' AND s.paid_amount = 0
    AND NOT s.is_balloon AND s.amount IS DISTINCT FROM v_amounts[s.seq];

  UPDATE public.installment_schedule
  SET amount_fixed = (p_amount IS NOT NULL),
      amount_edited_at = now(),
      amount_edited_by = auth.uid(),
      amount_edited_by_name = (SELECT n.full_name FROM public.profile_names n WHERE n.id = auth.uid())
  WHERE id = v_row.id;
  UPDATE public.installment_contracts SET updated_at = now() WHERE id = c.id;
END;
$$;

COMMENT ON FUNCTION public.set_installment_amount(uuid, numeric) IS
  '0287: types the amount of a regular installment row without money on an active, scheduled contract (NULL returns it to the automatic division) and divides the rest over the other rows without money and not typed (installment_division_amounts); keeps who typed it and when. installments.manage.';

REVOKE ALL ON FUNCTION public.set_installment_amount(uuid, numeric)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_installment_amount(uuid, numeric)
  TO authenticated;

NOTIFY pgrst, 'reload schema';
