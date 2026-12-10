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
-- Atomic sandbox schema sketch; all objects scoped to one unique private schema.
-- Does NOT touch auth, public, storage, realtime, erp_states, company_members or any real ERP table.
CREATE SCHEMA k64f4b_private;
REVOKE ALL ON SCHEMA k64f4b_private FROM PUBLIC, anon, authenticated, service_role;

CREATE TABLE k64f4b_private.test_companies (
  company_id uuid PRIMARY KEY,
  synthetic_label text NOT NULL UNIQUE CHECK (synthetic_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_active boolean NOT NULL DEFAULT false,
  contact_feature_enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE k64f4b_private.test_company_members (
  company_id uuid NOT NULL REFERENCES k64f4b_private.test_companies(company_id),
  user_id uuid NOT NULL,
  company_role text NOT NULL CHECK (company_role IN ('owner','admin','accounting','employee')),
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY (company_id,user_id)
);
CREATE TABLE k64f4b_private.test_contact_grants (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  contact_read boolean NOT NULL DEFAULT false,
  contact_append boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id,user_id),
  FOREIGN KEY (company_id,user_id)
    REFERENCES k64f4b_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f4b_private.test_sessions (
  company_id uuid NOT NULL,
  user_id uuid NOT NULL,
  session_id uuid NOT NULL,
  synthetic_device_label text NOT NULL CHECK (synthetic_device_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY (company_id,user_id,session_id),
  FOREIGN KEY (company_id,user_id)
    REFERENCES k64f4b_private.test_company_members(company_id,user_id)
);
CREATE TABLE k64f4b_private.test_sources (
  company_id uuid NOT NULL REFERENCES k64f4b_private.test_companies(company_id),
  receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_eligible boolean NOT NULL DEFAULT false,
  PRIMARY KEY (company_id,receivable_id)
);
CREATE TABLE k64f4b_private.contact_heads (
  company_id uuid PRIMARY KEY REFERENCES k64f4b_private.test_companies(company_id),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE k64f4b_private.contact_events (
  company_id uuid NOT NULL,
  event_id uuid NOT NULL,
  sequence_no bigint NOT NULL CHECK (sequence_no > 0),
  receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  memo text NOT NULL CHECK (char_length(memo) <= 2000),
  request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid NOT NULL,
  created_at_server timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY (company_id,event_id),
  UNIQUE (company_id,sequence_no),
  FOREIGN KEY (company_id,receivable_id)
    REFERENCES k64f4b_private.test_sources(company_id,receivable_id)
);
CREATE INDEX contact_events_company_sequence_idx
  ON k64f4b_private.contact_events (company_id,sequence_no DESC);

-- No API role receives any table privilege. SECURITY DEFINER owners and role
-- memberships are NOT provisioned by this review file.
REVOKE ALL ON ALL TABLES IN SCHEMA k64f4b_private
  FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA k64f4b_private
  FROM PUBLIC, anon, authenticated, service_role;

-- Explicit defense in depth; no policy grants access to any login/API role.
ALTER TABLE k64f4b_private.test_companies ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_company_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_contact_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.contact_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.contact_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_companies FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_company_members FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_contact_grants FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.test_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.contact_heads FORCE ROW LEVEL SECURITY;
ALTER TABLE k64f4b_private.contact_events FORCE ROW LEVEL SECURITY;

-- No policy can elevate access. These policies are explicitly restrictive
-- even if a later administrator accidentally grants DML privileges.
CREATE POLICY k64f4b_deny_companies ON k64f4b_private.test_companies
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_members ON k64f4b_private.test_company_members
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_grants ON k64f4b_private.test_contact_grants
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_sessions ON k64f4b_private.test_sessions
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_sources ON k64f4b_private.test_sources
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_heads ON k64f4b_private.contact_heads
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);
CREATE POLICY k64f4b_deny_events ON k64f4b_private.contact_events
 AS RESTRICTIVE FOR ALL TO PUBLIC USING (false) WITH CHECK (false);

-- After future dedicated review: real test flows need separate limited roles,
-- an authenticated API ingress and explicit policies; this script offers NONE.
-- Builtin PostgreSQL owners/BYPASSRLS still require catalogue verification.
ROLLBACK;
