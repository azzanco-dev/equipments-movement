-- ===========================================================================
-- 0273: the sort of «ساعات التشغيل» — six trailing columns of the slots view
-- ===========================================================================
-- Owner 2026-12-22: «اضف فرز للساعات للمعدات, حسب رقم المعدة, ترقم الشركة,
-- تاريخ الدخول, تاريخ الخروج, الانشاء, اخر تعديل والافتراضي اخر تعديل».
--
-- The hours page reads one company + project + month of
-- sales_card_month_slots and now orders that read on the server by the
-- chosen field. The view already has the unit code, «ترقيم الشركة», the
-- visit's entry_at / exit_at and the month record's created_at / updated_at
-- (NULL for a month without hours); it lacks the card's own dates and the
-- natural keys of the two codes. 0261's view is re-created VERBATIM (it is
-- the latest definition; nothing after 0261 replaced it) with six columns
-- appended at the end:
--   card_created_at              the card's created_at («الانشاء»)
--   hours_updated_at             COALESCE(month record's updated_at, the
--                                note without hours' updated_at, the card's
--                                updated_at) («اخر تعديل», never NULL)
--   equipment_code_sort_prefix   the unit code before its first digit,
--   equipment_code_sort_number   lower-cased, and its first digits as a
--                                number (EX-2 before EX-10, as 0262 sorts the
--                                foremen's page)
--   contractor_code_sort_prefix  the same for «ترقيم الشركة»; NULL when it
--   contractor_code_sort_number  is blank (sorted last by the page)
-- No existing column changes name, type, position or value; security_invoker
-- stays; the grants are restated. No index: the view is computed on read and
-- always filtered by company + project + month (at most a few hundred rows
-- to order).
--
-- Rollout: apply BEFORE the page that orders by these columns (the panel's
-- read fails while they are missing). The live page reads as before.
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
  -- 0244: the month's EFFECTIVE supplier price («سعر الشهر» when it applies).
  mp.price AS supplier_price,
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
  -- 0235: «الاضافي ينتظر» by the contract's way: the percentage in mode pct,
  -- the contract's amount in mode amount.
  (COALESCE(f.add_qty, 0) > 0
   AND CASE
         WHEN sc.client_po_additional_shift_mode = 'amount' THEN sc.client_additional_shift_amount IS NULL
         ELSE sc.client_po_additional_shift_pct IS NULL
       END) AS additional_pct_missing,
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
  sc.contractor_equipment_code,
  -- 0232: the note of a month with NO hours record («ملاحظة بدون ساعات»).
  pn.note AS pending_note,
  -- 0232: the entry movement of the card, for the link on the unit code.
  sc.entry_log_id,
  -- 0235: «ايجار الدوام الاضافي» — the contract's way and amount, the
  -- supplier PO's amount, and a supplier amount still to type (additional
  -- work recorded, a supplier line whose PO has no amount; not for an owned
  -- unit, which has no supplier due), at the END.
  sc.client_po_additional_shift_mode AS client_additional_mode,
  sc.client_additional_shift_amount AS client_additional_amount,
  ma.amount AS supplier_additional_amount,
  (sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
   AND sc.supplier_line_id IS NOT NULL
   AND sc.supplier_additional_shift_amount IS NULL
   AND sil.id IS NULL
   AND COALESCE(
         CASE WHEN sc.supplier_rate_unit IN ('day', 'week') THEN sq.additional_days ELSE sq.additional_hours END,
         0
       ) > 0) AS supplier_additional_missing,
  -- 0239: «ساعات المورد» at the END — the figures the supplier side reads
  -- (the supplier invoice line's, else purchasing's or the client's plus
  -- what other units moved to it),
  -- whether purchasing typed its own, whether they differ from the client's,
  -- purchasing's note, who and when, and whether the month is on a supplier
  -- invoice (its supplier dues are then the line's frozen amounts).
  sq.hours AS supplier_hours,
  sq.days AS supplier_days,
  sq.additional_hours AS supplier_additional_hours,
  sq.additional_days AS supplier_additional_days,
  (sf.card_month_id IS NOT NULL) AS supplier_figures_set,
  (m.id IS NOT NULL
   AND (sq.hours IS DISTINCT FROM m.hours
        OR sq.days IS DISTINCT FROM m.days
        OR sq.additional_hours IS DISTINCT FROM m.additional_hours
        OR sq.additional_days IS DISTINCT FROM m.additional_days)) AS supplier_figures_differ,
  sf.note AS supplier_figures_note,
  sf.updated_by AS supplier_figures_updated_by,
  sf.updated_at AS supplier_figures_updated_at,
  (sil.id IS NOT NULL) AS supplier_invoiced,
  -- «سبب الخصم» (fine «تعويض مخالفة» | other_unit «تعويض معدة اخرى»), the
  -- month record and unit code that received this month's deduction, and
  -- what this month received from other units (each NULL when nothing) with
  -- their codes.
  sf.reason AS supplier_figures_reason,
  sf.target_card_month_id AS supplier_transfer_target_month_id,
  sfte.code AS supplier_transfer_target_code,
  rcv.hours AS supplier_received_hours,
  rcv.days AS supplier_received_days,
  rcv.additional_hours AS supplier_received_additional_hours,
  rcv.additional_days AS supplier_received_additional_days,
  rcv.from_codes AS supplier_received_from,
  -- 0244: «سعر الشهر» at the END — the PO line's price (the supplier invoice
  -- line's frozen one once on one), purchasing's month price with its
  -- reason, note, who and when (stored; NULL when none), whether the dues
  -- use it, the basic due at the PO price and the discount (the basic due at
  -- the PO price minus supplier_due_basic: 0 without a month price).
  CASE WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_price, sil.price) ELSE sc.supplier_price END
    AS supplier_po_price,
  cmp.price AS supplier_month_price,
  cmp.reason AS supplier_month_price_reason,
  cmp.note AS supplier_month_price_note,
  mp.applied AS supplier_month_price_applied,
  cmp.updated_by AS supplier_month_price_updated_by,
  cmp.updated_at AS supplier_month_price_updated_at,
  nd.supplier_due_basic_at_po_price,
  CASE
    WHEN nd.supplier_due_basic IS NULL OR nd.supplier_due_basic_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_basic_at_po_price - nd.supplier_due_basic
  END AS supplier_month_discount,
  -- 0261: «ايجار الشهر للاضافي» at the END — the PO line's additional
  -- amount (the supplier invoice line's frozen one once on one), the stored
  -- month additional price (NULL when none), whether the dues use it, the
  -- additional due at the PO line's amount and the discount (that due minus
  -- supplier_due_additional: 0 without a month additional price).
  CASE
    WHEN sil.id IS NOT NULL THEN COALESCE(sil.po_additional_amount, sc.supplier_additional_shift_amount)
    ELSE sc.supplier_additional_shift_amount
  END AS supplier_po_additional_amount,
  cmp.additional_price AS supplier_month_additional_price,
  ma.applied AS supplier_month_additional_applied,
  nd.supplier_due_additional_at_po_price,
  CASE
    WHEN nd.supplier_due_additional IS NULL OR nd.supplier_due_additional_at_po_price IS NULL THEN NULL
    ELSE nd.supplier_due_additional_at_po_price - nd.supplier_due_additional
  END AS supplier_month_additional_discount,
  -- 0273: the sort of the hours page («فرز» of the units, owner 2026-12-22).
  -- «الانشاء»: when the card (the unit's row on the page) was created.
  sc.created_at AS card_created_at,
  -- «اخر تعديل»: the last change of the month's hours record, else of the
  -- month's note without hours, else of the card itself.
  COALESCE(m.updated_at, pn.updated_at, sc.updated_at) AS hours_updated_at,
  -- The natural keys of the two codes (EX-2 before EX-10, as the foremen's
  -- page sorts them in 0262): the text before the first digit (case
  -- ignored), then the first run of digits as a number; NULL when blank.
  lower(substring(NULLIF(btrim(sc.equipment_code), '') FROM '^[^0-9]*')) AS equipment_code_sort_prefix,
  substring(NULLIF(btrim(sc.equipment_code), '') FROM '[0-9]+')::numeric AS equipment_code_sort_number,
  lower(substring(NULLIF(btrim(sc.contractor_equipment_code), '') FROM '^[^0-9]*')) AS contractor_code_sort_prefix,
  substring(NULLIF(btrim(sc.contractor_equipment_code), '') FROM '[0-9]+')::numeric AS contractor_code_sort_number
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
  WHERE sc.visits_count <= 1
  UNION
  -- 0252: a card of SEVERAL visits — the distinct union of each visit's
  -- months, from the month of its entry to the smaller of the month of its
  -- exit and the current month (a month between two visits is not one).
  SELECT s2::date
  FROM public.equipment_card_visits cv
  JOIN public.entry_exit_logs lv ON lv.id = cv.entry_log_id
  LEFT JOIN LATERAL (
    SELECT n.movement_type, n.recorded_at
    FROM public.entry_exit_logs n
    WHERE n.equipment_id = lv.equipment_id
      AND n.movement_context = lv.movement_context
      AND (n.recorded_at, n.id) > (lv.recorded_at, lv.id)
    ORDER BY n.recorded_at, n.id
    LIMIT 1
  ) lx ON true
  CROSS JOIN LATERAL generate_series(
    date_trunc('month', lv.recorded_at AT TIME ZONE 'Asia/Riyadh'),
    LEAST(
      date_trunc('month', COALESCE(CASE WHEN lx.movement_type = 'exit' THEN lx.recorded_at END, now()) AT TIME ZONE 'Asia/Riyadh'),
      date_trunc('month', now() AT TIME ZONE 'Asia/Riyadh')
    ),
    interval '1 month'
  ) AS s2
  WHERE sc.visits_count > 1
    AND cv.equipment_card_id = sc.card_id
) g
LEFT JOIN public.equipment_card_months m
  ON m.equipment_card_id = sc.card_id
 AND m.month = g.month
-- 0239: «ساعات المورد» — purchasing's own figures of the month, what
-- other units moved to it («تعويض معدة اخرى», rcv), the unit its own
-- deduction went to, and the supplier invoice line that froze the supplier
-- side. sq = the figures the supplier side reads: the line's once the month
-- is on a supplier invoice, else purchasing's (else the client's) plus what
-- other units moved to it, column by column.
LEFT JOIN public.card_month_supplier_figures sf ON sf.card_month_id = m.id
LEFT JOIN public.equipment_card_months sftm ON sftm.id = sf.target_card_month_id
LEFT JOIN public.equipment_cards sftc ON sftc.id = sftm.equipment_card_id
LEFT JOIN public.equipment sfte ON sfte.id = sftc.equipment_id
LEFT JOIN public.supplier_invoice_lines sil ON sil.card_month_id = m.id
-- 0244: «سعر الشهر» of the month record.
LEFT JOIN public.card_month_supplier_prices cmp ON cmp.card_month_id = m.id
CROSS JOIN LATERAL (
  SELECT
    sum(r.deducted_hours) FILTER (WHERE r.deducted_hours > 0) AS hours,
    sum(r.deducted_days) FILTER (WHERE r.deducted_days > 0) AS days,
    sum(r.deducted_additional_hours) FILTER (WHERE r.deducted_additional_hours > 0) AS additional_hours,
    sum(r.deducted_additional_days) FILTER (WHERE r.deducted_additional_days > 0) AS additional_days,
    string_agg(re.code, ', ' ORDER BY re.code) AS from_codes
  FROM public.card_month_supplier_figures r
  LEFT JOIN public.equipment_card_months rm ON rm.id = r.card_month_id
  LEFT JOIN public.equipment_cards rc ON rc.id = rm.equipment_card_id
  LEFT JOIN public.equipment re ON re.id = rc.equipment_id
  WHERE r.target_card_month_id = m.id
) rcv
CROSS JOIN LATERAL (
  SELECT
    CASE
      WHEN sil.id IS NOT NULL THEN sil.hours
      WHEN rcv.hours IS NULL THEN COALESCE(sf.hours, m.hours)
      ELSE COALESCE(sf.hours, m.hours, 0) + rcv.hours
    END AS hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.days
      WHEN rcv.days IS NULL THEN COALESCE(sf.days, m.days)
      ELSE COALESCE(sf.days, m.days, 0) + rcv.days
    END AS days,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_hours
      WHEN rcv.additional_hours IS NULL THEN COALESCE(sf.additional_hours, m.additional_hours)
      ELSE COALESCE(sf.additional_hours, m.additional_hours, 0) + rcv.additional_hours
    END AS additional_hours,
    CASE
      WHEN sil.id IS NOT NULL THEN sil.additional_days
      WHEN rcv.additional_days IS NULL THEN COALESCE(sf.additional_days, m.additional_days)
      ELSE COALESCE(sf.additional_days, m.additional_days, 0) + rcv.additional_days
    END AS additional_days
) sq
-- 0244: «سعر الشهر» — the supplier price the month uses (mp.price): the
-- frozen month price of its supplier invoice line once on one; else
-- purchasing's month price while it is in the current PO line's unit and
-- strictly below that line's current price (and the unit is not owned);
-- else the PO line's price. mp.applied says whether a month price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE WHEN a.applied THEN COALESCE(sil.month_price, cmp.price) ELSE sc.supplier_price END AS price
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_price IS NOT NULL
        ELSE cmp.card_month_id IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.price < sc.supplier_price
      END,
      false
    ) AS applied
  ) a
) mp
-- 0261: «ايجار الشهر للاضافي» — the supplier additional amount the month
-- uses (ma.amount): the frozen month additional price of its supplier
-- invoice line once on one; else purchasing's month additional price while
-- it is in the current PO line's unit and strictly below that line's current
-- additional amount (and the unit is not owned); else the line's amount.
-- ma.applied says whether a month additional price is used.
CROSS JOIN LATERAL (
  SELECT
    a.applied,
    CASE
      WHEN a.applied THEN COALESCE(sil.month_additional_price, cmp.additional_price)
      ELSE sc.supplier_additional_shift_amount
    END AS amount
  FROM (
    SELECT COALESCE(
      CASE
        WHEN sil.id IS NOT NULL THEN sil.month_additional_price IS NOT NULL
        ELSE cmp.additional_price IS NOT NULL
          AND sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
          AND cmp.rate_unit = sc.supplier_rate_unit
          AND cmp.additional_price < sc.supplier_additional_shift_amount
      END,
      false
    ) AS applied
  ) a
) ma
CROSS JOIN LATERAL (
  SELECT
    public.card_month_due(
      sc.client_price, sc.client_rate_unit, m.hours,
      COALESCE(sc.client_standard_hours, sc.standard_hours), m.days
    ) AS client_due,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      ELSE public.card_month_due(
        mp.price, sc.supplier_rate_unit, sq.hours,
        COALESCE(sc.client_standard_hours, sc.standard_hours), sq.days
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
    -- 0252: an Al-Azani card counts only the visits it holds.
    AND (
      sc.equipment_ownership_status IS DISTINCT FROM 'alazani'
      OR sc.visits_count = 0
      OR EXISTS (
        SELECT 1 FROM public.equipment_card_visits cv
        WHERE cv.equipment_card_id = sc.card_id
          AND cv.entry_log_id = v.entry_id
      )
    )
    AND v.entry_at < ((g.month + interval '1 month') AT TIME ZONE 'Asia/Riyadh')
    AND (v.exit_at IS NULL OR v.exit_at >= (g.month::timestamp AT TIME ZONE 'Asia/Riyadh'))
) pd ON true
-- 0225: the hold, the project-month's number, the figures and the dues.
LEFT JOIN public.equipment_card_month_holds h
  ON h.equipment_card_id = sc.card_id
 AND h.month = g.month
LEFT JOIN public.billing_hold_reasons hr ON hr.id = h.reason_id
-- 0232: a month without a record may carry a note of its own.
LEFT JOIN public.equipment_card_month_notes pn
  ON pn.equipment_card_id = sc.card_id
 AND pn.month = g.month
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
    -- 0235: by the contract's way — the percentage of the price (mode pct)
    -- or the contract's fixed amount read in the unit's price unit (mode
    -- amount), with the same unit, additional figures and standard hours.
    CASE
      WHEN m.id IS NULL THEN NULL
      WHEN sc.client_po_additional_shift_mode = 'amount' THEN public.card_month_additional_amount_due(
        sc.client_additional_shift_amount, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days
      )
      ELSE public.card_month_additional_due(
        sc.effective_client_price, sc.effective_client_price_unit, m.additional_hours, f.std,
        m.additional_days, sc.client_po_additional_shift_pct
      )
    END AS client_due_additional,
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_basic
      ELSE public.card_month_due(mp.price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic,
    -- 0235: the supplier PO's fixed amount only, read in the line's price
    -- unit (the PO percentage is retired); NULL while the PO has no amount
    -- and there is a figure.
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' OR m.id IS NULL THEN NULL
      WHEN sil.id IS NOT NULL THEN sil.amount_additional
      ELSE public.card_month_additional_amount_due(
        ma.amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional,
    -- 0244: the basic due at the PO line's price whatever the month price
    -- (the line's frozen one once on a supplier invoice; amount_basic for a
    -- line added before 0244, which had no month price).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_basic_at_po_price, sil.amount_basic)
      ELSE public.card_month_due(sc.supplier_price, sc.supplier_rate_unit, sq.hours, f.std, sq.days)
    END AS supplier_due_basic_at_po_price,
    -- 0261: the additional due at the PO line's amount whatever the month
    -- additional price (the line's frozen one once on a supplier invoice;
    -- amount_additional for a line added before 0261).
    CASE
      WHEN sc.equipment_ownership_status = 'alazani' THEN NULL
      WHEN sil.id IS NOT NULL THEN COALESCE(sil.amount_additional_at_po_price, sil.amount_additional)
      ELSE public.card_month_additional_amount_due(
        sc.supplier_additional_shift_amount, sc.supplier_rate_unit, sq.additional_hours, f.std,
        sq.additional_days
      )
    END AS supplier_due_additional_at_po_price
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
  '0172/0185/0189/0225/0227/0232/0235/0237/0239/0244/0261: every equipment card × every Saudi month of its VISIT (computed on read — always filter by company + project + month), LEFT JOINed to the recorded hours: the columns of sales_card_months (the legacy amounts unchanged) plus slot_id, recorded and month_id; since 0225 the same trailing review columns as sales_card_months, display_status pending for a month with no record (held when a hold exists without hours); since 0227 the same two trailing columns client_po_internal_number and contractor_equipment_code («ترقيم الشركة»); since 0232 two more trailing columns: pending_note, the note of a month that has no hours record (equipment_card_month_notes; NULL once hours are recorded, the record''s own note stays in note; a pending note changes neither recorded nor display_status), and entry_log_id, the card''s entry movement (the hours page links the unit code to it); since 0235 the additional dues and additional_pct_missing by the rental contract''s way and the supplier line''s fixed amount (0237; the PO''s in 0235), as in sales_card_months, and the same four trailing columns client_additional_mode, client_additional_amount, supplier_additional_amount and supplier_additional_missing after entry_log_id; since 0239 the supplier side reads «ساعات المورد» as in sales_card_months, with the same eighteen trailing columns supplier_hours … supplier_received_from after supplier_additional_missing (NULL figures and false marks while not recorded). Feeds the hours page''s project panel. security_invoker as sales_card_months. Since 0244 «سعر الشهر» (card_month_supplier_prices): supplier_price is the month''s EFFECTIVE supplier price — the frozen month price of its supplier invoice line once on one, else purchasing''s month price while it is in the card''s current supplier line''s unit and strictly below that line''s current price (not for an owned unit), else the PO line''s price — and supplier_due, margin, supplier_due_basic and supplier_due_total are computed on it (supplier_due_additional stays the PO line''s amount); every existing column reads as before while no month price applies. Nine trailing columns after supplier_received_from: supplier_po_price (the PO line''s price; the supplier invoice line''s frozen po_price, else its price, once on one), supplier_month_price, supplier_month_price_reason (early_payment | other), supplier_month_price_note, supplier_month_price_updated_by and supplier_month_price_updated_at (the stored month price, NULL when none), supplier_month_price_applied (the dues use it), supplier_due_basic_at_po_price (the basic due at the PO price; frozen once invoiced) and supplier_month_discount (supplier_due_basic_at_po_price − supplier_due_basic: 0 without a month price; the statement''s negative row). 0252: the months of a card of SEVERAL visits (an Al-Azani card, equipment_card_visits) are the distinct union of each visit''s months (from the month of its entry to the smaller of the month of its exit and the current month); presence_days of an Al-Azani card counts only the visits it holds. A card of one visit (every supplier card) reads as before. Since 0261 «ايجار الشهر للاضافي» (card_month_supplier_prices.additional_price): supplier_additional_amount is the month''s EFFECTIVE supplier additional amount — the frozen month additional price of its supplier invoice line once on one, else purchasing''s month additional price while in the current supplier line''s unit and strictly below that line''s current additional amount (not for an owned unit), else the line''s amount — and supplier_due_additional (so margin and supplier_due_total) is computed on it; supplier_additional_missing still reads the line''s amount. Five trailing columns: supplier_po_additional_amount, supplier_month_additional_price, supplier_month_additional_applied, supplier_due_additional_at_po_price (frozen once invoiced) and supplier_month_additional_discount. Since 0273 six trailing columns for the hours page''s sort: card_created_at (the card''s created_at, «الانشاء»), hours_updated_at (the month record''s updated_at, else the month note''s without hours, else the card''s, «اخر تعديل»), and the natural keys of the unit code and «ترقيم الشركة» — equipment_code_sort_prefix / equipment_code_sort_number and contractor_code_sort_prefix / contractor_code_sort_number (the text before the first digit lower-cased, the first run of digits as a number; NULL when the code is blank).';

REVOKE ALL ON public.sales_card_month_slots FROM PUBLIC, anon;
GRANT SELECT ON public.sales_card_month_slots TO authenticated;

NOTIFY pgrst, 'reload schema';
