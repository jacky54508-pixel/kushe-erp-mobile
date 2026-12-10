#!/usr/bin/env python3
"""K64-F4B.2 pure static source checks (NO DB, SQL, network, GitHub)."""
from pathlib import Path
import csv, hashlib, json, re, subprocess, sys

HERE=Path(__file__).resolve().parent
SQLS={name:(HERE/name).read_text(encoding='utf-8') for name in
 ('00_PREFLIGHT_CATALOG_SELECT_ONLY.sql','01_BOOTSTRAP_DENY_ALL.sql',
  '02_RPC_STUBS_DENIED.sql','03_DISABLED_SYNTHETIC_FIXTURES.sql',
  '04_VERIFY_CATALOG_SELECT_ONLY.sql')}
COUNT=0

def check(cond,desc):
 global COUNT
 if not cond:raise AssertionError(desc)
 COUNT+=1

def executable(sql):
 return '\n'.join(s.split('--',1)[0] for s in sql.splitlines())

def check_phase(src,name):
 s=executable(src)
 check(re.search(r'(?m)^BEGIN;$',s) is not None,f'{name}:transaction start')
 check(s.rstrip().endswith('COMMIT;'),f'{name}:transaction commit')
 check(len(re.findall(r'(?m)^BEGIN;$',s))==1,f'{name}:one transaction')
 check(len(re.findall(r'(?m)^COMMIT;$',s))==1,f'{name}:one COMMIT')
 check('current_user' in s and "'postgres'" in s,f'{name}:sandbox-admin precondition')
 check('RAISE EXCEPTION' in s,f'{name}:abort on wrong precondition')
 check(not re.search(r'(?i)\bDROP\s+(?:SCHEMA|TABLE|FUNCTION|ROLE)\b|\bTRUNCATE\b|\bALTER\s+DEFAULT\s+PRIVILEGES\b',s),f'{name}:no destructive/default ACL SQL')
 check(not re.search(r'(?im)^\s*GRANT\s+',s),f'{name}:no public privilege grants')
 check(not re.search(r'(?im)^\s*(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM|ALTER\s+TABLE|CREATE\s+TABLE|CREATE\s+FUNCTION)\s+(?:public|auth|storage|realtime|erp_states|erp_company_states)\b',s),f'{name}:no protected schema writers')
 check('k64f4b2_private' in s,f'{name}:isolated schema only')
 check('crekxqasgshghjaltvyh' in src and 'jimcybsztnwfzrnvexsp' in src and 'ldktrfgzzzmklhsnfrol' in src,f'{name}:project allow/denylist in comments')

schema=SQLS['01_BOOTSTRAP_DENY_ALL.sql']
functions=SQLS['02_RPC_STUBS_DENIED.sql']
fixtures=SQLS['03_DISABLED_SYNTHETIC_FIXTURES.sql']

for name in ['01_BOOTSTRAP_DENY_ALL.sql','02_RPC_STUBS_DENIED.sql','03_DISABLED_SYNTHETIC_FIXTURES.sql']:
 check_phase(SQLS[name],name)

TABLES=('test_companies','test_company_members','test_contact_grants','test_sessions','test_sources','contact_heads','contact_events')
for t in TABLES:
 check(f'CREATE TABLE k64f4b2_private.{t} (' in schema,f'{t} created')
 check(f'ALTER TABLE k64f4b2_private.{t} ENABLE ROW LEVEL SECURITY;' in schema,f'{t} ENABLE RLS')
 check(f'ALTER TABLE k64f4b2_private.{t} FORCE ROW LEVEL SECURITY;' in schema,f'{t} FORCE RLS')
 check(re.search(rf'(?is)CREATE POLICY k64f4b2_deny_\w+ ON k64f4b2_private\.{t}\s+AS RESTRICTIVE FOR ALL TO PUBLIC USING \(false\) WITH CHECK \(false\);',schema) is not None,f'{t} DENY ALL')
check(schema.count('CREATE TABLE k64f4b2_private.')==7,'exact 7 tables')
check(schema.count('CREATE POLICY k64f4b2_deny_')==7,'exact 7 deny policies')
check('contact_read boolean NOT NULL DEFAULT false' in schema and 'contact_append boolean NOT NULL DEFAULT false' in schema,'no implicit permission')
check('contact_feature_enabled boolean NOT NULL DEFAULT false' in schema,'feature disabled')
check(schema.count('is_active boolean NOT NULL DEFAULT false')>=3,'membership/session/tenant default inactive')
check('REVOKE ALL ON ALL TABLES IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;' in schema,'all table privileges revoked')
check('REVOKE ALL ON ALL SEQUENCES IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;' in schema,'all sequence privileges revoked')
check('REVOKE ALL ON SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;' in schema,'schema usage/create revoked')
check('CHECK (company_role IN (\'owner\',\'admin\',\'accounting\',\'employee\'))' in schema,'four formal roles')
check('FOREIGN KEY (company_id,receivable_id)' in schema,'synthetic source ownership FK')
check('PRIMARY KEY (company_id,event_id)' in schema and 'UNIQUE (company_id,sequence_no)' in schema,'event uniqueness and ordering')
check('CREATE TRIGGER k64f4b2_never_modify_events' in schema,'append-only trigger installed')
check("RAISE EXCEPTION 'K64_F4B2_APPEND_ONLY'" in schema,'append-only trigger fail closed')
check('REVOKE ALL ON FUNCTION k64f4b2_private.reject_event_mutation() FROM PUBLIC, anon, authenticated, service_role;' in schema,'trigger function execute revoked')

for name in ['append_contact','list_contacts','revoke_test_session']:
 check(f'CREATE FUNCTION k64f4b2_private.{name}(' in functions,f'{name} exists')
check(functions.count('SECURITY INVOKER')==3,'all three RPC use invoker rights')
check(functions.count("RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED'")==3,'all three RPC disabled')
check('REVOKE ALL ON ALL FUNCTIONS IN SCHEMA k64f4b2_private FROM PUBLIC, anon, authenticated, service_role;' in functions,'public/API execute revoked')
check(not re.search(r'(?im)^\s*CREATE FUNCTION public\.',functions),'no public RPC')
check(not re.search(r'(?im)^\s*GRANT\s+EXECUTE',functions),'no callable RPC grant')

check('SYN-COMPANY-A' in fixtures and 'SYN-COMPANY-B' in fixtures,'two fake companies')
check('SYN-AR-A01' in fixtures and 'SYN-AR-B01' in fixtures,'two fake receivables')
check('SYN-DEVICE-A' in fixtures and 'SYN-DEVICE-B' in fixtures,'two fake devices')
check('INSERT INTO k64f4b2_private.contact_events' not in fixtures,'zero preloaded contact events')
check(not re.search(r'(?im)^\s*INSERT\s+INTO\s+(?:auth|public|storage|realtime)\.',fixtures),'no system data inserts')
check(not re.search(r'(?im)^\s*UPDATE\s+',fixtures),'no activation of permissions')

for f in ('00_PREFLIGHT_CATALOG_SELECT_ONLY.sql','04_VERIFY_CATALOG_SELECT_ONLY.sql'):
 src=executable(SQLS[f]).strip()
 check(src.startswith('SELECT\n') and src.count(';')==1 and src.endswith(';'),f'{f}:single SELECT')
 check(not re.search(r'(?im)^\s*(?:DO|BEGIN|COMMIT|INSERT|UPDATE|DELETE|CREATE|DROP|GRANT|REVOKE)\b',src),f'{f}:catalog only')

policy=json.loads((HERE/'08_GATE_POLICY.json').read_text(encoding='utf-8'))
check(policy.get('authorization')=='NOT_GRANTED_FOR_SQL_OR_GITHUB','authorization absent')
check(policy.get('release_gate')=='NO_GO','no-go required')
check(policy.get('required_external_project_verification') is True,'external project ID gate')
check(len(policy['stages'])==5 and all(x.get('authorized') is False for x in policy['stages']),'all execution phases unapproved')
cases=json.loads((HERE/'07_28_CASES_NOT_RUN.json').read_text(encoding='utf-8'))
check(len(cases['cases'])==28 and all(x['執行狀態']=='NOT_RUN' for x in cases['cases']),'28/28 not run')
check(len(set(x['case_id'] for x in cases['cases']))==28,'unique test case IDs')

# Negative tests: each dangerous mutation must be detectable by the relevant gate.
mutations=[
('grant_enabled', 'contact_read boolean NOT NULL DEFAULT true' not in schema),
('feature_enabled','contact_feature_enabled boolean NOT NULL DEFAULT true' not in schema),
('no_public_rpc',not bool(re.search(r'(?im)^CREATE FUNCTION public\.',functions))),
('no_grants',not bool(re.search(r'(?im)^GRANT\s+EXECUTE',functions))),
('no_cascade',not any('DROP SCHEMA' in executable(x) for x in SQLS.values())),
('deny_policy_explicit',all('USING (false) WITH CHECK (false)' in m.group(0) for m in re.finditer(r'CREATE POLICY[^;]+;',schema,re.S))),
('no_fixture_erp', 'erp_company_states' not in executable(fixtures)),
('no_fixture_auth','INSERT INTO auth.' not in executable(fixtures)),
('all_rpc_closed',functions.count("RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED'")==3),
('all_policies_restrictive',schema.count('AS RESTRICTIVE FOR ALL TO PUBLIC')==7),
]
for label,condition in mutations:check(condition,'negative baseline '+label)
# Active mutation injection: make a change and verify that it violates the contract.
tamper=[
('weak_rls',schema.replace('FORCE ROW LEVEL SECURITY;','--removed',1), lambda x:x.count('FORCE ROW LEVEL SECURITY;')==7),
('default_grant',schema.replace('contact_append boolean NOT NULL DEFAULT false','contact_append boolean NOT NULL DEFAULT true',1),lambda x:'contact_append boolean NOT NULL DEFAULT false' in x),
('allow_policy',schema.replace('USING (false) WITH CHECK (false)','USING (true) WITH CHECK (true)',1), lambda x:x.count('USING (false) WITH CHECK (false)')==7),
('remove_rpc_stop',functions.replace("RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED'",'NULL',1),lambda x:x.count("RAISE EXCEPTION 'K64_F4B2_RPC_DISABLED'")==3),
('function_definer',functions.replace('SECURITY INVOKER','SECURITY DEFINER',1),lambda x:x.count('SECURITY INVOKER')==3),
('missing_revoke',functions.replace('REVOKE ALL ON ALL FUNCTIONS','--removed revoke',1),lambda x:'REVOKE ALL ON ALL FUNCTIONS' in x),
('wrong_schema',schema.replace('CREATE SCHEMA k64f4b2_private;','CREATE SCHEMA public;',1),lambda x:'CREATE SCHEMA k64f4b2_private;' in x),
('fixture_user',fixtures.replace('INSERT INTO k64f4b2_private.test_companies','INSERT INTO auth.users VALUES (NULL);\nINSERT INTO k64f4b2_private.test_companies',1), lambda x:not re.search(r'INSERT\s+INTO\s+auth\.',x)),
('remove_commit',schema.replace('COMMIT;','--removed',1),lambda x:executable(x).rstrip().endswith('COMMIT;')),
('unsafe_cleanup',functions+'\nDROP SCHEMA k64f4b2_private CASCADE;',lambda x:not re.search(r'DROP SCHEMA.*CASCADE',executable(x),re.I)),
]
for label,s,fn in tamper:check(not fn(s),'tamper rejected '+label)

results={'stage':'K64-F4B.2','result':'PASS_STATIC_ONLY','static_checks_passed':COUNT,
 'tables':7,'restrictive_deny_policies':7,'denied_private_rpc_stubs':3,
 'offline_negative_tamper_scenarios':len(tamper),
 'live_pg17_native_grammar':'NOT_RUN','actual_postgresql_execution':0,
 'actual_auth_rls_rpc_cas_tests':'NOT_RUN','live_test_cases':28,
 'github_writes':0,'supabase_writes':0,'release_gate':'NO_GO'}
print(json.dumps(results,ensure_ascii=False,indent=2))
