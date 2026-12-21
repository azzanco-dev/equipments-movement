-- 0270: the admin role holds «التشغيل: استخراج كروت الساعات»
-- (owner 2026-12-21: «ليش ماقدر اعطيها للادمن؟», then «اضفها وطبق»).
--
-- 0266 added the key `timesheets.extract` and granted it to nobody, so that
-- the owner assigns it himself on «الادوار والصلاحيات». That works for every
-- role but one: the admin role is the locked system role (0126 / 0151), its
-- permissions page is read-only, so no screen can tick a key for it — every
-- earlier key reached the admin role through its own migration. This one
-- does the same for 0266's key.
--
-- One row in role_permissions: ('admin', 'timesheets.extract', no scope —
-- the key is unscoped). The admin role only GAINS a key (the 0126 rule
-- «admin loses nothing» is about removal). No other role is touched: the
-- owner still assigns the key to the other roles on the page.
--
-- Rehearsal (rolled back): role_permissions grows by exactly one row, that
-- row is (admin, timesheets.extract, NULL), no other role holds the key, and
-- has_permission('timesheets.extract') is true for an admin and false for a
-- user of another role.

INSERT INTO public.role_permissions (role_key, permission_key, scope)
VALUES ('admin', 'timesheets.extract', NULL)
ON CONFLICT (role_key, permission_key) DO NOTHING;

DO $guard$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM public.role_permissions rp
    WHERE rp.role_key = 'admin'
      AND rp.permission_key = 'timesheets.extract'
      AND rp.scope IS NULL
  ) THEN
    RAISE EXCEPTION '0270: the admin role does not hold timesheets.extract';
  END IF;
END
$guard$;
