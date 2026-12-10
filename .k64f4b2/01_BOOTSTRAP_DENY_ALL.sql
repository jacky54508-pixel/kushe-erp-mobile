-- K64-F4B.2 / EXECUTABLE CANDIDATE ONLY / NOT AUTHORIZED FOR EXECUTION.
-- The *only* future authorized target could be crekxqasgshghjaltvyh.
-- HARD DENYLIST: jimcybsztnwfzrnvexsp (formal); ldktrfgzzzmklhsnfrol (old lab).
-- DO NOT REMOVE SOURCE IMMUTABILITY / EXTERNAL PROJECT-ID PRECHECK.
-- A Postgres SQL file cannot validate the Supabase project_id by itself.
-- Run ONLY after separate precise approval, fresh catalog preflight, and exact SHA check.
-- No production ERP, auth, public, storage, realtime, or business data read or written.
-- This phase creates a private deny-all sandbox, not a working contact feature.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
DO $k64_preflight$
BEGIN
  IF current_user <> 'postgres' OR
     pg_catalog.current_setting('server_version_num')::integer < 170000 THEN
    RAISE EXCEPTION 'K64_F4B2_EXPECTED_PG17_SANDBOX_ADMIN';
  END IF;
  IF EXISTS (SELECT 1 FROM pg_catalog.pg_namespace
             WHERE nspname IN ('k64f4b2_private','k64f4b_private','k64f319_private','k64_private'))
      OR EXISTS (SELECT 1 FROM pg_catalog.pg_roles WHERE rolname LIKE 'k64%') THEN
    RAISE EXCEPTION 'K64_F4B2_NONEMPTY_K64_BASELINE_STOP';
  END IF;
END;
$k64_preflight$;
CREATE SCHEMA k64f4b2_private;
REVOKE ALL ON SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;
COMMENT ON SCHEMA k64f4b2_private IS 'K64-F4B2 synthetic-only deny-all isolated sandbox; NOT production ERP';

CREATE TABLE k64f4b2_private.test_companies (
 company_id uuid PRIMARY KEY,
 synthetic_label text NOT NULL UNIQUE CHECK (synthetic_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
 is_active boolean NOT NULL DEFAULT false,
 contact_feature_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE k64f4b2_private.test_company_members (
 company_id uuid NOT NULL REFERENCES k64f4b2_private.test_companies(company_id),
 user_id uuid NOT NULL,
 company_role text NOT NULL CHECK (company_role IN ('owner','admin','accounting','employee')),
 is_active boolean NOT NULL DEFAULT false,
 revoked_at timestamptz,
 PRIMARY KEY(company_id,user_id)
);
CREATE TABLE k64f4b2_private.test_contact_grants (
 company_id uuid NOT NULL,
 user_id uuid NOT NULL,
 contact_read boolean NOT NULL DEFAULT false,
 contact_append boolean NOT NULL DEFAULT false,
 PRIMARY KEY(company_id,user_id),
 FOREIGN KEY(company_id,user_id) REFERENCES k64f4b2_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f4b2_private.test_sessions (
 company_id uuid NOT NULL,
 user_id uuid NOT NULL,
 session_id uuid NOT NULL,
 synthetic_device_label text NOT NULL CHECK (synthetic_device_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
 is_active boolean NOT NULL DEFAULT false,
 revoked_at timestamptz,
 PRIMARY KEY(company_id,user_id,session_id),
 FOREIGN KEY(company_id,user_id) REFERENCES k64f4b2_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f4b2_private.test_sources (
 company_id uuid NOT NULL REFERENCES k64f4b2_private.test_companies(company_id),
 receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
 is_eligible boolean NOT NULL DEFAULT false,
 PRIMARY KEY(company_id,receivable_id)
);
CREATE TABLE k64f4b2_private.contact_heads (
 company_id uuid PRIMARY KEY REFERENCES k64f4b2_private.test_companies(company_id),
 revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE k64f4b2_private.contact_events (
 company_id uuid NOT NULL,
 event_id uuid NOT NULL,
 sequence_no bigint NOT NULL CHECK (sequence_no > 0),
 receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
 memo text NOT NULL CHECK (char_length(memo) BETWEEN 1 AND 2000),
 request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
 created_by uuid NOT NULL,
 created_at_server timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
 PRIMARY KEY (company_id,event_id),
 UNIQUE (company_id,sequence_no),
 FOREIGN KEY (company_id,receivable_id) REFERENCES k64f4b2_private.test_sources(company_id,receivable_id)
);
CREATE INDEX k64f4b2_contact_events_company_sequence_idx
  ON k64f4b2_private.contact_events(company_id,sequence_no DESC);

REVOKE ALL ON ALL TABLES IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;

ALTER TABLE k64f4b2_private.test_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_company_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_contact_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.contact_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.contact_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_companies FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_company_members FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_contact_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.test_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.contact_heads FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b2_private.contact_events FORCE ROW LEVEL SECURITY;

-- RESTRICTIVE policies alone never authorize anyone and override later permissive rules.
-- BYPASSRLS (including postgres/service_role) is a separate trust boundary.
CREATE POLICY k64f4b2_deny_companies ON k64f4b2_private.test_companies
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_members ON k64f4b2_private.test_company_members
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_grants ON k64f4b2_private.test_contact_grants
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_sessions ON k64f4b2_private.test_sessions
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_sources ON k64f4b2_private.test_sources
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_heads ON k64f4b2_private.contact_heads
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b2_deny_events ON k64f4b2_private.contact_events
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- Extra append-only guarantee for non-privileged future callers; table owner
-- or privileged DDL can still drop triggers and is out of the trust model.
CREATE FUNCTION k64f4b2_private.reject_event_mutation()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64f4b2_trigger$
BEGIN
 RAISE EXCEPTION 'K64_F4B2_APPEND_ONLY';
END;
$k64f4b2_trigger$;
REVOKE ALL ON FUNCTION k64f4b2_private.reject_event_mutation() FROM PUBLIC, anon, authenticated, service_role;
CREATE TRIGGER k64f4b2_never_modify_events
 BEFORE UPDATE OR DELETE ON k64f4b2_private.contact_events
 FOR EACH ROW EXECUTE FUNCTION k64f4b2_private.reject_event_mutation();
COMMIT;
