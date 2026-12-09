-- K64-F3.19 / REVIEW ONLY / NOT A MIGRATION / NEVER EXECUTE ON SUPABASE.
-- NO-GO: Isolated company_id + explicit contact:read/contact:append policy sketch.
-- K63 formal baseline: 197c1561f4c8f0c3f4e665a0908be3f4482bba71
-- K64-F3.16 isolated parent: d094a5aa7a48acafae36ab82a2d39a4ee343dd1a
-- Future test-only project ref: crekxqasgshghjaltvyh
-- DENYLIST: jimcybsztnwfzrnvexsp / ldktrfgzzzmklhsnfrol
-- SOURCE: SYN- identifiers only. NO production ERP reads, import, link or backup.
-- PostgreSQL SQL parsing does not prove runtime privileges or revocation semantics.
BEGIN;
DO $k64f319_always_abort$
BEGIN
  RAISE EXCEPTION 'K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION';
END;
$k64f319_always_abort$;
-- Everything below is UNREACHABLE if this entire document is run as a script.
-- Do not run individual statements. Separate authorization and a fresh reviewed
-- migration with project-bound runner would be required for future sandbox work.
CREATE SCHEMA k64f319_private;
REVOKE ALL ON SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;

-- Synthetic-only, isolated company ownership. No real company_id is imported.
CREATE TABLE k64f319_private.test_companies (
  company_id uuid PRIMARY KEY,
  synthetic_label text NOT NULL UNIQUE CHECK (synthetic_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_active boolean NOT NULL DEFAULT false,
  contact_feature_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE k64f319_private.test_company_members (
  company_id uuid NOT NULL REFERENCES k64f319_private.test_companies(company_id),
  user_id uuid NOT NULL,
  company_role text NOT NULL CHECK (company_role IN ('owner','admin','accounting','employee')),
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY(company_id,user_id)
);
CREATE TABLE k64f319_private.test_contact_grants (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  contact_read boolean NOT NULL DEFAULT false,
  contact_append boolean NOT NULL DEFAULT false,
  PRIMARY KEY(company_id,user_id),
  FOREIGN KEY(company_id,user_id)
    REFERENCES k64f319_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f319_private.test_sessions (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY(company_id,user_id,session_id),
  FOREIGN KEY(company_id,user_id)
    REFERENCES k64f319_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f319_private.test_sources (
  company_id uuid NOT NULL REFERENCES k64f319_private.test_companies(company_id),
  receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_eligible boolean NOT NULL DEFAULT false,
  PRIMARY KEY(company_id,receivable_id)
);
CREATE TABLE k64f319_private.contact_heads (
  company_id uuid PRIMARY KEY REFERENCES k64f319_private.test_companies(company_id),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE k64f319_private.contact_events (
  company_id uuid NOT NULL,
  event_id uuid NOT NULL,
  server_sequence bigint NOT NULL CHECK (server_sequence > 0),
  receivable_id text NOT NULL,
  memo text NOT NULL CHECK (char_length(memo) <= 2000),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  created_at_server timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY(company_id,event_id),
  UNIQUE(company_id,server_sequence),
  FOREIGN KEY(company_id,receivable_id)
    REFERENCES k64f319_private.test_sources(company_id,receivable_id)
);
-- Private tables: no direct grants, even for a signed-in user.
REVOKE ALL ON ALL TABLES IN SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;
ALTER TABLE k64f319_private.test_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_company_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_contact_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.contact_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.contact_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_companies FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_company_members FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_contact_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.test_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.contact_heads FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f319_private.contact_events FORCE ROW LEVEL SECURITY;

-- This REVIEW ONLY function sketches the full verified-postgrest + DB recheck.
-- It is not callable without a separately audited least-privilege role owner,
-- reviewed table SELECT policies, current session source and explicit grant.
-- No implicit elevation based on company role, receivables or browser metadata.
CREATE FUNCTION k64f319_private.assert_contact_access(
  p_company_id uuid, p_permission text
) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64f319_fn$
DECLARE
  v_user_id uuid;
  v_session_id uuid;
  v_claims jsonb;
  v_memberships integer;
BEGIN
  -- These helpers are meaningful only through a verified Supabase Auth request.
  -- Direct SQL connections can forge request GUCs; never expose arbitrary SQL.
  v_user_id := auth.uid();
  v_claims := auth.jwt();
  IF p_company_id IS NULL OR p_permission NOT IN ('contact:read','contact:append')
     OR v_user_id IS NULL OR v_claims IS NULL
     OR coalesce(v_claims->>'role','') <> 'authenticated'
     OR coalesce(v_claims->>'aal','') <> 'aal2'
     OR coalesce(v_claims->>'is_anonymous','false') = 'true'
     OR coalesce(v_claims->>'session_id','') = '' THEN
    RAISE EXCEPTION 'K64_F319_AUTH_REQUIRED';
  END IF;
  v_session_id := (v_claims->>'session_id')::uuid;
  -- Same company lock must also guard *every* approved session/grant/revocation
  -- operation. These admin operations do not exist in this review-only draft.
  PERFORM pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('k64f319:' || p_company_id::text, 0));
  SELECT count(*) INTO v_memberships
    FROM k64f319_private.test_company_members m
   WHERE m.user_id = v_user_id AND m.is_active AND m.revoked_at IS NULL;
  IF v_memberships <> 1 THEN
    RAISE EXCEPTION 'K64_F319_MEMBERSHIP_AMBIGUOUS_OR_INACTIVE';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM k64f319_private.test_companies c
    JOIN k64f319_private.test_company_members m ON m.company_id=c.company_id
    JOIN k64f319_private.test_sessions s ON s.company_id=m.company_id AND s.user_id=m.user_id
    JOIN k64f319_private.test_contact_grants g ON g.company_id=m.company_id AND g.user_id=m.user_id
    WHERE c.company_id=p_company_id AND c.is_active AND c.contact_feature_enabled
      AND m.user_id=v_user_id AND m.is_active AND m.revoked_at IS NULL
      AND m.company_role IN ('owner','admin','accounting')
      AND s.session_id=v_session_id AND s.is_active AND s.revoked_at IS NULL
      AND ((p_permission='contact:read' AND g.contact_read)
        OR (p_permission='contact:append' AND g.contact_append))
  ) THEN
    RAISE EXCEPTION 'K64_F319_CONTACT_ACCESS_DENIED';
  END IF;
  RETURN v_user_id;
END;
$k64f319_fn$;

-- RPC shapes remain unexposed, denied and unimplemented until a separately
-- authorized sandbox test confirms real Supabase Auth, RLS, SQL permissions,
-- session revocation, CAS, and append-only history. No data writer here.
CREATE FUNCTION k64f319_private.append_contact(
  p_company_id uuid, p_event_id uuid, p_expected_revision bigint,
  p_receivable_id text, p_memo text
) RETURNS bigint
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64f319_fn$
BEGIN
  RAISE EXCEPTION 'K64_F319_APPEND_RPC_NOT_ENABLED';
END;
$k64f319_fn$;
CREATE FUNCTION k64f319_private.list_contacts(p_company_id uuid)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64f319_fn$
BEGIN
  RAISE EXCEPTION 'K64_F319_READ_RPC_NOT_ENABLED';
END;
$k64f319_fn$;

-- Session revocation MUST be serialized with append/list under the same lock,
-- served only by a separately verified administrator. Deliberately no grant.
CREATE FUNCTION k64f319_private.revoke_test_session(
  p_company_id uuid, p_user_id uuid, p_session_id uuid
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64f319_fn$
BEGIN
  RAISE EXCEPTION 'K64_F319_ADMIN_REVOKE_NOT_ENABLED';
END;
$k64f319_fn$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;
-- No GRANT EXECUTE on the private functions to any login/API user.
-- No public RPC and no real Auth users/fixtures are created.
-- Actual effective ACL, function ownership, service_role behavior and RLS
-- must be assessed through separately authorized tests in the isolated DB.
ROLLBACK;
