-- ===========================================================================
-- 0242: «تم التسليم» — the follow-up mark of a unit-month on «بانتظار الفوترة»
-- of the supplier invoices
-- ===========================================================================
-- Owner 2026-12-13: «واضف زر في صفحة فواتير الموردين, اخر عمود يكون تم
-- التسليم, بحيث الموظف اذا ارسل يحط تم التسليم», deferred («خليه بعد») and
-- then asked for («ابني عمود التسليم»):
--   - Purchasing prints the «مستخلص» of a supplier's units and sends it to
--     the supplier; the employee who sent it marks each unit-month «تم
--     التسليم». Who pressed and when are kept.
--   - Several units at once (the selection bar) and an undo for a press by
--     mistake.
--   - purchasing.manage presses and undoes; purchasing.view sees the mark.
--   - A follow-up mark ONLY: it blocks nothing (not the supplier invoice) and
--     changes no status. Nothing else reads it.
--
-- The table is a MARK, not an editable record (AGENTS.md: "pure link / counter
-- tables keep created_at only"): pressing inserts the row, undoing deletes
-- it, nothing ever updates it, so it carries created_by / created_at and no
-- updated_at or trigger. The history of presses and undos lives in the card's
-- append-only trail (equipment_card_events: month_supplier_delivered /
-- month_supplier_undelivered, beside 0239's month_supplier_invoiced).
--
-- Which months may be marked: a SUPPLIER-PAYABLE unit-month that can be
-- printed in the «مستخلص» — the rows the page lets purchasing tick (not an
-- owned unit, on a supplier PO of a party that is neither internal nor
-- «العزاني», and supplier_invoice_blocked_reason NULL or additional_missing:
-- approved hours, an approved PO, no «لا يوجد كرت تحضير» hold, a supplier
-- price). Once the month is on a supplier invoice the mark is frozen (neither
-- set nor removed): what was sent before the invoice stays as it was.
-- Removing a mark asks only that the month is not on a supplier invoice (a
-- month whose hours were returned after the press can still lose its mark).
--
-- The page reads the marks beside the list (as attachSalesInvoices reads the
-- sales invoices): this table by card_month_id, and the presser's name from
-- profile_names. supplier_invoice_waiting_units is NOT changed: no filter or
-- sort on the mark is needed.
--
-- Rollout: apply this migration, then deploy the screen (the column, the
-- bulk action, the undo).
-- ===========================================================================

-- ===========================================================================
-- A. The mark
-- ===========================================================================
CREATE TABLE public.card_month_supplier_deliveries (
  -- The month record; one mark at most. A month record that is deleted takes
  -- its mark with it (a month on a supplier invoice cannot be deleted).
  card_month_id uuid PRIMARY KEY REFERENCES public.equipment_card_months(id) ON DELETE CASCADE,
  created_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.card_month_supplier_deliveries IS
  '0242: «تم التسليم» (owner 2026-12-13, «اخر عمود يكون تم التسليم, بحيث الموظف اذا ارسل يحط تم التسليم») — a unit-month whose «مستخلص» purchasing sent to the supplier. A follow-up mark only: nothing reads it but the «بانتظار الفوترة» page; it blocks nothing and changes no status. One row per month record at most; inserted and deleted only by set_card_month_supplier_delivered (purchasing.manage), never updated, so no updated_at (a mark, like a link table); every press and undo is in equipment_card_events (month_supplier_delivered / month_supplier_undelivered). Frozen while the month is on a supplier invoice. Read by purchasing.view.';
COMMENT ON COLUMN public.card_month_supplier_deliveries.created_by IS
  '0242: who pressed «تم التسليم» (the name is read from profile_names).';
COMMENT ON COLUMN public.card_month_supplier_deliveries.created_at IS
  '0242: when «تم التسليم» was pressed (the date under the mark).';

ALTER TABLE public.card_month_supplier_deliveries ENABLE ROW LEVEL SECURITY;

CREATE POLICY select_card_month_supplier_deliveries ON public.card_month_supplier_deliveries
  FOR SELECT TO authenticated
  USING ((SELECT public.has_permission('purchasing.view')));

REVOKE ALL ON public.card_month_supplier_deliveries FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.card_month_supplier_deliveries TO authenticated;

-- ===========================================================================
-- B. The card events gain the press and the undo
-- ===========================================================================
ALTER TABLE public.equipment_card_events
  DROP CONSTRAINT equipment_card_events_type_check;
ALTER TABLE public.equipment_card_events
  ADD CONSTRAINT equipment_card_events_type_check CHECK (
    event_type IN (
      'month_recorded', 'month_updated', 'month_deleted',
      'client_price_changed', 'pricing_approved', 'pricing_returned',
      'card_ended', 'card_reopened',
      'month_submitted', 'month_approved', 'month_returned',
      'month_held', 'month_released', 'standard_hours_changed',
      'month_invoiced', 'month_uninvoiced',
      'month_supplier_invoiced', 'month_supplier_uninvoiced',
      'month_supplier_figures_set', 'month_supplier_figures_cleared',
      'month_supplier_hours_received', 'month_supplier_hours_withdrawn',
      'month_supplier_delivered', 'month_supplier_undelivered'
    )
  );

COMMENT ON TABLE public.equipment_card_events IS
  '0172 / 0174 / 0185 / 0225 / 0236 / 0239 / 0242: append-only audit of an equipment card — the month records (month_recorded, month_updated, month_deleted; payload month, hours, old_hours, days, old_days, note and, since 0225, additional_hours / additional_days / standard_hours / status with their old values), the pricing (client_price_changed, pricing_approved, pricing_returned), the period (card_ended, card_reopened), since 0225 the review of a month (month_submitted, month_approved, month_returned {via: approver | figures_changed | standard_hours_changed, note}, month_held {reason_id, reason_code, note, old_reason_id, old_note}, month_released, standard_hours_changed {old_standard_hours, new_standard_hours}), since 0236 the sales invoice (month_invoiced {month, invoice_id, invoice_number, amount}, month_uninvoiced {month, invoice_id, invoice_number, via: removed | invoice_deleted}) and, since 0239, the supplier invoice (month_supplier_invoiced {month, month_id, invoice_id, invoice_number, lessor_id, owner_class, amount}, month_supplier_uninvoiced {month, month_id, invoice_id, invoice_number, amount, via: removed | invoice_deleted}) and «ساعات المورد» (month_supplier_figures_set {month, month_id, hours, days, additional_hours, additional_days, reason, target_month_id, target_equipment_code, the four deducted_, their old_ values, old_reason, old_target_month_id, old_note, the client_ figures, note}, month_supplier_figures_cleared {month, month_id, the old_ figures, old_reason, old_target_month_id, old_target_equipment_code, old_note, the client_ figures, note}; on the unit that receives a «تعويض معدة اخرى»: month_supplier_hours_received {month, month_id, from_month_id, from_equipment_code, hours, days, additional_hours, additional_days, their old_ values, note} and month_supplier_hours_withdrawn {month, month_id, from_month_id, from_equipment_code, the four, via: changed | cleared | source_deleted}) and, since 0242, «تم التسليم» (month_supplier_delivered {month, month_id, lessor_id, owner_class}, month_supplier_undelivered {month, month_id, delivered_at, delivered_by}) — with the actor and the actor''s name at the time. Read by sales.view or purchasing.view; written only by the card functions; no update or delete path.';

-- ===========================================================================
-- C. The writer: set or remove the mark of one or many month records
-- ===========================================================================
CREATE FUNCTION public.set_card_month_supplier_delivered(
  p_month_ids uuid[],
  p_delivered boolean
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_month public.equipment_card_months%ROWTYPE;
  v_row record;
  v_po record;
  v_mark public.card_month_supplier_deliveries%ROWTYPE;
  v_reason text;
  v_found integer;
  v_count integer := 0;
BEGIN
  -- auth.uid() and purchasing.manage (purchasing_manage_required).
  PERFORM public.assert_purchasing_manage();

  IF p_delivered IS NULL THEN
    RAISE EXCEPTION 'invalid_delivered'
      USING ERRCODE = '22023',
            HINT = 'true sets «تم التسليم», false removes it.';
  END IF;

  -- A non-empty list of distinct ids, at most a page of the list (500).
  IF p_month_ids IS NULL
     OR cardinality(p_month_ids) = 0
     OR cardinality(p_month_ids) > 500
     OR array_position(p_month_ids, NULL) IS NOT NULL
     OR cardinality(p_month_ids) <> (SELECT count(DISTINCT x) FROM unnest(p_month_ids) AS x) THEN
    RAISE EXCEPTION 'invalid_items'
      USING ERRCODE = '22023',
            HINT = 'A non-empty list of at most 500 distinct month record ids is required.';
  END IF;

  SELECT count(*) INTO v_found
  FROM public.equipment_card_months m
  WHERE m.id = ANY (p_month_ids);
  IF v_found <> cardinality(p_month_ids) THEN
    RAISE EXCEPTION 'card_month_not_found' USING ERRCODE = 'P0002';
  END IF;

  -- The locks of 0239's supplier_invoice_attach_months: the cards first (in
  -- id order, as the hours writers lock a card before its month), then the
  -- month records. A supplier invoice and a press on the same month wait for
  -- each other.
  PERFORM 1
  FROM public.equipment_cards c
  WHERE c.id IN (
    SELECT m.equipment_card_id FROM public.equipment_card_months m WHERE m.id = ANY (p_month_ids)
  )
  ORDER BY c.id
  FOR UPDATE;

  FOR v_month IN
    SELECT m.*
    FROM public.equipment_card_months m
    WHERE m.id = ANY (p_month_ids)
    ORDER BY m.equipment_card_id, m.month
    FOR UPDATE
  LOOP
    -- Frozen once on a supplier invoice, both ways.
    IF EXISTS (SELECT 1 FROM public.supplier_invoice_lines l WHERE l.card_month_id = v_month.id) THEN
      RAISE EXCEPTION 'card_month_supplier_invoiced'
        USING ERRCODE = '55000',
              DETAIL = v_month.id::text,
              HINT = 'The month is on a supplier invoice: its «تم التسليم» mark stays as it is.';
    END IF;

    SELECT * INTO v_mark
    FROM public.card_month_supplier_deliveries d
    WHERE d.card_month_id = v_month.id;

    IF p_delivered THEN
      -- A repeat changes nothing (no event, not counted).
      CONTINUE WHEN v_mark.card_month_id IS NOT NULL;

      -- A supplier-payable unit-month that can be printed in the «مستخلص».
      SELECT * INTO v_row FROM public.sales_card_months s WHERE s.id = v_month.id;
      IF v_row.owned IS TRUE THEN
        RAISE EXCEPTION 'card_month_owned'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'An owned unit has no supplier.';
      END IF;
      IF v_row.supplier_line_id IS NULL OR v_row.supplier_po_id IS NULL THEN
        RAISE EXCEPTION 'card_month_no_supplier_po'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'The unit is on no supplier purchase order.';
      END IF;
      SELECT sp.lessor_id, sp.owner_class, sp.is_internal, sp.approval_status INTO v_po
      FROM public.supplier_pos sp
      WHERE sp.id = v_row.supplier_po_id;
      IF v_po.is_internal OR v_po.owner_class = 'alazani' THEN
        RAISE EXCEPTION 'card_month_owned'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'An internal purchase order has no supplier.';
      END IF;
      v_reason := public.supplier_invoice_blocked_reason(
        v_row.status, v_po.approval_status, v_row.hold_reason_code,
        v_row.supplier_due_basic, v_row.supplier_due_additional, v_row.supplier_additional_missing
      );
      IF v_reason IS NOT NULL AND v_reason <> 'additional_missing' THEN
        RAISE EXCEPTION 'card_month_not_deliverable'
          USING ERRCODE = '55000',
                DETAIL = v_month.id::text,
                HINT = 'The month cannot be printed in the statement yet: ' || v_reason || '.';
      END IF;

      INSERT INTO public.card_month_supplier_deliveries (card_month_id, created_by)
      VALUES (v_month.id, auth.uid());

      PERFORM public.record_equipment_card_event(
        v_month.equipment_card_id,
        'month_supplier_delivered',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_month.id,
          'lessor_id', v_po.lessor_id,
          'owner_class', v_po.owner_class
        )
      );
    ELSE
      -- Nothing to remove: a repeat changes nothing.
      CONTINUE WHEN v_mark.card_month_id IS NULL;

      DELETE FROM public.card_month_supplier_deliveries d
      WHERE d.card_month_id = v_month.id;

      PERFORM public.record_equipment_card_event(
        v_month.equipment_card_id,
        'month_supplier_undelivered',
        jsonb_build_object(
          'month', v_month.month,
          'month_id', v_month.id,
          'delivered_at', v_mark.created_at,
          'delivered_by', v_mark.created_by
        )
      );
    END IF;

    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$$;

COMMENT ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) IS
  '0242: «تم التسليم» of the supplier invoices'' «بانتظار الفوترة» — p_delivered true sets the mark of each month record of p_month_ids, false removes it. purchasing.manage (purchasing_manage_required); p_delivered not NULL (invalid_delivered); a non-empty list of at most 500 distinct ids (invalid_items), each existing (card_month_not_found). Locks the cards then the months as supplier_invoice_attach_months. Refuses a month on a supplier invoice both ways (card_month_supplier_invoiced). Setting asks a supplier-payable month that the «مستخلص» can print: not an owned unit nor on an internal / alazani PO (card_month_owned), with a supplier line (card_month_no_supplier_po), and supplier_invoice_blocked_reason NULL or additional_missing (card_month_not_deliverable; HINT names the reason). Every per-month refusal carries DETAIL = the record id and refuses the whole call. A month already marked (set) or not marked (remove) is skipped: no change, no event. Records month_supplier_delivered {month, month_id, lessor_id, owner_class} or month_supplier_undelivered {month, month_id, delivered_at, delivered_by} on the card. Returns the number of months changed. Changes no status and nothing else.';

REVOKE ALL ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_card_month_supplier_delivered(uuid[], boolean) TO authenticated;
