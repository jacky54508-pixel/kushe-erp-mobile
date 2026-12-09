#!/usr/bin/env python3
"""K64-F3.19 offline-only company permissions, guards and negative tests.
No network access, credentials, SQL driver, database writes or ERP imports.
"""
from __future__ import annotations
import hashlib, importlib.util, json, re
from pathlib import Path

HERE = Path(__file__).resolve().parent
SQL_PATH=HERE/'K64_F319_REVIEW_ONLY_company_contact.sql'
POLICY_PATH=HERE/'K64_F318_policy_model.py'
PINNED_SQL_SHA='30116b9d59ee2b2d4f8df50274fd24fc1c0f3929190044956e6e1136195353ee'
PINNED_POLICY_SHA='a71d7176ba7b04d6cc299cd56fc5a0f3944c81c322e00d0f5acf45a157fa8953'
REPO_BASE='d094a5aa7a48acafae36ab82a2d39a4ee343dd1a'
NO_GO='K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION'

class ReviewDenied(Exception): pass

def require(test,reason):
    if not test: raise ReviewDenied(reason)

def verify_source(source:str):
    # Check executable SQL tokens without letting commented-out REVOKEs pass.
    executable='\n'.join(line.split('--',1)[0] for line in source.splitlines())
    lines=[line.strip() for line in executable.splitlines() if line.strip()]
    require(lines[0]=='BEGIN;', 'NO_TRANSACTION_BEGIN')
    require(lines[-1]=='ROLLBACK;', 'NO_ROLLBACK')
    stop=executable.index("RAISE EXCEPTION 'K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION'") if NO_GO in executable else -1
    first_create=executable.find('CREATE SCHEMA k64f319_private;')
    require(0<stop<first_create,'FAIL_CLOSED_ABORT_MISSING_OR_MOVED')
    require('CREATE TABLE k64f319_private.test_companies' in executable,'NO_ISOLATED_COMPANY')
    require('company_id uuid PRIMARY KEY' in executable,'NO_COMPANY_ID')
    require('company_role IN (\'owner\',\'admin\',\'accounting\',\'employee\')' in executable,'WRONG_K63_ROLES')
    require('contact_read boolean NOT NULL DEFAULT false' in executable,'READ_NOT_DEFAULT_DENY')
    require('contact_append boolean NOT NULL DEFAULT false' in executable,'APPEND_NOT_DEFAULT_DENY')
    require('contact_feature_enabled boolean NOT NULL DEFAULT false' in executable,'FEATURE_NOT_OFF')
    require('company_role IN (\'owner\',\'admin\',\'accounting\')' in executable,'EMPLOYEE_NOT_DENIED')
    require("p_permission NOT IN ('contact:read','contact:append')" in executable,'MISSING_EXPLICIT_PERMISSION')
    require('auth.uid()' in executable and 'auth.jwt()' in executable,'NO_VERIFIED_CONTEXT_DESIGN')
    require("coalesce(v_claims->>'aal','') <> 'aal2'" in executable,'MFA_GATE_MISSING')
    require("coalesce(v_claims->>'is_anonymous','false') = 'true'" in executable,'ANONYMOUS_NOT_BLOCKED')
    require("(v_claims->>'session_id')::uuid" in executable,'SESSION_BINDING_MISSING')
    require('v_memberships <> 1' in executable,'AMBIGUOUS_MEMBERSHIPS_NOT_BLOCKED')
    require('s.is_active AND s.revoked_at IS NULL' in executable,'SESSION_REVOCATION_CHECK_MISSING')
    require('m.is_active AND m.revoked_at IS NULL' in executable,'MEMBERSHIP_REVOCATION_CHECK_MISSING')
    require('pg_advisory_xact_lock' in executable,'MISSING_TRANSACTION_LOCK')
    require('contact:read' in executable and 'contact:append' in executable,'PERMISSIONS_MISSING')
    for t in ['test_companies','test_company_members','test_contact_grants','test_sessions','test_sources','contact_heads','contact_events']:
        require(f'ALTER TABLE k64f319_private.{t} ENABLE ROW LEVEL SECURITY;' in executable, 'NO_RLS:'+t)
        require(f'ALTER TABLE k64f319_private.{t} FORCE ROW LEVEL SECURITY;' in executable, 'NO_FORCE_RLS:'+t)
    require('REVOKE ALL ON ALL TABLES IN SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;' in executable,'TABLE_GRANT_NOT_REVOKED')
    require('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;' in executable,'FUNCTION_GRANT_NOT_REVOKED')
    require('REVOKE ALL ON SCHEMA k64f319_private FROM PUBLIC, anon, authenticated, service_role;' in executable,'SCHEMA_GRANT_NOT_REVOKED')
    require(not re.search(r'\bGRANT\s+EXECUTE\b',executable,re.I),'UNAUTHORIZED_FUNCTION_EXPOSURE')
    require(not re.search(r'\bGRANT\s+(?:SELECT|INSERT|UPDATE|DELETE)\b',executable,re.I),'UNAUTHORIZED_TABLE_EXPOSURE')
    require('CREATE FUNCTION public.' not in executable, 'PUBLIC_API_EXPOSURE')
    require('CREATE EXTENSION' not in executable and 'TRUNCATE' not in executable and 'DROP TABLE' not in executable,'DANGEROUS_DDL')
    for name in ['append_contact','list_contacts','revoke_test_session']:
        require(f'CREATE FUNCTION k64f319_private.{name}' in executable,'RPC_SHAPE_MISSING:'+name)
        require(f"RAISE EXCEPTION 'K64_F319_{'APPEND_RPC' if name=='append_contact' else 'READ_RPC' if name=='list_contacts' else 'ADMIN_REVOKE'}_NOT_ENABLED';" in executable,'RPC_NOT_DEFAULT_DENY:'+name)
    require('jimcybsztnwfzrnvexsp' in source and 'ldktrfgzzzmklhsnfrol' in source and 'crekxqasgshghjaltvyh' in source,'PROJECT_REFS_MISSING')
    require('erp_states' not in executable, 'REAL_ERP_TABLE_REFERENCE')
    return 34

def main():
    raw=SQL_PATH.read_bytes()
    assert hashlib.sha256(raw).hexdigest()==PINNED_SQL_SHA,'SQL_SHA_CHANGED'
    policy=POLICY_PATH.read_bytes()
    assert hashlib.sha256(policy).hexdigest()==PINNED_POLICY_SHA,'POLICY_SHA_CHANGED'
    source=raw.decode('utf-8',errors='strict')
    static_count=verify_source(source)
    spec=importlib.util.spec_from_file_location('k64f318_frozen_policy',POLICY_PATH)
    mod=importlib.util.module_from_spec(spec)
    import sys
    sys.modules[spec.name]=mod
    spec.loader.exec_module(mod)
    model_checks=mod.run_tests()
    assert len(model_checks)==43, 'F318_MODEL_REGRESSION'
    # Additional denial behavior: no privilege purely from role; session+grant
    # revocation fails closed even if stale client retains a prior JWT-shaped context.
    s=mod.SyntheticContactService()
    o=s.context()
    try:s.read(o,'SYN-COMPANY-A');raise AssertionError('OWNER_AUTO_ALLOW')
    except mod.Denied as e:assert str(e)=='EXPLICIT_GRANT_REQUIRED'
    s.grant_for_offline_test('SYN-COMPANY-A','SYN-OWNER-A','contact:read')
    assert s.read(o,'SYN-COMPANY-A')==[]
    try:s.append(o,'SYN-COMPANY-A','SYN-AR-A','SYN-ONLY',0,{'memo':'test'});raise AssertionError('READ_TO_APPEND_ESCALATION')
    except mod.Denied as e:assert str(e)=='EXPLICIT_GRANT_REQUIRED'
    s.revoke_session_for_offline_test('SYN-SESSION-OWNER-A')
    try:s.read(o,'SYN-COMPANY-A');raise AssertionError('REVOKED_SESSION_ALLOWED')
    except mod.Denied as e:assert str(e)=='SESSION_INVALID_OR_REVOKED'
    # Negative mutations must actually be rejected, not silently treated as text.
    mutations=[
     ('forced abort removed',source.replace("RAISE EXCEPTION 'K64_F319_REVIEW_ONLY_NO_SQL_AUTHORIZATION';","-- removed",1)),
     ('default read grant',source.replace('contact_read boolean NOT NULL DEFAULT false','contact_read boolean NOT NULL DEFAULT true',1)),
     ('employee eligible',source.replace("m.company_role IN ('owner','admin','accounting')","m.company_role IN ('owner','admin','accounting','employee')",1)),
     ('session check removed',source.replace('s.is_active AND s.revoked_at IS NULL','s.is_active',1)),
     ('function revoke commented out',source.replace('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f319_private','-- REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f319_private',1)),
     ('unapproved grant',source.replace('ROLLBACK;','GRANT EXECUTE ON FUNCTION k64f319_private.list_contacts(uuid) TO authenticated;\nROLLBACK;',1)),
     ('rollback removed',source.replace('ROLLBACK;','-- removed rollback;',1)),
    ]
    for label,sample in mutations:
        try:verify_source(sample)
        except ReviewDenied:continue
        raise AssertionError('UNDETECTED_BAD_MUTATION:'+label)
    print(json.dumps({'stage':'K64-F3.19','result':'PASS_OFFLINE_SYNTHETIC_ONLY',
        'structure_assertion_groups':static_count,'previous_policy_model_checks':len(model_checks),
        'additional_model_denials':3,'negative_mutations_rejected':len(mutations),
        'sql_sha256':PINNED_SQL_SHA,'policy_sha256':PINNED_POLICY_SHA,
        'real_sql_executed':0,'supabase_auth_rls_cas_live':'NOT_RUN',
        'github_release':'NO_GO'},ensure_ascii=False,indent=2))

if __name__=='__main__':main()
