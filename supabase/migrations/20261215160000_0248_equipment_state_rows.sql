-- 0248: equipment_state_rows — the state of every unit computed in ONE pass,
-- for the state counts of the equipment list (speed only).
--
-- Owner 2026-12-15, the slow pages: «ليش صفحة المعدات تثقل على الكل؟», then
-- «ايوه، ابدا فيه». Measured that day as the signed-in admin:
--   * the equipment list shows a number beside each state of its «الحالة»
--     select (تعمل / صيانة / وقوف / خارج الخدمة / متاحة). Each number is a
--     head count over `equipment` filtered by the computed field
--     equipment_state(equipment);
--   * that function runs once per unit as a separate small query (it cannot
--     be inlined: it reads entry_exit_logs), about 0.9 ms a unit, so one
--     count is about 0.77 s of database work and the five together 3.8 s.
--     Sent together they took 7 s each in the browser, close to the 8 s
--     statement timeout, and every other user waited behind them
--     (pg_stat_statements: mean 6.8 s over 2,344 calls, the largest total
--     time of the database).
--
-- This view computes the SAME state for all units inside one plan: the two
-- LATERAL lookups of equipment_state(equipment) (0195), word for word, and
-- the same equipment_state_from_presence. One grouped read of it took about
-- 90 ms in the rehearsal. The screen counts on this view instead of on the
-- computed field; nothing else reads it.
--
-- What it exposes: the unit's id, the four columns the list filters by
-- (status, is_active, ownership_status, lessor_id), «جديدة» as the list's
-- filter names it (equipment_is_new, the 0129 rule written once through
-- equipment_new_window()) and equipment_state. Nothing a signed-in user
-- cannot already read from `equipment` (its select policy is open to them)
-- and from the computed fields.
--
-- Security: security_invoker, so the RLS of equipment and of entry_exit_logs
-- applies to the caller exactly as it does inside equipment_state(equipment):
-- a user who cannot read a movement gets the same state from both.
--
-- Not changed: equipment_state(equipment), equipment_is_new(equipment),
-- admin_equipment_state and every other 0195 object. The computed field stays
-- the definition for a single unit, the list's rows, the detail page, the
-- inquiry and the exports.

CREATE VIEW public.equipment_state_rows
WITH (security_invoker = true)
AS
SELECT
  e.id,
  e.status,
  e.is_active,
  e.ownership_status,
  e.lessor_id,
  -- «جديدة» (0129): created within the window, as equipment_is_new(equipment).
  (e.created_at >= now() - public.equipment_new_window()) AS equipment_is_new,
  -- 0195, as equipment_state(equipment): from the two open visits (a nested
  -- workshop stay wins).
  public.equipment_state_from_presence(
    w.movement_type IS NOT DISTINCT FROM 'entry',
    w.workshop_purpose,
    s.movement_type IS NOT DISTINCT FROM 'entry'
  ) AS equipment_state
FROM public.equipment e
LEFT JOIN LATERAL (
  SELECT l.movement_type, l.workshop_purpose
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = e.id
    AND l.movement_context = 'workshop'
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1
) w ON true
LEFT JOIN LATERAL (
  SELECT l.movement_type
  FROM public.entry_exit_logs l
  WHERE l.equipment_id = e.id
    AND l.movement_context = 'site'
  ORDER BY l.recorded_at DESC, l.id DESC
  LIMIT 1
) s ON true;

COMMENT ON VIEW public.equipment_state_rows IS
  '0248: one row per unit with its state (the 0195 rule of equipment_state(equipment), computed for all units in one plan) and the columns the equipment list filters by. Read by the list''s state counts only; the computed field equipment_state stays the definition. security_invoker: the caller''s RLS on equipment and entry_exit_logs applies.';

-- Read only, for signed-in users: the default privileges of this project give
-- a new relation every right to authenticated, so that role is revoked too
-- before SELECT is granted back (the view is not updatable in any case).
REVOKE ALL ON public.equipment_state_rows FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.equipment_state_rows TO authenticated;

NOTIFY pgrst, 'reload schema';
