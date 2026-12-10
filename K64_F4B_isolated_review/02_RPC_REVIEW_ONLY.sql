-- KU SHE ERP / K64-F4B / STANDALONE SANDBOX REVIEW ONLY
-- NOT A MIGRATION. DO NOT EXECUTE IN ANY SUPABASE PROJECT.
-- Future target ONLY: crekxqasgshghjaltvyh (kushe-k64-isolated-lab)
-- ABSOLUTELY FORBIDDEN: jimcybsztnwfzrnvexsp (production), ldktrfgzzzmklhsnfrol (old lab).
-- The SQL itself cannot prove project_id; the eventual runner MUST bind/check it externally.
-- Do not remove the exception or execute any following fragments independently.
BEGIN;
DO $k64_f4b_absolute_stop$
BEGIN
  RAISE EXCEPTION 'K64_F4B_NO_SQL_EXECUTION_AUTHORIZED';
END;
$k64_f4b_absolute_stop$;
-- UNREACHABLE REVIEW SKETCH FROM THIS POINT ON.
-- API contract: company_id + authenticated user/session verified by trusted
-- Supabase PostgREST request, never by the client's actor_uid parameter.
-- These are deliberately DENIED stubs: AUTH/RLS/CAS NOT IMPLEMENTED.
-- Any future implementation needs owner-role and effective ACL verification.
CREATE FUNCTION k64f4b_private.append_contact(
  p_company_id uuid, p_event_id uuid, p_expected_revision bigint,
  p_receivable_id text, p_memo text
) RETURNS TABLE (sequence_no bigint, revision bigint, replayed boolean)
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64_f4b_rpc$
BEGIN
  RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED';
END;
$k64_f4b_rpc$;
CREATE FUNCTION k64f4b_private.list_contacts(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64_f4b_rpc$
BEGIN
  RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED';
END;
$k64_f4b_rpc$;
CREATE FUNCTION k64f4b_private.revoke_test_session(
  p_company_id uuid, p_user_id uuid, p_session_id uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64_f4b_rpc$
BEGIN
  RAISE EXCEPTION 'K64_F4B_RPC_NOT_AUTHORIZED';
END;
$k64_f4b_rpc$;
-- PostgreSQL's default for new functions can include EXECUTE for PUBLIC.
-- Never expose these stubs; deny all API roles and the PUBLIC pseudo-role.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f4b_private
  FROM PUBLIC, anon, authenticated, service_role;
-- No GRANT EXECUTE and no public schema RPC; exposed schema must not include
-- k64f4b_private. Test roles must not inherit a privileged role.
-- TODO before live F4C: verified JWT and auth.sessions linkage, real membership
-- recheck, separate read/append grant, same-company lock, CAS/idempotency and
-- append-only enforcement, owner permissions, real runtime checks.
ROLLBACK;
