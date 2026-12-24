-- ===========================================================================
-- 0295: the existing sales invoices get a default typed total, the
-- accounting system's figure
-- ===========================================================================
-- Owner 2026-12-24, after 0294: «الفواتير الحالية اضف لها مبلغ فاتورة
-- افتراضي يكون مبني على حسبة النظام المحاسبي حقنا».
--
-- A DATA migration: no table, view, function or line changes. Every existing
-- sales invoice with typed_total IS NULL gets typed_total = what the
-- accounting system calculates from the invoice's own FROZEN lines
-- (sales_invoice_lines, as they are):
--   - a line on the month unit with standard_hours > 0 and its hours:
--       basic = round(round(price / standard_hours, 2) × hours, 2)
--       (the hourly rate rounded FIRST, then × the hours);
--     its additional in pct mode (with its hours and its percentage):
--       round(round(round(price / standard_hours, 2) × additional_hours, 2)
--             × additional_pct / 100, 2);
--     an additional in amount mode: the line's stored amount_additional;
--   - every other line (hour, day, week unit, or no standard hours): the
--     line's stored amount_basic and amount_additional as they are;
--   - subtotal = the sum of those; total = subtotal + round(subtotal ×
--     vat_rate / 100, 2): the VAT ONCE on the subtotal, which reproduced the
--     paper of 15245 (879,915.65) to the halala (per-line VAT gives .67).
-- 15235 becomes 1,320,718.36, the accounting system's figure BEFORE the
-- accountant's manual deduction of 8.11; the owner types 1,320,710.25 on it
-- himself afterwards. An equal result (the accounting figure = the
-- program's) is stored too: a default on every existing invoice.
--
-- The typed total is stored the way 0294 stores one: through
-- sales_invoice_clean_total, then sales_invoice_refresh_totals (subtotal =
-- round(typed × 100 / (100 + rate), 2), VAT = the rest), whose UPDATE fires
-- 0276's sales_invoices_receivables, so the receivable items follow
-- (receivable_sync_sales_invoice of 0294: the projects' shares in proportion
-- to their lines).
--
-- SKIPPED, left exactly as they are: an invoice any of whose receivable
-- items carries a POSTED payment share or a POSTED credit note. Read on
-- 2026-12-24: 15188, 15191, 15192 and 15193, each paid in full at the
-- program's total; two would drop under what is paid (refused by
-- receivable_items_guard) and two would reopen with halalas left. Also
-- skipped (none expected): an invoice already carrying a typed total, and
-- one whose accounting total is not above zero.
--
-- updated_at: not an edit by a user (the owner's rule after 0218), so the
-- two updated_at triggers are DISABLED around the update and enabled again
-- right after: sales_invoices_updated_at (0236) and
-- receivable_items_updated_at (0276). Every other trigger stays on (the
-- receivables sync and receivable_items_guard). The file runs in the one
-- transaction of the migration: a failed self-check rolls everything back,
-- the disabled triggers included. The four snapshot tables are temporary
-- and dropped at the end.
--
-- Self-checks (RAISE on a miss): 0294 is applied; 15245 = 879,915.65 and
-- 15235 = 1,320,718.36 exactly, both updated; every updated invoice: typed =
-- total = its accounting total, subtotal + VAT = total, its receivable
-- items add up to the total; every skipped or already typed invoice and its
-- items unchanged; no updated_at moved on any invoice or item; no line
-- changed; every difference (new − old) within what the rounding of the
-- hourly rate can move it (per month line 0.005 × its hours + 0.01, the
-- same for its additional hours at their percentage, + 0.01; × 1.15 for the
-- VAT, + 0.02): a wrong formula moves an invoice far more (15245: +4.22,
-- 15235: +8.09). The counts (today: 54 invoices, 4 skipped,
-- 50 updated; of the 54, 30 up, 22 down, 2 equal, net +18.00) are not
-- hard-coded, since invoices and payments may be added before the apply:
-- they are reported with RAISE NOTICE.
--
-- Rollout: apply AFTER 0294 (refused otherwise). No screen changes.
-- ===========================================================================

-- ===========================================================================
-- A. 0294 first; the plan and the snapshots
-- ===========================================================================
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'sales_invoices' AND column_name = 'typed_total'
  ) THEN
    RAISE EXCEPTION '0295: apply 0294 first (sales_invoices.typed_total is missing)';
  END IF;
  IF to_regprocedure('public.sales_invoice_clean_total(numeric)') IS NULL
     OR to_regprocedure('public.update_sales_invoice(uuid, text, date, numeric, boolean)') IS NULL
     OR position('typed_total' IN pg_get_functiondef('public.sales_invoice_refresh_totals(uuid)'::regprocedure)) = 0
     OR position('v_lines_sum' IN pg_get_functiondef('public.receivable_sync_sales_invoice(uuid)'::regprocedure)) = 0 THEN
    RAISE EXCEPTION '0295: apply 0294 first (its functions are missing)';
  END IF;
END;
$$;

CREATE TEMP TABLE m0295_invoices_before AS
SELECT i.id, i.invoice_number, i.subtotal, i.vat_amount, i.total, i.typed_total, i.updated_at
FROM public.sales_invoices i;

CREATE TEMP TABLE m0295_items_before AS
SELECT r.id, r.sales_invoice_id, r.project_id, r.amount_before_vat, r.vat_amount, r.total, r.updated_at
FROM public.receivable_items r
WHERE r.kind = 'sales';

CREATE TEMP TABLE m0295_lines_before AS
SELECT l.id, l.invoice_id, l.amount_basic, l.amount_additional, l.amount
FROM public.sales_invoice_lines l;

-- One row per invoice: its accounting total and why it is skipped (NULL =
-- updated).
CREATE TEMP TABLE m0295_plan AS
WITH acc AS (
  SELECT
    l.invoice_id,
    sum(
      CASE
        WHEN l.rate_unit = 'month' AND l.standard_hours > 0 AND l.hours IS NOT NULL
          THEN round(round(l.price / l.standard_hours, 2) * l.hours, 2)
        ELSE l.amount_basic
      END
      + CASE
        WHEN l.rate_unit = 'month' AND l.standard_hours > 0
             AND l.additional_mode = 'pct'
             AND l.additional_hours IS NOT NULL AND l.additional_pct IS NOT NULL
          THEN round(round(round(l.price / l.standard_hours, 2) * l.additional_hours, 2)
                     * l.additional_pct / 100, 2)
        ELSE l.amount_additional
      END
    ) AS subtotal,
    -- The most the rounded hourly rate can move the invoice (self-check).
    sum(
      CASE
        WHEN l.rate_unit = 'month' AND l.standard_hours > 0 THEN
          0.005 * COALESCE(l.hours, 0) + 0.01
          + (0.005 * COALESCE(l.additional_hours, 0) + 0.01) * COALESCE(l.additional_pct, 100) / 100
          + 0.01
        ELSE 0
      END
    ) AS max_drift
  FROM public.sales_invoice_lines l
  GROUP BY l.invoice_id
),
paid AS (
  SELECT DISTINCT r.sales_invoice_id AS invoice_id
  FROM public.receivable_items r
  WHERE r.kind = 'sales'
    AND (
      EXISTS (
        SELECT 1
        FROM public.receivable_payment_allocations a
        JOIN public.receivable_payments p ON p.id = a.payment_id
        WHERE a.item_id = r.id AND p.status = 'posted'
      )
      OR EXISTS (
        SELECT 1 FROM public.receivable_credit_notes n
        WHERE n.item_id = r.id AND n.status = 'posted'
      )
    )
)
SELECT
  i.id,
  i.invoice_number,
  i.total AS old_total,
  (COALESCE(a.subtotal, 0) + round(COALESCE(a.subtotal, 0) * i.vat_rate / 100, 2))::numeric(14, 2)
    AS accounting_total,
  COALESCE(a.max_drift, 0) * (100 + i.vat_rate) / 100 + 0.02 AS max_drift,
  CASE
    WHEN i.typed_total IS NOT NULL THEN 'already_typed'
    WHEN p.invoice_id IS NOT NULL THEN 'paid_or_credited'
    WHEN COALESCE(a.subtotal, 0) <= 0 THEN 'no_amount'
  END AS skipped
FROM public.sales_invoices i
LEFT JOIN acc a ON a.invoice_id = i.id
LEFT JOIN paid p ON p.invoice_id = i.id;

-- ===========================================================================
-- B. The update, through 0294's path, with updated_at kept
-- ===========================================================================
ALTER TABLE public.sales_invoices DISABLE TRIGGER sales_invoices_updated_at;
ALTER TABLE public.receivable_items DISABLE TRIGGER receivable_items_updated_at;

DO $$
DECLARE
  v_plan record;
BEGIN
  FOR v_plan IN
    SELECT x.id, x.accounting_total
    FROM m0295_plan x
    WHERE x.skipped IS NULL
    ORDER BY x.id
  LOOP
    -- The invoice row first (0294's writers lock it before the totals).
    PERFORM 1 FROM public.sales_invoices i WHERE i.id = v_plan.id FOR UPDATE;
    UPDATE public.sales_invoices i
    SET typed_total = public.sales_invoice_clean_total(v_plan.accounting_total)
    WHERE i.id = v_plan.id;
    PERFORM public.sales_invoice_refresh_totals(v_plan.id);
  END LOOP;
END;
$$;

ALTER TABLE public.receivable_items ENABLE TRIGGER receivable_items_updated_at;
ALTER TABLE public.sales_invoices ENABLE TRIGGER sales_invoices_updated_at;

-- ===========================================================================
-- C. Self-checks
-- ===========================================================================
DO $$
DECLARE
  v_bad integer;
  v_all integer;
  v_updated integer;
  v_paid integer;
  v_typed integer;
  v_none integer;
  v_up integer;
  v_down integer;
  v_equal integer;
  v_net numeric;
  v_net_updated numeric;
BEGIN
  -- The two invoices read against their paper.
  SELECT count(*) INTO v_bad
  FROM (VALUES ('15245', 879915.65::numeric), ('15235', 1320718.36::numeric)) AS e(inv_number, total)
  WHERE NOT EXISTS (
    SELECT 1
    FROM public.sales_invoices i
    JOIN m0295_plan x ON x.id = i.id AND x.skipped IS NULL
    WHERE i.invoice_number = e.inv_number AND i.typed_total = e.total AND i.total = e.total
  );
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: 15245 must be 879915.65 and 15235 1320718.36 (% missed)', v_bad;
  END IF;

  -- Every updated invoice: typed = total = its accounting total, the split
  -- adds up, its items add up to the total.
  SELECT count(*) INTO v_bad
  FROM m0295_plan x
  JOIN public.sales_invoices i ON i.id = x.id
  WHERE x.skipped IS NULL
    AND (i.typed_total IS DISTINCT FROM x.accounting_total
         OR i.total IS DISTINCT FROM x.accounting_total
         OR i.subtotal + i.vat_amount <> i.total
         OR i.vat_amount < 0
         OR i.subtotal <> round(i.total * 100 / (100 + i.vat_rate), 2)
         OR i.total <> (
           SELECT COALESCE(sum(r.total), 0) FROM public.receivable_items r
           WHERE r.kind = 'sales' AND r.sales_invoice_id = i.id
         ));
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: % updated invoice(s) do not add up', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM public.receivable_items r
  JOIN m0295_plan x ON x.id = r.sales_invoice_id AND x.skipped IS NULL
  WHERE r.kind = 'sales'
    AND (r.amount_before_vat + r.vat_amount <> r.total OR r.total <= 0 OR r.vat_amount < 0);
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: % receivable item(s) of the updated invoices are wrong', v_bad;
  END IF;

  -- Every skipped invoice and its items exactly as before.
  SELECT count(*) INTO v_bad
  FROM m0295_plan x
  JOIN m0295_invoices_before b ON b.id = x.id
  JOIN public.sales_invoices i ON i.id = x.id
  WHERE x.skipped IS NOT NULL
    AND (i.total, i.subtotal, i.vat_amount, i.typed_total)
        IS DISTINCT FROM (b.total, b.subtotal, b.vat_amount, b.typed_total);
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: % skipped invoice(s) changed', v_bad;
  END IF;

  SELECT count(*) INTO v_bad
  FROM m0295_items_before b
  JOIN m0295_plan x ON x.id = b.sales_invoice_id AND x.skipped IS NOT NULL
  LEFT JOIN public.receivable_items r ON r.id = b.id
  WHERE r.id IS NULL
     OR (r.amount_before_vat, r.vat_amount, r.total)
        IS DISTINCT FROM (b.amount_before_vat, b.vat_amount, b.total);
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: % receivable item(s) of a skipped invoice changed', v_bad;
  END IF;

  -- No updated_at moved; no item appeared or vanished; no line changed.
  SELECT count(*) INTO v_bad
  FROM m0295_invoices_before b
  LEFT JOIN public.sales_invoices i ON i.id = b.id
  WHERE i.id IS NULL OR i.updated_at IS DISTINCT FROM b.updated_at;
  IF v_bad > 0 OR (SELECT count(*) FROM public.sales_invoices) <> (SELECT count(*) FROM m0295_invoices_before) THEN
    RAISE EXCEPTION '0295: an invoice''s updated_at moved, or an invoice appeared or vanished';
  END IF;

  SELECT count(*) INTO v_bad
  FROM m0295_items_before b
  LEFT JOIN public.receivable_items r ON r.id = b.id
  WHERE r.id IS NULL OR r.updated_at IS DISTINCT FROM b.updated_at;
  IF v_bad > 0
     OR (SELECT count(*) FROM public.receivable_items WHERE kind = 'sales') <> (SELECT count(*) FROM m0295_items_before) THEN
    RAISE EXCEPTION '0295: a receivable item''s updated_at moved, or an item appeared or vanished';
  END IF;

  SELECT count(*) INTO v_bad
  FROM m0295_lines_before b
  LEFT JOIN public.sales_invoice_lines l ON l.id = b.id
  WHERE l.id IS NULL
     OR (l.invoice_id, l.amount_basic, l.amount_additional, l.amount)
        IS DISTINCT FROM (b.invoice_id, b.amount_basic, b.amount_additional, b.amount);
  IF v_bad > 0 OR (SELECT count(*) FROM public.sales_invoice_lines) <> (SELECT count(*) FROM m0295_lines_before) THEN
    RAISE EXCEPTION '0295: a sales invoice line changed';
  END IF;

  -- A formula mistake would move an invoice by far more than the rounding
  -- of the hourly rate can.
  SELECT count(*) INTO v_bad
  FROM m0295_plan x
  WHERE x.skipped IS NULL AND abs(x.accounting_total - x.old_total) > x.max_drift;
  IF v_bad > 0 THEN
    RAISE EXCEPTION '0295: % invoice(s) would move by more than the rounding allows', v_bad;
  END IF;

  -- The counts, for the record of the apply.
  SELECT count(*),
         count(*) FILTER (WHERE skipped IS NULL),
         count(*) FILTER (WHERE skipped = 'paid_or_credited'),
         count(*) FILTER (WHERE skipped = 'already_typed'),
         count(*) FILTER (WHERE skipped = 'no_amount'),
         count(*) FILTER (WHERE accounting_total > old_total),
         count(*) FILTER (WHERE accounting_total < old_total),
         count(*) FILTER (WHERE accounting_total = old_total),
         COALESCE(sum(accounting_total - old_total), 0),
         COALESCE(sum(accounting_total - old_total) FILTER (WHERE skipped IS NULL), 0)
  INTO v_all, v_updated, v_paid, v_typed, v_none, v_up, v_down, v_equal, v_net, v_net_updated
  FROM m0295_plan;
  IF v_all <> v_updated + v_paid + v_typed + v_none THEN
    RAISE EXCEPTION '0295: the counts do not add up';
  END IF;
  RAISE NOTICE '0295: % invoices; % updated, % skipped (payment or credit note), % already typed, % without an amount',
    v_all, v_updated, v_paid, v_typed, v_none;
  RAISE NOTICE '0295: of all %: % up, % down, % equal, net %; net over the updated %',
    v_all, v_up, v_down, v_equal, v_net, v_net_updated;
END;
$$;

DROP TABLE m0295_plan;
DROP TABLE m0295_lines_before;
DROP TABLE m0295_items_before;
DROP TABLE m0295_invoices_before;
