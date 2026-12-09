-- K64-F3.8 / DESIGN-ONLY identity/ACL delta / NOT A MIGRATION.
-- DO NOT SUBMIT TO SUPABASE SQL EDITOR OR USE AS A DEPLOYMENT SCRIPT.
-- Production denylist: jimcybsztnwfzrnvexsp, ldktrfgzzzmklhsnfrol
-- Isolated synthetic-only lab: crekxqasgshghjaltvyh
-- The actual existing F3.4 SQL is distributed separately and STILL NOT APPROVED.
-- All proposed statements below are COMMENTS, never executable DDL.
BEGIN;
DO $K64_F38_ALWAYS_ABORT$
BEGIN
  RAISE EXCEPTION 'K64_F38_NO_SQL_AUTHORIZATION_REVIEW_ONLY';
END;
$K64_F38_ALWAYS_ABORT$;

-- BLOCK 1: remove caller-controlled actor/session from the RPC API.
-- Candidate signature for future review (not valid deployment SQL here):
-- k64_append_contact(requested_tenant uuid, expected_revision bigint,
--   event_id uuid, source jsonb, payload jsonb)
-- Auth subject := auth.uid() FROM VERIFIED PostgREST JWT CONTEXT ONLY.
-- Session := verified JWT session_id claim, then CHECK current server-side session row.
-- Missing, invalid, expired, revoked, anonymous, cross-tenant sessions => REJECT.
-- DO NOT attempt to make direct SQL calls trusted by SETting request.jwt.claims.

-- BLOCK 2: narrow public entrypoint (exposure requires separate approval).
-- REVOKE EXECUTE on all new functions from PUBLIC and anon in same transaction.
-- GRANT EXECUTE only to authenticated for explicitly scoped reader/writer RPC;
-- actual viewer/editor rights checked from trusted membership storage on every call.
-- No direct GRANT SELECT/INSERT/UPDATE/DELETE to authenticated on private tables.
-- Dedicated NOLOGIN, NO BYPASSRLS function owner; must not own underlying tables.
-- FORCE RLS, object privileges, search_path, policy and role membership must be
-- checked in real PG catalogs after a separately authorized sandbox migration.

-- BLOCK 3: trusted transaction boundary.
-- VERIFIED JWT -> auth.uid / session_id -> acquire tenant transaction lock ->
-- check tenant active, feature gate, membership, current session, role, source;
-- only then read CAS revision & event hash, append once or reject.
-- revocation and append MUST acquire the SAME lock before trusted policy recheck.
-- An advisory lock is cooperative; all write paths and table permissions matter.
-- User-supplied user_metadata, app role strings, actor, created_by are never trusted.

-- BLOCK 4: administration is NOT exposed by the same public entrypoint.
-- No browser-usable admin RPC until independent operator authentication reviewed.
-- No permanent write to production erp_states, banking, payroll, invoices or PDF.
ROLLBACK;
