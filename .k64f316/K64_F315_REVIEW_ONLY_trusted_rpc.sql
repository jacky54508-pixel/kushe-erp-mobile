-- K64-F3.15 - REVIEW ONLY, NEVER A MIGRATION OR EXECUTABLE APPROVAL.
-- Target for future separately authorized tests ONLY: kushe-k64-isolated-lab
-- Allowed sandbox project reference: crekxqasgshghjaltvyh
-- Production/old lab DENYLIST: jimcybsztnwfzrnvexsp, ldktrfgzzzmklhsnfrol
-- Based on immutable K63 main 197c1561f4c8f0c3f4e665a0908be3f4482bba71
-- Parent candidate: K64-F3.14 commit 1c09f3ed1317a8c2a66ebc225be2c367016c6174
-- This is a design delta, NOT a verified migration. NO SQL AUTHORIZATION.
-- PRECONDITION: future security review MUST confirm the project, owner roles,
--   FORCE RLS, revocation semantics, public API exposure, API JWT verification,
--   function privileges, public-schema CREATE restrictions and all safe rollback.
-- IMPORTANT: auth.uid() and auth.jwt() are TRUSTED ONLY after a VERIFIED
--   PostgREST/Supabase Auth JWT request. Direct SQL sessions can forge GUC claims.
--   Never allow arbitrary SQL execution through the browser/API.
-- ADMIN operations are NOT exposed here. No fixture creation/cleanup occurs.
BEGIN;
DO $k64_f315_always_abort$
BEGIN
  RAISE EXCEPTION 'K64_F315_REVIEW_ONLY_NO_SQL_AUTHORIZATION';
END;
$k64_f315_always_abort$;
-- All following statements are UNREACHABLE when this file is executed in full.
-- Never delete the blocker or ROLLBACK without separate review/authorization.

-- Bootstrap-only hypothetical role, no login, no bypass RLS. Grant membership
-- and public-schema CREATE privileges for ALTER OWNER only after independent
-- per-project security review; do not run this file as a script.
CREATE ROLE k64_f315_bridge_owner NOLOGIN NOINHERIT NOSUPERUSER
  NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- Deliberately no session/actor/created_by argument from the caller.
-- The user may request a tenant ID; server-side membership still decides access.
CREATE FUNCTION public.k64_f315_append_contact(
  p_owner_user_id uuid,
  p_expected_revision bigint,
  p_event_id uuid,
  p_source jsonb,
  p_payload jsonb
) RETURNS TABLE(server_sequence bigint, revision bigint, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64_body$
DECLARE
  v_actor_uid uuid;
  v_session_id uuid;
  v_jwt jsonb;
BEGIN
  v_jwt := auth.jwt();
  v_actor_uid := auth.uid();
  IF v_actor_uid IS NULL OR v_jwt IS NULL
     OR coalesce(v_jwt->>'role','') <> 'authenticated'
     OR coalesce(v_jwt->>'is_anonymous','false') = 'true'
     OR coalesce(v_jwt->>'session_id','') = '' THEN
    RAISE EXCEPTION 'K64_F315_AUTH_REQUIRED';
  END IF;
  -- Malformed UUID fails closed (error). JWT is presumed verified by PostgREST.
  v_session_id := (v_jwt->>'session_id')::uuid;
  -- Private append_contact is still responsible for tenant lock and CURRENT
  -- membership/session/gate/source and expected_revision checks within DB.
  RETURN QUERY SELECT x.server_sequence, x.revision, x.replayed
    FROM k64_private.append_contact(
       p_owner_user_id, v_actor_uid, v_session_id,
       p_expected_revision, p_event_id, p_source, p_payload
    ) AS x;
END;
$k64_body$;

-- Read response is limited to fields returned by the private list_contacts;
-- never expose canonical_request, payload_hash or entire ERP snapshots.
CREATE FUNCTION public.k64_f315_list_contacts(
  p_owner_user_id uuid
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64_body$
DECLARE
  v_actor_uid uuid;
  v_session_id uuid;
  v_jwt jsonb;
  v_result jsonb;
BEGIN
  v_jwt := auth.jwt();
  v_actor_uid := auth.uid();
  IF v_actor_uid IS NULL OR v_jwt IS NULL
     OR coalesce(v_jwt->>'role','') <> 'authenticated'
     OR coalesce(v_jwt->>'is_anonymous','false') = 'true'
     OR coalesce(v_jwt->>'session_id','') = '' THEN
    RAISE EXCEPTION 'K64_F315_AUTH_REQUIRED';
  END IF;
  v_session_id := (v_jwt->>'session_id')::uuid;
  SELECT coalesce(jsonb_agg(to_jsonb(x) ORDER BY x.server_sequence),'[]'::jsonb)
    INTO v_result
    FROM k64_private.list_contacts(p_owner_user_id,v_actor_uid,v_session_id) AS x;
  RETURN v_result;
END;
$k64_body$;

-- PostgreSQL grants EXECUTE to PUBLIC on a new function by default.
-- These REVOKEs must commit atomically with CREATE FUNCTION and ownership setup.
REVOKE ALL ON FUNCTION public.k64_f315_append_contact(uuid,bigint,uuid,jsonb,jsonb)
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON FUNCTION public.k64_f315_list_contacts(uuid)
  FROM PUBLIC, anon, authenticated, service_role;

-- Only restricted nonlogin bridge owner may call existing private RPCs;
-- authenticated cannot call them directly, even if private schema is exposed.
GRANT USAGE ON SCHEMA k64_private TO k64_f315_bridge_owner;
GRANT EXECUTE ON FUNCTION k64_private.append_contact(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb)
  TO k64_f315_bridge_owner;
GRANT EXECUTE ON FUNCTION k64_private.list_contacts(uuid,uuid,uuid)
  TO k64_f315_bridge_owner;

-- OWNER transition requires independently approved bootstrap privileges;
-- roles must NOT own the underlying tenant/membership/contact tables.
ALTER FUNCTION public.k64_f315_append_contact(uuid,bigint,uuid,jsonb,jsonb)
  OWNER TO k64_f315_bridge_owner;
ALTER FUNCTION public.k64_f315_list_contacts(uuid)
  OWNER TO k64_f315_bridge_owner;

-- Only after checking pg_proc, pg_roles, pg_auth_members, pg_policies,
-- pg_namespace, pg_default_acl and ALL real effective privileges:
GRANT EXECUTE ON FUNCTION public.k64_f315_append_contact(uuid,bigint,uuid,jsonb,jsonb)
  TO authenticated;
GRANT EXECUTE ON FUNCTION public.k64_f315_list_contacts(uuid)
  TO authenticated;

-- NO public admin grant. No direct GRANT on tables to authenticated or anon.
-- Feature gates on test_tenants/test_feature_gates must remain disabled by default.
-- Must also prove nobody can bypass lock/revocation via alternate writer path,
-- role inheritance, service_role, default grants, table-owner RLS bypass.
-- No permissions or data writes to formal ERP, erp_states, banking or payroll.
ROLLBACK;
