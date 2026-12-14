-- Dedicated read-only role for GFC Manager 2.0 contract display.
-- Run only on gfc_manager_db after reviewing the explicit column allowlist.
DO $role$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'gfc2_data_ro') THEN
    CREATE ROLE gfc2_data_ro LOGIN;
  END IF;
END
$role$;
ALTER ROLE gfc2_data_ro LOGIN;
GRANT CONNECT ON DATABASE gfc_manager_db TO gfc2_data_ro;
GRANT USAGE ON SCHEMA public TO gfc2_data_ro;

-- No table-wide SELECT: only fields needed by the GFC2 contract list are exposed.
REVOKE ALL ON TABLE public.contracts FROM gfc2_data_ro;
GRANT SELECT (
  id, user_id, contract_type, status, termination_month, product_group,
  client, company, title, start_date, premium, payment_years, tp,
  surrender_value_16, promotions, memo, is_deleted, created_at, deleted_at
) ON TABLE public.contracts TO gfc2_data_ro;
