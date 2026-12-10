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
-- Synthetic-only review fixtures, NOT an Auth user provisioning script.
-- No company, employee, request, invoice or money data from K63 is imported.
-- Both companies, all memberships, grants, sessions, sources remain inactive.
-- UUID values are deliberately reserved, wholly invented scenario IDs.
INSERT INTO k64f4b_private.test_companies(company_id,synthetic_label)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','SYN-COMPANY-A'),
 ('00000000-0000-4000-8000-0000000000b2','SYN-COMPANY-B');
INSERT INTO k64f4b_private.test_company_members(company_id,user_id,company_role)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','owner'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001002','admin'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001003','accounting'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001004','employee'),
 ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-000000002001','owner');
INSERT INTO k64f4b_private.test_contact_grants(company_id,user_id)
SELECT company_id,user_id FROM k64f4b_private.test_company_members;
INSERT INTO k64f4b_private.test_sessions(company_id,user_id,session_id,synthetic_device_label)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000003001','SYN-DEVICE-A'),
 ('00000000-0000-4000-8000-0000000000a1','00000000-0000-4000-8000-000000001001','00000000-0000-4000-8000-000000003002','SYN-DEVICE-B'),
 ('00000000-0000-4000-8000-0000000000b2','00000000-0000-4000-8000-000000002001','00000000-0000-4000-8000-000000003003','SYN-DEVICE-C');
INSERT INTO k64f4b_private.test_sources(company_id,receivable_id)
VALUES
 ('00000000-0000-4000-8000-0000000000a1','SYN-AR-A01'),
 ('00000000-0000-4000-8000-0000000000b2','SYN-AR-B01');
INSERT INTO k64f4b_private.contact_heads(company_id)
VALUES ('00000000-0000-4000-8000-0000000000a1'),
       ('00000000-0000-4000-8000-0000000000b2');
-- Never insert real Auth users/sessions. Test fixture session IDs alone do
-- not establish actual signed JWT identity or revoke its access token.
-- All access and feature flags are left FALSE; zero contact_events are seeded.
ROLLBACK;
