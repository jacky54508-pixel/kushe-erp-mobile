-- K64-F4B.2: metadata SELECT ONLY; NOT AN AUTHORIZATION TO EXECUTE.
-- Only future authorized target: crekxqasgshghjaltvyh (kushe-k64-isolated-lab).
-- Never query production jimcybsztnwfzrnvexsp or old lab ldktrfgzzzmklhsnfrol.
-- External connector project_id check is MANDATORY: SQL cannot prove its project.
SELECT
  pg_catalog.current_database() AS database_name,
  current_user AS execution_role,
  pg_catalog.current_setting('server_version_num') AS pg_version_num,
  (SELECT COUNT(*) FROM pg_catalog.pg_namespace
   WHERE nspname IN ('k64f4b2_private','k64f4b_private','k64f319_private','k64_private')) AS preexisting_k64_schemas,
  (SELECT COUNT(*) FROM pg_catalog.pg_roles WHERE rolname LIKE 'k64%') AS preexisting_k64_roles;
