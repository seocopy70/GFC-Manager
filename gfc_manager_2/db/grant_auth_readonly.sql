-- OPTIONAL, separate privilege change on the LEGACY gfc_manager_db.
-- Run only after explicitly approving creation of a read-only auth role.
-- The application sets every auth connection to READ ONLY as a second safeguard.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gfc2_auth_ro') THEN
    CREATE ROLE gfc2_auth_ro LOGIN;
  END IF;
END
$role$;
ALTER ROLE gfc2_auth_ro LOGIN;

GRANT CONNECT ON DATABASE gfc_manager_db TO gfc2_auth_ro;
GRANT USAGE ON SCHEMA public TO gfc2_auth_ro;

-- Only columns used by the session validator; no password_hash or unrelated profile data.
REVOKE ALL ON TABLE public.app_users FROM gfc2_auth_ro;
REVOKE ALL ON TABLE public.app_sessions FROM gfc2_auth_ro;
GRANT SELECT (id, username, email, is_active) ON TABLE public.app_users TO gfc2_auth_ro;
GRANT SELECT (token_hash, user_id, revoked_at, expires_at) ON TABLE public.app_sessions TO gfc2_auth_ro;
