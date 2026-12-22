-- 0275: an open row of «التوفر حسب التصنيف» lists the TYPES of its category
-- with their counts, not the units (owner 2026-12-22, on his local site:
-- «لا يا ابني, مش تعرض كل المعدات, اقصد تعرض التصانيف الفرعية فقط», then
-- «باعدادها»; his earlier «الصف قابل للتوسع بحيث يعطيني كامل المعدات» had
-- been read as the list of units).
--
-- ONE new reader, built exactly like the two of 0274 (applied, not
-- edited): get_admin_category_types(p_category_id, p_owners, p_search):
-- SECURITY INVOKER, a fixed search_path, the home.admin gate with the same
-- message and code, the owners through admin_home_owner_filter (0095: NULL
-- or empty = every owner, an unknown value raises), the population
-- `is_active AND status = 'active'` of admin_equipment_state (0195), and the
-- same search (normalize_search_text of the type and of the category's
-- Arabic and English names). p_category_id NULL = the types with no
-- category. One row per equipment type of the category: inside_sites,
-- in_workshop (the four workshop states together), available and total,
-- largest first, then by type. The rows of one category sum exactly to its
-- row of get_admin_availability_by_category under the same owners and
-- search. No limit: a category holds a handful of types, the read is
-- complete.
--
-- get_admin_category_units (0274) stays in the database, no longer called
-- by the screen; nothing else changes (no table, policy, permission or role;
-- no data written). Rollout: apply 0275, then deploy the screen; until then
-- an open row shows its load error.
--
-- Rehearsal (rolled back, the lead's), as the signed-in admin:
--   1. the Cranes category with p_owners {alazani}: its types sum to 77 =
--      73 inside / 3 workshop / 1 available, the row of
--      get_admin_availability_by_category for Cranes; largest type first
--      (CRANE 50 TON 33 on 2026-12-21);
--   2. with p_search 'crane 50' (and the Arabic 'رافعات'): only the matching
--      types under the category ('رافعات' matches the category name, so all
--      of them), and their sum equals the category row under that search;
--   3. with NULL owners: the sum equals the category row for every owner;
--   4. p_category_id NULL: no row while every type has a category;
--   5. as a role without home.admin: 42501.

CREATE OR REPLACE FUNCTION public.get_admin_category_types(
  p_category_id uuid DEFAULT NULL,
  p_owners text[] DEFAULT NULL,
  p_search text DEFAULT NULL
)
RETURNS TABLE(
  type text,
  inside_sites int,
  in_workshop int,
  available int,
  total int
)
LANGUAGE plpgsql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_owners text[];
  v_term text;
BEGIN
  IF NOT public.has_permission('home.admin') THEN
    RAISE EXCEPTION 'admin or monitor role required'
      USING ERRCODE = '42501';
  END IF;
  v_owners := public.admin_home_owner_filter(p_owners);
  v_term := NULLIF(
    btrim(translate(
      public.normalize_search_text(left(COALESCE(p_search, ''), 80)),
      '%_' || chr(92),
      ''
    )),
    ''
  );

  RETURN QUERY
  SELECT
    grouped.type,
    grouped.inside_sites,
    grouped.in_workshop,
    grouped.available,
    grouped.total
  FROM (
    SELECT
      s.type AS type,
      count(*) FILTER (WHERE s.state = 'inside_site')::int AS inside_sites,
      count(*) FILTER (WHERE s.state IN (
        'workshop_maintenance', 'workshop_parking', 'workshop_out_of_service',
        'workshop_unclassified'
      ))::int AS in_workshop,
      count(*) FILTER (WHERE s.state = 'available')::int AS available,
      count(*)::int AS total
    FROM public.admin_equipment_state s
    LEFT JOIN public.equipment_types t ON t.name = s.type
    LEFT JOIN public.equipment_categories c ON c.id = t.category_id
    WHERE s.is_active AND s.status = 'active'
      AND (v_owners IS NULL OR s.ownership_status = ANY(v_owners))
      AND (
        (p_category_id IS NULL AND t.category_id IS NULL)
        OR t.category_id = p_category_id
      )
      AND (
        v_term IS NULL
        OR public.normalize_search_text(s.type) LIKE '%' || v_term || '%'
        OR public.normalize_search_text(c.name_ar) LIKE '%' || v_term || '%'
        OR public.normalize_search_text(c.name_en) LIKE '%' || v_term || '%'
      )
    GROUP BY s.type
  ) grouped
  ORDER BY grouped.total DESC, grouped.type;
END;
$$;

COMMENT ON FUNCTION public.get_admin_category_types(uuid, text[], text) IS
  '0275: the types of one row of get_admin_availability_by_category (p_category_id NULL = the types with no category), same population, owners and search: per type, the active units inside a project, in the workshop (the four workshop states), available, and the total, largest first then by type; they sum to the category row. SECURITY INVOKER, home.admin.';

REVOKE ALL ON FUNCTION public.get_admin_category_types(uuid, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_admin_category_types(uuid, text[], text) TO authenticated;

NOTIFY pgrst, 'reload schema';
