-- KU SHE ERP / K64-F3.4 / REVIEW-ONLY POSTGRESQL 17 CANDIDATE
-- NOT A MIGRATION. NOT AUTHORIZED FOR EXECUTION. NEVER USE IN SUPABASE SQL EDITOR.
-- Production denylist: jimcybsztnwfzrnvexsp ; ldktrfgzzzmklhsnfrol
-- Only future separately authorized synthetic sandbox: crekxqasgshghjaltvyh
-- Based on K63 main 197c1561f4c8f0c3f4e665a0908be3f4482bba71
-- PR #157 / #158 design basis only. These drafts remain unmerged.
-- PostgreSQL grammar and PL/pgSQL semantic validation are NOT certified.
-- Important: Even after a future review, extract/rewrite from this document into
-- a separately authorized script with pinned digest and target-bound runner.

BEGIN;
DO $K64_F34_ALWAYS_STOP$
BEGIN
  RAISE EXCEPTION 'K64_F34_REVIEW_ONLY_NO_SQL_AUTHORIZATION';
END;
$K64_F34_ALWAYS_STOP$;
-- Every following statement is intentionally unreachable in this transaction.
-- Without removing the exception and replacing the terminating ROLLBACK,
-- submitting this whole file must not commit changes.

CREATE SCHEMA k64_private;
REVOKE ALL ON SCHEMA k64_private FROM PUBLIC, anon, authenticated, service_role;

-- Dedicated nonlogin roles. A future bootstrap administrator must audit role
-- ownership, memberships, BYPASSRLS, and CREATE privilege before any execution.
CREATE ROLE k64_f34_reader_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE k64_f34_writer_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE k64_f34_admin_owner NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE k64_f34_reader_api NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE k64_f34_writer_api NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
CREATE ROLE k64_f34_admin_api NOLOGIN NOINHERIT NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;

-- No LOGIN/connection credentials or role memberships are created here.
-- A future trusted test backend must establish VERIFIED actor/session/tenant
-- and route admin controls through a SEPARATE management connection, with
-- no generic SQL endpoint. DB arguments are not independently JWT-verified.

CREATE TABLE k64_private.test_tenants (
  owner_user_id uuid PRIMARY KEY,
  synthetic_label text NOT NULL UNIQUE CHECK (synthetic_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_active boolean NOT NULL DEFAULT false
);
CREATE TABLE k64_private.test_memberships (
  owner_user_id uuid NOT NULL REFERENCES k64_private.test_tenants(owner_user_id),
  actor_uid uuid NOT NULL,
  role_name text NOT NULL CHECK (role_name IN ('viewer','editor')),
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY (owner_user_id, actor_uid)
);
CREATE TABLE k64_private.test_sessions (
  owner_user_id uuid NOT NULL,
  actor_uid uuid NOT NULL,
  session_id uuid NOT NULL,
  device_label text NOT NULL CHECK (device_label ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  is_active boolean NOT NULL DEFAULT false,
  revoked_at timestamptz,
  PRIMARY KEY (owner_user_id, actor_uid, session_id),
  FOREIGN KEY (owner_user_id, actor_uid)
    REFERENCES k64_private.test_memberships(owner_user_id, actor_uid)
);
CREATE TABLE k64_private.test_sources (
  owner_user_id uuid NOT NULL REFERENCES k64_private.test_tenants(owner_user_id),
  receivable_id text NOT NULL CHECK (receivable_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  billing_id text NOT NULL CHECK (billing_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  customer_id text NOT NULL CHECK (customer_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  project_id text NOT NULL CHECK (project_id ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  source_no text NOT NULL CHECK (source_no ~ '^SYN-[A-Z0-9_-]{3,120}$'),
  source_status text NOT NULL CHECK (source_status IN ('unpaid','partial','withdrawn','ambiguous','paid')),
  PRIMARY KEY(owner_user_id,receivable_id,billing_id,customer_id,project_id,source_no),
  UNIQUE(owner_user_id,receivable_id)
);
CREATE TABLE k64_private.test_feature_gates (
  owner_user_id uuid PRIMARY KEY REFERENCES k64_private.test_tenants(owner_user_id),
  enabled boolean NOT NULL DEFAULT false
);
CREATE TABLE k64_private.contact_heads (
  owner_user_id uuid PRIMARY KEY REFERENCES k64_private.test_tenants(owner_user_id),
  revision bigint NOT NULL DEFAULT 0 CHECK (revision >= 0)
);
CREATE TABLE k64_private.contact_events (
  owner_user_id uuid NOT NULL,
  event_id uuid NOT NULL,
  server_sequence bigint NOT NULL CHECK (server_sequence > 0),
  receivable_id text NOT NULL,
  billing_id text NOT NULL,
  customer_id text NOT NULL,
  project_id text NOT NULL,
  source_no text NOT NULL,
  occurred_at timestamptz NOT NULL,
  channel text NOT NULL CHECK (channel IN ('phone','email','message','onsite','other')),
  outcome text NOT NULL CHECK (outcome IN ('promised','answered','no_answer','disputed','follow_up')),
  contact_person text NOT NULL CHECK (char_length(contact_person) BETWEEN 1 AND 120),
  memo text NOT NULL DEFAULT '' CHECK (char_length(memo) <= 2000),
  promise_date date,
  next_follow_up_date date,
  payload_hash text NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  canonical_request jsonb NOT NULL,
  created_by uuid NOT NULL,
  created_at_server timestamptz NOT NULL DEFAULT pg_catalog.clock_timestamp(),
  PRIMARY KEY(owner_user_id,event_id),
  UNIQUE(owner_user_id,server_sequence),
  FOREIGN KEY(owner_user_id,receivable_id,billing_id,customer_id,project_id,source_no)
    REFERENCES k64_private.test_sources
      (owner_user_id,receivable_id,billing_id,customer_id,project_id,source_no)
);
CREATE INDEX contact_events_owner_sequence_idx
 ON k64_private.contact_events(owner_user_id,server_sequence DESC);

-- No test accounts, Auth users, tenants, sources, gate activation or events
-- are inserted. Fixture creation requires a separate authorization.

ALTER TABLE k64_private.test_tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_feature_gates ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.contact_heads ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.contact_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_tenants FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_sessions FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_sources FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.test_feature_gates FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.contact_heads FORCE ROW LEVEL SECURITY;
ALTER TABLE k64_private.contact_events FORCE ROW LEVEL SECURITY;

REVOKE ALL ON ALL TABLES IN SCHEMA k64_private FROM PUBLIC, anon, authenticated, service_role;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA k64_private FROM PUBLIC, anon, authenticated, service_role;
GRANT USAGE ON SCHEMA k64_private TO
  k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner,
  k64_f34_reader_api,k64_f34_writer_api,k64_f34_admin_api;

GRANT SELECT ON k64_private.test_tenants,k64_private.test_memberships,
  k64_private.test_sessions,k64_private.test_feature_gates,
  k64_private.contact_events TO k64_f34_reader_owner;
GRANT SELECT ON k64_private.test_tenants,k64_private.test_memberships,
  k64_private.test_sessions,k64_private.test_sources,
  k64_private.test_feature_gates,k64_private.contact_heads,
  k64_private.contact_events TO k64_f34_writer_owner;
GRANT INSERT,UPDATE ON k64_private.contact_heads TO k64_f34_writer_owner;
GRANT INSERT ON k64_private.contact_events TO k64_f34_writer_owner;
GRANT SELECT ON k64_private.test_tenants,k64_private.test_memberships,
  k64_private.test_sessions,k64_private.test_sources,
  k64_private.test_feature_gates TO k64_f34_admin_owner;
GRANT UPDATE ON k64_private.test_tenants,k64_private.test_memberships,
  k64_private.test_sessions,k64_private.test_sources,
  k64_private.test_feature_gates TO k64_f34_admin_owner;
-- API roles have no table grants; their EXECUTE grants are enumerated below.

-- Defense in depth: tenant RLS scope is set only inside reviewed definer RPCs.
-- Custom GUC is NOT cryptographically trusted; underlying authorization always
-- requires a backend-verified actor and a DB membership/session recheck.
-- Direct DB credential compromise remains outside this SQL's trust guarantee.
CREATE POLICY k64_tenant_reader ON k64_private.test_tenants
 FOR SELECT TO k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_tenant_admin_update ON k64_private.test_tenants
 FOR UPDATE TO k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_memberships_reader ON k64_private.test_memberships
 FOR SELECT TO k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_memberships_admin_update ON k64_private.test_memberships
 FOR UPDATE TO k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_sessions_reader ON k64_private.test_sessions
 FOR SELECT TO k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_sessions_admin_update ON k64_private.test_sessions
 FOR UPDATE TO k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_sources_writer_read ON k64_private.test_sources
 FOR SELECT TO k64_f34_writer_owner,k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_sources_admin_update ON k64_private.test_sources
 FOR UPDATE TO k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_gate_read ON k64_private.test_feature_gates
 FOR SELECT TO k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_gate_admin_update ON k64_private.test_feature_gates
 FOR UPDATE TO k64_f34_admin_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_head_writer_read ON k64_private.contact_heads
 FOR SELECT TO k64_f34_writer_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_head_writer_insert ON k64_private.contact_heads
 FOR INSERT TO k64_f34_writer_owner
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_head_writer_update ON k64_private.contact_heads
 FOR UPDATE TO k64_f34_writer_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid)
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);

CREATE POLICY k64_events_read ON k64_private.contact_events
 FOR SELECT TO k64_f34_reader_owner,k64_f34_writer_owner
 USING (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
CREATE POLICY k64_events_writer_insert ON k64_private.contact_events
 FOR INSERT TO k64_f34_writer_owner
 WITH CHECK (owner_user_id = NULLIF(pg_catalog.current_setting('k64.f34_owner_id',true),'')::uuid);
-- NO UPDATE OR DELETE POLICY on contact_events. NO UPDATE/DELETE ACL.

CREATE FUNCTION k64_private.reject_contact_event_mutation()
 RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $k64_body$
BEGIN
  RAISE EXCEPTION 'K64_APPEND_ONLY_EVENTS';
END;
$k64_body$;
CREATE TRIGGER k64_events_never_mutate
 BEFORE UPDATE OR DELETE ON k64_private.contact_events
 FOR EACH ROW EXECUTE FUNCTION k64_private.reject_contact_event_mutation();

-- RPC uses backend-verified actor/session, NEVER browser-selected values.
-- PostgreSQL itself does not verify JWT when a backend calls a direct DB RPC.
-- ALL operations must use same per-tenant pg_advisory_xact_lock key.
-- Hash collision would conservatively over-serialize, not grant access.
CREATE FUNCTION k64_private.append_contact(
  p_owner_user_id uuid,p_actor_uid uuid,p_session_id uuid,
  p_expected_revision bigint,p_event_id uuid,p_source jsonb,p_payload jsonb
) RETURNS TABLE(server_sequence bigint, revision bigint, replayed boolean)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64_body$
DECLARE
 v_old_revision bigint;
 v_existing k64_private.contact_events%ROWTYPE;
 v_request jsonb;
 v_hash text;
 v_occurred timestamptz;
 v_promise date;
 v_followup date;
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL OR p_actor_uid IS NULL OR p_session_id IS NULL OR
    p_expected_revision IS NULL OR p_expected_revision < 0 OR p_event_id IS NULL THEN
   RAISE EXCEPTION 'K64_INVALID_IDENTITY_OR_REVISION';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:' || p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 IF NOT EXISTS (SELECT 1 FROM k64_private.test_tenants t WHERE t.owner_user_id=p_owner_user_id AND t.is_active) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_feature_gates g WHERE g.owner_user_id=p_owner_user_id AND g.enabled) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_memberships m WHERE m.owner_user_id=p_owner_user_id
                AND m.actor_uid=p_actor_uid AND m.role_name='editor' AND m.is_active AND m.revoked_at IS NULL) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_sessions s WHERE s.owner_user_id=p_owner_user_id
                AND s.actor_uid=p_actor_uid AND s.session_id=p_session_id AND s.is_active AND s.revoked_at IS NULL) THEN
   RAISE EXCEPTION 'K64_EDITOR_SESSION_OR_GATE_FORBIDDEN';
 END IF;
 IF p_source IS NULL OR pg_catalog.jsonb_typeof(p_source)<>'object' OR
    (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_source))<>5 OR
    NOT (p_source ?& ARRAY['receivable_id','billing_id','customer_id','project_id','source_no']) OR
    EXISTS(SELECT 1 FROM pg_catalog.jsonb_each(p_source) x WHERE pg_catalog.jsonb_typeof(x.value)<>'string'
       OR x.value #>> '{}' !~ '^SYN-[A-Z0-9_-]{3,120}$') THEN
   RAISE EXCEPTION 'K64_SYNTHETIC_SOURCE_ONLY';
 END IF;
 IF p_payload IS NULL OR pg_catalog.jsonb_typeof(p_payload)<>'object' OR
    (SELECT count(*) FROM pg_catalog.jsonb_object_keys(p_payload))<>7 OR
    NOT (p_payload ?& ARRAY['occurred_at','channel','outcome','contact_person','memo','promise_date','next_follow_up_date']) OR
    EXISTS (SELECT 1 FROM pg_catalog.jsonb_each(p_payload) x WHERE
       (x.key IN ('occurred_at','channel','outcome','contact_person','memo')
          AND pg_catalog.jsonb_typeof(x.value)<>'string') OR
       (x.key IN ('promise_date','next_follow_up_date')
          AND pg_catalog.jsonb_typeof(x.value) NOT IN ('string','null'))) THEN
   RAISE EXCEPTION 'K64_PAYLOAD_FIELDS_INVALID';
 END IF;
 IF (p_payload->>'channel') NOT IN ('phone','email','message','onsite','other') OR
    (p_payload->>'outcome') NOT IN ('promised','answered','no_answer','disputed','follow_up') OR
    pg_catalog.char_length(coalesce(p_payload->>'contact_person','')) NOT BETWEEN 1 AND 120 OR
    pg_catalog.char_length(coalesce(p_payload->>'memo',''))>2000 OR
    coalesce(p_payload->>'occurred_at','') !~
     '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]+)?(Z|[+-][0-9]{2}:[0-9]{2})$' OR
    ((p_payload->>'promise_date') IS NOT NULL AND (p_payload->>'promise_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') OR
    ((p_payload->>'next_follow_up_date') IS NOT NULL AND (p_payload->>'next_follow_up_date') !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$') THEN
   RAISE EXCEPTION 'K64_PAYLOAD_INVALID';
 END IF;
 v_occurred := (p_payload->>'occurred_at')::timestamptz;
 v_promise := (p_payload->>'promise_date')::date;
 v_followup := (p_payload->>'next_follow_up_date')::date;
 v_request := pg_catalog.jsonb_build_object('owner',p_owner_user_id::text,
     'actor',p_actor_uid::text,'source',p_source,'payload',p_payload);
 v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_request::text,'UTF8')),'hex');
 INSERT INTO k64_private.contact_heads(owner_user_id,revision) VALUES(p_owner_user_id,0)
  ON CONFLICT(owner_user_id) DO NOTHING;
 SELECT h.revision INTO v_old_revision FROM k64_private.contact_heads h
  WHERE h.owner_user_id=p_owner_user_id FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'K64_HEAD_MISSING'; END IF;
 SELECT e.* INTO v_existing FROM k64_private.contact_events e
  WHERE e.owner_user_id=p_owner_user_id AND e.event_id=p_event_id;
 IF FOUND THEN
  IF v_existing.payload_hash<>v_hash OR v_existing.canonical_request<>v_request THEN
   RAISE EXCEPTION 'K64_IDEMPOTENCY_PAYLOAD_MISMATCH';
  END IF;
  RETURN QUERY SELECT v_existing.server_sequence,v_old_revision,true;
  RETURN;
 END IF;
 IF v_old_revision<>p_expected_revision THEN
  RAISE EXCEPTION 'K64_CAS_CONFLICT';
 END IF;
 IF NOT EXISTS (SELECT 1 FROM k64_private.test_sources s WHERE s.owner_user_id=p_owner_user_id
    AND s.receivable_id=p_source->>'receivable_id' AND s.billing_id=p_source->>'billing_id'
    AND s.customer_id=p_source->>'customer_id' AND s.project_id=p_source->>'project_id'
    AND s.source_no=p_source->>'source_no' AND s.source_status IN ('unpaid','partial')) THEN
   RAISE EXCEPTION 'K64_SOURCE_NOT_ELIGIBLE';
 END IF;
 INSERT INTO k64_private.contact_events(owner_user_id,event_id,server_sequence,
    receivable_id,billing_id,customer_id,project_id,source_no,occurred_at,
    channel,outcome,contact_person,memo,promise_date,next_follow_up_date,
    payload_hash,canonical_request,created_by,created_at_server)
 VALUES(p_owner_user_id,p_event_id,v_old_revision+1,
    p_source->>'receivable_id',p_source->>'billing_id',p_source->>'customer_id',
    p_source->>'project_id',p_source->>'source_no',v_occurred,
    p_payload->>'channel',p_payload->>'outcome',p_payload->>'contact_person',
    p_payload->>'memo',v_promise,v_followup,v_hash,v_request,p_actor_uid,
    pg_catalog.clock_timestamp());
 UPDATE k64_private.contact_heads SET revision=v_old_revision+1
  WHERE owner_user_id=p_owner_user_id;
 RETURN QUERY SELECT v_old_revision+1,v_old_revision+1,false;
END;
$k64_body$;

CREATE FUNCTION k64_private.list_contacts(
 p_owner_user_id uuid,p_actor_uid uuid,p_session_id uuid
) RETURNS TABLE(event_id uuid,server_sequence bigint,occurred_at timestamptz,
 channel text,outcome text,contact_person text,memo text,
 promise_date date,next_follow_up_date date,created_by uuid,created_at_server timestamptz,
 receivable_id text,billing_id text,customer_id text,project_id text,source_no text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL OR p_actor_uid IS NULL OR p_session_id IS NULL THEN
   RAISE EXCEPTION 'K64_IDENTITY_REQUIRED';
 END IF;
 -- Reads also participate in revocation ordering.
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 IF NOT EXISTS (SELECT 1 FROM k64_private.test_tenants t WHERE t.owner_user_id=p_owner_user_id AND t.is_active) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_feature_gates g WHERE g.owner_user_id=p_owner_user_id AND g.enabled) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_memberships m WHERE m.owner_user_id=p_owner_user_id
         AND m.actor_uid=p_actor_uid AND m.role_name IN('viewer','editor')
         AND m.is_active AND m.revoked_at IS NULL) OR
    NOT EXISTS (SELECT 1 FROM k64_private.test_sessions s WHERE s.owner_user_id=p_owner_user_id
         AND s.actor_uid=p_actor_uid AND s.session_id=p_session_id
         AND s.is_active AND s.revoked_at IS NULL) THEN
   RAISE EXCEPTION 'K64_READ_FORBIDDEN';
 END IF;
 RETURN QUERY SELECT e.event_id,e.server_sequence,e.occurred_at,e.channel,
   e.outcome,e.contact_person,e.memo,e.promise_date,e.next_follow_up_date,
   e.created_by,e.created_at_server,e.receivable_id,e.billing_id,
   e.customer_id,e.project_id,e.source_no
 FROM k64_private.contact_events e
 WHERE e.owner_user_id=p_owner_user_id ORDER BY e.server_sequence;
END;
$k64_body$;

-- Management RPCs require a distinct independently authenticated test admin
-- backend role. Ordinary writer/reader RPC caller roles can never invoke them.
-- Every state revocation starts with THE SAME OWNER LOCK as append/list.
CREATE FUNCTION k64_private.admin_revoke_membership(p_owner_user_id uuid,p_actor_uid uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL OR p_actor_uid IS NULL THEN RAISE EXCEPTION 'K64_ADMIN_ARGUMENTS'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 UPDATE k64_private.test_memberships SET is_active=false,revoked_at=pg_catalog.clock_timestamp()
 WHERE owner_user_id=p_owner_user_id AND actor_uid=p_actor_uid AND is_active;
 RETURN FOUND;
END;
$k64_body$;
CREATE FUNCTION k64_private.admin_revoke_session(p_owner_user_id uuid,p_actor_uid uuid,p_session_id uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL OR p_actor_uid IS NULL OR p_session_id IS NULL THEN
  RAISE EXCEPTION 'K64_ADMIN_ARGUMENTS';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 UPDATE k64_private.test_sessions SET is_active=false,revoked_at=pg_catalog.clock_timestamp()
 WHERE owner_user_id=p_owner_user_id AND actor_uid=p_actor_uid
   AND session_id=p_session_id AND is_active;
 RETURN FOUND;
END;
$k64_body$;
CREATE FUNCTION k64_private.admin_withdraw_source(
 p_owner_user_id uuid,p_receivable_id text,p_billing_id text,
 p_customer_id text,p_project_id text,p_source_no text)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL OR
    coalesce(p_receivable_id,'') !~ '^SYN-[A-Z0-9_-]{3,120}$' OR
    coalesce(p_billing_id,'') !~ '^SYN-[A-Z0-9_-]{3,120}$' OR
    coalesce(p_customer_id,'') !~ '^SYN-[A-Z0-9_-]{3,120}$' OR
    coalesce(p_project_id,'') !~ '^SYN-[A-Z0-9_-]{3,120}$' OR
    coalesce(p_source_no,'') !~ '^SYN-[A-Z0-9_-]{3,120}$' THEN
    RAISE EXCEPTION 'K64_INVALID_SYNTHETIC_SOURCE';
 END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 UPDATE k64_private.test_sources SET source_status='withdrawn'
 WHERE owner_user_id=p_owner_user_id AND receivable_id=p_receivable_id
   AND billing_id=p_billing_id AND customer_id=p_customer_id
   AND project_id=p_project_id AND source_no=p_source_no
   AND source_status IN('unpaid','partial');
 RETURN FOUND;
END;
$k64_body$;
CREATE FUNCTION k64_private.admin_disable_tenant(p_owner_user_id uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL THEN RAISE EXCEPTION 'K64_ADMIN_ARGUMENTS'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 UPDATE k64_private.test_tenants SET is_active=false
 WHERE owner_user_id=p_owner_user_id AND is_active;
 RETURN FOUND;
END;
$k64_body$;
CREATE FUNCTION k64_private.admin_disable_gate(p_owner_user_id uuid)
 RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $k64_body$
BEGIN
 IF pg_catalog.current_setting('transaction_isolation') <> 'read committed' THEN
  RAISE EXCEPTION 'K64_READ_COMMITTED_REQUIRED';
 END IF;
 IF p_owner_user_id IS NULL THEN RAISE EXCEPTION 'K64_ADMIN_ARGUMENTS'; END IF;
 PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('k64-f34:'||p_owner_user_id::text,0));
 PERFORM pg_catalog.set_config('k64.f34_owner_id',p_owner_user_id::text,true);
 UPDATE k64_private.test_feature_gates SET enabled=false
 WHERE owner_user_id=p_owner_user_id AND enabled;
 RETURN FOUND;
END;
$k64_body$;

-- Newly created functions normally grant EXECUTE to PUBLIC by default.
-- Revoke explicitly in SAME transaction and audit pg_default_acl.
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64_private FROM PUBLIC, anon, authenticated, service_role;
-- Bootstrap-only ownership transfer. Must first prove the provisioning admin
-- can assign to these roles and catalog ownership is strictly segregated.
GRANT CREATE ON SCHEMA k64_private TO k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner;
ALTER FUNCTION k64_private.append_contact(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb)
 OWNER TO k64_f34_writer_owner;
ALTER FUNCTION k64_private.list_contacts(uuid,uuid,uuid)
 OWNER TO k64_f34_reader_owner;
ALTER FUNCTION k64_private.admin_revoke_membership(uuid,uuid)
 OWNER TO k64_f34_admin_owner;
ALTER FUNCTION k64_private.admin_revoke_session(uuid,uuid,uuid)
 OWNER TO k64_f34_admin_owner;
ALTER FUNCTION k64_private.admin_withdraw_source(uuid,text,text,text,text,text)
 OWNER TO k64_f34_admin_owner;
ALTER FUNCTION k64_private.admin_disable_tenant(uuid)
 OWNER TO k64_f34_admin_owner;
ALTER FUNCTION k64_private.admin_disable_gate(uuid)
 OWNER TO k64_f34_admin_owner;
REVOKE CREATE ON SCHEMA k64_private FROM k64_f34_reader_owner,k64_f34_writer_owner,k64_f34_admin_owner;

-- No grants to anon/authenticated/service_role; not in public exposed schema.
GRANT EXECUTE ON FUNCTION k64_private.append_contact(uuid,uuid,uuid,bigint,uuid,jsonb,jsonb)
 TO k64_f34_writer_api;
GRANT EXECUTE ON FUNCTION k64_private.list_contacts(uuid,uuid,uuid)
 TO k64_f34_reader_api;
GRANT EXECUTE ON FUNCTION k64_private.admin_revoke_membership(uuid,uuid),
 k64_private.admin_revoke_session(uuid,uuid,uuid),
 k64_private.admin_withdraw_source(uuid,text,text,text,text,text),
 k64_private.admin_disable_tenant(uuid),
 k64_private.admin_disable_gate(uuid) TO k64_f34_admin_api;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64_private FROM PUBLIC, anon, authenticated, service_role;

-- Must audit real PostgreSQL: pg_roles/pg_auth_members/pg_proc/pg_class,
-- pg_namespace/pg_default_acl/pg_policies, effective privileges/GRANTs,
-- RLS policy evaluation and syntax. External source/owner mapping unresolved.
-- No ENABLE or SEED RPC exists; feature gates default false.
-- No DELETE/TRUNCATE/DROP/MIGRATION or real ERP tables are referenced here.
ROLLBACK;
