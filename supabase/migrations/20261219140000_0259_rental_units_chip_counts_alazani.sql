-- 0259: rental_units_chip_counts counts the Al-Azani cards — «عقود التاجير» ›
-- «حسب المعدات» shows them.
--
-- Owner 2026-12-19: «ايوه مفروض تظهر في العقود عشان يقدر يسوي لها مباشرة».
-- Since 0252 an Al-Azani card (equipment_ownership_status = 'alazani') is
-- made at its site entry with NO supplier PO line, and
-- approve_equipment_card_pricing approves it on its client price alone. The
-- list «حسب المعدات» read only cards with a supplier line, so sales could
-- not type, link or approve an Al-Azani card there. The screen now reads
-- «a supplier PO line OR an Al-Azani card» (src/lib/rentalContracts.ts
-- RENTAL_UNITS_BASE_CONDITIONS and rentalUnitsConditions), and this
-- migration gives the chips' one read (0257) the same conditions.
--
-- What changes against 0257 (applied on 2026-12-19); nothing else does:
--   * the base condition: supplier_line_id IS NOT NULL becomes
--     (supplier_line_id IS NOT NULL OR equipment_ownership_status =
--     'alazani'), an Al-Azani card on an old supplier PO included;
--   * no_client_price = draft, the supplier price set OR an Al-Azani card,
--     no effective client price (0257: the supplier price set);
--   * no_supplier_price = draft, no supplier price, NOT an Al-Azani card
--     (IS DISTINCT FROM, so a unit without an owner class still counts;
--     0257: draft, no supplier price);
--   * pending = draft, the supplier price set OR an Al-Azani card, an
--     effective client price (0257: both prices set);
--   * approved, the toggle numbers (has_client_po = false), the search and
--     the four «in» filters are 0257's, word for word;
--   * the COMMENT.
-- Each number equals the separate exact count the screen sends under the
-- same conditions (src/lib/salesData.ts rentalUnitsQuery) when the URL holds
-- another filter shape. tests/rentalUnitsAlazani.test.cjs checks this SQL
-- against rentalUnitsConditions.
--
-- CREATE OR REPLACE with 0257's signature, defaults, return type, LANGUAGE
-- sql, STABLE, SECURITY INVOKER and NO SET clause (0247: a sql function with
-- a SET clause is never inlined); the REVOKE / GRANT of 0257 are repeated.
--
-- Rollout: the screen that shows the Al-Azani cards may be deployed before
-- or after this migration. Before it, its chips' numbers leave the Al-Azani
-- cards out while the rows show them; apply this migration with that
-- screen, and the numbers follow.
--
-- What the lead proves in the rolled-back rehearsal (as the signed-in admin,
-- SET LOCAL ROLE authenticated):
--   1. Equality, column by column, with the separate counts under the new
--      conditions (count(*) over sales_equipment_cards with the screen's
--      WHERE) for: no search and no filter; a text search; a digits-only
--      search; each owner class alone and two together; «مالك اخر» with one
--      supplier and with the «no value» option (NULL element); one company
--      and one project; an empty array (zeros); and the toggle numbers.
--   2. The Al-Azani rows: «العزاني» alone counts its cards with and without
--      a supplier line (all_count = the Al-Azani cards of the view);
--      no_supplier_price is 0 under it; all_count = no_client_price +
--      no_supplier_price + pending + approved for every argument set (draft
--      and approved are the only pricing states).
--   3. Without the owner filter, all_count grows from 0257's by exactly the
--      Al-Azani cards with no supplier line; no_supplier_price drops by the
--      draft Al-Azani cards on an old supplier line with no supplier price.
--   4. A user without sales.view and purchasing.view: one row of zeros, no
--      error; anon cannot execute it (permission denied).

CREATE OR REPLACE FUNCTION public.rental_units_chip_counts(
  p_search text DEFAULT NULL,
  p_plate_digits text DEFAULT NULL,
  p_owner_classes text[] DEFAULT NULL,
  p_lessor_ids uuid[] DEFAULT NULL,
  p_company_ids uuid[] DEFAULT NULL,
  p_project_ids uuid[] DEFAULT NULL
)
RETURNS TABLE (
  all_count integer,
  no_client_price integer,
  no_supplier_price integer,
  pending integer,
  approved integer,
  no_contract_all_count integer,
  no_contract_no_client_price integer,
  no_contract_no_supplier_price integer,
  no_contract_pending integer,
  no_contract_approved integer
)
LANGUAGE sql
STABLE
SECURITY INVOKER
AS $$
  SELECT
    (count(*))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.pricing_status = 'approved'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND c.supplier_price IS NULL AND c.equipment_ownership_status IS DISTINCT FROM 'alazani'))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'draft' AND (c.supplier_price IS NOT NULL OR c.equipment_ownership_status = 'alazani') AND c.effective_client_price IS NOT NULL))::integer,
    (count(*) FILTER (WHERE c.has_client_po = false AND c.pricing_status = 'approved'))::integer
  FROM public.sales_equipment_cards c
  WHERE (c.supplier_line_id IS NOT NULL OR c.equipment_ownership_status = 'alazani')
    AND (
      p_search IS NULL
      OR c.equipment_code ILIKE '%' || p_search || '%'
      OR c.equipment_chassis_number ILIKE '%' || p_search || '%'
      OR c.supplier_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_number ILIKE '%' || p_search || '%'
      OR c.client_po_internal_number ILIKE '%' || p_search || '%'
      OR c.contractor_equipment_code ILIKE '%' || p_search || '%'
      OR (p_plate_digits IS NOT NULL AND c.equipment_plate_digits ILIKE '%' || p_plate_digits || '%')
    )
    AND (
      p_owner_classes IS NULL
      OR c.equipment_ownership_status = ANY (p_owner_classes)
      OR (c.equipment_ownership_status IS NULL AND array_position(p_owner_classes, NULL) IS NOT NULL)
    )
    AND (
      p_lessor_ids IS NULL
      OR c.equipment_lessor_id = ANY (p_lessor_ids)
      OR (c.equipment_lessor_id IS NULL AND array_position(p_lessor_ids, NULL) IS NOT NULL)
    )
    AND (
      p_company_ids IS NULL
      OR c.company_id = ANY (p_company_ids)
      OR (c.company_id IS NULL AND array_position(p_company_ids, NULL) IS NOT NULL)
    )
    AND (
      p_project_ids IS NULL
      OR c.project_id = ANY (p_project_ids)
      OR (c.project_id IS NULL AND array_position(p_project_ids, NULL) IS NOT NULL)
    )
$$;

COMMENT ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) IS
  '0257 / 0259: ONE row for the chips of «عقود التاجير» › «حسب المعدات» over sales_equipment_cards with a supplier PO line or of an Al-Azani unit (equipment_ownership_status alazani: since 0252 its card is made at the entry with no supplier line, and it is approved on its client price alone): all_count, no_client_price (draft, the supplier price set or an Al-Azani card, no effective client price), no_supplier_price (draft, no supplier price, not an Al-Azani card), pending (draft, the supplier price set or an Al-Azani card, an effective client price), approved (pricing_status approved), then the same five with has_client_po = false (no_contract_*, the toggle «بدون عقد تاجير»), under the page''s search (p_search: the sanitised term, ILIKE ''%term%'' on equipment_code, equipment_chassis_number, supplier_po_number, client_po_number, client_po_internal_number, contractor_equipment_code; p_plate_digits: the compact digits of a digits-only term on equipment_plate_digits) and its four «in» filters (NULL = none; a NULL element = the «no value» option, the column IS NULL). Each number equals the separate exact count of the screen under the same conditions (src/lib/rentalContracts.ts rentalUnitsConditions); 0259 added the Al-Azani cards (owner 2026-12-19). No SET clause on purpose (0247). SECURITY INVOKER: the view''s gate and RLS.';

REVOKE ALL ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.rental_units_chip_counts(text, text, text[], uuid[], uuid[], uuid[]) TO authenticated;

NOTIFY pgrst, 'reload schema';
