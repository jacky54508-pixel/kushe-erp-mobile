-- K64-F4B.2 / SEPARATE FUTURE APPROVAL REQUIRED / DO NOT EXECUTE TODAY.
-- Only future explicitly authorized Supabase test project: crekxqasgshghjaltvyh.
-- HARD DENY: jimcybsztnwfzrnvexsp and ldktrfgzzzmklhsnfrol.
-- Uses made-up UUIDs and SYN- labels, all accounts/flags OFF; no auth.users insert.
-- Requires privileged sandbox-only administration: no authenticated role INSERT.
BEGIN;
SET LOCAL lock_timeout = '3s';
SET LOCAL statement_timeout = '20s';
DO $k64_fixture_gate$
BEGIN
 IF current_user <> 'postgres' OR
    pg_catalog.to_regnamespace('k64f4b2_private') IS NULL OR
    EXISTS (SELECT 1 FROM k64f4b2_private.test_companies) OR
    EXISTS (SELECT 1 FROM k64f4b2_private.test_company_members) OR
    EXISTS (SELECT 1 FROM k64f4b2_private.contact_events) THEN
   RAISE EXCEPTION 'K64_F4B2_FIXTURE_PRECONDITION_FAILED';
 END IF;
END;
$k64_fixture_gate$;
INSERT INTO k64f4b2_private.test_companies(company_id,synthetic_label)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','SYN-COMPANY-A'),
 ('00000000-0000-4000-8000-0000000000b2','SYN-COMPANY-B');
INSERT INTO k64f4b2_private.test_company_members(company_id,user_id,company_role)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','owner'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001002','admin'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001003','accounting'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001004','employee'),
 ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-000000002001','owner');
INSERT INTO k64f4b2_private.test_contact_grants(company_id,user_id)
SELECT company_id,user_id FROM k64f4b2_private.test_company_members;
INSERT INTO k64f4b2_private.test_sessions(company_id,user_id,session_id,synthetic_device_label)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000003001','SYN-DEVICE-A'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000003002','SYN-DEVICE-B'),
 ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-000000002001','00000000-0000-4000-8000-000000003003','SYN-DEVICE-C');
INSERT INTO k64f4b2_private.test_sources(company_id,receivable_id)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','SYN-AR-A01'),
 ('00000000-0000-4000-8000-0000000000b2','SYN-AR-B01');
INSERT INTO k64f4b2_private.contact_heads(company_id)
VALUES('00000000-0000-4000-8000-0000000000a1'),
      ('00000000-0000-4000-8000-0000000000b2');
-- No contact events, no real auth.users / auth.sessions, zero access and feature flags.
COMMIT;
