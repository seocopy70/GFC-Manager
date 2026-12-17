-- GFC Manager 2.0: read-only ownership audit
-- Run ONLY against the intended database. This script performs no INSERT/UPDATE/DELETE/DDL.
-- Recommended: psql "$DEV_DATABASE_URL" -X -v ON_ERROR_STOP=1 -f docs/sql/ownership_audit_readonly.sql
-- Do not point this at production unless a separately approved read-only connection is used.

\echo '=== 0. Database identity and read-only guard ==='
BEGIN TRANSACTION READ ONLY;
SELECT current_database() AS database_name,
       current_user AS database_role,
       inet_server_addr() AS server_address,
       inet_server_port() AS server_port,
       current_setting('transaction_read_only') AS transaction_read_only;

\echo '=== 1. Relevant tables and columns ==='
SELECT table_schema, table_name, column_name, data_type, is_nullable
FROM information_schema.columns
WHERE (table_schema = 'public' AND table_name IN
       ('customers', 'contracts_legacy', 'gfc_contracts_v', 'memos',
        'custom_fields', 'custom_field_values', 'app_users', 'app_sessions'))
   OR (table_schema = 'gfc' AND table_name IN
       ('app_users', 'profiles', 'contracts', 'app_sessions', 'sessions'))
ORDER BY table_schema, table_name, ordinal_position;

\echo '=== 2. Customer ownership distribution (only if owner_id exists) ==='
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='customers' AND column_name='owner_id'
) THEN
  'SELECT owner_id::text AS owner_id, count(*) AS customer_count FROM public.customers GROUP BY owner_id ORDER BY customer_count DESC, owner_id'
ELSE
  'SELECT ''public.customers.owner_id is MISSING'' AS audit_result'
END
\gexec

\echo '=== 3. Customer total and null owner count ==='
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='public' AND table_name='customers' AND column_name='owner_id'
) THEN
  'SELECT count(*) AS total_customers, count(*) FILTER (WHERE owner_id IS NULL) AS null_owner_count FROM public.customers'
ELSE
  'SELECT count(*) AS total_customers, NULL::bigint AS null_owner_count FROM public.customers'
END
\gexec

\echo '=== 4. GFC users, profiles, and contract ownership columns ==='
SELECT table_schema, table_name, column_name, data_type
FROM information_schema.columns
WHERE table_schema='gfc'
  AND table_name IN ('app_users', 'profiles', 'contracts')
ORDER BY table_name, ordinal_position;

\echo '=== 5. GFC contract ownership distribution (only if gfc.contracts.user_id exists) ==='
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='gfc' AND table_name='contracts' AND column_name='user_id'
) THEN
  'SELECT user_id::text AS user_id, count(*) AS contract_count FROM gfc.contracts GROUP BY user_id ORDER BY contract_count DESC, user_id'
ELSE
  'SELECT ''gfc.contracts.user_id is MISSING'' AS audit_result'
END
\gexec

\echo '=== 6. GFC contract total and null user count ==='
SELECT CASE WHEN EXISTS (
  SELECT 1 FROM information_schema.columns
  WHERE table_schema='gfc' AND table_name='contracts' AND column_name='user_id'
) THEN
  'SELECT count(*) AS total_contracts, count(*) FILTER (WHERE user_id IS NULL) AS null_user_count FROM gfc.contracts'
ELSE
  'SELECT count(*) AS total_contracts, NULL::bigint AS null_user_count FROM gfc.contracts'
END
\gexec

\echo '=== 7. Constraints and foreign keys touching audited tables ==='
SELECT tc.table_schema, tc.table_name, tc.constraint_name, tc.constraint_type,
       kcu.column_name, ccu.table_schema AS foreign_table_schema,
       ccu.table_name AS foreign_table_name, ccu.column_name AS foreign_column_name
FROM information_schema.table_constraints tc
LEFT JOIN information_schema.key_column_usage kcu
  ON tc.constraint_catalog=kcu.constraint_catalog
 AND tc.constraint_schema=kcu.constraint_schema
 AND tc.constraint_name=kcu.constraint_name
LEFT JOIN information_schema.constraint_column_usage ccu
  ON tc.constraint_catalog=ccu.constraint_catalog
 AND tc.constraint_schema=ccu.constraint_schema
 AND tc.constraint_name=ccu.constraint_name
WHERE (tc.table_schema='public' AND tc.table_name IN ('customers','contracts_legacy'))
   OR (tc.table_schema='gfc' AND tc.table_name IN ('app_users','profiles','contracts'))
ORDER BY tc.table_schema, tc.table_name, tc.constraint_type, tc.constraint_name;

\echo '=== 8. Roles and grants on audited tables ==='
SELECT grantee, table_schema, table_name, privilege_type
FROM information_schema.role_table_grants
WHERE (table_schema='public' AND table_name IN ('customers','contracts_legacy','gfc_contracts_v'))
   OR (table_schema='gfc' AND table_name IN ('app_users','profiles','contracts'))
ORDER BY table_schema, table_name, grantee, privilege_type;

COMMIT;
\echo '=== AUDIT COMPLETE: transaction was read-only ==='
