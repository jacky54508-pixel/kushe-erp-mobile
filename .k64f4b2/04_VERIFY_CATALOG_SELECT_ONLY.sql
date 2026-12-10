-- K64-F4B.2: read-only catalog gate AFTER separately authorized phases.
-- Does not query users, auth.sessions, customer, financial, or real ERP rows.
SELECT
  (SELECT count(*) FROM pg_catalog.pg_namespace
   WHERE nspname='k64f4b2_private') AS sandbox_schema_count,
  (SELECT count(*) FROM pg_catalog.pg_class c
   JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='k64f4b2_private' AND c.relkind='r') AS table_count,
  (SELECT count(*) FROM pg_catalog.pg_class c
   JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='k64f4b2_private' AND c.relkind='r'
   AND c.relrowsecurity AND c.relforcerowsecurity) AS enforced_rls_table_count,
  (SELECT count(*) FROM pg_catalog.pg_policies
   WHERE schemaname='k64f4b2_private'
   AND permissive='RESTRICTIVE'
   AND cmd='ALL' AND qual='false' AND with_check='false') AS restrictive_deny_policy_count,
  (SELECT count(*) FROM pg_catalog.pg_proc p
   JOIN pg_catalog.pg_namespace n ON n.oid=p.pronamespace
   WHERE n.nspname='k64f4b2_private') AS private_function_count,
  pg_catalog.has_schema_privilege('anon','k64f4b2_private','USAGE') AS anon_schema_usage,
  pg_catalog.has_schema_privilege('authenticated','k64f4b2_private','USAGE') AS authenticated_schema_usage,
  pg_catalog.has_schema_privilege('service_role','k64f4b2_private','USAGE') AS service_role_schema_usage;
