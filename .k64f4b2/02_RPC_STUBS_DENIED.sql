-- K64-F4B.2 / EXECUTABLE DENIED RPC STUBS CANDIDATE / NOT AUTHORIZED TO RUN.
-- Only possible future target crekxqasgshghjaltvyh. No direct SQL can verify project ID.
-- DENY production jimcybsztnwfzrnvexsp and old lab ldktrfgzzzmklhsnfrol.
-- Must be run only AFTER separately authorized successful 01 phase.
-- No public schema functions, no API grants, no working RPC, no Supabase Auth changes.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
DO $k64_f4b2_gate$
BEGIN
 IF current_user <> 'postgres' OR
    pg_catalog.to_regnamespace('k64f4b2_private') IS NULL OR
    (SELECT count(*) FROM pg_catalog.pg_class c
     JOIN pg_catalog.pg_namespace n ON n.oid=c.relnamespace
     WHERE n.nspname='k64f4b2_private' AND c.relkind='r') <> 7 THEN
   RAISE EXCEPTION 'K64_F4B2_STUB_PRECONDITION_FAILED';
 END IF;
END;
$k64_f4b2_gate$;
CREATE FUNCTION k64f4b2_private.append_contact(
 p_company_id uuid, p_event_id uuid, p_expected_revision bigint,
 p_receivable_id text, p_memo text
) RETURNS TABLE(sequence_no bigint, revision bigint, replayed boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64f4b2_body$
BEGIN
 RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED';
END;
$k64f4b2_body$;
CREATE FUNCTION k64f4b2_private.list_contacts(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64f4b2_body$
BEGIN
 RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED';
END;
$k64f4b2_body$;
CREATE FUNCTION k64f4b2_private.revoke_test_session(
 p_company_id uuid, p_user_id uuid, p_session_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64f4b2_body$
BEGIN
 RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED';
END;
$k64f4b2_body$;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;
COMMIT;
